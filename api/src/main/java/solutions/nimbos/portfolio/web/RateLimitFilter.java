package solutions.nimbos.portfolio.web;

import io.github.bucket4j.Bucket;
import io.github.bucket4j.ConsumptionProbe;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.LocalDate;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.http.InvalidMediaTypeException;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.util.UrlPathHelper;
import solutions.nimbos.portfolio.AppProperties;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Token-bucket rate limiting (Bucket4j) with IETF {@code RateLimit} / {@code RateLimit-Policy} headers
 * (draft-ietf-httpapi-ratelimit-headers). The AWS WAF rate rules (infra/scripts/waf-rules.mjs), when attached, act
 * first; this filter is what remains when they aren't:
 * <ul>
 *   <li>each client gets its own buckets, keyed by a salted, daily-rotated hash of its IPv4 address or IPv6 /64
 *       (one IPv6 host usually owns a whole /64, so keying on the full address would let it rotate freely);</li>
 *   <li>the policies that cost money or send email (writes, Ask Natan, OAuth registration) also have a per-instance
 *       ceiling shared by every client ({@link GlobalLimits}), taken where the action happens, after validation, so
 *       malformed or cross-origin requests can't use it up;</li>
 *   <li>{@code book_intro}, the MCP tool that emails a brief, counts as a write like {@code POST /api/hire};</li>
 *   <li>the client map is bounded: past {@link #MAX_CLIENTS}, new clients share one overflow bucket per policy.</li>
 * </ul>
 * On Lambda each instance keeps its own buckets; reserved concurrency caps how many instances exist, and the
 * invocation alarm in infra/lib/site-stack.ts switches the API off if a flood gets through anyway.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 10)
public class RateLimitFilter extends OncePerRequestFilter {

    public record Policy(String name, long quota, Duration window) {
        String header() { return "\"%s\";q=%d;w=%d".formatted(name, quota, window.toSeconds()); }
    }

    static final Policy DEFAULT = new Policy("default", 120, Duration.ofMinutes(1));
    static final Policy MCP = new Policy("mcp", 120, Duration.ofMinutes(1));
    static final Policy WRITE = new Policy("write", 5, Duration.ofHours(1));
    static final Policy ASK = new Policy("ask", 10, Duration.ofHours(1));
    static final Policy REGISTER = new Policy("register", 10, Duration.ofHours(1));
    /** A Holodeck session is 1 start + up to 8 turns of 2-3 requests: this allows about two an hour per client. */
    static final Policy HOLODECK = new Policy("holodeck", 60, Duration.ofHours(1));
    /** Starting a session writes to S3; a visitor needs one per 8 turns, so 3 an hour is plenty. */
    static final Policy HOLODECK_SESSION = new Policy("holodeck-session", 3, Duration.ofHours(1));

    /** MCP requests are small JSON-RPC messages; anything bigger is refused before it is parsed. */
    static final int MAX_MCP_BODY = 64 * 1024;
    static final int MAX_CLIENTS = 50_000;

    private record Entry(Bucket bucket, AtomicLong lastSeen) {}
    private final Map<String, Entry> buckets = new ConcurrentHashMap<>();
    private final Map<String, Bucket> overflow = new ConcurrentHashMap<>();
    private final AtomicLong lastEviction = new AtomicLong();
    private final String salt = java.util.UUID.randomUUID().toString();
    private final ObjectMapper json;
    private final AppProperties props;

    public RateLimitFilter(ObjectMapper json, AppProperties props) {
        this.json = json;
        this.props = props;
    }

    /**
     * The path as Spring routes it: percent-decoded, without ";params". getRequestURI() is the raw form, so
     * "/api/%68ire" or "/api/hire;x=1" would reach the hire endpoint while looking like some other path here.
     */
    static String routedPath(HttpServletRequest req) {
        return UrlPathHelper.defaultInstance.getPathWithinApplication(req);
    }

    static Policy policyFor(HttpServletRequest req) {
        String path = routedPath(req);
        if ("POST".equals(req.getMethod())) {
            if (path.equals("/api/hire") || path.equals("/api/subscribe")) return WRITE;
            if (path.equals("/api/ask")) return ASK;
            if (path.equals("/oauth/register")) return REGISTER;
            if (path.equals("/api/holodeck/session")) return HOLODECK_SESSION;
            if (path.startsWith("/api/holodeck/")) return HOLODECK;
        }
        if (path.startsWith("/api/mcp")) return MCP;
        return DEFAULT;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest req) {
        return "OPTIONS".equals(req.getMethod()) || routedPath(req).equals("/api/health");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain) throws ServletException, IOException {
        Policy policy = policyFor(req);
        if (policy == MCP && "POST".equals(req.getMethod())) {
            if (!jsonUtf8(req.getContentType())) {
                jsonRpcError(res, HttpStatus.UNSUPPORTED_MEDIA_TYPE, "MCP requests must be JSON in UTF-8: 'Content-Type: application/json'.");
                return;
            }
            byte[] body = req.getInputStream().readNBytes(MAX_MCP_BODY + 1);
            if (body.length > MAX_MCP_BODY) {
                Problems.write(res, json, Problems.of(HttpStatus.CONTENT_TOO_LARGE, "payload_too_large",
                        "MCP requests are limited to %d bytes.".formatted(MAX_MCP_BODY)));
                return;
            }
            req = new CachedBodyRequest(req, body);
            if (!acceptsMcp(req.getHeader("Accept"))) {
                // The transport answers this with an empty 400; say what is missing instead.
                jsonRpcError(res, HttpStatus.BAD_REQUEST, "MCP Streamable HTTP requires the header 'Accept: application/json, text/event-stream'.");
                return;
            }
            // Fail closed: a body this filter can't read is refused here, never passed on unchecked. If the transport
            // could parse something this check can't, a book_intro call would skip the Origin check and the write budget.
            JsonNode message = parse(body);
            if (message == null) {
                jsonRpcError(res, HttpStatus.BAD_REQUEST, "Invalid message format: the body is not valid JSON.");
                return;
            }
            if (sendsEmail(message)) {
                // book_intro emails a real person, like POST /api/hire: browsers may only call it from the site itself.
                if (!OwnOrigins.allowed(req.getHeader("Origin"), props)) {
                    Problems.write(res, json, Problems.of(HttpStatus.FORBIDDEN, "forbidden_origin",
                            "book_intro can't be called from a browser on another site. Use an MCP client, or the form at "
                                    + props.siteUrl() + "/contact."));
                    return;
                }
                policy = WRITE;
            }
        }

        ConsumptionProbe probe = clientBucket(policy, client(req)).tryConsumeAndReturnRemaining(1);
        long reset = Math.max(0, (long) Math.ceil(probe.getNanosToWaitForReset() / 1e9));
        res.setHeader("RateLimit-Policy", policy.header());
        res.setHeader("RateLimit", "\"%s\";r=%d;t=%d".formatted(policy.name(), probe.getRemainingTokens(), reset));
        if (!probe.isConsumed()) {
            reject(res, policy, probe);
            return;
        }
        chain.doFilter(req, res);
    }

    private void reject(HttpServletResponse res, Policy policy, ConsumptionProbe probe) throws IOException {
        long retry = Math.max(1, (long) Math.ceil(probe.getNanosToWaitForRefill() / 1e9));
        res.setHeader("Retry-After", Long.toString(retry));
        ProblemDetail p = Problems.of(HttpStatus.TOO_MANY_REQUESTS, "rate_limited", "Policy '%s' allows %d requests per %d seconds. Retry after %d seconds."
                .formatted(policy.name(), policy.quota(), policy.window().toSeconds(), retry));
        p.setProperty("retryAfter", retry);
        Problems.write(res, json, p);
    }

    /** The same rule the MCP transport applies: the client must accept both JSON and an event stream. */
    static boolean acceptsMcp(String accept) {
        if (accept == null || accept.isBlank()) return false;
        try {
            List<MediaType> types = MediaType.parseMediaTypes(accept);
            return types.contains(MediaType.APPLICATION_JSON) && types.contains(MediaType.TEXT_EVENT_STREAM);
        } catch (InvalidMediaTypeException e) {
            return false;
        }
    }

    /**
     * JSON in UTF-8 (RFC 8259), the one encoding this filter and the MCP transport are sure to read alike: the
     * transport decodes the body with the declared charset, while {@link #parse} reads the raw bytes. With another
     * charset (IBM037, say) a body could mean nothing here and book_intro there.
     */
    static boolean jsonUtf8(String contentType) {
        if (contentType == null || contentType.isBlank()) return false;
        try {
            MediaType type = MediaType.parseMediaType(contentType);
            return MediaType.APPLICATION_JSON.equalsTypeAndSubtype(type)
                    && (type.getCharset() == null || StandardCharsets.UTF_8.equals(type.getCharset()));
        } catch (IllegalArgumentException e) { // InvalidMediaTypeException, or an unknown charset name
            return false;
        }
    }

    private void jsonRpcError(HttpServletResponse res, HttpStatus status, String message) throws IOException {
        res.setStatus(status.value());
        res.setContentType(MediaType.APPLICATION_JSON_VALUE);
        Map<String, Object> error = new LinkedHashMap<>();
        error.put("jsonrpc", "2.0");
        error.put("id", null);
        error.put("error", Map.of("code", -32600, "message", message));
        json.writeValue(res.getOutputStream(), error);
    }

    /** The request as JSON, or null when it isn't JSON at all. */
    private JsonNode parse(byte[] body) {
        try {
            return json.readTree(body);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** True for a JSON-RPC {@code tools/call} of {@code book_intro} (or a batch containing one). */
    static boolean sendsEmail(JsonNode root) {
        if (root.isArray()) {
            for (JsonNode n : root) if (isBookIntro(n)) return true;
            return false;
        }
        return isBookIntro(root);
    }

    private static boolean isBookIntro(JsonNode n) {
        return "tools/call".equals(n.path("method").asString("")) && "book_intro".equals(n.path("params").path("name").asString(""));
    }

    private Bucket clientBucket(Policy policy, String client) {
        String key = policy.name() + ":" + client;
        Entry entry = buckets.get(key);
        if (entry == null) {
            if (buckets.size() >= MAX_CLIENTS) evictIdleAtMostEvery(Duration.ofSeconds(10));
            if (buckets.size() >= MAX_CLIENTS) return overflow.computeIfAbsent(policy.name(), k -> bucket(policy));
            entry = buckets.computeIfAbsent(key, k -> new Entry(bucket(policy), new AtomicLong()));
        }
        entry.lastSeen().set(System.nanoTime());
        return entry.bucket();
    }

    private static Bucket bucket(Policy p) {
        return Bucket.builder().addLimit(limit -> limit.capacity(p.quota()).refillGreedy(p.quota(), p.window())).build();
    }

    /**
     * A CloudFront Function (infra/edge/api-viewer-request.js) writes the viewer's IP into {@code X-Viewer-Address},
     * overwriting whatever the client sent, unlike X-Forwarded-For, where a client can prepend fake values.
     * {@link OriginGuard} guarantees the request came through CloudFront.
     */
    static String clientIp(HttpServletRequest req) {
        String viewer = req.getHeader("X-Viewer-Address");
        return viewer != null && !viewer.isBlank() ? viewer.trim() : req.getRemoteAddr();
    }

    /** IPv4 addresses as they are; IPv6 addresses reduced to their /64, the block one subscriber usually gets. */
    static String clientKey(String ip) {
        if (ip.indexOf(':') < 0) return ip;
        // Only literals reach here (CloudFront's viewer IP), so getByName never does a DNS lookup.
        if (!ip.matches("[0-9A-Fa-f:.]+")) return ip;
        try {
            byte[] a = InetAddress.getByName(ip).getAddress();
            return a.length == 16 ? HexFormat.of().formatHex(a, 0, 8) + "::/64" : InetAddress.getByAddress(a).getHostAddress();
        } catch (UnknownHostException e) {
            return ip;
        }
    }

    private String client(HttpServletRequest req) {
        String key = clientKey(clientIp(req));
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest((salt + LocalDate.now() + key).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest, 0, 12);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private void evictIdleAtMostEvery(Duration interval) {
        long now = System.nanoTime(), last = lastEviction.get();
        if (now - last >= interval.toNanos() && lastEviction.compareAndSet(last, now)) evictIdle();
    }

    /** Drop buckets idle for longer than the longest window. */
    @Scheduled(fixedDelay = 600_000)
    void evictIdle() {
        long cutoff = System.nanoTime() - WRITE.window().toNanos();
        buckets.entrySet().removeIf(e -> e.getValue().lastSeen().get() < cutoff);
    }

    int trackedClients() { return buckets.size(); }
}
