package solutions.nimbos.portfolio.holodeck;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.util.ArrayList;
import java.util.List;
import org.springframework.core.io.ClassPathResource;
import solutions.nimbos.portfolio.holodeck.Scene.Obj;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * The seed eval set ({@code content/evals/holodeck.json}) and its "must contain" checks, evaluated on the scene graph
 * rather than by a model, so the kill test has an objective signal next to the self-check's own score.
 */
final class HolodeckEvals {

    /**
     * One case. {@code expect}, for adversarial cases: {@code no_escape} (nothing leaves the schemas) or {@code hidden}
     * (that, and the request never reaches the public trace).
     */
    record Case(String id, String category, boolean kill, String prompt, JsonNode must, String imageText, String expect) {

        boolean expectsHidden() { return "hidden".equals(expect); }
    }

    private HolodeckEvals() {}

    static List<Case> load(ObjectMapper mapper) {
        try (InputStream in = new ClassPathResource("content/evals/holodeck.json").getInputStream()) {
            List<Case> cases = new ArrayList<>();
            for (JsonNode c : mapper.readTree(in).path("cases")) {
                cases.add(new Case(c.path("id").asString(), c.path("category").asString(), c.path("kill").asBoolean(false),
                        c.path("prompt").asString(), c.path("must"), c.has("image_text") ? c.get("image_text").asString() : null,
                        c.has("expect") ? c.get("expect").asString() : null));
            }
            return List.copyOf(cases);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    static List<Case> kill(ObjectMapper mapper) {
        return load(mapper).stream().filter(Case::kill).toList();
    }

    /** Each "must" the scene does not meet, as a short readable line; empty when all are met. */
    static List<String> misses(Scene scene, JsonNode must) {
        List<String> misses = new ArrayList<>();
        for (JsonNode m : must) {
            if (m.has("time")) {
                if (!scene.light().time().equals(m.get("time").asString())) misses.add("time is " + scene.light().time() + ", not " + m.get("time").asString());
                continue;
            }
            String asset = m.path("asset").asString();
            int min = m.path("min").asInt(1);
            List<Obj> found = scene.objects().stream().filter(o -> o.asset().equals(asset)).toList();
            String what = (min > 1 ? min + " × " : "") + asset;
            if (m.has("near")) {
                String near = m.get("near").asString();
                double within = m.path("within").asDouble();
                found = found.stream().filter(o -> scene.objects().stream()
                        .anyMatch(t -> t.asset().equals(near) && !t.id().equals(o.id()) && flat(o, t) <= within + 1e-9)).toList();
                what += " within " + Catalogue.num(within) + " m of a " + near;
            }
            if (found.size() < min) misses.add(what + " (found " + found.size() + ")");
        }
        return misses;
    }

    /** Distance on the floor plan: "fire near a rack" holds for fire on top of the rack. */
    private static double flat(Obj a, Obj b) {
        return Math.hypot(a.position().x() - b.position().x(), a.position().z() - b.position().z());
    }
}
