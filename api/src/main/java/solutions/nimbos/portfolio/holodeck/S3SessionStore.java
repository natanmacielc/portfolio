package solutions.nimbos.portfolio.holodeck;

import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import software.amazon.awssdk.core.ResponseBytes;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.GetObjectResponse;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;
import software.amazon.awssdk.services.s3.model.S3Exception;
import software.amazon.awssdk.services.s3.model.S3Object;
import tools.jackson.databind.ObjectMapper;

/**
 * {@link SessionStore} on S3, using conditional writes ({@code If-None-Match: *} to create, {@code If-Match: <etag>}
 * to replace), so it holds across Lambda instances. One private bucket with a 30-day expiry (infra):
 * <ul>
 *   <li>{@code holodeck/sessions/<day>/<id>.json}: a session and its trace;</li>
 *   <li>{@code holodeck/slots/<day>/<nn>}: one object per session started that day, created only if absent, so at most
 *       {@code cap} exist whatever the number of instances;</li>
 *   <li>{@code holodeck/caphits/<day>/<instance>.json}: refused starts, counted per instance and written at most once
 *       a minute (so a flood of refusals can't turn into a flood of writes).</li>
 * </ul>
 * Traces are re-read only when their ETag changes. Cost (sa-east-1, 2026-12): ≈ 9 requests per turn, one LIST per
 * control-room refresh: cents a month.
 */
public final class S3SessionStore implements SessionStore {

    private static final String PREFIX = "holodeck/";
    private static final long CAP_FLUSH_MS = 60_000;

    private final S3Client s3;
    private final String bucket;
    private final ObjectMapper mapper;
    private final Map<String, Versioned> cache = new ConcurrentHashMap<>();
    private final Map<String, AtomicInteger> capHits = new ConcurrentHashMap<>();
    private final AtomicLong capFlushedAt = new AtomicLong();
    // NativePRNG mixes fresh /dev/urandom bytes into every call, so instances restored from one SnapStart snapshot
    // still pick different ids.
    private final SecureRandom random = new SecureRandom();
    private volatile String instance;

    public S3SessionStore(S3Client s3, String bucket, ObjectMapper mapper) {
        this.s3 = s3;
        this.bucket = bucket;
        this.mapper = mapper;
    }

    static String sessionKey(String day, String id) { return PREFIX + "sessions/" + day + "/" + id + ".json"; }

    @Override
    public Optional<Versioned> load(String day, String id) {
        try {
            ResponseBytes<GetObjectResponse> got = s3.getObjectAsBytes(r -> r.bucket(bucket).key(sessionKey(day, id)));
            return Optional.of(new Versioned(mapper.readValue(got.asByteArray(), HolodeckSession.class), got.response().eTag()));
        } catch (NoSuchKeyException e) {
            return Optional.empty();
        }
    }

    @Override
    public boolean create(HolodeckSession session) {
        return conditional(() -> s3.putObject(r -> r.bucket(bucket).key(sessionKey(session.day(), session.id()))
                .contentType("application/json").ifNoneMatch("*"), RequestBody.fromBytes(mapper.writeValueAsBytes(session))));
    }

    @Override
    public String replace(HolodeckSession session, String version) {
        try {
            return s3.putObject(r -> r.bucket(bucket).key(sessionKey(session.day(), session.id())).contentType("application/json")
                    .ifMatch(version), RequestBody.fromBytes(mapper.writeValueAsBytes(session))).eTag();
        } catch (S3Exception e) {
            if (e.statusCode() == 412 || e.statusCode() == 409) return null;
            throw e;
        }
    }

    @Override
    public boolean claimSlot(String day, String sessionId, int cap) {
        String prefix = PREFIX + "slots/" + day + "/";
        int taken = s3.listObjectsV2(r -> r.bucket(bucket).prefix(prefix).maxKeys(cap + 1)).keyCount();
        for (int slot = taken + 1; slot <= cap; slot++) {
            String key = prefix + "%03d".formatted(slot);
            if (conditional(() -> s3.putObject(r -> r.bucket(bucket).key(key).ifNoneMatch("*"), RequestBody.fromString(sessionId)))) return true;
        }
        return false;
    }

    @Override
    public void capHit(String day) {
        int n = capHits.computeIfAbsent(day, d -> new AtomicInteger()).incrementAndGet();
        long now = System.currentTimeMillis();
        long last = capFlushedAt.get();
        if (now - last < CAP_FLUSH_MS || !capFlushedAt.compareAndSet(last, now)) return;
        String key = PREFIX + "caphits/" + day + "/" + instance() + ".json";
        s3.putObject(r -> r.bucket(bucket).key(key).contentType("application/json"),
                RequestBody.fromBytes(mapper.writeValueAsBytes(Map.of("count", n))));
    }

    private String instance() {
        if (instance == null) {
            byte[] b = new byte[8];
            random.nextBytes(b);
            instance = HexFormat.of().formatHex(b);
        }
        return instance;
    }

    @Override
    public Map<String, Integer> capHits(List<String> days) {
        Map<String, Integer> out = new LinkedHashMap<>();
        for (String day : days) {
            int sum = 0;
            for (S3Object o : s3.listObjectsV2(r -> r.bucket(bucket).prefix(PREFIX + "caphits/" + day + "/")).contents()) {
                sum += mapper.readTree(s3.getObjectAsBytes(r -> r.bucket(bucket).key(o.key())).asByteArray()).path("count").asInt(0);
            }
            out.put(day, sum);
        }
        return out;
    }

    @Override
    public List<HolodeckSession> recent(List<String> days) {
        if (days.isEmpty()) return List.of();
        String oldest = days.stream().min(Comparator.naturalOrder()).orElseThrow();
        List<HolodeckSession> out = new ArrayList<>();
        // One listing from the oldest day on: keys sort by day, then id.
        for (S3Object o : s3.listObjectsV2Paginator(r -> r.bucket(bucket).prefix(PREFIX + "sessions/")
                .startAfter(PREFIX + "sessions/" + oldest)).contents()) {
            String day = o.key().substring((PREFIX + "sessions/").length(), (PREFIX + "sessions/").length() + 10);
            if (!days.contains(day)) continue;
            Versioned v = cache.get(o.key());
            if (v == null || !v.version().equals(o.eTag())) {
                ResponseBytes<GetObjectResponse> got = s3.getObjectAsBytes(r -> r.bucket(bucket).key(o.key()));
                v = new Versioned(mapper.readValue(got.asByteArray(), HolodeckSession.class), got.response().eTag());
                cache.put(o.key(), v);
            }
            out.add(v.session());
        }
        cache.keySet().removeIf(k -> days.stream().noneMatch(d -> k.startsWith(PREFIX + "sessions/" + d + "/")));
        out.sort(Comparator.comparingLong(HolodeckSession::createdAt).reversed());
        return out;
    }

    /** True if the write happened; false if its condition failed (412) or raced another conditional write (409). */
    private static boolean conditional(Runnable write) {
        try {
            write.run();
            return true;
        } catch (S3Exception e) {
            if (e.statusCode() == 412 || e.statusCode() == 409) return false;
            throw e;
        }
    }
}
