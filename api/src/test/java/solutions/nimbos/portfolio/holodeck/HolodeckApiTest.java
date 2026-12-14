package solutions.nimbos.portfolio.holodeck;

import static org.assertj.core.api.Assertions.assertThat;
import static solutions.nimbos.portfolio.holodeck.Scripted.reply;
import static solutions.nimbos.portfolio.holodeck.Scripted.text;
import static solutions.nimbos.portfolio.holodeck.Scripted.tools;
import static solutions.nimbos.portfolio.holodeck.Scripted.use;
import static solutions.nimbos.portfolio.holodeck.Scripted.verdict;

import com.anthropic.models.messages.StopReason;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** The Holodeck over HTTP with a scripted model: streaming, the stage order, same-origin, and errors before the stream. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "app.holodeck.enabled=true")
@ExtendWith(OutputCaptureExtension.class)
class HolodeckApiTest {

    /** Requests containing "fix me" score 5 on the first look and 8 after the fix; anything else scores 9. */
    @TestConfiguration
    static class FakeModel {
        static final Map<String, AtomicInteger> looks = new ConcurrentHashMap<>();

        @Bean @Primary HolodeckModel scripted() {
            return p -> {
                String body = Scripted.body(p);
                if (p.maxTokens() == 32) return reply(StopReason.END_TURN, 200, 6, text("{\"public_ok\":true}"));
                if (body.contains("image/jpeg")) {
                    String request = body.replaceAll("(?s).*<request>(.*?)</request>.*", "$1");
                    int n = looks.computeIfAbsent(request, r -> new AtomicInteger()).incrementAndGet();
                    return verdict(request.contains("fix me") ? (n == 1 ? 5 : 8) : 9, List.of("a lamp"), List.of());
                }
                if (body.contains("A reviewer looked")) return tools(use("spawn", "{\"asset\":\"lamp\",\"relation\":{\"type\":\"on\",\"target\":\"desk-1\"}}"));
                return tools(use("spawn", "{\"asset\":\"desk\"}"), use("light", "{\"time\":\"dusk\"}"));
            };
        }
    }

    @LocalServerPort int port;
    final HttpClient http = HttpClient.newHttpClient();
    final ObjectMapper json = new ObjectMapper();
    static final String IMAGE = Base64.getEncoder().encodeToString(Scripted.jpeg(512, 512));

    /** Each test is its own visitor: session starts are limited per client (3 an hour). */
    static final java.util.concurrent.atomic.AtomicInteger visitors = new java.util.concurrent.atomic.AtomicInteger(10);
    String visitor = "198.51.100." + visitors.incrementAndGet();

    HttpResponse<String> post(String path, Object body, String origin) throws Exception {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/holodeck/" + path))
                .header("content-type", "application/json").header("accept", "text/event-stream, application/json")
                .header("X-Viewer-Address", visitor);
        if (origin != null) b.header("Origin", origin);
        return http.send(b.POST(HttpRequest.BodyPublishers.ofString(body == null ? "" : json.writeValueAsString(body))).build(),
                HttpResponse.BodyHandlers.ofString());
    }

    HttpResponse<String> post(String path, Object body) throws Exception { return post(path, body, null); }

    /** Each event as "name" → data, in order. */
    List<Map.Entry<String, JsonNode>> events(HttpResponse<String> res) {
        List<String> lines = res.body().lines().toList();
        java.util.ArrayList<Map.Entry<String, JsonNode>> out = new java.util.ArrayList<>();
        for (int i = 0; i < lines.size() - 1; i++) {
            if (lines.get(i).startsWith("event:")) out.add(Map.entry(lines.get(i).substring(6), json.readTree(lines.get(i + 1).substring(5))));
        }
        return out;
    }

    String token() throws Exception {
        HttpResponse<String> res = post("session", null);
        assertThat(res.statusCode()).isEqualTo(200);
        JsonNode start = json.readTree(res.body());
        assertThat(start.path("turnsLeft").asInt()).isEqualTo(8);
        return start.path("token").asString();
    }

    @Test
    void aTurnStreamsBuildLookFixLookOverHttp(CapturedOutput out) throws Exception {
        String token = token();
        String request = "a desk at dusk, fix me";
        HttpResponse<String> turn = post("turn", Map.of("token", token, "request", request));
        assertThat(turn.statusCode()).isEqualTo(200);
        assertThat(turn.headers().firstValue("RateLimit-Policy")).hasValueSatisfying(h -> assertThat(h).startsWith("\"holodeck\""));
        var built = events(turn);
        assertThat(built).extracting(Map.Entry::getKey).containsExactly("step", "step", "look");
        assertThat(built.get(0).getValue().at("/step/objects/0/asset").asString()).isEqualTo("desk");
        assertThat(built.get(1).getValue().at("/step/light/time").asString()).isEqualTo("dusk");
        assertThat(built.get(2).getValue().at("/scene/objects")).hasSize(1);

        var first = events(post("look", Map.of("token", token, "request", request, "image", "data:image/jpeg;base64," + IMAGE)));
        assertThat(first).extracting(Map.Entry::getKey).containsExactly("check", "step", "look");
        assertThat(first.get(0).getValue().path("score").asInt()).isEqualTo(5);
        assertThat(first.get(1).getValue().at("/step/objects/0/asset").asString()).isEqualTo("lamp");

        var second = events(post("look", Map.of("token", token, "request", request, "image", IMAGE)));
        assertThat(second).extracting(Map.Entry::getKey).containsExactly("check", "done");
        JsonNode done = second.get(1).getValue();
        assertThat(done.path("turnsLeft").asInt()).isEqualTo(7);
        assertThat(done.path("checkScore").asInt()).isEqualTo(5);
        assertThat(done.path("checkScoreAfter").asInt()).isEqualTo(8);
        assertThat(done.path("fixed").asBoolean()).isTrue();
        assertThat(done.at("/scene/objects")).hasSize(2);
        assertThat(out.getOut()).contains("holodeck_turn session=").doesNotContain(request);

        HttpResponse<String> stats = http.send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/holodeck/stats"))
                .header("X-Viewer-Address", "198.51.100.77").GET().build(), HttpResponse.BodyHandlers.ofString());
        assertThat(stats.statusCode()).isEqualTo(200);
        assertThat(stats.headers().firstValue("Cache-Control")).hasValueSatisfying(h -> assertThat(h).contains("max-age=300"));
        JsonNode body = json.readTree(stats.body());
        assertThat(body.at("/week/sessions").asInt()).isPositive();
        assertThat(stats.body()).contains(request).doesNotContain(token.split("\\.")[1]).doesNotContain("requestMac");
    }

    @Test
    void anotherSiteCantStartOrPlayASession() throws Exception {
        assertThat(post("session", null, "https://evil.example").statusCode()).isEqualTo(403);
        String token = token();
        assertThat(post("turn", Map.of("token", token, "request", "a desk"), "https://evil.example").statusCode()).isEqualTo(403);
    }

    @Test
    void whatTheRequestGetsWrongIsAProblemBeforeAnyStream() throws Exception {
        HttpResponse<String> bad = post("turn", Map.of("token", "h1.nope", "request", "a desk"));
        assertThat(bad.statusCode()).isEqualTo(401);
        assertThat(json.readTree(bad.body()).path("code").asString()).isEqualTo("invalid_session");
        String token = token();
        HttpResponse<String> early = post("look", Map.of("token", token, "request", "a desk", "image", IMAGE));
        assertThat(early.statusCode()).isEqualTo(409);
        assertThat(json.readTree(early.body()).path("code").asString()).isEqualTo("out_of_order");
        assertThat(post("turn", Map.of("token", token, "request", " ")).statusCode()).isEqualTo(400);
        assertThat(post("turn", Map.of("token", token, "request", "x".repeat(501))).statusCode()).isEqualTo(400);
    }

    @Test
    void oneVisitorCanStartOnlyAFewSessionsAnHour() throws Exception {
        for (int i = 0; i < 3; i++) assertThat(post("session", null).statusCode()).isEqualTo(200);
        HttpResponse<String> fourth = post("session", null);
        assertThat(fourth.statusCode()).isEqualTo(429);
        assertThat(fourth.headers().firstValue("RateLimit-Policy")).hasValueSatisfying(h -> assertThat(h).startsWith("\"holodeck-session\""));
    }
}
