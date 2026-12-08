package solutions.nimbos.portfolio.ask;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.anthropic.core.http.StreamResponse;
import com.anthropic.helpers.MessageAccumulator;
import com.anthropic.models.messages.CacheControlEphemeral;
import com.anthropic.models.messages.Message;
import com.anthropic.models.messages.MessageCreateParams;
import com.anthropic.models.messages.OutputConfig;
import com.anthropic.models.messages.RawMessageStreamEvent;
import com.anthropic.models.messages.StopReason;
import com.anthropic.models.messages.TextBlockParam;
import java.util.List;
import java.util.function.Consumer;

/**
 * {@link AnswerModel} on the Claude Messages API (official Java SDK), streamed. The client is created on first
 * use from the environment (ANTHROPIC_API_KEY, or an {@code ant auth login} profile locally), so the app starts
 * and tests run without credentials. {@code app.ask.api-key} wins when set: on Lambda it comes from SSM.
 */
class ClaudeAnswerModel implements AnswerModel, AutoCloseable {

    private final AskProperties props;
    private volatile AnthropicClient client;

    ClaudeAnswerModel(AskProperties props) {
        this.props = props;
    }

    private AnthropicClient client() {
        if (client == null) {
            synchronized (this) {
                if (client == null) {
                    var builder = AnthropicOkHttpClient.builder().fromEnv();
                    if (props.apiKey() != null && !props.apiKey().isBlank()) builder.apiKey(props.apiKey());
                    client = builder.build();
                }
            }
        }
        return client;
    }

    @Override
    public void close() {
        if (client != null) client.close();
    }

    @Override
    public Result answer(String system, List<Turn> conversation, Consumer<String> onText) {
        MessageCreateParams.Builder params = MessageCreateParams.builder()
                .model(props.model())
                .maxTokens(props.maxTokens())
                // The system prompt is identical for every question in a language, so it is cached.
                .systemOfTextBlockParams(List.of(TextBlockParam.builder().text(system)
                        .cacheControl(CacheControlEphemeral.builder().build()).build()))
                // Short factual answers: low effort keeps latency and cost down.
                .outputConfig(OutputConfig.builder().effort(OutputConfig.Effort.LOW).build());
        for (Turn t : conversation) {
            if ("assistant".equals(t.role())) params.addAssistantMessage(t.text());
            else params.addUserMessage(t.text());
        }

        MessageAccumulator acc = MessageAccumulator.create();
        StringBuilder text = new StringBuilder();
        try (StreamResponse<RawMessageStreamEvent> stream = client().messages().createStreaming(params.build())) {
            stream.stream()
                    .peek(acc::accumulate)
                    .flatMap(event -> event.contentBlockDelta().stream())
                    .flatMap(delta -> delta.delta().text().stream())
                    .forEach(delta -> {
                        text.append(delta.text());
                        onText.accept(delta.text());
                    });
        }
        Message message = acc.message();
        var u = message.usage();
        boolean refused = message.stopReason().map(StopReason.REFUSAL::equals).orElse(false);
        return new Result(text.toString(),
                new Usage(u.inputTokens(), u.outputTokens(), u.cacheReadInputTokens().orElse(0L), u.cacheCreationInputTokens().orElse(0L)),
                refused, message.model().asString());
    }
}
