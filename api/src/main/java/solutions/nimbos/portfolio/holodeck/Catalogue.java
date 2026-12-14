package solutions.nimbos.portfolio.holodeck;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;
import org.springframework.core.io.ClassPathResource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * The Holodeck's asset catalogue and scene schema, read from {@code content/holodeck/} (copied onto the classpath by
 * Gradle). The web renderer reads the same two files, and {@code content:check} keeps the schema's asset list and the
 * catalogue in step, so the agent can only place what the browser can draw.
 */
public final class Catalogue {

    /** One placeable thing. Sizes are metres at scale 1; the renderer builds it with its origin at the bottom centre. */
    public record Asset(String id, String kind, double w, double h, double d, String description) {
        public boolean weather() { return "weather".equals(kind); }
        public boolean effect() { return "effect".equals(kind); }
    }

    private final Map<String, Asset> assets;
    private final JsonNode schema;

    Catalogue(JsonNode assetsFile, JsonNode schema) {
        Map<String, Asset> byId = new LinkedHashMap<>();
        for (JsonNode a : assetsFile.path("assets")) {
            JsonNode size = a.path("size");
            byId.put(a.path("id").asString(), new Asset(a.path("id").asString(), a.path("kind").asString(),
                    size.path(0).asDouble(), size.path(1).asDouble(), size.path(2).asDouble(), a.path("description").asString()));
        }
        this.assets = Collections.unmodifiableMap(byId);
        this.schema = schema;
    }

    public static Catalogue load(ObjectMapper mapper) {
        return new Catalogue(read(mapper, "assets.json"), read(mapper, "scene.schema.json"));
    }

    private static JsonNode read(ObjectMapper mapper, String file) {
        try (InputStream in = new ClassPathResource("content/holodeck/" + file).getInputStream()) {
            return mapper.readTree(in);
        } catch (IOException e) {
            throw new UncheckedIOException("content/holodeck/" + file + " is missing from the classpath", e);
        }
    }

    public Optional<Asset> asset(String id) { return Optional.ofNullable(id == null ? null : assets.get(id)); }

    public Collection<Asset> assets() { return assets.values(); }

    /** The scene schema ({@code content/holodeck/scene.schema.json}), tool inputs under {@code $defs/tools}. */
    public JsonNode schema() { return schema; }

    /** One line per asset, for the agent's system prompt: what it is called, how big it is and what it is for. */
    public String describe() {
        return assets().stream()
                .map(a -> "- %s (%s, %s × %s × %s m): %s".formatted(a.id(), a.kind(), num(a.w()), num(a.h()), num(a.d()), a.description()))
                .collect(Collectors.joining("\n"));
    }

    static String num(double v) {
        return v == Math.rint(v) ? Long.toString((long) v) : String.format(Locale.ROOT, "%.2f", v).replaceAll("0+$", "");
    }
}
