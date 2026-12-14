package solutions.nimbos.portfolio.holodeck;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.anthropic.models.messages.MessageCreateParams;
import com.sun.net.httpserver.HttpServer;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import solutions.nimbos.portfolio.AppProperties;
import solutions.nimbos.portfolio.web.GlobalLimits;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import tools.jackson.databind.ObjectMapper;

/** The feature flag: off, nothing of the Holodeck exists; on, it is wired to its own key and nothing else. */
class HolodeckConfigTest {

    @Configuration(proxyBeanMethods = false)
    @EnableConfigurationProperties({HolodeckProperties.class, AppProperties.class})
    static class Base {
        @Bean ObjectMapper objectMapper() { return new ObjectMapper(); }
        @Bean GlobalLimits globalLimits(AppProperties app) { return new GlobalLimits(app); }
    }

    private final ApplicationContextRunner runner = new ApplicationContextRunner().withUserConfiguration(Base.class, HolodeckConfig.class);

    @Test
    void offByDefaultNoHolodeckBeanExists() {
        runner.run(ctx -> {
            assertThat(ctx).hasNotFailed();
            assertThat(ctx).doesNotHaveBean(HolodeckAgent.class).doesNotHaveBean(SelfCheck.class).doesNotHaveBean(HolodeckModel.class);
            assertThat(ctx.getBean(HolodeckProperties.class).enabled()).isFalse();
            assertThat(ctx).doesNotHaveBean(HolodeckService.class).doesNotHaveBean(SessionStore.class);
        });
    }

    @Test
    void onItCallsTheModelOnlyWithTheHolodeckKey() {
        runner.withPropertyValues("app.holodeck.enabled=true", "app.holodeck.api-key=", "app.holodeck.max-rounds=2").run(ctx -> {
            assertThat(ctx).hasNotFailed().hasSingleBean(HolodeckAgent.class).hasSingleBean(SelfCheck.class).hasSingleBean(SceneOps.class)
                    .hasSingleBean(HolodeckService.class);
            // Without a bucket (local runs) sessions live in memory; production requires the bucket (ProductionChecks).
            assertThat(ctx.getBean(SessionStore.class)).isInstanceOf(MemorySessionStore.class);
            HolodeckModel model = ctx.getBean(HolodeckModel.class);
            assertThat(model).isInstanceOf(ClaudeHolodeckModel.class);
            // A blank Holodeck key means no call at all (the client is never built from the environment).
            assertThatThrownBy(() -> model.create(MessageCreateParams.builder().model("claude-haiku-5-5").maxTokens(1).addUserMessage("hi").build()))
                    .hasMessageContaining("HOLODECK_API_KEY is not set");
            HolodeckProperties p = ctx.getBean(HolodeckProperties.class);
            assertThat(p.model()).isEqualTo("claude-haiku-5-5");
            assertThat(p.passScore()).isEqualTo(7);
            assertThat(p.maxImageBytes()).isEqualTo(100_000);
            assertThat(p.pricing()).isEqualTo(new HolodeckProperties.Pricing(0.10, 0.50, 0.01, 0.125));
        });
    }

    @Test
    void theHolodeckKeyIsTheOnlyCredentialSent() throws Exception {
        List<Map<String, List<String>>> seen = new CopyOnWriteArrayList<>();
        HttpServer stub = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        stub.createContext("/", exchange -> {
            seen.add(Map.copyOf(exchange.getRequestHeaders()));
            byte[] body = ("{\"id\":\"msg_1\",\"type\":\"message\",\"role\":\"assistant\",\"model\":\"claude-haiku-5-5\","
                    + "\"content\":[{\"type\":\"text\",\"text\":\"ok\"}],\"stop_reason\":\"end_turn\",\"stop_sequence\":null,"
                    + "\"usage\":{\"input_tokens\":1,\"output_tokens\":1}}").getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        stub.start();
        var props = new HolodeckProperties(true, "test-holodeck-key", null, null, 0, 0, 0, 0, 0, 0, 0, null, null, null);
        try (var model = new ClaudeHolodeckModel(props, "http://127.0.0.1:" + stub.getAddress().getPort())) {
            model.create(MessageCreateParams.builder().model("claude-haiku-5-5").maxTokens(1).addUserMessage("hi").build());
        } finally {
            stub.stop(0);
        }
        assertThat(seen).hasSize(1);
        Map<String, List<String>> headers = new java.util.TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        headers.putAll(seen.getFirst());
        // SDK 3.x sends an API key as a bearer token; the only credential must be the configured Holodeck key.
        assertThat(headers.get("authorization")).containsExactly("Bearer test-holodeck-key");
        assertThat(headers).doesNotContainKeys("x-api-key", "anthropic-beta");
    }
}
