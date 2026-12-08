package solutions.nimbos.portfolio.github;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.locks.ReentrantLock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.RestClient;
import solutions.nimbos.portfolio.AppProperties;
import tools.jackson.databind.JsonNode;

@RestController
@Tag(name = "profile")
public class GithubStatsController {

    public record GithubStats(boolean available, long total, long month, long today, List<Integer> days, String updated) {}

    private static final Logger log = LoggerFactory.getLogger(GithubStatsController.class);
    private static final Duration TTL = Duration.ofMinutes(15);
    private static final Duration RETRY_AFTER_FAILURE = Duration.ofMinutes(1);
    private static final String QUERY = """
            query($login: String!) { user(login: $login) { contributionsCollection { contributionCalendar {
              totalContributions weeks { contributionDays { date contributionCount } } } } } }""";

    private final AppProperties props;
    private final RestClient github;
    private final ReentrantLock lock = new ReentrantLock();
    private volatile GithubStats cached;
    private volatile Instant cachedAt = Instant.EPOCH;

    public GithubStatsController(AppProperties props, RestClient.Builder builder) {
        this.props = props;
        this.github = builder.baseUrl("https://api.github.com").build();
    }

    @GetMapping("/api/github-stats.json")
    @Operation(operationId = "getGithubStats", summary = "Public GitHub contributions (cached 15 min)")
    public ResponseEntity<GithubStats> stats() {
        return ResponseEntity.ok().cacheControl(CacheControl.maxAge(TTL).cachePublic()).body(current());
    }

    GithubStats current() {
        if (fresh()) return cached;
        if (!props.github().enabled()) return unavailable();
        // Single-flight: one refresh at a time; everyone else gets the stale copy instead of waiting.
        if (!lock.tryLock()) return cached != null ? cached : unavailable();
        try {
            if (fresh()) return cached;
            cached = fetch();
            cachedAt = Instant.now();
        } catch (RuntimeException e) {
            log.warn("GitHub stats refresh failed: {}", e.getMessage());
            // Back off instead of calling GitHub on every request while it fails.
            if (cached == null) cached = unavailable();
            cachedAt = Instant.now().minus(TTL).plus(RETRY_AFTER_FAILURE);
        } finally {
            lock.unlock();
        }
        return cached;
    }

    private boolean fresh() { return cached != null && Instant.now().isBefore(cachedAt.plus(TTL)); }

    private static GithubStats unavailable() { return new GithubStats(false, 0, 0, 0, List.of(), Instant.now().toString()); }

    private GithubStats fetch() {
        JsonNode body = github.post().uri("/graphql")
                .header("Authorization", "Bearer " + props.github().token())
                .body(Map.of("query", QUERY, "variables", Map.of("login", props.github().login())))
                .retrieve().body(JsonNode.class);
        JsonNode cal = body.path("data").path("user").path("contributionsCollection").path("contributionCalendar");
        List<JsonNode> days = new ArrayList<>();
        cal.path("weeks").forEach(w -> w.path("contributionDays").forEach(days::add));
        LocalDate today = LocalDate.now(ZoneOffset.UTC);
        List<JsonNode> last30 = days.stream().filter(d -> !LocalDate.parse(d.path("date").asString()).isBefore(today.minusDays(29))).toList();
        long month = last30.stream().mapToLong(d -> d.path("contributionCount").asLong()).sum();
        long todayCount = days.stream().filter(d -> d.path("date").asString().equals(today.toString()))
                .mapToLong(d -> d.path("contributionCount").asLong()).sum();
        return new GithubStats(true, cal.path("totalContributions").asLong(), month, todayCount,
                last30.stream().map(d -> d.path("contributionCount").asInt()).toList(), Instant.now().toString());
    }
}
