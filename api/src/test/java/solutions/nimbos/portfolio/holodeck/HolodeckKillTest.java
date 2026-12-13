package solutions.nimbos.portfolio.holodeck;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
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
 * Then open {@code api/build/holodeck-kill/blind.html} first, then {@code review.html}; {@code report.json} has the numbers.
 * The test passes when the run completed; whether the Holodeck passes the kill test is Natan's call ({@link KillRun#RULE}).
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
        List<HolodeckEvals.Case> cases = HolodeckEvals.kill(mapper);
        assertThat(cases).hasSize(5);
        Path repo = Path.of("..").toAbsolutePath().normalize();
        Path dir = Path.of("build/holodeck-kill").toAbsolutePath();
        clean(dir);
        var renderer = new KillRun.NodeRenderer(repo, mapper);
        assertThat(renderer.shot(Scene.empty(), dir, "preflight")).as("renderer preflight").isNotEmpty();

        Map<String, Object> report = new KillRun(new Metered(model), ops, catalogue, props, mapper, renderer, dir, KillRun.unpredictable())
                .run(cases, KillRun.today());
        System.out.printf("holodeck kill: prompts=%s errors=%s fixRounds=%s meanUplift=%s costUsd=%s → %s%n", report.get("prompts"),
                report.get("errors"), report.get("fixRounds"), report.get("meanUplift"), report.get("costUsd"), dir);
        assertThat(report.get("errors")).as("a stage failed, so the run is inconclusive: see report.json and re-run").isEqualTo(0);
    }

    private static void clean(Path dir) throws IOException {
        if (Files.exists(dir)) {
            try (Stream<Path> files = Files.walk(dir)) {
                for (Path p : files.sorted(Comparator.reverseOrder()).toList()) Files.delete(p);
            }
        }
        Files.createDirectories(dir.resolve("blind"));
    }
}
