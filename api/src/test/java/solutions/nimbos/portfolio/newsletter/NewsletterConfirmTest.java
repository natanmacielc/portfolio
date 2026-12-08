package solutions.nimbos.portfolio.newsletter;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import solutions.nimbos.portfolio.AppProperties;
import solutions.nimbos.portfolio.ResendApi;
import solutions.nimbos.portfolio.web.GlobalLimits;
import solutions.nimbos.portfolio.content.ContentService.Lang;

/** Double opt-in: only a signed, unexpired link confirms, and only through the page's button (a POST). */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "app.secret=newsletter-test-secret")
class NewsletterConfirmTest {

    @LocalServerPort int port;
    @Autowired NewsletterController controller;
    @Autowired AppProperties props;
    @Autowired ResendApi resend;
    @Autowired GlobalLimits limits;
    final HttpClient http = HttpClient.newHttpClient();

    static final String ORIGIN = "X-Origin-Verify";
    static final long FUTURE = Instant.now().plusSeconds(3600).getEpochSecond();

    HttpResponse<String> get(String path) throws Exception {
        return http.send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)).header(ORIGIN, "newsletter-test-secret").build(),
                HttpResponse.BodyHandlers.ofString());
    }

    HttpResponse<String> postForm(String token) throws Exception {
        return http.send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/subscribe/confirm"))
                .header(ORIGIN, "newsletter-test-secret").header("content-type", "application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString("t=" + URLEncoder.encode(token, StandardCharsets.UTF_8))).build(),
                HttpResponse.BodyHandlers.ofString());
    }

    @Test
    void tokensRoundTripAndRejectTamperingAndExpiry() {
        String t = controller.token("ada@example.com", Lang.PT, FUTURE);
        assertThat(controller.verify(t)).isEqualTo(new NewsletterController.Confirmation("ada@example.com", Lang.PT));

        String other = controller.token("eve@example.com", Lang.EN, FUTURE);
        String spliced = other.substring(0, other.indexOf('.')) + t.substring(t.indexOf('.'));
        assertThat(controller.verify(spliced)).isNull();
        assertThat(controller.verify("nope")).isNull();
        assertThat(controller.verify("")).isNull();

        // Past its expiry, the same signature is worthless.
        var later = new NewsletterController(props, resend, limits, Clock.fixed(Instant.ofEpochSecond(FUTURE + 1), ZoneOffset.UTC));
        assertThat(later.verify(t)).isNull();
    }

    @Test
    void openingTheLinkShowsAButtonButSubscribesNobody() throws Exception {
        String t = controller.token("ada@example.com", Lang.EN, FUTURE);
        var page = get("/api/subscribe/confirm?t=" + URLEncoder.encode(t, StandardCharsets.UTF_8));
        assertThat(page.statusCode()).isEqualTo(200);
        assertThat(page.body()).contains("<form method=\"post\"").contains("Confirm").doesNotContain("<script");
        assertThat(page.headers().firstValue("Content-Security-Policy")).hasValueSatisfying(c -> assertThat(c).contains("default-src 'none'"));

        var confirmed = postForm(t);
        assertThat(confirmed.statusCode()).isEqualTo(200);
        assertThat(confirmed.body()).contains("Subscribed");
    }

    @Test
    void forgedOrMarkupLadenTokensAreRefusedAndNeverEchoed() throws Exception {
        var res = get("/api/subscribe/confirm?t=" + URLEncoder.encode("\"><script>alert(1)</script>.x", StandardCharsets.UTF_8));
        assertThat(res.statusCode()).isEqualTo(400);
        assertThat(res.body()).doesNotContain("<script>alert");
        assertThat(postForm("forged.token").statusCode()).isEqualTo(400);
    }
}
