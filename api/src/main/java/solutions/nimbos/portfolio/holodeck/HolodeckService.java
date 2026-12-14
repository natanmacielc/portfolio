package solutions.nimbos.portfolio.holodeck;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.function.Function;
import java.util.stream.Collectors;
import com.anthropic.errors.OverloadedException;
import com.anthropic.errors.RateLimitException;
import com.anthropic.errors.ServiceUnavailableException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import solutions.nimbos.portfolio.Keys;
import solutions.nimbos.portfolio.holodeck.HolodeckSession.Turn;
import solutions.nimbos.portfolio.holodeck.SessionStore.Versioned;
import solutions.nimbos.portfolio.web.ApiException;
import solutions.nimbos.portfolio.web.GlobalLimits;

/**
 * One visitor turn, in the order the browser drives it:
 * <ol>
 *   <li>{@link #start}: a session token (no model call, no daily slot yet);</li>
 *   <li>{@link #openTurn} + {@link #build}: the agent builds, each step streamed; the browser is asked for a picture.
 *       A session's first turn claims one of the day's slots; with none left it is refused as {@code resting} (409),
 *       which the page shows as "the Holodeck is resting" with recorded runs, never as an error;</li>
 *   <li>{@link #openLook} + {@link #look}: the self-check scores the picture. Under the pass score on the first look,
 *       one fix round runs and the browser is asked for a second picture; otherwise the turn ends.</li>
 * </ol>
 * Each {@code open*} checks everything a request can get wrong (token, order, turn count, picture) and moves the
 * session to a busy phase with a conditional write before any model call, so a duplicate request fails instead of
 * paying twice. Every turn ends with one {@code holodeck_turn} log line, which never contains the request.
 */
public final class HolodeckService {

    private static final Logger log = LoggerFactory.getLogger(HolodeckService.class);

    /** What the browser hears while a stage runs. */
    public interface Events {
        default void narration(String stage, String line) {}
        default void step(String stage, StepView step) {}
        /** Render {@code scene} and send its picture to {@code /look}. */
        default void look(String stage, Scene scene) {}
        default void check(String stage, SelfCheck.Verdict verdict) {}
        default void done(Done done) {}
        default void error(String code, String detail) {}
    }

    /** One tool call and what it changed: objects added or changed, ids removed, the light or camera if they changed. */
    public record StepView(String tool, boolean ok, String message, List<Scene.Obj> objects, List<String> removed,
                           Scene.Light light, Scene.Camera camera) {}

    public record Done(int turn, int turnsLeft, String status, Integer checkScore, Integer checkScoreAfter, boolean fixed,
                       long latencyMs, double costUsd, Scene scene, String share) {}

    public record Start(String token, int turnsLeft, long expiresAt) {}

    public record OpenTurn(HolodeckSession session, String version, String request) {}

    public record OpenLook(HolodeckSession session, String version, String request, byte[] jpeg, boolean after) {}

    private final HolodeckAgent agent;
    private final SelfCheck selfCheck;
    private final PublicFilter filter;
    private final SessionStore store;
    private final SessionToken tokens;
    private final byte[] macKey;
    private final GlobalLimits limits;
    private final int sessionsPerDay;
    private final HolodeckProperties props;
    private final ShareLinks share;
    private final Clock clock;
    private final ExecutorService screens = Executors.newVirtualThreadPerTaskExecutor();
    // NativePRNG mixes fresh /dev/urandom bytes into every call: SnapStart-restored instances still differ.
    private final SecureRandom random = new SecureRandom();

    public HolodeckService(HolodeckAgent agent, SelfCheck selfCheck, PublicFilter filter, SessionStore store, SessionToken tokens,
                           byte[] macKey, GlobalLimits limits, int sessionsPerDay, HolodeckProperties props, ShareLinks share,
                           Clock clock) {
        this.agent = agent;
        this.selfCheck = selfCheck;
        this.filter = filter;
        this.store = store;
        this.tokens = tokens;
        this.macKey = macKey;
        this.limits = limits;
        this.sessionsPerDay = sessionsPerDay;
        this.props = props;
        this.share = share;
        this.clock = clock;
    }

    // --- session ----------------------------------------------------------------------------------------------------

    public Start start() {
        long now = clock.millis();
        String id = newId();
        HolodeckSession s = HolodeckSession.start(id, day(now), now, now + props.sessionMinutes() * 60_000L);
        if (!store.create(s)) throw new IllegalStateException("session id collision");
        return new Start(tokens.issue(new SessionToken.Claims(id, s.day(), s.expiresAt())), props.turnsPerSession(), s.expiresAt());
    }

    /**
     * The day's slot for a session's first turn: this instance's ceiling first (no network), then the one shared by
     * every instance. A session that never builds takes none, so starting sessions can't use up the day.
     */
    private void claimSlot(HolodeckSession s, long now) {
        String day = day(now);
        if (limits.tryAcquire(GlobalLimits.HOLODECK) && store.claimSlot(day, s.id(), sessionsPerDay)) return;
        try {
            store.capHit(day);
        } catch (RuntimeException e) {
            log.warn("holodeck_store_failed op=cap_hit error={}", e.getClass().getSimpleName());
        }
        throw ApiException.of(HttpStatus.CONFLICT, "resting", "The Holodeck is resting: today's sessions are used up.");
    }

    // --- build --------------------------------------------------------------------------------------------------------

    public OpenTurn openTurn(String token, String request) {
        long now = clock.millis();
        Versioned v = session(token, now);
        HolodeckSession s = v.session();
        if (s.busy(now)) throw busy();
        String normalized = HolodeckAgent.normalize(request);
        if (normalized.isEmpty()) throw ApiException.badRequest("request must not be blank");
        // The visitor never sent the picture (or a request died): close that turn, so its cost is still logged, even
        // when it was the session's last.
        Turn unfinished = s.current();
        Turn abandoned = unfinished != null && "open".equals(unfinished.status()) ? unfinished.end("abandoned", now) : null;
        if (abandoned != null) s = s.close(abandoned, now);
        if (s.turnsUsed() >= props.turnsPerSession()) {
            if (abandoned != null) {
                save(s, v.version());
                logTurn(s, abandoned);
            }
            throw ApiException.of(HttpStatus.CONFLICT, "session_spent", "This session used its " + props.turnsPerSession() + " turns. Start a new one.");
        }
        if (s.turns().isEmpty()) claimSlot(s, now);
        HolodeckSession opened = s.open(Turn.open(s.turnsUsed() + 1, now), mac(normalized), now);
        String version = save(opened, v.version());
        if (abandoned != null) logTurn(opened, abandoned); // only once the close is stored, so it is never logged twice
        return new OpenTurn(opened, version, normalized);
    }

    public void build(OpenTurn open, Events events) {
        HolodeckSession s = open.session();
        Future<PublicFilter.Result> screened = screens.submit(() -> filter.screen(open.request()));
        Turn turn = s.current();
        HolodeckAgent.Result built;
        try {
            built = agent.build(open.request(), s.scene(), listener("build", s.scene(), events));
        } catch (RuntimeException e) {
            PublicFilter.Result pub = screen(screened);
            fail(s, paid(turn.request(pub.text()).usage(pub.usage(), pub.costUsd()), "build", e), open.version(), "build", e, events);
            return;
        }
        PublicFilter.Result pub = screen(screened);
        turn = turn.request(pub.text()).usage(pub.usage(), pub.costUsd()).stage("build", built);
        HolodeckSession next = s.withCurrent(turn).withScene(built.scene()).phase(HolodeckSession.LOOK, clock.millis());
        if (saveOrStop(next, open.version(), events) == null) return;
        events.look("build", built.scene());
    }

    // --- look (and fix) -----------------------------------------------------------------------------------------------

    public OpenLook openLook(String token, String request, String image) {
        long now = clock.millis();
        Versioned v = session(token, now);
        HolodeckSession s = v.session();
        boolean after = HolodeckSession.LOOK_AFTER.equals(s.phase());
        if (!after && !HolodeckSession.LOOK.equals(s.phase())) {
            if (s.busy(now)) throw busy();
            throw ApiException.of(HttpStatus.CONFLICT, "out_of_order", "No picture is expected now: start a turn first.");
        }
        String normalized = HolodeckAgent.normalize(request);
        if (s.requestMac() == null || !Keys.verify(macKey, normalized, s.requestMac())) {
            throw ApiException.badRequest("request differs from the one this turn was built for");
        }
        byte[] jpeg = decode(image);
        try {
            SelfCheck.validate(jpeg, props.maxImageBytes());
        } catch (SelfCheck.BadImage e) {
            throw ApiException.of(HttpStatus.BAD_REQUEST, "bad_image", e.getMessage());
        }
        HolodeckSession checking = s.phase(after ? HolodeckSession.CHECKING_AFTER : HolodeckSession.CHECKING, now);
        return new OpenLook(checking, save(checking, v.version()), normalized, jpeg, after);
    }

    public void look(OpenLook open, Events events) {
        HolodeckSession s = open.session();
        String stage = open.after() ? "after" : "first";
        Turn turn = s.current();
        SelfCheck.Result r;
        try {
            r = selfCheck.check(open.request(), open.jpeg());
        } catch (SelfCheck.BadVerdict e) {
            // An answer outside the verdict schema is discarded: no score, no fix, the turn ends.
            turn = turn.usage(e.usage(), e.usage().costUsd(props.pricing())).check(open.after(), null, 0);
            finish(s.withCurrent(turn), open.version(), "done", events);
            return;
        } catch (RuntimeException e) {
            fail(s, turn, open.version(), "check", e, events);
            return;
        }
        turn = turn.usage(r.usage(), r.costUsd()).check(open.after(), r.verdict().score(), r.latencyMs());
        events.check(stage, r.verdict());
        if (open.after() || r.verdict().score() >= props.passScore()) {
            finish(s.withCurrent(turn), open.version(), "done", events);
            return;
        }
        HolodeckSession fixing = s.withCurrent(turn).phase(HolodeckSession.FIXING, clock.millis());
        String version = saveOrStop(fixing, open.version(), events);
        if (version == null) return;
        HolodeckAgent.Result fixed;
        try {
            fixed = agent.fix(open.request(), s.scene(), r.verdict(), listener("fix", s.scene(), events));
        } catch (RuntimeException e) {
            fail(fixing, paid(turn, "fix", e), version, "fix", e, events);
            return;
        }
        turn = turn.stage("fix", fixed);
        HolodeckSession next = fixing.withCurrent(turn).withScene(fixed.scene()).phase(HolodeckSession.LOOK_AFTER, clock.millis());
        if (saveOrStop(next, version, events) == null) return;
        events.look("fix", fixed.scene());
    }

    // --- endings ------------------------------------------------------------------------------------------------------

    private void finish(HolodeckSession s, String version, String status, Events events) {
        long now = clock.millis();
        Turn t = s.current().end(status, now);
        HolodeckSession closed = s.close(t, now);
        if (saveOrStop(closed, version, events) == null) return;
        logTurn(closed, t); // after the save: a turn that isn't stored closed will be logged once, as abandoned
        events.done(new Done(t.n(), props.turnsPerSession() - closed.turnsUsed(), status, t.checkScore(), t.checkScoreAfter(),
                t.fixed(), t.latencyMs(), t.costUsd(), closed.scene(), shareOf(closed.scene())));
    }

    /** A signed link to the scene, or null: a link that can't be made must not cost the visitor the turn's result. */
    private String shareOf(Scene scene) {
        try {
            return share.link(scene);
        } catch (RuntimeException e) {
            log.warn("holodeck_share_failed error={}", e.getClass().getSimpleName());
            return null;
        }
    }

    private void fail(HolodeckSession s, Turn turn, String version, String stage, RuntimeException e, Events events) {
        // The class only: provider messages are not ours to log, and nothing here may echo the request.
        Throwable cause = e instanceof HolodeckAgent.Failed f ? f.getCause() : e;
        log.warn("holodeck_failed stage={} error={}", stage, cause.getClass().getSimpleName());
        long now = clock.millis();
        Turn t = turn.end("failed", now);
        HolodeckSession closed = s.withCurrent(t).close(t, now);
        try {
            if (store.replace(closed, version) != null) logTurn(closed, t);
        } catch (RuntimeException se) {
            // Not stored: the next turn closes it as abandoned and logs it then.
            log.warn("holodeck_store_failed op=fail error={}", se.getClass().getSimpleName());
        }
        boolean busy = cause instanceof RateLimitException || cause instanceof OverloadedException || cause instanceof ServiceUnavailableException;
        events.error(busy ? "busy" : "upstream_unavailable", busy
                ? "The Holodeck is busy right now. Try again in a minute."
                : "That turn could not be finished. Try again in a moment.");
    }

    /** {@code turn} plus what a failed stage had already done and paid for (its calls, refused ones included). */
    private static Turn paid(Turn turn, String stage, RuntimeException e) {
        return e instanceof HolodeckAgent.Failed f ? turn.stage(stage, f.partial()) : turn;
    }

    /**
     * {@code holodeck_turn session= turn= tools= blocked= check_score= check_score_after= fixed= latency_ms=
     * input_tokens= output_tokens= cost_usd=}, plus the turn's status and whether its request is hidden. Never the
     * request, the narration or the self-check's findings.
     */
    private void logTurn(HolodeckSession s, Turn t) {
        log.info("holodeck_turn session={} turn={} tools={} blocked={} check_score={} check_score_after={} fixed={} latency_ms={} "
                        + "input_tokens={} output_tokens={} cost_usd={} status={} hidden={}",
                s.id(), t.n(), t.toolCalls(), t.blocked(), dash(t.checkScore()), dash(t.checkScoreAfter()), t.fixed(),
                t.latencyMs() == null ? "-" : t.latencyMs(), t.inputTokens(), t.outputTokens(),
                String.format(java.util.Locale.ROOT, "%.6f", t.costUsd()), t.status(), t.hidden());
    }

    private static Object dash(Integer v) { return v == null ? "-" : v; }

    // --- helpers ------------------------------------------------------------------------------------------------------

    private Versioned session(String token, long now) {
        SessionToken.Claims c = tokens.read(token, now).orElseThrow(HolodeckService::invalid);
        Versioned v = store.load(c.day(), c.id()).orElseThrow(HolodeckService::invalid);
        if (v.session().expiresAt() <= now) throw invalid();
        return v;
    }

    private static ApiException invalid() {
        return ApiException.of(HttpStatus.UNAUTHORIZED, "invalid_session", "The session is unknown or expired. Start a new one.");
    }

    private static ApiException busy() {
        return ApiException.of(HttpStatus.CONFLICT, "session_busy", "This session is still working on the last step.");
    }

    private String save(HolodeckSession s, String version) {
        String next = store.replace(s, version);
        if (next == null) throw busy();
        return next;
    }

    /** For the async half: a lost race ends the stream with an error instead of throwing into nowhere. */
    private String saveOrStop(HolodeckSession s, String version, Events events) {
        String next = store.replace(s, version);
        if (next == null) events.error("session_busy", "This session changed while the step ran. Start the turn again.");
        return next;
    }

    private PublicFilter.Result screen(Future<PublicFilter.Result> f) {
        try {
            return f.get();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (ExecutionException e) {
            // fall through: hidden
        }
        return new PublicFilter.Result(null, "unavailable", HolodeckModel.Usage.NONE, 0);
    }

    private String mac(String normalized) { return Keys.sign(macKey, normalized); }

    private static byte[] decode(String image) {
        if (image == null) throw ApiException.of(HttpStatus.BAD_REQUEST, "bad_image", "no image");
        String b64 = image.startsWith("data:image/jpeg;base64,") ? image.substring("data:image/jpeg;base64,".length()) : image;
        try {
            return Base64.getDecoder().decode(b64);
        } catch (IllegalArgumentException e) {
            throw ApiException.of(HttpStatus.BAD_REQUEST, "bad_image", "the image is not base64");
        }
    }

    private String newId() {
        byte[] b = new byte[16];
        random.nextBytes(b);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(b);
    }

    static String day(long millis) {
        return Instant.ofEpochMilli(millis).atZone(ZoneOffset.UTC).toLocalDate().toString();
    }

    /** Streams each step with what it changed, so the browser can grow the scene piece by piece. */
    private static HolodeckAgent.Listener listener(String stage, Scene start, Events events) {
        return new HolodeckAgent.Listener() {
            private Scene before = start;

            @Override
            public void narration(String line) { events.narration(stage, line); }

            @Override
            public void step(HolodeckAgent.Step step) {
                events.step(stage, diff(step, before));
                before = step.scene();
            }
        };
    }

    static StepView diff(HolodeckAgent.Step step, Scene before) {
        Scene after = step.scene();
        Map<String, Scene.Obj> old = before.objects().stream().collect(Collectors.toMap(Scene.Obj::id, Function.identity()));
        List<Scene.Obj> changed = new ArrayList<>();
        for (Scene.Obj o : after.objects()) if (!o.equals(old.remove(o.id()))) changed.add(o);
        String tool = SceneOps.TOOLS.contains(step.tool()) ? step.tool() : "unknown";
        return new StepView(tool, step.ok(), step.message(), changed, List.copyOf(old.keySet()),
                Objects.equals(before.light(), after.light()) ? null : after.light(),
                Objects.equals(before.camera(), after.camera()) ? null : after.camera());
    }
}
