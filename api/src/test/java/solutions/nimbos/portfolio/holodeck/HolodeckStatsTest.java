package solutions.nimbos.portfolio.holodeck;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.jupiter.api.Test;

import solutions.nimbos.portfolio.web.ApiException;
import tools.jackson.databind.ObjectMapper;

/** The control room's numbers from session traces: what counts, what's "not measured", the window, the cache. */
class HolodeckStatsTest {

    static final long NOW = Instant.parse("2026-12-14T10:00:00Z").toEpochMilli();
    static final long DAY = 86_400_000L;
    static final List<HolodeckSession.TraceStep> STEPS = List.of(
            new HolodeckSession.TraceStep("build", "spawn", true), new HolodeckSession.TraceStep("build", "unknown", false));

    static HolodeckSession.Turn turn(int n, String status, String request, Integer first, Integer after, Long latencyMs, double cost) {
        boolean fixed = after != null;
        return new HolodeckSession.Turn(n, status, NOW, request, request == null, 4, 1, first, after, fixed, latencyMs,
                900, 300, 0, 0, cost, 5000L, 1500L, fixed ? 3000L : null, fixed ? 1500L : null, STEPS, Scene.empty(), Scene.empty());
    }

    static HolodeckSession session(String id, long createdAt, HolodeckSession.Turn... turns) {
        String day = HolodeckService.day(createdAt);
        return new HolodeckSession(1, id, day, createdAt, createdAt + 7_200_000, turns.length, HolodeckSession.IDLE, createdAt,
                Scene.empty(), "mac-that-must-not-leak", List.of(turns));
    }

    /** A store that counts reads and can be made to fail. */
    static final class Counting implements SessionStore {
        final MemorySessionStore inner = new MemorySessionStore();
        final AtomicInteger reads = new AtomicInteger();
        boolean broken;

        @Override public Optional<Versioned> load(String day, String id) { return inner.load(day, id); }
        @Override public boolean create(HolodeckSession s) { return inner.create(s); }
        @Override public String replace(HolodeckSession s, String version) { return inner.replace(s, version); }
        @Override public boolean claimSlot(String day, String sessionId, int cap) { return inner.claimSlot(day, sessionId, cap); }
        @Override public void capHit(String day) { inner.capHit(day); }
        @Override public Map<String, Integer> capHits(List<String> days) { return inner.capHits(days); }
        @Override public List<HolodeckSession> recent(List<String> days) {
            reads.incrementAndGet();
            if (broken) throw new IllegalStateException("S3 is down");
            return inner.recent(days);
        }
    }

    final HolodeckServiceTest.Hand clock = new HolodeckServiceTest.Hand();
    final Counting store = new Counting();
    final HolodeckStats stats = new HolodeckStats(store, 7, Scripted.SHARE, clock);

    void seed() {
        store.create(session("today0000000000000000a", NOW - 3_600_000,
                turn(1, "done", "a server room on fire", 5, 8, 12_000L, 0.0020),
                turn(2, "done", null, 8, null, 7_000L, 0.0010)));
        store.create(session("today0000000000000000b", NOW - 60_000,
                turn(1, "failed", "a cat", null, null, 2_000L, 0.0005),
                turn(2, "open", null, null, null, null, 0.0001)));
        store.create(session("threedaysago0000000000", NOW - 3 * DAY,
                turn(1, "done", "a park at dawn", 4, 5, 20_000L, 0.0030),
                turn(2, "abandoned", "a bench", null, null, 1_000L, 0.0002)));
        store.create(session("eightdaysago0000000000", NOW - 8 * DAY, turn(1, "done", "too old", 9, null, 5_000L, 1.0)));
        store.create(session("startednevbuilt0000000", NOW - 120_000)); // started, never built: no slot, not a session
        store.capHit(HolodeckService.day(NOW));
        store.capHit(HolodeckService.day(NOW));
        store.capHit(HolodeckService.day(NOW - DAY));
        store.capHit(HolodeckService.day(NOW - 8 * DAY));
    }

    @Test
    void aggregatesTheLastSevenDaysOfFinishedTurns() {
        seed();
        HolodeckStats.Stats s = stats.get();
        assertThat(s.windowDays()).isEqualTo(7);
        assertThat(s.today()).isEqualTo(new HolodeckStats.Today(2, 3));
        HolodeckStats.Week w = s.week();
        assertThat(w.sessions()).isEqualTo(3);
        assertThat(w.turns()).as("the open turn is still running").isEqualTo(5);
        assertThat(w.costPerSessionUsd()).as("the open turn's calls were paid too")
                .isCloseTo((0.0020 + 0.0010 + 0.0005 + 0.0001 + 0.0030 + 0.0002) / 3, org.assertj.core.data.Offset.offset(1e-6));
        assertThat(w.latencyP50Ms()).as("done turns only: 7, 12, 20 s").isEqualTo(12_000L);
        assertThat(w.latencyP95Ms()).isEqualTo(20_000L);
        assertThat(w.firstTryPassRate()).as("8 passes; 5 and 4 don't").isEqualTo(0.3333);
        assertThat(w.meanFixUplift()).as("(8-5 + 5-4) / 2").isEqualTo(2.0);
        assertThat(w.toolCalls()).isEqualTo(20);
        assertThat(w.blockedToolCalls()).isEqualTo(5);
        assertThat(w.hiddenRequests()).isEqualTo(1);
        assertThat(w.capHits()).as("the 8-day-old one is outside the window").isEqualTo(3);
    }

    @Test
    void tracesShowFilteredRequestsAndShortIdsNewestFirstAndNoSecrets() throws Exception {
        seed();
        HolodeckStats.Stats s = stats.get();
        assertThat(s.sessions()).extracting(HolodeckStats.TraceSession::id).containsExactly("today0", "today0", "threed");
        HolodeckStats.TraceSession first = s.sessions().get(1);
        assertThat(first.turns()).extracting(HolodeckStats.TraceTurn::request).containsExactly("a server room on fire", null);
        assertThat(first.turns().get(1).hidden()).isTrue();
        assertThat(s.sessions().getFirst().turns()).extracting(HolodeckStats.TraceTurn::status).containsExactly("failed", "open");
        // "Replay this scene" carries the result signed, so the page can show it without asking the API.
        String share = first.turns().getFirst().share();
        assertThat(ShareLinks.verify(share, Scripted.SHARE_KEYS.getPublic())).isTrue();
        assertThat(ShareLinks.scene(share, Scripted.JSON)).isEqualTo(Scene.empty());
        String body = new ObjectMapper().writeValueAsString(s);
        assertThat(body).doesNotContain("mac-that-must-not-leak", "requestMac", "inputTokens", "today0000000000000000a", "too old");
    }

    @Test
    void withoutAShareKeyTracesCarryNoLink() throws Exception {
        seed();
        HolodeckStats.Stats s = new HolodeckStats(store, 7, ShareLinks.none(Scripted.JSON), clock).get();
        assertThat(s.sessions()).flatExtracting(HolodeckStats.TraceSession::turns).extracting(HolodeckStats.TraceTurn::share).containsOnlyNulls();
        assertThat(new ObjectMapper().writeValueAsString(s)).doesNotContain("\"share\"");
    }

    @Test
    void nothingMeasuredIsNullNotZero() {
        HolodeckStats.Week w = stats.get().week();
        assertThat(w.sessions()).isZero();
        assertThat(w.costPerSessionUsd()).isNull();
        assertThat(w.latencyP50Ms()).isNull();
        assertThat(w.firstTryPassRate()).isNull();
        assertThat(w.meanFixUplift()).isNull();
    }

    @Test
    void readsTheStoreAtMostOnceEveryFiveMinutesAndServesTheLastGoodAnswerWhenItFails() {
        seed();
        HolodeckStats.Stats a = stats.get();
        clock.now += HolodeckStats.CACHE_MS - 1;
        assertThat(stats.get()).isSameAs(a);
        assertThat(store.reads).hasValue(1);
        clock.now += 1;
        store.broken = true;
        assertThat(stats.get()).as("stale but available").isSameAs(a);
        assertThat(store.reads).hasValue(2);
        store.broken = false;
        assertThat(stats.get().generatedAt()).isEqualTo(clock.now);
    }

    @Test
    void withNoAnswerYetAFailingStoreIsA503() {
        store.broken = true;
        assertThatThrownBy(stats::get).isInstanceOf(ApiException.class)
                .satisfies(e -> assertThat(((ApiException) e).getStatusCode().value()).isEqualTo(503));
    }

    @Test
    void percentileIsNearestRank() {
        assertThat(HolodeckStats.percentile(List.of(), 50)).isNull();
        assertThat(HolodeckStats.percentile(List.of(10L), 95)).isEqualTo(10L);
        assertThat(HolodeckStats.percentile(List.of(1L, 2L, 3L, 4L), 50)).isEqualTo(2L);
        assertThat(HolodeckStats.percentile(java.util.stream.LongStream.rangeClosed(1, 100).boxed().toList(), 95)).isEqualTo(95L);
    }
}
