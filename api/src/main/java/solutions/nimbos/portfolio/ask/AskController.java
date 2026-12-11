package solutions.nimbos.portfolio.ask;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import solutions.nimbos.portfolio.content.ContentService.Lang;
import solutions.nimbos.portfolio.web.ApiException;
import solutions.nimbos.portfolio.web.GlobalLimits;

/**
 * {@code POST /api/ask}: a question about Natan in, a streamed answer out (Server-Sent Events).
 * Events: {@code token} {"t": "..."} while the answer is written (citation markers like [1] included), then one
 * {@code done} {"citations": [{"title", "url", "quote"}], "latencyMs", "costUsd", "model", "sig", "grounded"}, or
 * {@code error} {"code": "busy" | "upstream_unavailable", "detail"}.
 * Exists only when {@code app.ask.enabled=true}.
 */
@RestController
@RequestMapping("/api/ask")
@ConditionalOnProperty(prefix = "app.ask", name = "enabled", havingValue = "true")
@Tag(name = "Ask Natan")
public class AskController {

    public record AskRequest(@NotBlank @Size(max = 500) String question, @Size(max = 10) String lang,
                             @Size(max = 6) List<AskService.HistoryTurn> history) {}

    private static final Logger log = LoggerFactory.getLogger(AskController.class);
    private final AskService ask;
    private final ExecutorService workers = Executors.newVirtualThreadPerTaskExecutor();

    private final GlobalLimits limits;

    public AskController(AskService ask, GlobalLimits limits) {
        this.ask = ask;
        this.limits = limits;
    }

    @Operation(summary = "Ask a question about Natan; the answer streams as Server-Sent Events")
    @PostMapping(produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter ask(@Valid @RequestBody AskRequest req) {
        String asked = AskService.normalize(req.question());
        if (asked.isEmpty()) throw ApiException.badRequest("question must not be blank");
        limits.acquire(GlobalLimits.ASK);
        SseEmitter emitter = new SseEmitter(90_000L);
        var question = new AskService.Question(asked, Lang.of(req.lang()), req.history());
        workers.submit(() -> {
            // If the visitor leaves mid-answer, sends fail quietly and the answer still finishes, so its cost is logged.
            try {
                AskService.Done done = ask.answer(question, text -> send(emitter, "token", Map.of("t", text)));
                send(emitter, "done", done);
            } catch (AnswerModel.Busy e) {
                log.warn("ask busy: {}", e.getCause().toString());
                send(emitter, "error", Map.of("code", "busy", "detail", "Ask Natan is busy right now. Try again in a minute."));
            } catch (RuntimeException e) {
                log.warn("ask failed: {}", e.toString());
                send(emitter, "error", Map.of("code", "upstream_unavailable", "detail", "The answer could not be generated. Try again in a moment."));
            }
            try { emitter.complete(); } catch (IllegalStateException ignored) { /* already closed */ }
        });
        return emitter;
    }

    private static void send(SseEmitter emitter, String event, Object data) {
        try {
            emitter.send(SseEmitter.event().name(event).data(data, MediaType.APPLICATION_JSON));
        } catch (IOException | IllegalStateException e) {
            // client disconnected; keep going so usage is still accounted for
        }
    }
}
