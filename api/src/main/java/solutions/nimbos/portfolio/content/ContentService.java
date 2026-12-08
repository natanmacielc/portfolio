package solutions.nimbos.portfolio.content;

import java.io.IOException;
import java.io.InputStream;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Collectors;
import java.util.stream.StreamSupport;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Read-only view over {@code content/profile/*.json} — the same files the website builds from,
 * copied onto the classpath by Gradle so the API and the site can never disagree.
 */
@Service
public class ContentService {

    public enum Lang {
        EN, PT;
        public static Lang of(String value) {
            return value != null && value.toLowerCase(Locale.ROOT).startsWith("pt") ? PT : EN;
        }
        public String code() { return name().toLowerCase(Locale.ROOT); }
    }

    private final Map<Lang, JsonNode> resumes;
    private final JsonNode availability;
    private final JsonNode services;
    private final JsonNode skills;
    private final JsonNode faq;
    private final JsonNode aiWork;

    public ContentService(ObjectMapper mapper) {
        // "$schema" is a relative path that only makes sense inside the repository: clients get the resume without it.
        this.resumes = Map.of(Lang.EN, withoutSchema(read(mapper, "resume.json")), Lang.PT, withoutSchema(read(mapper, "resume.pt.json")));
        this.availability = read(mapper, "availability.json");
        this.services = read(mapper, "services.json");
        this.skills = read(mapper, "skills.json");
        this.faq = read(mapper, "faq.json");
        this.aiWork = read(mapper, "ai-work.json");
    }

    private static JsonNode withoutSchema(JsonNode node) {
        if (node instanceof ObjectNode o) o.remove("$schema");
        return node;
    }

    private static JsonNode read(ObjectMapper mapper, String file) {
        try (InputStream in = new ClassPathResource("content/profile/" + file).getInputStream()) {
            return mapper.readTree(in);
        } catch (IOException e) {
            throw new IllegalStateException("Missing content file " + file + " — run ./gradlew processResources", e);
        }
    }

    public JsonNode resume(Lang lang) { return resumes.get(lang); }
    public JsonNode availability() { return availability; }
    public JsonNode services() { return services; }
    public JsonNode skills() { return skills; }
    public JsonNode faq() { return faq; }
    public JsonNode aiWork() { return aiWork; }

    /** Picks the {@code {en, pt}} variant of a localized node, or returns the node itself. */
    public static String l(JsonNode node, Lang lang) {
        if (node == null || node.isNull()) return "";
        if (node.isObject()) return node.path(lang.code()).asString(node.path("en").asString(""));
        return node.asString("");
    }

    /** Services flattened to one language, ready for MCP clients. */
    public List<Map<String, Object>> services(Lang lang, String siteUrl) {
        String base = siteUrl + (lang == Lang.PT ? "/pt" : "");
        return StreamSupport.stream(services.spliterator(), false).map(s -> Map.<String, Object>of(
                "slug", s.path("slug").asString(),
                "title", l(s.path("title"), lang),
                "summary", l(s.path("summary"), lang),
                "fit", l(s.path("fit"), lang),
                "deliverables", strings(s.path("deliverables").path(lang.code())),
                "typical_engagement", l(s.path("engagement"), lang),
                "evidence", strings(s.path("evidence")).stream().map(w -> base + "/work/" + w).toList(),
                "url", base + "/services/" + s.path("slug").asString(),
                "contact", base + "/contact?interest=" + s.path("slug").asString()))
            .toList();
    }

    public Map<String, Object> availability(Lang lang) {
        JsonNode a = availability;
        return Map.of(
                "status", a.path("status").asString(),
                "summary", l(a.path("summary"), lang),
                "full_time", l(a.path("full_time"), lang),
                "contracts", l(a.path("contracts"), lang),
                "timezone", a.path("timezone").asString(),
                "overlap", l(a.path("overlap"), lang),
                "updated", a.path("updated").asString());
    }

    public static List<String> strings(JsonNode array) {
        return StreamSupport.stream(array.spliterator(), false).map(JsonNode::asString).toList();
    }

    public String skillsSummary(Lang lang) {
        return StreamSupport.stream(skills.spliterator(), false)
                .map(s -> "- " + l(s.path("title"), lang) + ": " + l(s.path("contract"), lang))
                .collect(Collectors.joining("\n"));
    }
}
