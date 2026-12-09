package solutions.nimbos.portfolio;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

/**
 * The shared write ceiling is taken where the email is sent, after validation and CORS: a handful of addresses sending
 * junk or cross-origin requests can't use it up and lock every visitor out of the contact form.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "app.limits.writes-per-hour=2")
class GlobalLimitAbuseTest {

    @LocalServerPort int port;
    final HttpClient http = HttpClient.newHttpClient();

    HttpResponse<String> hire(String body, String ip, String origin) throws Exception {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/hire"))
                .header("content-type", "application/json").header("X-Viewer-Address", ip)
                .POST(HttpRequest.BodyPublishers.ofString(body));
        if (origin != null) b.header("Origin", origin);
        return http.send(b.build(), HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void malformedAndForeignRequestsDoNotSpendTheSharedCeiling() throws Exception {
        for (int ip = 1; ip <= 4; ip++) {
            for (int i = 0; i < 5; i++) {
                int code = hire(i % 2 == 0 ? "{\"name\":" : "{\"name\":\"Eve\",\"contact\":\"eve@example.com\",\"brief\":\"Cross-origin spam " + i + "\"}",
                        "192.0.2." + ip, i % 2 == 0 ? null : "https://evil.example").statusCode();
                assertThat(code).isIn(400, 403, 429); // 429 only from that client's own bucket
            }
        }
        var legit = hire("{\"name\":\"Ada\",\"contact\":\"ada@example.com\",\"brief\":\"A real brief from a new visitor.\"}", "192.0.2.50", "https://natancavalcanti.dev");
        assertThat(legit.statusCode()).isEqualTo(202);
    }
}
