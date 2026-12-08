package solutions.nimbos.portfolio.ask;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.ApplicationContext;

/** By default (phase 1) Ask Natan does not exist: no beans, and /api/ask is not routed. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class AskDisabledTest {

    @LocalServerPort int port;
    @Autowired ApplicationContext ctx;

    @Test
    void featureIsOffByDefault() throws Exception {
        assertThat(ctx.getBeanNamesForType(AskService.class)).isEmpty();
        assertThat(ctx.getBeanNamesForType(AnswerModel.class)).isEmpty();
        var res = HttpClient.newHttpClient().send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/ask"))
                .header("content-type", "application/json").POST(HttpRequest.BodyPublishers.ofString("{\"question\":\"hi\"}")).build(),
                HttpResponse.BodyHandlers.ofString());
        assertThat(res.statusCode()).isIn(404, 405);
    }
}
