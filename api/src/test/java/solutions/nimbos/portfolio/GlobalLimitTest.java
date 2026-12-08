package solutions.nimbos.portfolio;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

/** Spreading writes over many addresses doesn't multiply them: each instance has a ceiling shared by all clients. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "app.limits.writes-per-hour=3")
class GlobalLimitTest {

    @LocalServerPort int port;
    final HttpClient http = HttpClient.newHttpClient();

    @Test
    void writesFromManyClientsShareOneInstanceCeiling() throws Exception {
        List<Integer> codes = new ArrayList<>();
        HttpResponse<String> last = null;
        for (int i = 0; i < 5; i++) {
            last = http.send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/subscribe"))
                    .header("content-type", "application/json").header("X-Viewer-Address", "192.0.2." + (i + 1))
                    .POST(HttpRequest.BodyPublishers.ofString("{\"email\":\"g" + i + "@example.com\"}")).build(), HttpResponse.BodyHandlers.ofString());
            codes.add(last.statusCode());
        }
        assertThat(codes).containsExactly(202, 202, 202, 429, 429);
        assertThat(last.body()).contains("write-global");
        assertThat(last.headers().firstValue("RateLimit")).hasValueSatisfying(h -> assertThat(h).startsWith("\"write-global\";r=0"));
        assertThat(last.headers().firstValue("Retry-After")).isPresent();
    }
}
