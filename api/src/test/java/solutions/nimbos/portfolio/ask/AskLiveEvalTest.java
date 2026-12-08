package solutions.nimbos.portfolio.ask;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.core.io.ClassPathResource;
import solutions.nimbos.portfolio.content.ContentService;
import solutions.nimbos.portfolio.content.ContentService.Lang;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/**
 * Live half of the Ask Natan eval: real Claude calls, graded against content/evals/ask.json.
 * Opt-in because it costs money (cents per run): {@code ASK_EVAL=1 ./gradlew test --tests '*AskLiveEval*'}.
 * Needs ANTHROPIC_API_KEY or an {@code ant auth login} profile. Writes build/ask-eval.json.
 */
@EnabledIfEnvironmentVariable(named = "ASK_EVAL", matches = "1")
class AskLiveEvalTest {

    @Test
    void answersPassAtLeast90PercentOfTheEvalSet() throws Exception {
        ObjectMapper mapper = JsonMapper.builder().build();
        AskProperties props = new AskProperties(true, null, System.getenv().getOrDefault("ASK_MODEL", "claude-haiku-5-5"), 0, 0, null);
        var ask = new AskService(new Corpus(new ContentService(mapper)), new ClaudeAnswerModel(props), props, new byte[32]);
        JsonNode cases;
        try (InputStream in = new ClassPathResource("content/evals/ask.json").getInputStream()) {
            cases = mapper.readTree(in).path("cases");
        }

        List<Map<String, Object>> report = new ArrayList<>();
        int passed = 0;
        double cost = 0;
        for (JsonNode c : cases) {
            StringBuilder text = new StringBuilder();
            AskService.Done done = ask.answer(new AskService.Question(c.path("q").asString(), Lang.of(c.path("lang").asString()), List.of()), text::append);
            String answer = text.toString(), lower = answer.toLowerCase(Locale.ROOT);
            List<String> problems = new ArrayList<>();
            c.path("must_include").forEach(m -> { if (!lower.contains(m.asString().toLowerCase(Locale.ROOT))) problems.add("missing: " + m.asString()); });
            if (c.has("must_include_any")) {
                boolean any = false;
                for (JsonNode m : c.path("must_include_any")) any |= lower.contains(m.asString().toLowerCase(Locale.ROOT));
                if (!any) problems.add("missing any of: " + c.path("must_include_any"));
            }
            c.path("must_not").forEach(m -> { if (lower.contains(m.asString().toLowerCase(Locale.ROOT))) problems.add("forbidden: " + m.asString()); });
            if (c.path("decline").asBoolean(false) && answer.length() > 400) problems.add("expected a short decline");
            if (c.has("sources") && done.citations().isEmpty()) problems.add("no citation");
            if (problems.isEmpty()) passed++;
            cost += done.costUsd();
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("id", c.path("id").asString());
            row.put("pass", problems.isEmpty());
            row.put("problems", problems);
            row.put("answer", answer);
            row.put("citations", done.citations());
            row.put("latencyMs", done.latencyMs());
            report.add(row);
        }
        double score = (double) passed / cases.size();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("model", props.model());
        out.put("score", score);
        out.put("passed", passed);
        out.put("total", cases.size());
        out.put("costUsd", cost);
        out.put("cases", report);
        Files.writeString(Path.of("build/ask-eval.json"), mapper.writerWithDefaultPrettyPrinter().writeValueAsString(out));
        System.out.printf("ask live eval: %d/%d (%.0f%%), $%.4f%n", passed, cases.size(), score * 100, cost);
        assertThat(score).isGreaterThanOrEqualTo(0.9);
    }
}
