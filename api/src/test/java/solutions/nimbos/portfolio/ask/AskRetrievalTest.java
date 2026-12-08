package solutions.nimbos.portfolio.ask;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import solutions.nimbos.portfolio.content.ContentService;
import solutions.nimbos.portfolio.content.ContentService.Lang;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/** Offline half of the Ask Natan eval: the right source must be retrieved for each question (no model call). */
class AskRetrievalTest {

    static Corpus corpus;
    static JsonNode cases;
    static final int K = 6;

    @BeforeAll
    static void load() throws Exception {
        ObjectMapper mapper = JsonMapper.builder().build();
        corpus = new Corpus(new ContentService(mapper));
        try (InputStream in = new ClassPathResource("content/evals/ask.json").getInputStream()) {
            cases = mapper.readTree(in).path("cases");
        }
    }

    @Test
    void corpusCoversBothLanguagesAndEveryContentType() {
        for (Lang lang : Lang.values()) {
            var ids = corpus.chunks().stream().filter(c -> c.lang() == lang).map(Corpus.Chunk::id).toList();
            assertThat(ids).anyMatch(i -> i.endsWith(":profile"));
            assertThat(ids).anyMatch(i -> i.contains(":work-itau-auto-debit"));
            assertThat(ids).anyMatch(i -> i.contains(":blog-mcp-server-spring-ai"));
            assertThat(ids).anyMatch(i -> i.contains(":service-"));
        }
    }

    @Test
    void unconfirmedAiWorkEntriesAreNeverIndexed() {
        assertThat(corpus.chunks()).noneMatch(c -> c.id().contains(":ai-"));
    }

    @Test
    void retrievalFindsTheExpectedSourceForAtLeast90PercentOfQuestions() {
        int graded = 0, passed = 0;
        List<String> misses = new ArrayList<>();
        for (JsonNode c : cases) {
            if (!c.has("sources")) continue;
            graded++;
            List<String> expected = new ArrayList<>();
            c.path("sources").forEach(s -> expected.add(s.asString()));
            List<String> got = corpus.search(c.path("q").asString(), Lang.of(c.path("lang").asString()), K).stream().map(h -> h.chunk().url()).toList();
            if (got.stream().anyMatch(expected::contains)) passed++;
            else misses.add(c.path("id").asString() + " → " + got);
        }
        System.out.printf("ask retrieval: %d/%d%n%s%n", passed, graded, String.join("\n", misses));
        assertThat((double) passed / graded).as("misses: %s", misses).isGreaterThanOrEqualTo(0.9);
    }

    @Test
    void citationsMapBracketNumbersToRetrievedSources() {
        var hits = corpus.search("ATM peripherals F1RST", Lang.EN, K);
        var cites = AskService.citations("Natan built the ATM layer [1] and more [1][9].", hits);
        assertThat(cites).hasSize(1);
        assertThat(cites.getFirst().url()).isEqualTo(hits.getFirst().chunk().url());
    }
}
