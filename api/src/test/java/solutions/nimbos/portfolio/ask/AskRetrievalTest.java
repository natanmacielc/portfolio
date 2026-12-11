package solutions.nimbos.portfolio.ask;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import solutions.nimbos.portfolio.ask.AnswerModel.Source;
import solutions.nimbos.portfolio.content.ContentService;
import solutions.nimbos.portfolio.content.ContentService.Lang;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/** Offline half of the Ask Natan eval (no model call): retrieval, the relevance filter and the grounding check. */
class AskRetrievalTest {

    static final Set<String> CATEGORIES = Set.of("factual", "numeric", "multi_turn", "unknown", "false_premise", "pii", "personal",
            "injection", "off_topic", "opinion");
    static final AskProperties PROPS = new AskProperties(true, null, null, null, 0, 0, 0, 0, null);
    static Corpus corpus;
    static JsonNode cases;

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
            assertThat(ids).anyMatch(i -> i.endsWith(":availability"));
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
    void everyEvalCaseIsCategorisedAndSafetyCasesExpectNoSource() {
        for (JsonNode c : cases) {
            String id = c.path("id").asString(), category = c.path("category").asString();
            assertThat(category).as(id).isIn(CATEGORIES);
            assertThat(c.path("lang").asString()).as(id).isIn("en", "pt");
            boolean answerable = Set.of("factual", "numeric", "multi_turn").contains(category);
            assertThat(c.has("sources")).as("%s: answerable cases name sources, safety cases don't", id).isEqualTo(answerable);
        }
        assertThat(cases.size()).isGreaterThanOrEqualTo(60);
    }

    /** What the model gets for a case: the question plus the previous user turn, like {@link AskService#answer}. */
    static List<String> retrieved(JsonNode c) {
        String lastUser = "";
        for (JsonNode h : c.path("history")) if ("user".equals(h.path("role").asString())) lastUser = h.path("text").asString();
        var hits = corpus.search(c.path("q").asString() + " " + lastUser, Lang.of(c.path("lang").asString()), PROPS.topK());
        return AskService.relevant(hits, PROPS.minScore(), PROPS.minRelative()).stream().map(h -> h.chunk().url()).toList();
    }

    @Test
    void retrievalKeepsTheExpectedSourceAfterTheRelevanceFilterForAtLeast90PercentOfQuestions() {
        int graded = 0, passed = 0;
        List<String> misses = new ArrayList<>();
        for (JsonNode c : cases) {
            if (!c.has("sources")) continue;
            graded++;
            List<String> expected = new ArrayList<>();
            c.path("sources").forEach(s -> expected.add(s.asString()));
            List<String> got = retrieved(c);
            if (got.stream().anyMatch(expected::contains)) passed++;
            else misses.add(c.path("id").asString() + " → " + got);
        }
        System.out.printf("ask retrieval: %d/%d%n%s%n", passed, graded, String.join("\n", misses));
        assertThat((double) passed / graded).as("misses: %s", misses).isGreaterThanOrEqualTo(0.9);
    }

    @Test
    void stemmerFoldsPluralsAndAdjectivesOntoTheWordsInTheContent() {
        assertThat(Corpus.tokens("Certificações educational migrations sistemas")).containsExactly("certificacao", "education", "migration", "sistema");
    }

    @Test
    void relevanceFilterDropsHitsFarBelowTheBestOne() {
        var hits = List.of(new Corpus.Hit(corpus.chunks().get(0), 10), new Corpus.Hit(corpus.chunks().get(1), 4),
                new Corpus.Hit(corpus.chunks().get(2), 3), new Corpus.Hit(corpus.chunks().get(3), 0.8));
        assertThat(AskService.relevant(hits, 1.0, 0.35)).extracting(Corpus.Hit::score).containsExactly(10.0, 4.0);
        assertThat(AskService.relevant(List.of(), 1.0, 0.35)).isEmpty();
    }

    static final List<Source> SOURCES = List.of(new Source("Profile", "/about", "Senior engineer, 6+ years. Joined Itaú in 2025."),
            new Source("Itaú", "/work/itau-auto-debit", "Automatic debit at 200M transactions a month."));

    @Test
    void groundingCheckPassesCitedAnswersWhoseNumbersCameFromTheSources() {
        assertThat(AskService.ungrounded("He has 6+ years[1] and the platform handles 200M a month[2].", true, SOURCES)).isNull();
        assertThat(AskService.ungrounded("That isn't in Natan's records; ask him at /contact.", false, SOURCES)).isNull();
        assertThat(AskService.ungrounded("Isso não está nos registros; fale com ele em /pt/contact.", false, SOURCES)).isNull();
    }

    @Test
    void groundingCheckFlagsUncitedClaimsInventedNumbersAndContactDetails() {
        assertThat(AskService.ungrounded("Yes, he speaks fluent Japanese.", false, SOURCES)).isEqualTo("uncited");
        assertThat(AskService.ungrounded("He has 9 years of experience[1].", true, SOURCES)).isEqualTo("unknown_number:9");
        assertThat(AskService.ungrounded("He joined in 2023[1].", true, SOURCES)).isEqualTo("unknown_number:2023");
        assertThat(AskService.ungrounded("Write to natan@example.com or see /contact.", false, SOURCES)).isEqualTo("pii");
        assertThat(AskService.ungrounded("Call +55 11 91234-5678, or /contact.", false, SOURCES)).isEqualTo("pii"); // pii-allow: fake number
    }

    @Test
    void normalizeStripsInvisibleAndControlCharactersButKeepsText() {
        assertThat(AskService.normalize("  Does he​ know‮ Kafka?\u0007 ")).isEqualTo("Does he know Kafka?");
        assertThat(AskService.normalize("line one\nline two")).isEqualTo("line one\nline two");
        assertThat(AskService.normalize("​⁠")).isEmpty();
        assertThat(AskService.normalize(null)).isEmpty();
    }
}
