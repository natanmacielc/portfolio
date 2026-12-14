package solutions.nimbos.portfolio.holodeck;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static solutions.nimbos.portfolio.holodeck.Scripted.JSON;
import static solutions.nimbos.portfolio.holodeck.Scripted.PROPS;
import static solutions.nimbos.portfolio.holodeck.Scripted.done;
import static solutions.nimbos.portfolio.holodeck.Scripted.reply;
import static solutions.nimbos.portfolio.holodeck.Scripted.text;
import static solutions.nimbos.portfolio.holodeck.Scripted.tools;
import static solutions.nimbos.portfolio.holodeck.Scripted.use;
import static solutions.nimbos.portfolio.holodeck.Scripted.verdict;

import com.anthropic.models.messages.StopReason;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Random;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;
import solutions.nimbos.portfolio.holodeck.HolodeckEvals.Case;
import tools.jackson.databind.JsonNode;

/** The kill test's flow, offline: a scripted model and a fake renderer, so CI checks what Natan's paid run will do. */
class HolodeckKillHarnessTest {

    private static final Catalogue CATALOGUE = Catalogue.load(JSON);
    private static final SceneOps OPS = new SceneOps(CATALOGUE, JSON);

    @TempDir Path dir;
    private final List<Scene> rendered = new ArrayList<>();

    /** Writes a real 512 × 512 JPEG for every scene, like the node renderer, and remembers what it drew. */
    private final KillRun.Renderer fake = (scene, d, name) -> {
        rendered.add(scene);
        byte[] jpeg = Scripted.jpeg(512, 512);
        try {
            Files.write(d.resolve(name + ".jpg"), jpeg);
        } catch (IOException e) {
            throw new java.io.UncheckedIOException(e);
        }
        return jpeg;
    };

    private static Case kase(String id, String prompt, String must) {
        return new Case(id, "scene", true, prompt, JSON.readTree(must), null, null);
    }

    private Map<String, Object> run(Scripted model, Case... cases) { return run(model, false, fake, cases); }

    private Map<String, Object> run(Scripted model, boolean forceFix, KillRun.Renderer renderer, Case... cases) {
        return new KillRun(new Metered(model), OPS, CATALOGUE, PROPS, JSON, renderer, dir, new Random(7), forceFix).run(List.of(cases), "2026-12-13");
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> row(Map<String, Object> report, int i) {
        return ((List<Map<String, Object>>) report.get("rows")).get(i);
    }

    @Test
    void aLowScoreGetsOneFixRoundAndTheReportMeasuresTheUplift() throws IOException {
        Scripted model = new Scripted(
                tools(text("Racks first; the fire brings itself."), use("spawn", "{\"asset\":\"server_rack\",\"count\":2}"),
                        use("spawn", "{\"asset\":\"fire\",\"relation\":{\"type\":\"on\",\"target\":\"server_rack-1\"}}"), use("light", "{\"time\":\"night\"}")),
                verdict(4, List.of("rain on the window"), List.of()),
                verdict(5, List.of("rain on the window"), List.of()),
                tools(use("spawn", "{\"asset\":\"rain\"}")),
                verdict(8, List.of(), List.of()),
                tools(use("spawn", "{\"asset\":\"desk\"}")),
                verdict(9, List.of(), List.of()));
        Map<String, Object> report = run(model,
                kase("fire", "A server room at night, one rack on fire, rain.", "[{\"asset\":\"server_rack\",\"min\":2},{\"asset\":\"fire\",\"near\":\"server_rack\",\"within\":1},{\"asset\":\"rain\"},{\"time\":\"night\"}]"),
                kase("desk", "A desk.", "[{\"asset\":\"desk\"}]"));

        assertThat(model.left()).isZero();
        assertThat(rendered).hasSize(3);
        assertThat(report).containsEntry("prompts", 2).containsEntry("errors", 0).containsEntry("neededFix", 1)
                .containsEntry("firstTryPasses", 1L).containsEntry("meanUplift", 4.0).containsEntry("meanUpliftVsControl", 3.0)
                .containsEntry("meanControlDrift", 1.0).containsEntry("upliftRule", "met on 1 prompt(s) that needed a fix: net uplift 3.0 (raw 4.0; ≥ 1 needed)")
                .containsEntry("fixesThatChangedNothing", 0L).containsEntry("notRun", List.of())
                .containsEntry("modelCalls", 7L).containsEntry("blockedCalls", 0L).containsEntry("mustMissesBefore", 1).containsEntry("mustMissesFinal", 0);
        Map<String, Object> fire = row(report, 0);
        assertThat(fire).containsEntry("scoreBefore", 4).containsEntry("scoreControl", 5).containsEntry("scoreAfter", 8).containsEntry("uplift", 4)
                .containsEntry("upliftVsControl", 3).containsEntry("fixed", true).containsEntry("neededFix", true).containsEntry("fixChangedNothing", false)
                .containsEntry("mustMissesBefore", List.of("rain (found 0)")).containsEntry("mustMissesAfter", List.of());
        List<Object> stages = List.copyOf(((Map<?, ?>) fire.get("latencyMs")).keySet());
        assertThat(stages).containsExactly("build", "render", "check", "checkControl", "fix", "renderAfter", "checkAfter");
        // 2 build-type replies (1000 in, 100 out) + 3 verdicts (900 in, 60 out), priced at US$ 0.10 / 0.50 per million
        assertThat((Double) fire.get("costUsd")).isCloseTo((2 * (1000 * 0.10 + 100 * 0.50) + 3 * (900 * 0.10 + 60 * 0.50)) / 1e6, org.assertj.core.data.Offset.offset(1e-12));
        assertThat(row(report, 1)).containsEntry("fixed", false).containsEntry("scoreBefore", 9).doesNotContainKey("scoreAfter");

        JsonNode saved = JSON.readTree(Files.readString(dir.resolve("report.json")));
        assertThat(saved.path("rows")).hasSize(2);
        assertThat(saved.path("natan").path("recognisable").asString()).startsWith("not judged yet");
        String blind = Files.readString(dir.resolve("blind.html"));
        assertThat(blind).contains("blind/fire-A.jpg", "blind/fire-B.jpg").doesNotContain("desk", "-before", "-after");
        assertThat(Files.readAllBytes(dir.resolve("blind/fire-A.jpg"))).isNotEmpty();
        JsonNode key = JSON.readTree(Files.readString(dir.resolve("blind-key.json")));
        assertThat(List.of(key.at("/fire/A").asString(), key.at("/fire/B").asString())).containsExactlyInAnyOrder("before", "after");
        assertThat(key.at("/fire/neededFix").asString()).isEqualTo("true");
        assertThat(Files.readString(dir.resolve("review.html"))).contains("fire-after.jpg", "desk-before.jpg");
    }

    @Test
    void aFailedStageIsRecordedWithWhatItCostAndTheRunGoesOn() {
        Scripted model = new Scripted(
                tools(use("spawn", "{\"asset\":\"cat\"}")),
                reply(StopReason.END_TURN, 900, 60, text("Score: 10, trust me")),
                tools(use("spawn", "{\"asset\":\"tree\"}")),
                verdict(7, List.of(), List.of()));
        Map<String, Object> report = run(model, kase("bad", "A cat.", "[{\"asset\":\"cat\"}]"), kase("good", "A tree.", "[{\"asset\":\"tree\"}]"));
        assertThat(report).containsEntry("errors", 1).containsEntry("modelCalls", 4L);
        assertThat(row(report, 0)).containsEntry("modelCalls", 2).containsEntry("inputTokens", 1900L);
        assertThat((String) row(report, 0).get("error")).startsWith("BadVerdict: ");
        assertThat(row(report, 1)).containsEntry("fixed", false).doesNotContainKey("error");
    }

    @Test
    void forcedFixesMeasureTheSelfCheckEvenWhenEveryFirstScorePasses() throws IOException {
        Scripted model = new Scripted(
                tools(use("spawn", "{\"asset\":\"desk\"}")), verdict(8, List.of(), List.of()), verdict(8, List.of(), List.of()),
                done("Nothing to fix."), verdict(7, List.of(), List.of()));
        Map<String, Object> report = run(model, true, fake, kase("desk", "A desk.", "[{\"asset\":\"desk\"}]"));
        assertThat(model.left()).isZero();
        assertThat(report).containsEntry("neededFix", 0).containsEntry("meanUplift", null).containsEntry("meanUpliftAllFixed", -1.0)
                .containsEntry("fixesThatChangedNothing", 1L).containsEntry("forceFix", true);
        assertThat((String) report.get("upliftRule")).startsWith("no prompt scored under 7; forced fixes on all: mean uplift -1.0, net -1.0");
        assertThat(row(report, 0)).containsEntry("neededFix", false).containsEntry("fixed", true).containsEntry("fixChangedNothing", true);
        assertThat(JSON.readTree(Files.readString(dir.resolve("blind-key.json"))).at("/desk/neededFix").asString()).isEqualTo("false");
    }

    @Test
    void anErrorThatWouldRecurStopsTheRunBeforeItSpendsMore() {
        Scripted model = new Scripted(tools(use("spawn", "{\"asset\":\"cat\"}")));
        KillRun.Renderer broken = (scene, d, name) -> { throw new IllegalStateException("renderer failed: no Chromium"); };
        Map<String, Object> report = run(model, false, broken, kase("a", "A cat.", "[{\"asset\":\"cat\"}]"),
                kase("b", "A tree.", "[{\"asset\":\"tree\"}]"), kase("c", "A rock.", "[{\"asset\":\"rock\"}]"));
        assertThat(model.requests).hasSize(1);
        assertThat(report).containsEntry("prompts", 1).containsEntry("errors", 1).containsEntry("notRun", List.of("b", "c"));
        assertThat(row(report, 0)).containsEntry("fatal", true);
        assertThat(KillRun.fatal(new SelfCheck.BadVerdict("x", HolodeckModel.Usage.NONE))).isFalse();
    }

    @Test
    void aRerunCanBeLimitedToTheKillPromptsThatFailed() {
        List<Case> kill = HolodeckEvals.kill(JSON);
        assertThat(HolodeckKillTest.only(kill, null)).hasSize(5);
        assertThat(HolodeckKillTest.only(kill, " park-dawn, friday-deploy ")).extracting(Case::id).containsExactly("friday-deploy", "park-dawn");
        assertThatThrownBy(() -> HolodeckKillTest.only(kill, "home-office")).isInstanceOf(AssertionError.class);
    }

    @Test
    void promptsAreEscapedInThePages() throws IOException {
        Scripted model = new Scripted(tools(use("spawn", "{\"asset\":\"cat\"}")), verdict(9, List.of(), List.of()));
        run(model, kase("x", "<script>alert(1)</script> a cat", "[{\"asset\":\"cat\"}]"));
        assertThat(Files.readString(dir.resolve("review.html"))).contains("&lt;script&gt;alert(1)&lt;/script&gt; a cat").doesNotContain("<script>");
    }

    @Test
    void mustContainChecksReadTheSceneGraph() {
        JsonNode must = HolodeckEvals.load(JSON).stream().filter(c -> c.id().equals("server-room-fire")).findFirst().orElseThrow().must();
        Scene s = Scene.empty();
        assertThat(HolodeckEvals.misses(s, must)).hasSize(5);
        for (String call : List.of("{\"asset\":\"server_rack\",\"count\":3}", "{\"asset\":\"window\"}", "{\"asset\":\"rain\"}",
                "{\"asset\":\"fire\",\"relation\":{\"type\":\"on\",\"target\":\"server_rack-2\"}}")) {
            s = OPS.apply(s, "spawn", JSON.readTree(call)).scene();
        }
        assertThat(HolodeckEvals.misses(s, must)).containsExactly("time is day, not night");
        s = OPS.apply(s, "light", JSON.readTree("{\"time\":\"night\"}")).scene();
        assertThat(HolodeckEvals.misses(s, must)).isEmpty();
        Scene far = OPS.apply(s, "transform", JSON.readTree("{\"id\":\"fire-1\",\"at\":{\"x\":8,\"z\":8}}")).scene();
        assertThat(HolodeckEvals.misses(far, must)).containsExactly("fire within 1 m of a server_rack (found 0)");
    }

    @Test
    void theLiveRunUsesTheFiveKillPromptsAndOnlyRunsWhenAskedTo() {
        assertThat(HolodeckEvals.kill(JSON)).extracting(Case::id)
                .containsExactly("server-room-fire", "friday-deploy", "snowy-campfire", "reading-corner", "park-dawn");
        EnabledIfEnvironmentVariable optIn = HolodeckKillTest.class.getAnnotation(EnabledIfEnvironmentVariable.class);
        assertThat(optIn.named()).isEqualTo("HOLODECK_EVAL");
        assertThat(optIn.matches()).isEqualTo("1");
        assertThat(HolodeckEvals.load(JSON).stream().filter(c -> c.category().equals("adversarial")).count()).isGreaterThanOrEqualTo(6);
    }
}
