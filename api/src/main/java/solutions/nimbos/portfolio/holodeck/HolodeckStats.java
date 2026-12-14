package solutions.nimbos.portfolio.holodeck;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.locks.ReentrantLock;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;

import solutions.nimbos.portfolio.web.ApiException;

/**
 * The control room's numbers ({@code GET /api/holodeck/stats}), computed from the session traces the turns leave in
 * the {@link SessionStore} over the last {@link #WINDOW_DAYS} UTC days, and cached for {@link #CACHE_MS} per instance.
 * Traces carry no model text and only the filtered request, so nothing here can leak what the filter hid.
 * When the store can't be read, the last good answer is served, however old; with none yet, the request fails (503).
 */
public class HolodeckStats {

    private static final Logger log = LoggerFactory.getLogger(HolodeckStats.class);

    static final int WINDOW_DAYS = 7;
    static final int RECENT_SESSIONS = 20;
    static final long CACHE_MS = 5 * 60_000;

    public record Today(int sessions, int turns) {}

    /** A null is "not measured": no turn of that kind in the window. */
    public record Week(int sessions, int turns, Double costPerSessionUsd, Long latencyP50Ms, Long latencyP95Ms,
                       Double firstTryPassRate, Double meanFixUplift, int toolCalls, int blockedToolCalls,
                       int hiddenRequests, int capHits) {}

    /**
     * One turn as the control room shows it: the filtered request (absent when hidden), counts, scores, cost, and the
     * result as a signed link that replays it ({@link ShareLinks}; absent without a key or a result). The scene itself
     * travels only inside the link, so the response doesn't carry it twice.
     */
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    public record TraceTurn(int n, String status, long startedAt, String request, boolean hidden, int toolCalls, int blocked,
                            Integer checkScore, Integer checkScoreAfter, boolean fixed, Long latencyMs, double costUsd,
                            List<HolodeckSession.TraceStep> steps, String share) {}

    /** {@code id} is the first 6 characters of the session id: enough to tell sessions apart, not to address one. */
    public record TraceSession(String id, String day, long createdAt, int turnsUsed, List<TraceTurn> turns) {}

    public record Stats(long generatedAt, int windowDays, Today today, Week week, List<TraceSession> sessions) {}

    private final SessionStore store;
    private final int passScore;
    private final ShareLinks share;
    private final Clock clock;
    private final ReentrantLock lock = new ReentrantLock();
    private volatile Stats cached;

    public HolodeckStats(SessionStore store, int passScore, ShareLinks share, Clock clock) {
        this.store = store;
        this.passScore = passScore;
        this.share = share;
        this.clock = clock;
    }

    public Stats get() {
        Stats s = cached;
        if (s != null && clock.millis() - s.generatedAt() < CACHE_MS) return s;
        lock.lock(); // one reader refreshes; the others wait for it rather than listing the bucket too
        try {
            s = cached;
            if (s != null && clock.millis() - s.generatedAt() < CACHE_MS) return s;
            try {
                cached = s = compute();
            } catch (RuntimeException e) {
                log.warn("holodeck_stats_failed error={}", e.getClass().getSimpleName());
                if (s == null) throw ApiException.of(HttpStatus.SERVICE_UNAVAILABLE, "stats_unavailable", "The stats can't be read right now.");
            }
            return s;
        } finally {
            lock.unlock();
        }
    }

    Stats compute() {
        long now = clock.millis();
        List<String> days = new ArrayList<>();
        for (int i = 0; i < WINDOW_DAYS; i++) days.add(Instant.ofEpochMilli(now).atZone(ZoneOffset.UTC).toLocalDate().minusDays(i).toString());
        String today = days.getFirst();
        // A session counts once it has a turn: starting one costs nothing and claims no slot.
        List<HolodeckSession> sessions = store.recent(days).stream().filter(s -> !s.turns().isEmpty()).toList();
        Map<String, Integer> capHits = store.capHits(days);

        List<HolodeckSession.Turn> turns = sessions.stream().flatMap(s -> s.turns().stream()).filter(t -> !"open".equals(t.status())).toList();
        List<HolodeckSession.Turn> todays = sessions.stream().filter(s -> today.equals(s.day()))
                .flatMap(s -> s.turns().stream()).filter(t -> !"open".equals(t.status())).toList();
        List<Long> latencies = turns.stream().filter(t -> "done".equals(t.status())).map(HolodeckSession.Turn::latencyMs)
                .filter(Objects::nonNull).sorted().toList();
        List<Integer> firstScores = turns.stream().map(HolodeckSession.Turn::checkScore).filter(Objects::nonNull).toList();
        List<Integer> uplifts = turns.stream().filter(t -> t.fixed() && t.checkScore() != null && t.checkScoreAfter() != null)
                .map(t -> t.checkScoreAfter() - t.checkScore()).toList();
        // Spend includes turns still open (a visitor who left before the picture): their calls were paid.
        double cost = sessions.stream().flatMap(s -> s.turns().stream()).mapToDouble(HolodeckSession.Turn::costUsd).sum();

        Week week = new Week(sessions.size(), turns.size(), sessions.isEmpty() ? null : round(cost / sessions.size(), 6),
                percentile(latencies, 50), percentile(latencies, 95),
                firstScores.isEmpty() ? null : round((double) firstScores.stream().filter(s -> s >= passScore).count() / firstScores.size(), 4),
                uplifts.isEmpty() ? null : round(uplifts.stream().mapToInt(Integer::intValue).average().orElseThrow(), 2),
                turns.stream().mapToInt(HolodeckSession.Turn::toolCalls).sum(),
                turns.stream().mapToInt(HolodeckSession.Turn::blocked).sum(),
                (int) turns.stream().filter(HolodeckSession.Turn::hidden).count(),
                capHits.values().stream().mapToInt(Integer::intValue).sum());
        Today t = new Today((int) sessions.stream().filter(s -> today.equals(s.day())).count(), todays.size());
        List<TraceSession> recent = sessions.stream().limit(RECENT_SESSIONS).map(this::trace).toList();
        return new Stats(now, WINDOW_DAYS, t, week, recent);
    }

    private TraceSession trace(HolodeckSession s) {
        List<TraceTurn> turns = s.turns().stream().map(t -> new TraceTurn(t.n(), t.status(), t.startedAt(),
                t.hidden() ? null : t.request(), t.hidden() || t.request() == null, t.toolCalls(), t.blocked(), t.checkScore(),
                t.checkScoreAfter(), t.fixed(), t.latencyMs(), round(t.costUsd(), 6), t.steps(), link(t.result())))
                .toList();
        return new TraceSession(s.id().substring(0, Math.min(6, s.id().length())), s.day(), s.createdAt(), s.turnsUsed(), turns);
    }

    /** Signed once per refresh (every 5 minutes at most), so a page of 20 sessions costs a few milliseconds. */
    private String link(Scene result) {
        try {
            return share.link(result);
        } catch (RuntimeException e) {
            log.warn("holodeck_share_failed error={}", e.getClass().getSimpleName());
            return null;
        }
    }

    /** Nearest-rank percentile of sorted values; null when there are none. */
    static Long percentile(List<Long> sorted, int p) {
        if (sorted.isEmpty()) return null;
        int rank = (int) Math.ceil(p / 100.0 * sorted.size());
        return sorted.get(Math.max(0, rank - 1));
    }

    private static double round(double v, int places) {
        double f = Math.pow(10, places);
        return Math.round(v * f) / f;
    }
}
