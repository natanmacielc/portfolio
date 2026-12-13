package solutions.nimbos.portfolio.holodeck;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import tools.jackson.databind.ObjectMapper;

/**
 * The Holodeck's week-1 kill test (ITEM-0009): the 5 prompts marked {@code kill} in {@code content/evals/holodeck.json},
 * one turn each (build → look → fix if under the pass score → look), on the real model and the site's renderer.
 * <p><b>Costs money</b> (estimate ≈ US$ 0.01-0.02, at most ≈ US$ 0.04 if every stage uses both rounds and the full output
 * ceiling). Natan runs it, with the key of the Holodeck's own Anthropic workspace (hard monthly limit set there):
 * <pre>cd api && HOLODECK_EVAL=1 HOLODECK_API_KEY=… ./gradlew test --rerun --tests '*HolodeckKillTest' 2>&1 | grep -E "FAILED|BUILD"</pre>
 * Each run writes a new folder, {@code api/build/holodeck-kill/<date-time>/}: open {@code blind.html} first, then
 * {@code review.html}; {@code report.json} has the numbers. Earlier runs are never deleted. If a prompt errored, re-run
 * only it with {@code HOLODECK_KILL_ONLY=<id>[,<id>]}. The run stops at the first error that would recur on every
 * prompt (bad request, auth, renderer). The test passes when the run completed; whether the Holodeck passes the kill
 * test is Natan's call ({@link KillRun#RULE}).
 */
@EnabledIfEnvironmentVariable(named = "HOLODECK_EVAL", matches = "1")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE, properties = "app.holodeck.enabled=true")
class HolodeckKillTest {

    @Autowired HolodeckModel model;
    @Autowired SceneOps ops;
    @Autowired Catalogue catalogue;
    @Autowired HolodeckProperties props;
    @Autowired ObjectMapper mapper;

    @Test
    void killTest() throws IOException {
        // Before any paid call: the Holodeck's own key, the real client, five prompts, and a renderer that works.
        assertThat(props.hasKey()).as("set HOLODECK_API_KEY to the Holodeck workspace key (never Ask's)").isTrue();
        assertThat(model).isInstanceOf(ClaudeHolodeckModel.class);
        List<HolodeckEvals.Case> cases = only(HolodeckEvals.kill(mapper), System.getenv("HOLODECK_KILL_ONLY"));
        Path repo = Path.of("..").toAbsolutePath().normalize();
        Path dir = Path.of("build/holodeck-kill", LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss"))).toAbsolutePath();
        Files.createDirectories(dir.resolve("blind"));
        var renderer = new KillRun.NodeRenderer(repo, mapper);
        assertThat(renderer.shot(Scene.empty(), dir, "preflight")).as("renderer preflight").isNotEmpty();

        Map<String, Object> report = new KillRun(new Metered(model), ops, catalogue, props, mapper, renderer, dir, KillRun.unpredictable(), true)
                .run(cases, KillRun.today());
        System.out.printf("holodeck kill: prompts=%s errors=%s notRun=%s upliftRule=%s costUsd=%s → %s%n", report.get("prompts"),
                report.get("errors"), report.get("notRun"), report.get("upliftRule"), report.get("costUsd"), dir);
        assertThat(report.get("errors")).as("a stage failed, so the run is inconclusive: see %s/report.json and re-run those ids "
                + "with HOLODECK_KILL_ONLY", dir).isEqualTo(0);
    }

    /** All five, or the ones named in {@code HOLODECK_KILL_ONLY} (comma-separated kill ids; anything else is refused). */
    static List<HolodeckEvals.Case> only(List<HolodeckEvals.Case> kill, String ids) {
        assertThat(kill).hasSize(5);
        if (ids == null || ids.isBlank()) return kill;
        List<String> wanted = Arrays.stream(ids.split(",")).map(String::strip).filter(x -> !x.isEmpty()).toList();
        assertThat(kill.stream().map(HolodeckEvals.Case::id).toList()).as("HOLODECK_KILL_ONLY names kill prompts only").containsAll(wanted);
        return kill.stream().filter(c -> wanted.contains(c.id())).toList();
    }
}
