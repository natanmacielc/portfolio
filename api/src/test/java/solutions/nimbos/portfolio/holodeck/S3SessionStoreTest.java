package solutions.nimbos.portfolio.holodeck;

import static org.assertj.core.api.Assertions.assertThat;
import static solutions.nimbos.portfolio.holodeck.Scripted.JSON;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.core.checksums.RequestChecksumCalculation;
import software.amazon.awssdk.core.checksums.ResponseChecksumValidation;
import software.amazon.awssdk.http.urlconnection.UrlConnectionHttpClient;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;

/**
 * The S3 store against a small in-process S3 (GET, conditional PUT, ListObjectsV2), so the conditional writes the
 * caps rely on are checked as the SDK actually sends them, with no AWS account.
 */
class S3SessionStoreTest {

    /** Objects by key; ETags are a counter. Honours If-None-Match: * and If-Match like S3. */
    static final class FakeS3 {
        final TreeMap<String, byte[]> objects = new TreeMap<>();
        final Map<String, String> etags = new HashMap<>();
        final AtomicInteger puts = new AtomicInteger(), lists = new AtomicInteger(), gets = new AtomicInteger();
        private int version;

        synchronized void handle(HttpExchange ex) throws IOException {
            String path = URLDecoder.decode(ex.getRequestURI().getRawPath(), StandardCharsets.UTF_8);
            String key = path.replaceFirst("^/traces/?", "");
            switch (ex.getRequestMethod()) {
                case "PUT" -> {
                    puts.incrementAndGet();
                    byte[] body = ex.getRequestBody().readAllBytes();
                    String sha = ex.getRequestHeaders().getFirst("x-amz-content-sha256");
                    if (sha != null && sha.startsWith("STREAMING")) body = unchunk(body);
                    String ifNone = ex.getRequestHeaders().getFirst("If-None-Match");
                    String ifMatch = ex.getRequestHeaders().getFirst("If-Match");
                    if (("*".equals(ifNone) && objects.containsKey(key)) || (ifMatch != null && !ifMatch.equals(etags.get(key)))) {
                        send(ex, 412, "<Error><Code>PreconditionFailed</Code><Message>At least one of the preconditions failed</Message></Error>", null);
                        return;
                    }
                    objects.put(key, body);
                    String etag = "\"v" + (++version) + "\"";
                    etags.put(key, etag);
                    send(ex, 200, "", etag);
                }
                case "GET" -> {
                    if (key.isEmpty()) { lists.incrementAndGet(); list(ex); return; }
                    gets.incrementAndGet();
                    byte[] body = objects.get(key);
                    if (body == null) {
                        send(ex, 404, "<Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message></Error>", null);
                        return;
                    }
                    ex.getResponseHeaders().add("ETag", etags.get(key));
                    ex.sendResponseHeaders(200, body.length);
                    ex.getResponseBody().write(body);
                    ex.close();
                }
                default -> send(ex, 405, "", null);
            }
        }

        /** SigV4 over plain HTTP sends the body as aws-chunked: {@code <hex size>;chunk-signature=…\r\n<data>\r\n}, ending with size 0. */
        static byte[] unchunk(byte[] in) {
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            int i = 0;
            while (i < in.length) {
                int eol = i;
                while (in[eol] != '\r') eol++;
                String header = new String(in, i, eol - i, StandardCharsets.US_ASCII);
                int size = Integer.parseInt(header.split(";")[0], 16);
                if (size == 0) break;
                out.write(in, eol + 2, size);
                i = eol + 2 + size + 2;
            }
            return out.toByteArray();
        }

        private void list(HttpExchange ex) throws IOException {
            Map<String, String> q = new HashMap<>();
            String raw = ex.getRequestURI().getRawQuery();
            if (raw != null) for (String p : raw.split("&")) {
                String[] kv = p.split("=", 2);
                q.put(kv[0], kv.length > 1 ? URLDecoder.decode(kv[1], StandardCharsets.UTF_8) : "");
            }
            String prefix = q.getOrDefault("prefix", ""), after = q.get("start-after");
            int max = Integer.parseInt(q.getOrDefault("max-keys", "1000"));
            StringBuilder xml = new StringBuilder("<?xml version=\"1.0\" encoding=\"UTF-8\"?><ListBucketResult><Name>traces</Name>");
            int n = 0;
            for (var e : objects.entrySet()) {
                if (!e.getKey().startsWith(prefix) || (after != null && e.getKey().compareTo(after) <= 0) || n >= max) continue;
                n++;
                xml.append("<Contents><Key>").append(e.getKey()).append("</Key><ETag>").append(etags.get(e.getKey()).replace("\"", "&quot;"))
                        .append("</ETag><Size>").append(e.getValue().length).append("</Size></Contents>");
            }
            xml.append("<KeyCount>").append(n).append("</KeyCount><IsTruncated>false</IsTruncated></ListBucketResult>");
            send(ex, 200, xml.toString(), null);
        }

        private static void send(HttpExchange ex, int status, String body, String etag) throws IOException {
            byte[] b = body.getBytes(StandardCharsets.UTF_8);
            if (etag != null) ex.getResponseHeaders().add("ETag", etag);
            ex.getResponseHeaders().add("Content-Type", "application/xml");
            ex.sendResponseHeaders(status, b.length == 0 ? -1 : b.length);
            if (b.length > 0) ex.getResponseBody().write(b);
            ex.close();
        }
    }

    final FakeS3 fake = new FakeS3();
    HttpServer server;
    S3SessionStore store;

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", fake::handle);
        server.start();
        S3Client s3 = S3Client.builder().endpointOverride(URI.create("http://127.0.0.1:" + server.getAddress().getPort()))
                .forcePathStyle(true).region(Region.SA_EAST_1)
                .credentialsProvider(StaticCredentialsProvider.create(AwsBasicCredentials.create("test", "test")))
                .httpClient(UrlConnectionHttpClient.create())
                .requestChecksumCalculation(RequestChecksumCalculation.WHEN_REQUIRED)
                .responseChecksumValidation(ResponseChecksumValidation.WHEN_REQUIRED)
                .build();
        store = new S3SessionStore(s3, "traces", JSON);
    }

    @AfterEach
    void stop() { server.stop(0); }

    @Test
    void createsOnceAndReplacesOnlyTheVersionItRead() {
        HolodeckSession s = HolodeckSession.start("AbCdEfGhIjKlMnOpQrStUv", "2026-12-14", 1_000, 2_000);
        assertThat(store.create(s)).isTrue();
        assertThat(store.create(s)).as("a second create of the same id").isFalse();
        SessionStore.Versioned read = store.load("2026-12-14", s.id()).orElseThrow();
        assertThat(read.session()).isEqualTo(s);
        String v2 = store.replace(s.phase(HolodeckSession.BUILDING, 1_500), read.version());
        assertThat(v2).isNotNull().isNotEqualTo(read.version());
        // A second request that read the same version loses: it can't start a parallel paid call.
        assertThat(store.replace(s.phase(HolodeckSession.BUILDING, 1_600), read.version())).isNull();
        assertThat(store.load("2026-12-14", s.id()).orElseThrow().session().updatedAt()).isEqualTo(1_500);
        assertThat(store.load("2026-12-14", "AAAAAAAAAAAAAAAAAAAAAA")).isEmpty();
        assertThat(fake.objects).containsKey("holodeck/sessions/2026-12-14/AbCdEfGhIjKlMnOpQrStUv.json");
    }

    @Test
    void theDailySlotsHoldAcrossInstances() {
        S3SessionStore other = store; // a second instance would share only the bucket, which is what the slots use
        assertThat(store.claimSlot("2026-12-14", "a", 2)).isTrue();
        assertThat(other.claimSlot("2026-12-14", "b", 2)).isTrue();
        assertThat(store.claimSlot("2026-12-14", "c", 2)).isFalse();
        assertThat(store.claimSlot("2026-12-15", "d", 2)).isTrue();
        // Another instance took the slot this one counted on (between its listing and its write): it moves to the next.
        fake.objects.put("holodeck/slots/2026-12-16/002", "x".getBytes());
        fake.etags.put("holodeck/slots/2026-12-16/002", "\"x\"");
        assertThat(store.claimSlot("2026-12-16", "e", 3)).isTrue();
        assertThat(fake.objects.subMap("holodeck/slots/2026-12-16/", "holodeck/slots/2026-12-16/~")).containsOnlyKeys(
                "holodeck/slots/2026-12-16/002", "holodeck/slots/2026-12-16/003");
        assertThat(new String(fake.objects.get("holodeck/slots/2026-12-16/003"), StandardCharsets.UTF_8)).isEqualTo("e");
    }

    @Test
    void recentReadsEachTraceAgainOnlyWhenItChanged() {
        for (String day : List.of("2026-12-07", "2026-12-13", "2026-12-14")) {
            store.create(HolodeckSession.start(("A" + day.replace("-", "")).repeat(3).substring(0, 22), day, day.hashCode(), Long.MAX_VALUE));
        }
        List<String> week = List.of("2026-12-14", "2026-12-13", "2026-12-12", "2026-12-11", "2026-12-10", "2026-12-09", "2026-12-08");
        assertThat(store.recent(week)).extracting(HolodeckSession::day).containsExactlyInAnyOrder("2026-12-13", "2026-12-14");
        int gets = fake.gets.get();
        assertThat(store.recent(week)).hasSize(2);
        assertThat(fake.gets.get()).as("unchanged traces come from the cache").isEqualTo(gets);
        assertThat(fake.lists.get()).isEqualTo(2);
    }

    @Test
    void capHitsAreWrittenAtMostOnceAMinutePerInstance() {
        for (int i = 0; i < 50; i++) store.capHit("2026-12-14");
        assertThat(fake.puts.get()).isEqualTo(1);
        assertThat(store.capHits(List.of("2026-12-14", "2026-12-13"))).containsEntry("2026-12-14", 1).containsEntry("2026-12-13", 0);
    }
}
