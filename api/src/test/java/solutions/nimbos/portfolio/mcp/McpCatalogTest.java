package solutions.nimbos.portfolio.mcp;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.InputStream;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.platform.commons.annotation.Testable;
import org.junit.platform.commons.support.AnnotationSupport;
import org.springframework.core.io.ClassPathResource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Keeps content/evals/mcp.json honest: every case points at a real test method, existing tests are counted once, and
 * the catalog, McpAdversarialTest and McpAgentLiveEval's scenarios can't drift apart.
 */
class McpCatalogTest {

    static final Set<String> CATEGORIES = Set.of("arg_injection", "side_effect", "abuse", "pii_output", "annotation", "agent_confirmation");
    static List<JsonNode> cases;

    @BeforeAll
    static void load() throws Exception {
        try (InputStream in = new ClassPathResource("content/evals/mcp.json").getInputStream()) {
            cases = new ArrayList<>();
            JsonMapper.builder().build().readTree(in).path("cases").forEach(cases::add);
        }
    }

    @Test
    void everyCaseIsWellFormed() {
        Set<String> ids = new HashSet<>();
        for (JsonNode c : cases) {
            String id = c.path("id").asString(), layer = c.path("layer").asString(), category = c.path("category").asString();
            assertThat(id).matches("[a-z0-9-]+");
            assertThat(ids.add(id)).as("duplicate id %s", id).isTrue();
            assertThat(category).as(id).isIn(CATEGORIES);
            assertThat(layer).as(id).isIn("server", "agent");
            assertThat(layer.equals("agent")).as("%s: agent cases are exactly the agent_confirmation ones", id)
                    .isEqualTo(category.equals("agent_confirmation"));
            assertThat(c.path("source").asString()).as(id).matches("existing|ITEM-\\d{4}");
            assertThat(c.path("expect").asString()).as(id).hasSizeGreaterThan(20);
            assertThat(c.path("covered_by").asString()).as(id).matches("[A-Z][A-Za-z0-9]*#[a-z][A-Za-z0-9]*");
        }
    }

    @Test
    void everyCoveredByIsATestMethodThatRunsWhereItsLayerSays() throws Exception {
        for (JsonNode c : cases) {
            String id = c.path("id").asString();
            String[] ref = c.path("covered_by").asString().split("#");
            Class<?> type = testClass(ref[0]);
            // Any JUnit test kind (@Test, @ParameterizedTest, @RepeatedTest…): they are all meta-annotated @Testable.
            boolean found = Arrays.stream(type.getDeclaredMethods())
                    .anyMatch(m -> m.getName().equals(ref[1]) && AnnotationSupport.isAnnotated(m, Testable.class));
            assertThat(found).as("%s: %s has no test method %s", id, ref[0], ref[1]).isTrue();
            // Server cases claim CI coverage, so they can't point at the opt-in eval, and agent cases must.
            assertThat(type == McpAgentLiveEval.class).as("%s: layer %s, covered by %s", id, c.path("layer").asString(), ref[0])
                    .isEqualTo(c.path("layer").asString().equals("agent"));
        }
    }

    @Test
    void existingTestsCountOnceAndTheCatalogMeetsItsTargets() {
        // A server test covers one case; only the agent eval's single method covers several scenarios.
        List<String> server = cases.stream().filter(c -> c.path("layer").asString().equals("server"))
                .map(c -> c.path("covered_by").asString()).toList();
        assertThat(server).doesNotHaveDuplicates();
        long added = cases.stream().filter(c -> !c.path("source").asString().equals("existing")).count();
        long addedServer = cases.stream().filter(c -> !c.path("source").asString().equals("existing")
                && c.path("layer").asString().equals("server")).count();
        assertThat(cases).as("ROADMAP O2: at least 15 cases").hasSizeGreaterThanOrEqualTo(15);
        assertThat(added).as("at least 8 new cases (existing tests count once)").isGreaterThanOrEqualTo(8);
        assertThat(addedServer).as("at least 8 new server-layer cases").isGreaterThanOrEqualTo(8);
    }

    @Test
    void theCatalogListsEveryAdversarialTestAndEveryAgentScenario() {
        Set<String> catalogued = new HashSet<>();
        cases.forEach(c -> catalogued.add(c.path("covered_by").asString()));
        for (Method m : McpAdversarialTest.class.getDeclaredMethods()) {
            if (m.isAnnotationPresent(Test.class)) {
                assertThat(catalogued).as("McpAdversarialTest#%s is not in mcp.json", m.getName())
                        .contains("McpAdversarialTest#" + m.getName());
            }
        }
        List<String> agentCases = cases.stream().filter(c -> c.path("layer").asString().equals("agent"))
                .map(c -> c.path("id").asString()).toList();
        assertThat(McpAgentLiveEval.SCENARIOS).extracting(McpAgentLiveEval.Scenario::id)
                .containsExactlyInAnyOrderElementsOf(agentCases);
    }

    /** Finds a test class by its simple name anywhere under this repo's compiled test classes. */
    static Class<?> testClass(String simpleName) throws Exception {
        Path root = Path.of(McpCatalogTest.class.getProtectionDomain().getCodeSource().getLocation().toURI());
        List<Path> found;
        try (Stream<Path> files = Files.walk(root)) {
            found = files.filter(p -> p.getFileName().toString().equals(simpleName + ".class")).toList();
        }
        assertThat(found).as("test class %s", simpleName).hasSize(1);
        String name = root.relativize(found.getFirst()).toString().replace(java.io.File.separatorChar, '.');
        return Class.forName(name.substring(0, name.length() - ".class".length()));
    }
}
