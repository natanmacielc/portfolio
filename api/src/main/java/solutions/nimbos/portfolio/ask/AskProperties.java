package solutions.nimbos.portfolio.ask;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Ask Natan settings. The feature is off unless {@code app.ask.enabled=true} (env {@code ASK_ENABLED}):
 * when off, none of its beans exist and {@code /api/ask} is a 404.
 * <p>There is no spend counter here (the API keeps no state): the monthly spend limit is set on the Anthropic
 * Console, and the Lambda's reserved concurrency bounds how many answers run at once.
 *
 * @param enabled    master switch
 * @param apiKey     Claude API key; blank falls back to the SDK's environment lookup
 * @param model      Claude model id
 * @param maxTokens  per-answer output ceiling (thinking included)
 * @param topK       how many content chunks are retrieved per question
 * @param pricing    USD per million tokens, used for the cost shown under each answer and in the logs
 */
@ConfigurationProperties("app.ask")
public record AskProperties(boolean enabled, String apiKey, String model, long maxTokens, int topK, Pricing pricing) {
    public record Pricing(double input, double output, double cacheRead, double cacheWrite) {}

    public AskProperties {
        if (model == null || model.isBlank()) model = "claude-haiku-5-5";
        if (maxTokens <= 0) maxTokens = 1024;
        if (topK <= 0) topK = 6;
        if (pricing == null) pricing = new Pricing(0.10, 0.50, 0.01, 0.125);
    }
}
