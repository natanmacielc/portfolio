package solutions.nimbos.portfolio.holodeck;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.ArrayList;
import java.util.List;

/**
 * One visitor session, kept on the server (see {@link SessionStore}): the turn count, the stage the current turn is
 * in, and the scene. It is also the session's trace, which the control room shows through {@link #publicView()}.
 * <p>The visitor's request is never stored as typed: only a keyed MAC to check that a later stage of the same turn
 * talks about the same request, and the public text when the filter let it through.
 *
 * @param phase     {@code idle} between turns; {@code building}, {@code checking} and {@code fixing} while a model call
 *                  runs (so a second request on the same session can't start a parallel paid call); {@code look} and
 *                  {@code look_after} while the browser renders and sends its picture
 * @param updatedAt when the phase last changed; a busy phase older than {@link #STALE_MS} belonged to a request that
 *                  died, and the next turn may take over
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record HolodeckSession(int v, String id, String day, long createdAt, long expiresAt, int turnsUsed, String phase,
                              long updatedAt, Scene scene, String requestMac, List<Turn> turns) {

    public static final String IDLE = "idle", BUILDING = "building", LOOK = "look", CHECKING = "checking",
            FIXING = "fixing", LOOK_AFTER = "look_after", CHECKING_AFTER = "checking_after";
    /** Lambda stops a request after 60 s, so a busy phase older than this has no request behind it. */
    public static final long STALE_MS = 120_000;

    public HolodeckSession {
        turns = turns == null ? List.of() : List.copyOf(turns);
        if (scene == null) scene = Scene.empty();
    }

    public static HolodeckSession start(String id, String day, long now, long expiresAt) {
        return new HolodeckSession(1, id, day, now, expiresAt, 0, IDLE, now, Scene.empty(), null, List.of());
    }

    public boolean busy(long now) {
        boolean working = BUILDING.equals(phase) || CHECKING.equals(phase) || FIXING.equals(phase) || CHECKING_AFTER.equals(phase);
        return working && now - updatedAt < STALE_MS;
    }

    public HolodeckSession phase(String p, long now) {
        return new HolodeckSession(v, id, day, createdAt, expiresAt, turnsUsed, p, now, scene, requestMac, turns);
    }

    public HolodeckSession withScene(Scene s) {
        return new HolodeckSession(v, id, day, createdAt, expiresAt, turnsUsed, phase, updatedAt, s, requestMac, turns);
    }

    /** Opens turn {@code turnsUsed + 1}. */
    public HolodeckSession open(Turn turn, String mac, long now) {
        List<Turn> t = new ArrayList<>(turns);
        t.add(turn);
        return new HolodeckSession(v, id, day, createdAt, expiresAt, turnsUsed + 1, BUILDING, now, scene, mac, t);
    }

    public Turn current() { return turns.isEmpty() ? null : turns.getLast(); }

    /** Replaces the current turn. */
    public HolodeckSession withCurrent(Turn turn) {
        List<Turn> t = new ArrayList<>(turns);
        t.set(t.size() - 1, turn);
        return new HolodeckSession(v, id, day, createdAt, expiresAt, turnsUsed, phase, updatedAt, scene, requestMac, t);
    }

    /** Ends the current turn: back to idle, and the request MAC is dropped. */
    public HolodeckSession close(Turn turn, long now) {
        return withCurrent(turn).phase(IDLE, now).withMac(null);
    }

    private HolodeckSession withMac(String mac) {
        return new HolodeckSession(v, id, day, createdAt, expiresAt, turnsUsed, phase, updatedAt, scene, mac, turns);
    }

    /**
     * One turn's trace. {@code request} is the public text, or null when the filter hid it ({@code hidden}). No model
     * text is kept: narration and self-check findings can echo the request or text drawn in the picture.
     *
     * @param status open, done, failed (a model call failed) or abandoned (the visitor started another turn first)
     * @param built  the scene after the build stage; {@code result} is the scene at the end of the turn
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Turn(int n, String status, long startedAt, String request, boolean hidden, int toolCalls, int blocked,
                       Integer checkScore, Integer checkScoreAfter, boolean fixed, Long latencyMs,
                       long inputTokens, long outputTokens, long cacheReadTokens, long cacheWriteTokens, double costUsd,
                       Long buildMs, Long checkMs, Long fixMs, Long checkAfterMs, List<TraceStep> steps, Scene built,
                       Scene result) {

        public Turn {
            steps = steps == null ? List.of() : List.copyOf(steps);
        }

        public static Turn open(int n, long now) {
            return new Turn(n, "open", now, null, true, 0, 0, null, null, false, null, 0, 0, 0, 0, 0, null, null, null, null,
                    List.of(), null, null);
        }

        public Turn usage(HolodeckModel.Usage u, double cost) {
            return new Turn(n, status, startedAt, request, hidden, toolCalls, blocked, checkScore, checkScoreAfter, fixed,
                    latencyMs, inputTokens + u.input(), outputTokens + u.output(), cacheReadTokens + u.cacheRead(),
                    cacheWriteTokens + u.cacheWrite(), costUsd + cost, buildMs, checkMs, fixMs, checkAfterMs, steps, built, result);
        }

        public Turn request(String publicText) {
            return new Turn(n, status, startedAt, publicText, publicText == null, toolCalls, blocked, checkScore, checkScoreAfter,
                    fixed, latencyMs, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, costUsd, buildMs, checkMs,
                    fixMs, checkAfterMs, steps, built, result);
        }

        public Turn stage(String stage, HolodeckAgent.Result r) {
            List<TraceStep> s = new ArrayList<>(steps);
            r.steps().forEach(step -> s.add(new TraceStep(stage, SceneOps.TOOLS.contains(step.tool()) ? step.tool() : "unknown", step.ok())));
            boolean fix = "fix".equals(stage);
            return new Turn(n, status, startedAt, request, hidden, toolCalls + r.calls(), blocked + r.blocked(), checkScore,
                    checkScoreAfter, fixed || fix, latencyMs, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens,
                    costUsd, fix ? buildMs : Long.valueOf(r.latencyMs()), checkMs, fix ? Long.valueOf(r.latencyMs()) : fixMs,
                    checkAfterMs, s, fix ? built : r.scene(), r.scene()).usage(r.usage(), r.costUsd());
        }

        public Turn check(boolean after, Integer score, long ms) {
            return new Turn(n, status, startedAt, request, hidden, toolCalls, blocked, after ? checkScore : score,
                    after ? score : checkScoreAfter, fixed, latencyMs, inputTokens, outputTokens, cacheReadTokens,
                    cacheWriteTokens, costUsd, buildMs, after ? checkMs : Long.valueOf(ms), fixMs,
                    after ? Long.valueOf(ms) : checkAfterMs, steps, built, result);
        }

        public Turn end(String how, long now) {
            return new Turn(n, how, startedAt, request, hidden, toolCalls, blocked, checkScore, checkScoreAfter, fixed,
                    now - startedAt, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, costUsd, buildMs, checkMs,
                    fixMs, checkAfterMs, steps, built, result);
        }
    }

    /** One tool call in a trace: the stage, the tool (or "unknown" for a name outside the six) and whether it applied. */
    public record TraceStep(String stage, String tool, boolean ok) {}

    /** What the control room may show: everything except the request MAC. */
    public record PublicView(String id, String day, long createdAt, int turnsUsed, List<Turn> turns) {}

    public PublicView publicView() {
        return new PublicView(id, day, createdAt, turnsUsed, turns);
    }
}
