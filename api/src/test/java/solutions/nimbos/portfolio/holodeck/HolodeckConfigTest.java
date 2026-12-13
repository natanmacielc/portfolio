package solutions.nimbos.portfolio.holodeck;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.anthropic.models.messages.MessageCreateParams;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import tools.jackson.databind.ObjectMapper;

/** The feature flag: off, nothing of the Holodeck exists; on, it is wired to its own key and nothing else. */
class HolodeckConfigTest {

    @Configuration(proxyBeanMethods = false)
    @EnableConfigurationProperties(HolodeckProperties.class)
    static class Base {
        @Bean ObjectMapper objectMapper() { return new ObjectMapper(); }
    }

    private final ApplicationContextRunner runner = new ApplicationContextRunner().withUserConfiguration(Base.class, HolodeckConfig.class);

    @Test
    void offByDefaultNoHolodeckBeanExists() {
        runner.run(ctx -> {
            assertThat(ctx).hasNotFailed();
            assertThat(ctx).doesNotHaveBean(HolodeckAgent.class).doesNotHaveBean(SelfCheck.class).doesNotHaveBean(HolodeckModel.class);
            assertThat(ctx.getBean(HolodeckProperties.class).enabled()).isFalse();
        });
    }

    @Test
    void onItCallsTheModelOnlyWithTheHolodeckKey() {
        runner.withPropertyValues("app.holodeck.enabled=true", "app.holodeck.api-key=", "app.holodeck.max-rounds=2").run(ctx -> {
            assertThat(ctx).hasNotFailed().hasSingleBean(HolodeckAgent.class).hasSingleBean(SelfCheck.class).hasSingleBean(SceneOps.class);
            HolodeckModel model = ctx.getBean(HolodeckModel.class);
            assertThat(model).isInstanceOf(ClaudeHolodeckModel.class);
            // Even with ANTHROPIC_API_KEY in the environment, a blank Holodeck key means no call.
            assertThatThrownBy(() -> model.create(MessageCreateParams.builder().model("claude-haiku-5-5").maxTokens(1).addUserMessage("hi").build()))
                    .hasMessageContaining("HOLODECK_API_KEY is not set");
            HolodeckProperties p = ctx.getBean(HolodeckProperties.class);
            assertThat(p.model()).isEqualTo("claude-haiku-5-5");
            assertThat(p.passScore()).isEqualTo(7);
            assertThat(p.maxImageBytes()).isEqualTo(100_000);
            assertThat(p.pricing()).isEqualTo(new HolodeckProperties.Pricing(0.10, 0.50, 0.01, 0.125));
        });
    }
}
