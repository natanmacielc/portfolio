package solutions.nimbos.portfolio;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

/** With a secret configured, only requests carrying CloudFront's X-Origin-Verify header get through. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {"app.secret=s3cret-for-tests", "app.secret-previous=old-s3cret"})
class OriginGuardTest {

    @LocalServerPort int port;
    final HttpClient http = HttpClient.newHttpClient();

    int status(String path, String... headers) throws Exception {
        var b = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path));
        for (int i = 0; i < headers.length; i += 2) b.header(headers[i], headers[i + 1]);
        return http.send(b.build(), HttpResponse.BodyHandlers.discarding()).statusCode();
    }

    @Test
    void directCallsToTheFunctionUrlAreRefused() throws Exception {
        assertThat(status("/api/resume.json")).isEqualTo(403);
        assertThat(status("/api/resume.json", "X-Origin-Verify", "wrong")).isEqualTo(403);
        assertThat(status("/api/resume.json", "X-Origin-Verify", "s3cret-for-tests")).isEqualTo(200);
        assertThat(status("/api/health")).isEqualTo(200); // the adapter's readiness check has no header
    }

    @Test
    void thePreviousSecretStillWorksDuringARotation() throws Exception {
        assertThat(status("/api/resume.json", "X-Origin-Verify", "old-s3cret")).isEqualTo(200);
        assertThat(status("/api/resume.json", "X-Origin-Verify", "")).isEqualTo(403);
    }

    @Test
    void refusalIsAProblemDocument() throws Exception {
        var res = http.send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/resume.json")).build(), HttpResponse.BodyHandlers.ofString());
        assertThat(res.headers().firstValue("Content-Type")).hasValue("application/problem+json");
        assertThat(res.body()).contains("\"code\":\"forbidden\"", "\"title\":\"Forbidden\"");
    }
}
