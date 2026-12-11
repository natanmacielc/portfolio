package solutions.nimbos.portfolio;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

/** Production refuses to start without its secrets, including the Anthropic key once Ask Natan is on. */
class ProductionChecksTest {

    static final AppProperties COMPLETE = new AppProperties("https://example.test", "secret", null, "owner",
            new AppProperties.Resend("re_key", "from", "audience"), null, null, null);

    static MockEnvironment production() { return new MockEnvironment().withProperty("APP_SSM_PATH", "/nimbos/api/"); }

    @Test
    void startsWithAllSecretsAndAskOff() {
        assertThatCode(() -> new ProductionChecks(production(), COMPLETE)).doesNotThrowAnyException();
    }

    @Test
    void refusesToStartWithAskOnAndNoAnthropicKey() {
        assertThatThrownBy(() -> new ProductionChecks(production().withProperty("app.ask.enabled", "true").withProperty("app.ask.api-key", ""), COMPLETE))
                .hasMessageContaining("ANTHROPIC_API_KEY");
        assertThatCode(() -> new ProductionChecks(production().withProperty("app.ask.enabled", "true").withProperty("app.ask.api-key", "sk-ant-test"), COMPLETE))
                .doesNotThrowAnyException();
    }

    @Test
    void localRunsSkipTheChecks() {
        assertThatCode(() -> new ProductionChecks(new MockEnvironment().withProperty("app.ask.enabled", "true"), COMPLETE)).doesNotThrowAnyException();
    }
}
