package solutions.nimbos.portfolio.holodeck;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.anthropic.models.messages.Message;
import com.anthropic.models.messages.MessageCreateParams;
import java.time.Duration;

/**
 * {@link HolodeckModel} on the Claude Messages API. The client is built only from {@code app.holodeck.api-key}, never
 * from the environment ({@code ANTHROPIC_API_KEY}, {@code ANTHROPIC_BASE_URL}), so every call is billed to the
 * Holodeck workspace and its hard limit, and a missing key fails here instead of spending Ask Natan's budget.
 */
final class ClaudeHolodeckModel implements HolodeckModel, AutoCloseable {

    /**
     * Per call, with no retry: the longest request, a look followed by a 2-round fix, then makes 3 calls in at most 45 s,
     * inside the Lambda's 60 s. A slow or overloaded call fails the stage, and the page says to try again.
     */
    private static final Duration TIMEOUT = Duration.ofSeconds(15);

    private final HolodeckProperties props;
    private final String baseUrl;
    private volatile AnthropicClient client;

    ClaudeHolodeckModel(HolodeckProperties props) {
        this(props, null);
    }

    /** {@code baseUrl} is for tests only (a local stub); it is never read from the environment. */
    ClaudeHolodeckModel(HolodeckProperties props, String baseUrl) {
        this.props = props;
        this.baseUrl = baseUrl;
    }

    private AnthropicClient client() {
        if (!props.hasKey()) throw new IllegalStateException("HOLODECK_API_KEY is not set: the Holodeck only calls the model with its own workspace key");
        if (client == null) {
            synchronized (this) {
                if (client == null) {
                    var builder = AnthropicOkHttpClient.builder().apiKey(props.apiKey()).timeout(TIMEOUT).maxRetries(0);
                    if (baseUrl != null) builder.baseUrl(baseUrl);
                    client = builder.build();
                }
            }
        }
        return client;
    }

    @Override
    public Message create(MessageCreateParams params) {
        return client().messages().create(params);
    }

    @Override
    public void close() {
        if (client != null) client.close();
    }
}
