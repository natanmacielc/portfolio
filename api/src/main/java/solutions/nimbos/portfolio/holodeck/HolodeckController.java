package solutions.nimbos.portfolio.holodeck;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.io.IOException;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/**
 * The Holodeck over HTTP. {@code POST /api/holodeck/session} starts a session (or answers {@code resting: true});
 * {@code GET /api/holodeck/stats} answers the control room (from the session traces, cached 5 minutes);
 * {@code POST /api/holodeck/turn} and {@code POST /api/holodeck/look} stream Server-Sent Events:
 * {@code narration} {"stage", "line"}, {@code step} {"stage", "step": {"tool", "ok", "message", "objects", "removed",
 * "light", "camera"}}, {@code look} {"stage", "scene"} (render it and send the picture to /look), {@code check} {"stage",
 * "score", "missing", "wrong"}, {@code done} {"turn", "turnsLeft", "status", "checkScore", "checkScoreAfter", "fixed",
 * "latencyMs", "costUsd", "scene"}, or {@code error} {"code", "detail"}. Anything wrong with the request itself
 * (session, order, picture) is a problem+json response before the stream starts.
 * Same-origin only (CORS, {@code WebConfig}) with a per-client policy ({@code RateLimitFilter}).
 * Exists only when {@code app.holodeck.enabled=true}.
 */
@RestController
@RequestMapping("/api/holodeck")
@ConditionalOnProperty(prefix = "app.holodeck", name = "enabled", havingValue = "true")
@Tag(name = "Holodeck")
public class HolodeckController {

    public record TurnRequest(@NotBlank @Size(max = 200) String token, @NotBlank @Size(max = 500) String request) {}

    /**
     * {@code image}: a 512 × 512 JPEG of the scene, base64 (a data: URL prefix is accepted). 140,000 characters is
     * 100 KB in base64 plus the prefix: {@code HolodeckProperties} caps max-image-bytes at 100 KB to match.
     */
    public record LookRequest(@NotBlank @Size(max = 200) String token, @NotBlank @Size(max = 500) String request,
                              @NotBlank @Size(max = 140_000) String image) {}

    private final HolodeckService holodeck;
    private final HolodeckStats stats;
    private final ExecutorService workers = Executors.newVirtualThreadPerTaskExecutor();

    public HolodeckController(HolodeckService holodeck, HolodeckStats stats) {
        this.holodeck = holodeck;
        this.stats = stats;
    }

    @Operation(summary = "The control room: sessions, cost, latency, self-check quality and the last 20 traces (7 days)")
    @GetMapping("/stats")
    public ResponseEntity<HolodeckStats.Stats> stats() {
        return ResponseEntity.ok().cacheControl(CacheControl.maxAge(Duration.ofMinutes(5)).cachePublic()).body(stats.get());
    }

    @Operation(summary = "Start a Holodeck session (8 turns), or learn that the day's sessions are used up")
    @PostMapping("/session")
    public HolodeckService.Start session() {
        return holodeck.start();
    }

    @Operation(summary = "Build what the request describes; steps stream as Server-Sent Events")
    @PostMapping(path = "/turn", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter turn(@Valid @RequestBody TurnRequest req) {
        HolodeckService.OpenTurn open = holodeck.openTurn(req.token(), req.request());
        return stream(events -> holodeck.build(open, events));
    }

    @Operation(summary = "Score a picture of the scene; under the pass score, one fix round streams")
    @PostMapping(path = "/look", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter look(@Valid @RequestBody LookRequest req) {
        HolodeckService.OpenLook open = holodeck.openLook(req.token(), req.request(), req.image());
        return stream(events -> holodeck.look(open, events));
    }

    private SseEmitter stream(Consumer<HolodeckService.Events> work) {
        SseEmitter emitter = new SseEmitter(90_000L);
        workers.submit(() -> {
            // If the visitor leaves mid-stage, sends fail quietly and the stage still finishes, so its cost is logged.
            try {
                work.accept(new Sse(emitter));
            } catch (RuntimeException e) {
                send(emitter, "error", Map.of("code", "upstream_unavailable", "detail", "That step could not be finished."));
            }
            try { emitter.complete(); } catch (IllegalStateException ignored) { /* already closed */ }
        });
        return emitter;
    }

    private record Sse(SseEmitter emitter) implements HolodeckService.Events {
        @Override public void narration(String stage, String line) { send(emitter, "narration", Map.of("stage", stage, "line", line)); }
        @Override public void step(String stage, HolodeckService.StepView s) { send(emitter, "step", Map.of("stage", stage, "step", s)); }
        @Override public void look(String stage, Scene scene) { send(emitter, "look", Map.of("stage", stage, "scene", scene)); }
        @Override public void check(String stage, SelfCheck.Verdict v) {
            send(emitter, "check", Map.of("stage", stage, "score", v.score(), "missing", v.missing(), "wrong", v.wrong()));
        }
        @Override public void done(HolodeckService.Done d) { send(emitter, "done", d); }
        @Override public void error(String code, String detail) { send(emitter, "error", Map.of("code", code, "detail", detail)); }
    }

    private static void send(SseEmitter emitter, String event, Object data) {
        try {
            emitter.send(SseEmitter.event().name(event).data(data, MediaType.APPLICATION_JSON));
        } catch (IOException | IllegalStateException e) {
            // client disconnected; keep going so usage is still accounted for
        }
    }
}
