package solutions.nimbos.portfolio;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import solutions.nimbos.portfolio.hire.Mailer;

// A high global write ceiling: these tests send many briefs; GlobalLimitTest covers the ceiling itself.
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "app.limits.writes-per-hour=1000")
class ApiIntegrationTest {

    static final AtomicInteger SENT = new AtomicInteger();
    static final AtomicBoolean FAIL_NEXT = new AtomicBoolean();

    /** Behaves like Resend's Idempotency-Key: same key + same message delivers once, same key + other message is refused. */
    @TestConfiguration
    static class Mail {
        @Bean @Primary Mailer resendLikeMailer() {
            Map<String, String> seen = new ConcurrentHashMap<>();
            return (subject, text, replyTo, key) -> {
                if (FAIL_NEXT.getAndSet(false)) throw new IllegalStateException("provider down");
                String message = subject + "\u0000" + text + "\u0000" + replyTo;
                String previous = seen.putIfAbsent(key, message);
                if (previous == null) SENT.incrementAndGet();
                else if (!previous.equals(message)) throw new Mailer.KeyReused();
            };
        }
    }

    @LocalServerPort int port;
    @Autowired tools.jackson.databind.ObjectMapper mapper;
    final HttpClient http = HttpClient.newHttpClient();

    HttpResponse<String> post(String path, String body, String... headers) throws Exception {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
                .header("content-type", "application/json").header("X-Viewer-Address", "203.0.113." + path.length())
                .POST(HttpRequest.BodyPublishers.ofString(body));
        // setHeader, not header: a test's own viewer address must replace the default, or every test shares one bucket.
        for (int i = 0; i < headers.length; i += 2) b.setHeader(headers[i], headers[i + 1]);
        return http.send(b.build(), HttpResponse.BodyHandlers.ofString());
    }

    HttpResponse<String> get(String path) throws Exception {
        return http.send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)).build(), HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void hireIsIdempotentPerKey() throws Exception {
        String body = """
                {"name":"Ada","contact":"ada@example.com","brief":"Migrate a settlement batch to Kafka."}""";
        int before = SENT.get();
        var first = post("/api/hire", body, "Idempotency-Key", "test-key-1", "X-Viewer-Address", "198.51.100.1");
        var replay = post("/api/hire", body, "Idempotency-Key", "test-key-1", "X-Viewer-Address", "198.51.100.1");
        var reused = post("/api/hire", body.replace("Ada", "Eve"), "Idempotency-Key", "test-key-1", "X-Viewer-Address", "198.51.100.1");

        assertThat(first.statusCode()).isEqualTo(202);
        assertThat(replay.statusCode()).isEqualTo(202);
        assertThat(mapper.readTree(replay.body()).path("id").asString()).isEqualTo(mapper.readTree(first.body()).path("id").asString());
        assertThat(reused.statusCode()).isEqualTo(422);
        assertThat(reused.headers().firstValue("content-type")).hasValueSatisfying(ct -> assertThat(ct).contains("problem+json"));
        assertThat(SENT.get() - before).isEqualTo(1);
    }

    @Test
    void failedDeliveryCanBeRetriedWithTheSameKey() throws Exception {
        String body = """
                {"name":"Grace","contact":"grace@example.com","brief":"Harden our payment retries end to end."}""";
        FAIL_NEXT.set(true);
        var failed = post("/api/hire", body, "Idempotency-Key", "test-key-retry", "X-Viewer-Address", "198.51.100.5");
        var retry = post("/api/hire", body, "Idempotency-Key", "test-key-retry", "X-Viewer-Address", "198.51.100.5");
        assertThat(failed.statusCode()).isEqualTo(503);
        assertThat(retry.statusCode()).isEqualTo(202);
    }

    static final String CALLBACK = "https://claude.ai/api/mcp/auth_callback";

    @Test
    void oauthRegistrationHasItsOwnLimit() throws Exception {
        HttpResponse<String> last = null;
        for (int i = 0; i < 11; i++) {
            last = post("/oauth/register", "{\"redirect_uris\":[\"" + CALLBACK + "\"]}", "X-Viewer-Address", "198.51.100.7");
        }
        assertThat(last.statusCode()).isEqualTo(429);
        assertThat(last.headers().firstValue("RateLimit-Policy")).hasValue("\"register\";q=10;w=3600");
        assertThat(last.headers().firstValue("Content-Type")).hasValue("application/problem+json");
        assertThat(last.body()).contains("\"code\":\"rate_limited\"", "\"status\":429", "\"retryAfter\":");
    }

    @Test
    void honeypotIsAcceptedButNotSent() throws Exception {
        int before = SENT.get();
        var res = post("/api/hire", """
                {"name":"Bot","contact":"b@x.io","brief":"Buy cheap backlinks now!!","website":"http://spam"}""", "X-Viewer-Address", "198.51.100.2");
        assertThat(res.statusCode()).isEqualTo(202);
        assertThat(SENT.get()).isEqualTo(before);
    }

    @Test
    void validationErrorsListEveryField() throws Exception {
        var res = post("/api/hire", "{\"name\":\"\"}", "X-Viewer-Address", "198.51.100.3");
        assertThat(res.statusCode()).isEqualTo(400);
        var fields = new ArrayList<String>();
        mapper.readTree(res.body()).path("errors").forEach(e -> fields.add(e.path("field").asString()));
        assertThat(fields).contains("name", "contact", "brief");
    }

    @Test
    void writesAreRateLimitedWithIetfHeaders() throws Exception {
        List<Integer> codes = new ArrayList<>();
        HttpResponse<String> last = null;
        for (int i = 0; i < 6; i++) {
            last = post("/api/subscribe", "{\"email\":\"r" + i + "@example.com\"}", "X-Viewer-Address", "198.51.100.4");
            codes.add(last.statusCode());
        }
        assertThat(codes).containsExactly(202, 202, 202, 202, 202, 429);
        assertThat(last.headers().firstValue("RateLimit-Policy")).hasValue("\"write\";q=5;w=3600");
        assertThat(last.headers().firstValue("Retry-After")).isPresent();
    }

    @Test
    void statelessMcpListsFourAnnotatedToolsAndCallsThemWithoutASession() throws Exception {
        String accept = "application/json, text/event-stream";
        var init = post("/api/mcp", """
                {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},
                 "clientInfo":{"name":"test-agent","version":"1"}}}""", "accept", accept);
        assertThat(init.statusCode()).isEqualTo(200);
        assertThat(init.headers().firstValue("mcp-session-id")).isEmpty();

        var list = post("/api/mcp", "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\"}", "accept", accept);
        var tools = mapper.readTree(json(list.body())).path("result").path("tools");
        List<String> names = new ArrayList<>();
        tools.forEach(t -> names.add(t.path("name").asString()));
        assertThat(names).containsExactlyInAnyOrder("get_resume", "get_services", "check_availability", "book_intro");
        tools.forEach(t -> {
            boolean write = t.path("name").asString().equals("book_intro");
            assertThat(t.path("annotations").path("readOnlyHint").asBoolean()).isEqualTo(!write);
            assertThat(t.path("annotations").path("destructiveHint").asBoolean()).isFalse();
        });

        var call = post("/api/mcp", """
                {"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"check_availability","arguments":{}}}""", "accept", accept);
        var result = mapper.readTree(json(call.body())).path("result");
        assertThat(result.path("isError").asBoolean(false)).isFalse();
        assertThat(result.path("content").get(0).path("text").asString()).contains("\"status\"");
    }

    @Test
    void resumeAndOpenApiAreServed() throws Exception {
        assertThat(get("/api/resume.json").body()).contains("Natan");
        assertThat(get("/api/health").body()).contains("\"status\":\"ok\"");
        assertThat(mapper.readTree(get("/openapi.json").body()).path("openapi").asString()).startsWith("3.1");
    }

    @Test
    void oauthClientIdsAreSelfContainedAndSigned() throws Exception {
        var reg = post("/oauth/register", "{\"redirect_uris\":[\"" + CALLBACK + "\"]}", "X-Viewer-Address", "198.51.100.8");
        assertThat(reg.statusCode()).isEqualTo(201);
        String id = mapper.readTree(reg.body()).path("client_id").asString();
        String q = "/oauth/authorize?state=s1&client_id=" + id + "&redirect_uri=";

        var ok = get(q + CALLBACK);
        assertThat(ok.statusCode()).isEqualTo(302);
        assertThat(ok.headers().firstValue("location")).hasValueSatisfying(l -> assertThat(l).startsWith(CALLBACK + "?code=").endsWith("&state=s1"));
        assertThat(get(q + "https://evil.example/cb").statusCode()).isEqualTo(400);

        // A forged id listing the attacker's URI fails the signature check.
        String[] parts = id.split("\\.");
        String forged = "public." + java.util.Base64.getUrlEncoder().withoutPadding().encodeToString("[\"https://evil.example/cb\"]".getBytes()) + "." + parts[2];
        assertThat(get("/oauth/authorize?client_id=" + forged + "&redirect_uri=https://evil.example/cb").statusCode()).isEqualTo(400);
        assertThat(get("/oauth/authorize?client_id=nope&redirect_uri=https://evil.example/cb").statusCode()).isEqualTo(400);
    }

    @Test
    void oauthOnlyRedirectsToKnownMcpClientsAndLoopback() throws Exception {
        // Open registration plus auto-approval would otherwise make /oauth/authorize a redirect to any site.
        for (String uri : List.of("https://evil.example/cb", "https://claude.ai.evil.example/cb", "http://claude.ai/cb",
                "https://user@claude.ai/cb", "javascript:alert(1)")) {
            var res = post("/oauth/register", "{\"redirect_uris\":[\"" + uri + "\"]}", "X-Viewer-Address", "198.51.100.9");
            assertThat(res.statusCode()).as(uri).isEqualTo(400);
        }
        for (String uri : List.of("http://127.0.0.1:33418/callback", "http://localhost:6274/oauth/callback", "https://chatgpt.com/connector_platform_oauth_redirect")) {
            var res = post("/oauth/register", "{\"redirect_uris\":[\"" + uri + "\"]}", "X-Viewer-Address", "198.51.100.10");
            assertThat(res.statusCode()).as(uri).isEqualTo(201);
        }
    }

    static String bookIntro(int n) {
        return """
                {"jsonrpc":"2.0","id":%d,"method":"tools/call","params":{"name":"book_intro",
                 "arguments":{"name":"Ada","contact":"ada@example.com","brief":"Brief number %d about a payments migration."}}}""".formatted(n, n);
    }

    @Test
    void bookIntroCountsAsAWriteNotAsAnMcpRead() throws Exception {
        String accept = "application/json, text/event-stream";
        List<Integer> codes = new ArrayList<>();
        HttpResponse<String> last = null;
        for (int i = 0; i < 6; i++) {
            last = post("/api/mcp", bookIntro(i), "accept", accept, "X-Viewer-Address", "198.51.100.20");
            codes.add(last.statusCode());
        }
        assertThat(codes).containsExactly(200, 200, 200, 200, 200, 429);
        assertThat(last.headers().firstValue("RateLimit-Policy")).hasValue("\"write\";q=5;w=3600");
        // Reads from the same client are untouched by the write budget.
        var read = post("/api/mcp", "{\"jsonrpc\":\"2.0\",\"id\":9,\"method\":\"tools/list\"}", "accept", accept, "X-Viewer-Address", "198.51.100.20");
        assertThat(read.statusCode()).isEqualTo(200);
        assertThat(read.headers().firstValue("RateLimit-Policy")).hasValue("\"mcp\";q=120;w=60");
    }

    @Test
    void oversizedMcpBodiesAreRefusedUnread() throws Exception {
        String huge = "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\",\"pad\":\"" + "x".repeat(70_000) + "\"}";
        var res = post("/api/mcp", huge, "accept", "application/json, text/event-stream", "X-Viewer-Address", "198.51.100.21");
        assertThat(res.statusCode()).isEqualTo(413);
        assertThat(res.body()).contains("\"code\":\"payload_too_large\"");
    }

    @Test
    void anIpv6SubscriberCannotDodgeLimitsByRotatingAddressesInItsSlash64() throws Exception {
        List<Integer> codes = new ArrayList<>();
        for (int i = 0; i < 6; i++) {
            codes.add(post("/api/subscribe", "{\"email\":\"v6-" + i + "@example.com\"}", "X-Viewer-Address", "2001:db8:1:2::" + Integer.toHexString(i + 1)).statusCode());
        }
        assertThat(codes).containsExactly(202, 202, 202, 202, 202, 429);
        // Another /64 is another client.
        assertThat(post("/api/subscribe", "{\"email\":\"v6-other@example.com\"}", "X-Viewer-Address", "2001:db8:1:3::1").statusCode()).isEqualTo(202);
    }

    @Test
    void writeEndpointsOnlyAnswerTheSiteOrigin() throws Exception {
        String brief = """
                {"name":"Cors","contact":"c@example.com","brief":"Checking which origins may post a brief."}""";
        var foreign = post("/api/hire", brief, "Origin", "https://evil.example", "X-Viewer-Address", "198.51.100.30");
        assertThat(foreign.statusCode()).isEqualTo(403);
        var own = post("/api/hire", brief, "Origin", "https://natancavalcanti.dev", "X-Viewer-Address", "198.51.100.31");
        assertThat(own.statusCode()).isEqualTo(202);
        assertThat(own.headers().firstValue("Access-Control-Allow-Origin")).hasValue("https://natancavalcanti.dev");
        // Public reads stay open to every origin.
        var read = http.send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/resume.json"))
                .header("Origin", "https://evil.example").build(), HttpResponse.BodyHandlers.ofString());
        assertThat(read.statusCode()).isEqualTo(200);
        assertThat(read.headers().firstValue("Access-Control-Allow-Origin")).hasValue("https://evil.example"); // echoed, never with credentials
    }

    @Test
    void encodedOrParameterisedPathsGetTheSamePolicyAsThePathSpringRoutes() throws Exception {
        // Spring routes /api/%68ire and /api/hire;x=1 to /api/hire, so the rate limit must see them as /api/hire too.
        for (String path : List.of("/api/%68ire", "/api/hire;x=1")) {
            var res = post(path, """
                    {"name":"Enc","contact":"e@example.com","brief":"Checking how encoded paths are limited."}""",
                    "X-Viewer-Address", "198.51.100." + (40 + path.length()));
            assertThat(res.headers().firstValue("RateLimit-Policy")).as(path).hasValue("\"write\";q=5;w=3600");
        }
    }

    static final String MCP_ACCEPT = "application/json, text/event-stream";

    @Test
    void malformedMcpRequestsGetAJsonRpcErrorNotAStackTrace() throws Exception {
        for (String body : List.of("{\"jsonrpc\":\"2.0\",", "[{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}]")) {
            var res = post("/api/mcp", body, "accept", MCP_ACCEPT, "X-Viewer-Address", "198.51.100.40");
            assertThat(res.statusCode()).isEqualTo(400);
            assertThat(res.body()).doesNotContain("stackTrace").doesNotContain("java.").doesNotContain("springframework");
            var err = mapper.readTree(res.body());
            assertThat(err.path("jsonrpc").asString()).isEqualTo("2.0");
            assertThat(err.path("error").path("code").asInt()).isEqualTo(-32600);
        }
        var noAccept = post("/api/mcp", "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}", "X-Viewer-Address", "198.51.100.40");
        assertThat(noAccept.statusCode()).isEqualTo(400);
        assertThat(noAccept.body()).contains("text/event-stream");
    }

    @Test
    void evaluateFitRequiresADescription() throws Exception {
        var res = post("/api/mcp", """
                {"jsonrpc":"2.0","id":1,"method":"prompts/get","params":{"name":"evaluate-fit","arguments":{}}}""",
                "accept", MCP_ACCEPT, "X-Viewer-Address", "198.51.100.41");
        var root = mapper.readTree(json(res.body()));
        assertThat(root.path("error").path("message").asString()).contains("description");
        assertThat(json(res.body())).doesNotContain("--- Role / project ---");
    }

    @Test
    void bookIntroRefusesOversizedArgumentsInsteadOfTruncatingThem() throws Exception {
        int before = SENT.get();
        var res = post("/api/mcp", """
                {"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"book_intro",
                 "arguments":{"name":"%s","contact":"ada@example.com","brief":"A brief that is long enough."}}}""".formatted("N".repeat(121)),
                "accept", MCP_ACCEPT, "X-Viewer-Address", "198.51.100.42");
        String body = json(res.body());
        assertThat(body).contains("name").doesNotContain("\\\"status\\\":\\\"received\\\"");
        var root = mapper.readTree(body);
        assertThat(root.has("error") || root.path("result").path("isError").asBoolean()).isTrue();
        assertThat(SENT.get()).isEqualTo(before);
    }

    @Test
    void bookIntroCannotBeCalledFromABrowserOnAnotherSite() throws Exception {
        int before = SENT.get();
        var foreign = post("/api/mcp", bookIntro(90), "accept", MCP_ACCEPT, "Origin", "https://evil.example", "X-Viewer-Address", "198.51.100.43");
        assertThat(foreign.statusCode()).isEqualTo(403);
        assertThat(foreign.body()).contains("forbidden_origin");
        assertThat(SENT.get()).isEqualTo(before);
        // Reads stay open to every origin.
        var read = post("/api/mcp", "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\"}", "accept", MCP_ACCEPT,
                "Origin", "https://evil.example", "X-Viewer-Address", "198.51.100.43");
        assertThat(read.statusCode()).isEqualTo(200);
    }

    @Test
    void bookIntroInAnotherCharsetIsRefusedBeforeTheTransportCanReadIt() throws Exception {
        // The transport decodes with the declared charset; the filter reads raw bytes. EBCDIC used to look like
        // "not JSON" to the filter (so no Origin check, no write budget) and like book_intro to the transport.
        int before = SENT.get();
        var res = http.send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/mcp"))
                .header("content-type", "application/json; charset=IBM037").header("accept", MCP_ACCEPT)
                .header("Origin", "https://evil.example").header("X-Viewer-Address", "198.51.100.45")
                .POST(HttpRequest.BodyPublishers.ofByteArray(bookIntro(91).getBytes(java.nio.charset.Charset.forName("IBM037"))))
                .build(), HttpResponse.BodyHandlers.ofString());
        assertThat(res.statusCode()).isEqualTo(415);
        assertThat(mapper.readTree(res.body()).path("error").path("message").asString()).contains("application/json");
        var plain = post("/api/mcp", bookIntro(92), "accept", MCP_ACCEPT, "content-type", "text/plain", "X-Viewer-Address", "198.51.100.45");
        assertThat(plain.statusCode()).isEqualTo(415);
        var utf8 = post("/api/mcp", "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}", "accept", MCP_ACCEPT,
                "content-type", "application/json; charset=utf-8", "X-Viewer-Address", "198.51.100.45");
        assertThat(utf8.statusCode()).isEqualTo(200);
        assertThat(SENT.get()).isEqualTo(before);
    }

    @Test
    void anMcpBodyTheFilterCannotParseIsRefusedNotPassedOn() throws Exception {
        int before = SENT.get();
        var commented = post("/api/mcp", "/* lenient parsers skip this */" + bookIntro(93), "accept", MCP_ACCEPT,
                "Origin", "https://evil.example", "X-Viewer-Address", "198.51.100.46");
        assertThat(commented.statusCode()).isEqualTo(400);
        assertThat(mapper.readTree(commented.body()).path("error").path("code").asInt()).isEqualTo(-32600);
        // JSON escapes are decoded before the check, so the tool name can't be disguised either.
        var escaped = post("/api/mcp", bookIntro(94).replace("book_intro", "book\\u005fintro"), "accept", MCP_ACCEPT,
                "Origin", "https://evil.example", "X-Viewer-Address", "198.51.100.46");
        assertThat(escaped.statusCode()).isEqualTo(403);
        assertThat(escaped.body()).contains("forbidden_origin");
        assertThat(SENT.get()).isEqualTo(before);
    }

    @Test
    void resumeLangIsAnEnumAndTheServedResumeHasNoSchemaPath() throws Exception {
        var bad = post("/api/mcp", """
                {"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_resume","arguments":{"lang":"fr"}}}""",
                "accept", MCP_ACCEPT, "X-Viewer-Address", "198.51.100.44");
        var root = mapper.readTree(json(bad.body()));
        assertThat(root.has("error") || root.path("result").path("isError").asBoolean()).isTrue();
        var pt = post("/api/mcp", """
                {"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_resume","arguments":{"lang":"pt"}}}""",
                "accept", MCP_ACCEPT, "X-Viewer-Address", "198.51.100.44");
        String text = mapper.readTree(json(pt.body())).path("result").path("content").get(0).path("text").asString();
        assertThat(mapper.readTree(text).path("lang").asString()).isEqualTo("pt");
        assertThat(text).doesNotContain("$schema");
    }

    @Test
    void springErrorsCarryACodeLikeEveryOtherProblem() throws Exception {
        var missing = get("/api/nao-existe");
        assertThat(missing.statusCode()).isEqualTo(404);
        assertThat(missing.body()).contains("\"code\":\"not_found\"").doesNotContain("static resource");
        var malformed = post("/api/hire", "{\"name\":", "X-Viewer-Address", "198.51.100.45");
        assertThat(malformed.statusCode()).isEqualTo(400);
        assertThat(malformed.body()).contains("\"code\":\"malformed_request\"");
    }

    @Test
    void retriesWithoutAnIdempotencyKeySendOneEmail() throws Exception {
        String body = """
                {"name":"Grace","contact":"grace@example.com","brief":"No key on this request, sent twice."}""";
        int before = SENT.get();
        var a = post("/api/hire", body, "X-Viewer-Address", "198.51.100.46");
        var b = post("/api/hire", body, "X-Viewer-Address", "198.51.100.47");
        assertThat(a.statusCode()).isEqualTo(202);
        assertThat(mapper.readTree(b.body()).path("id").asString()).isEqualTo(mapper.readTree(a.body()).path("id").asString());
        assertThat(SENT.get() - before).isEqualTo(1);
        var badKey = post("/api/hire", body, "Idempotency-Key", "chave com espaço", "X-Viewer-Address", "198.51.100.48");
        assertThat(badKey.statusCode()).isEqualTo(400);
    }

    @Test
    void controlCharactersCannotForgeLogLinesOrHeaders() {
        assertThat(solutions.nimbos.portfolio.hire.HireServiceAccess.oneLine("claude\nINFO mcp_call tool=x\r")).isEqualTo("claude INFO mcp_call tool=x");
        // Bidi overrides and zero-width characters can't reorder or hide text in a subject line either.
        assertThat(solutions.nimbos.portfolio.hire.HireServiceAccess.oneLine("Ada\u202Egnp.exe\u200B")).isEqualTo("Ada gnp.exe");
    }

    /** Streamable HTTP may answer as SSE ("data: {...}") or plain JSON. */
    static String json(String body) {
        return body.lines().map(l -> l.startsWith("data:") ? l.substring(5).trim() : l.trim())
                .filter(l -> l.startsWith("{")).findFirst().orElse(body);
    }
}
