package solutions.nimbos.portfolio.ask;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.anthropic.core.http.StreamResponse;
import com.anthropic.errors.AnthropicServiceException;
import com.anthropic.errors.OverloadedException;
import com.anthropic.errors.RateLimitException;
import com.anthropic.errors.ServiceUnavailableException;
import com.anthropic.helpers.MessageAccumulator;
import com.anthropic.models.messages.CacheControlEphemeral;
import com.anthropic.models.messages.CitationsConfigParam;
import com.anthropic.models.messages.ContentBlockParam;
import com.anthropic.models.messages.Message;
import com.anthropic.models.messages.MessageCreateParams;
import com.anthropic.models.messages.OutputConfig;
import com.anthropic.models.messages.RawMessageStreamEvent;
import com.anthropic.models.messages.SearchResultBlockParam;
import com.anthropic.models.messages.StopReason;
import com.anthropic.models.messages.TextBlockParam;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * {@link AnswerModel} on the Claude Messages API (official Java SDK), streamed. Sources go in as {@code search_result}
 * blocks with citations on, so every citation in the answer comes back with the passage it quotes, copied by the
 * API from the source rather than written by the model. The client is created on first use from the environment
 * (ANTHROPIC_API_KEY, or an {@code ant auth login} profile locally), so the app starts and tests run without
 * credentials. {@code app.ask.api-key} wins when set: on Lambda it comes from SSM.
 */
class ClaudeAnswerModel implements AnswerModel, AutoCloseable {

    /** Two attempts of 25 s fit the 60 s the Lambda and CloudFront allow a response. */
    private static final Duration TIMEOUT = Duration.ofSeconds(25);
    private static final CitationsConfigParam CITATIONS = CitationsConfigParam.builder().enabled(true).build();

    private final AskProperties props;
    private volatile AnthropicClient client;

    ClaudeAnswerModel(AskProperties props) {
        this.props = props;
    }

    private AnthropicClient client() {
        if (client == null) {
            synchronized (this) {
                if (client == null) {
                    var builder = AnthropicOkHttpClient.builder().fromEnv().timeout(TIMEOUT).maxRetries(1);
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
    public Result answer(String system, List<Turn> conversation, Listener listener) {
        MessageCreateParams.Builder params = MessageCreateParams.builder()
                .model(props.model())
                .maxTokens(props.maxTokens())
                .systemOfTextBlockParams(List.of(TextBlockParam.builder().text(system).cacheControl(CacheControlEphemeral.builder().build()).build()))
                // Short factual answers: low effort keeps latency and cost down. Configurable so the eval can compare.
                .outputConfig(OutputConfig.builder().effort(OutputConfig.Effort.of(props.effort())).build());
        for (Turn t : conversation) {
            if ("assistant".equals(t.role())) params.addAssistantMessage(t.text());
            else if (t.sources().isEmpty()) params.addUserMessage(t.text());
            else params.addUserMessageOfContentBlockParams(content(t));
        }

        MessageAccumulator acc = MessageAccumulator.create();
        StringBuilder text = new StringBuilder();
        List<Cited> blockCites = new ArrayList<>();
        boolean inText = false;
        try (StreamResponse<RawMessageStreamEvent> stream = client().messages().createStreaming(params.build())) {
            for (RawMessageStreamEvent event : (Iterable<RawMessageStreamEvent>) stream.stream()::iterator) {
                acc.accumulate(event);
                if (event.contentBlockStart().isPresent()) {
                    inText = event.contentBlockStart().get().contentBlock().isText();
                    blockCites.clear();
                }
                event.contentBlockDelta().ifPresent(d -> {
                    d.delta().text().ifPresent(t -> { text.append(t.text()); listener.text(t.text()); });
                    d.delta().citations().flatMap(c -> c.citation().searchResultLocation())
                            .ifPresent(loc -> blockCites.add(new Cited(loc.source(), loc.title().orElse(""), loc.citedText())));
                });
                if (event.contentBlockStop().isPresent() && inText) {
                    listener.cited(List.copyOf(blockCites));
                    inText = false;
                }
            }
        } catch (RateLimitException | OverloadedException | ServiceUnavailableException e) {
            throw new Busy(e);
        } catch (AnthropicServiceException e) {
            // Errors inside an open stream arrive as SseException (status 200): classify them by type.
            String type = e.type().map(String::valueOf).orElse("").toLowerCase(Locale.ROOT);
            if (type.contains("overloaded") || type.contains("rate_limit")) throw new Busy(e);
            throw e;
        }
        Message message = acc.message();
        var u = message.usage();
        return new Result(text.toString(),
                new Usage(u.inputTokens(), u.outputTokens(), u.cacheReadInputTokens().orElse(0L), u.cacheCreationInputTokens().orElse(0L)),
                message.stopReason().map(StopReason::asString).orElse("unknown"), message.model().asString());
    }

    /**
     * Sources first, then the question. The leading {@code stableSources} (the profile, identical for every question in
     * a language) end with a cache breakpoint, so a first question reuses system prompt + profile from the cache.
     */
    private static List<ContentBlockParam> content(Turn t) {
        List<ContentBlockParam> blocks = new ArrayList<>();
        for (int i = 0; i < t.sources().size(); i++) {
            Source s = t.sources().get(i);
            var block = SearchResultBlockParam.builder().source(s.url()).title(s.title())
                    .addContent(TextBlockParam.builder().text(s.text()).build()).citations(CITATIONS);
            if (i == t.stableSources() - 1) block.cacheControl(CacheControlEphemeral.builder().build());
            blocks.add(ContentBlockParam.ofSearchResult(block.build()));
        }
        blocks.add(ContentBlockParam.ofText(t.text()));
        return blocks;
    }
}
