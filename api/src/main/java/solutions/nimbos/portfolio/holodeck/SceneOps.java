package solutions.nimbos.portfolio.holodeck;

import com.networknt.schema.Error;
import com.networknt.schema.Schema;
import com.networknt.schema.SchemaRegistry;
import com.networknt.schema.SpecificationVersion;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import solutions.nimbos.portfolio.holodeck.Catalogue.Asset;
import solutions.nimbos.portfolio.holodeck.Scene.Camera;
import solutions.nimbos.portfolio.holodeck.Scene.Light;
import solutions.nimbos.portfolio.holodeck.Scene.Obj;
import solutions.nimbos.portfolio.holodeck.Scene.Vec;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/**
 * Applies one agent tool call to a scene, or refuses it. Pure: no I/O, no model, the same input always gives the same
 * scene. Every call is validated against its input schema in {@code content/holodeck/scene.schema.json}
 * ({@code $defs/tools}), and every resulting scene against the scene schema, so nothing the model writes reaches the
 * browser unchecked. The model never sends coordinates it has to get right: relations ({@code on}, {@code next_to},
 * {@code inside}, {@code in_front_of}, {@code behind}) and {@code facing} are resolved here from the catalogue sizes,
 * which is the main defence against "Haiku can't lay out a room" (ITEM-0009 pre-mortem).
 */
public final class SceneOps {

    public static final List<String> TOOLS = List.of("spawn", "transform", "remove", "light", "animate", "camera");
    public static final int MAX_OBJECTS = 60;
    private static final double BOUND = 10, CEILING = 6, GAP = 0.1, FRONT_GAP = 0.3, WALL_MOUNT_Y = 1.0, TOUCH = 0.02;

    /** The result of one call: the new scene (the unchanged one when refused) and the text the agent gets back. */
    public record Applied(Scene scene, boolean ok, String message, List<String> ids) {}

    private record Placement(String type, Obj target, Vec at, Obj facing, Double rotation) {}

    /** A refusal raised deep in placement; {@link #apply} turns it into a refused {@link Applied}. */
    private static final class Refusal extends RuntimeException {
        Refusal(String message) { super(message, null, false, false); }
    }

    private final Catalogue catalogue;
    private final ObjectMapper mapper;
    private final Map<String, JsonNode> toolSchemas = new LinkedHashMap<>();
    private final Map<String, String> toolDescriptions = new HashMap<>();
    private final Map<String, Schema> toolValidators = new HashMap<>();
    private final Schema sceneValidator;

    public SceneOps(Catalogue catalogue, ObjectMapper mapper) {
        this.catalogue = catalogue;
        this.mapper = mapper;
        JsonNode root = catalogue.schema();
        SchemaRegistry registry = SchemaRegistry.withDefaultDialect(SpecificationVersion.DRAFT_2020_12);
        for (String tool : TOOLS) {
            JsonNode def = root.path("$defs").path("tools").path(tool);
            if (!def.isObject()) throw new IllegalStateException("scene.schema.json has no $defs/tools/" + tool);
            ObjectNode inlined = (ObjectNode) inline(root, def);
            toolDescriptions.put(tool, inlined.path("description").asString());
            inlined.remove("description");
            toolSchemas.put(tool, inlined);
            toolValidators.put(tool, registry.getSchema(inlined));
        }
        ObjectNode scene = ((ObjectNode) root.deepCopy());
        scene.remove("$id");
        this.sceneValidator = registry.getSchema(scene);
    }

    /** The input schema of a tool, standalone ({@code $ref}s inlined), as sent to the model. */
    public JsonNode toolSchema(String tool) { return toolSchemas.get(tool); }

    public String toolDescription(String tool) { return toolDescriptions.get(tool); }

    /** Applies {@code tool} with {@code input} to {@code scene}. Never throws for bad input: it refuses instead. */
    public Applied apply(Scene scene, String tool, JsonNode input) {
        Schema validator = toolValidators.get(tool);
        if (validator == null) {
            // The kill run's only refusals: the model called assets as tools ("tree", "fire") and recovered a round later.
            String hint = catalogue.asset(tool).isPresent()
                    ? "; " + tool + " is an asset, not a tool: call spawn with {\"asset\": \"" + tool + "\"}" : "";
            return refused(scene, "unknown tool " + clip(tool) + hint + "; the tools are " + String.join(", ", TOOLS));
        }
        JsonNode args = input == null ? mapper.nullNode() : input;
        List<Error> errors = validator.validate(args);
        if (!errors.isEmpty()) return refused(scene, "invalid arguments: " + summary(errors));
        Applied applied;
        try {
            applied = switch (tool) {
                case "spawn" -> spawn(scene, args);
                case "transform" -> transform(scene, args);
                case "remove" -> remove(scene, args);
                case "light" -> ok(scene.withLight(new Light(args.path("time").asString(), text(args, "color"),
                        args.has("intensity") ? args.get("intensity").asDouble() : null)), "light set to " + args.path("time").asString(), List.of());
                case "animate" -> animate(scene, args);
                default -> camera(scene, args);
            };
        } catch (Refusal r) {
            return refused(scene, r.getMessage());
        }
        List<String> broken = validate(applied.scene());
        if (!broken.isEmpty()) return refused(scene, "the change would break the scene schema: " + String.join("; ", broken));
        return applied;
    }

    /** Scene-schema errors for a whole scene (empty when valid). */
    public List<String> validate(Scene scene) { return validate((JsonNode) mapper.valueToTree(scene)); }

    public List<String> validate(JsonNode scene) {
        return sceneValidator.validate(scene).stream().limit(5).map(e -> clip(e.toString())).toList();
    }

    // ---- tools ----

    private Applied spawn(Scene s, JsonNode in) {
        Asset a = asset(in.path("asset").asString());
        int count = in.path("count").asInt(1);
        if (a.weather()) {
            if (count > 1) throw new Refusal(a.id() + " covers the whole scene: spawn it once");
            s.objects().stream().filter(o -> asset(o.asset()).weather()).findFirst()
                    .ifPresent(o -> { throw new Refusal(o.asset() + " is already in the scene; one weather at most"); });
        }
        int room = MAX_OBJECTS - s.objects().size();
        if (count > room) throw new Refusal("the scene holds at most %d objects and has room for %d more".formatted(MAX_OBJECTS, room));
        Placement p = placement(s, in, null);
        List<Obj> all = new ArrayList<>(s.objects());
        List<Obj> added = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            Obj o = new Obj(nextId(all, a.id()), a.id(), new Vec(0, 0, 0), p.rotation() == null ? 0 : p.rotation(),
                    in.path("scale").asDouble(1), text(in, "color"), null);
            if (!a.weather()) o = place(o, i, count, p, added, all);
            all.add(o);
            added.add(o);
        }
        return ok(s.withObjects(all), "added " + added.stream().map(SceneOps::where).collect(Collectors.joining("; ")),
                added.stream().map(Obj::id).toList());
    }

    private Applied transform(Scene s, JsonNode in) {
        Obj o = existing(s, in.path("id").asString());
        Placement asked = placement(s, in, o.id());
        // "Only the fields you give change": moving by relation keeps the object's own rotation (a wall mount still
        // turns with the wall).
        Placement p = asked.rotation() == null && asked.facing() == null
                ? new Placement(asked.type(), asked.target(), asked.at(), null, o.rotation()) : asked;
        if (asset(o.asset()).weather() && (!"free".equals(p.type()) || p.facing() != null))
            throw new Refusal(o.asset() + " fills the whole scene and can't be moved");
        if (in.has("scale")) o = o.scaled(in.get("scale").asDouble());
        if (in.has("color")) o = o.coloured(text(in, "color"));
        if (asked.rotation() != null) o = o.turned(asked.rotation());
        String id = o.id();
        List<Obj> others = s.objects().stream().filter(x -> !x.id().equals(id)).toList();
        if (!"free".equals(p.type())) o = place(o, 0, 1, p, List.of(), others);
        else if (p.facing() != null) o = tidy(face(o, p.facing()));
        Obj changed = o;
        List<Obj> objects = s.objects().stream().map(x -> x.id().equals(id) ? changed : x).toList();
        return ok(s.withObjects(objects), "moved " + where(changed), List.of(id));
    }

    private Applied remove(Scene s, JsonNode in) {
        Obj o = existing(s, in.path("id").asString());
        Scene next = s.withObjects(s.objects().stream().filter(x -> !x.id().equals(o.id())).toList());
        if (o.id().equals(s.camera().target())) next = next.withCamera(new Camera(s.camera().preset(), null));
        return ok(next, "removed " + o.id(), List.of(o.id()));
    }

    private Applied animate(Scene s, JsonNode in) {
        Obj o = existing(s, in.path("id").asString());
        String preset = in.path("preset").asString();
        Obj changed = o.animated("none".equals(preset) ? null : preset);
        return ok(s.withObjects(s.objects().stream().map(x -> x.id().equals(o.id()) ? changed : x).toList()),
                o.id() + " animation " + preset, List.of(o.id()));
    }

    private Applied camera(Scene s, JsonNode in) {
        String target = text(in, "target");
        if (target != null) existing(s, target);
        return ok(s.withCamera(new Camera(in.path("preset").asString(), target)), "camera " + in.path("preset").asString(), List.of());
    }

    // ---- placement ----

    private Placement placement(Scene s, JsonNode in, String self) {
        Double rotation = in.has("rotation") ? in.get("rotation").asDouble() : null;
        Obj facing = in.has("facing") ? existing(s, in.get("facing").asString()) : null;
        if (facing != null && facing.id().equals(self)) throw new Refusal("an object can't face itself");
        if (in.has("relation")) {
            JsonNode rel = in.get("relation");
            Obj target = existing(s, rel.path("target").asString());
            if (target.id().equals(self)) throw new Refusal("an object can't be placed relative to itself");
            if (asset(target.asset()).weather()) throw new Refusal(target.asset() + " fills the whole scene: place things relative to an object instead");
            return new Placement(rel.path("type").asString(), target, null, facing, rotation);
        }
        if (in.has("at")) {
            JsonNode at = in.get("at");
            return new Placement("at", null, new Vec(at.path("x").asDouble(), at.path("y").asDouble(0), at.path("z").asDouble()), facing, rotation);
        }
        return new Placement("free", null, null, facing, rotation);
    }

    /** Copy {@code i} of {@code n}: the first goes where the call says; more copies line up beside the previous one. */
    private Obj place(Obj o, int i, int n, Placement p, List<Obj> added, List<Obj> all) {
        Obj placed;
        if (i > 0 && !"on".equals(p.type())) {
            Obj prev = added.get(i - 1);
            placed = beside(o.turned(prev.rotation()), prev, all);
        } else {
            Obj t = p.target();
            placed = switch (p.type()) {
                case "on" -> on(o, t, i, n, p.rotation());
                case "inside" -> inside(o.turned(or(p.rotation(), t.rotation())), t);
                case "next_to" -> beside(o.turned(or(p.rotation(), t.rotation())), t, all);
                // In front of a desk means facing it (a chair); in front of a wall means backing onto it (a rack, a shelf).
                case "in_front_of" -> ahead(o.turned(or(p.rotation(), t.rotation() + (structure(t) ? 0 : 180))), t, 1);
                case "behind" -> ahead(o.turned(or(p.rotation(), t.rotation())), t, -1);
                case "at" -> o.at(p.at());
                default -> free(o, all);
            };
        }
        if (p.facing() != null) placed = face(placed, p.facing());
        return tidy(placed);
    }

    /** On top of the target; on a wall means mounted on its front face (that's how windows go up). */
    private Obj on(Obj o, Obj t, int i, int n, Double rotation) {
        Asset ta = asset(t.asset());
        Vec r = right(t.rotation());
        double dx = n == 1 ? 0 : (i - (n - 1) / 2.0) * ta.w() * t.scale() / n;
        if ("wall".equals(t.asset())) {
            Vec f = forward(t.rotation());
            double off = ta.d() * t.scale() / 2 + depth(o) / 2 + 0.01;
            double y = Math.max(0, Math.min(WALL_MOUNT_Y * t.scale(), ta.h() * t.scale() - height(o)));
            return o.turned(t.rotation()).at(new Vec(t.position().x() + f.x() * off + r.x() * dx, t.position().y() + y, t.position().z() + f.z() * off + r.z() * dx));
        }
        double top = t.position().y() + ta.h() * t.scale();
        return o.turned(or(rotation, t.rotation())).at(new Vec(t.position().x() + r.x() * dx, top, t.position().z() + r.z() * dx));
    }

    /** Effects (fire, smoke) sit on the target's front face so they show; anything else goes in its middle. */
    private Obj inside(Obj o, Obj t) {
        Asset ta = asset(t.asset());
        if (asset(o.asset()).effect()) {
            Vec f = forward(t.rotation());
            double off = ta.d() * t.scale() / 2;
            return o.at(new Vec(t.position().x() + f.x() * off, t.position().y() + 0.25 * ta.h() * t.scale(), t.position().z() + f.z() * off));
        }
        return o.at(new Vec(t.position().x(), t.position().y() + 0.05, t.position().z()));
    }

    /** Beside the target at the same height: right, left, front or back, whichever is free first. */
    private Obj beside(Obj o, Obj t, List<Obj> all) {
        Asset ta = asset(t.asset());
        double dx = ta.w() * t.scale() / 2 + width(o) / 2 + GAP, dz = ta.d() * t.scale() / 2 + depth(o) / 2 + GAP;
        Vec r = right(t.rotation()), f = forward(t.rotation());
        double[][] offsets = {{r.x() * dx, r.z() * dx}, {-r.x() * dx, -r.z() * dx}, {f.x() * dz, f.z() * dz}, {-f.x() * dz, -f.z() * dz}};
        Obj first = null;
        for (double[] off : offsets) {
            Obj c = tidy(o.at(new Vec(t.position().x() + off[0], t.position().y(), t.position().z() + off[1])));
            if (first == null) first = c;
            if (!overlaps(c, all)) return c;
        }
        return first;
    }

    /** In front of (sign 1) or behind (sign -1) the target, along the way it faces, at the same height. */
    private Obj ahead(Obj o, Obj t, int sign) {
        Asset ta = asset(t.asset());
        Vec f = forward(t.rotation());
        double dist = sign * (ta.d() * t.scale() / 2 + depth(o) / 2 + FRONT_GAP);
        return o.at(new Vec(t.position().x() + f.x() * dist, t.position().y(), t.position().z() + f.z() * dist));
    }

    /** No placement given: the free floor spot nearest the centre, on a 1 m grid. */
    private Obj free(Obj o, List<Obj> all) {
        for (int ring = 0; ring <= (int) BOUND - 1; ring++) {
            for (int x = -ring; x <= ring; x++) {
                for (int z = -ring; z <= ring; z++) {
                    if (Math.max(Math.abs(x), Math.abs(z)) != ring) continue;
                    Obj c = o.at(new Vec(x, 0, z));
                    if (!overlaps(c, all)) return c;
                }
            }
        }
        return o.at(new Vec(0, 0, 0));
    }

    private static Obj face(Obj o, Obj target) {
        double dx = target.position().x() - o.position().x(), dz = target.position().z() - o.position().z();
        if (Math.abs(dx) < 1e-6 && Math.abs(dz) < 1e-6) return o;
        return o.turned(Math.toDegrees(Math.atan2(dx, dz)));
    }

    /** Inside the floor bounds, rounded to centimetres and tenths of a degree, rotation in -180..180. */
    private static Obj tidy(Obj o) {
        Vec p = o.position();
        Vec q = new Vec(round(clamp(p.x(), -BOUND, BOUND), 100), round(clamp(p.y(), 0, CEILING), 100), round(clamp(p.z(), -BOUND, BOUND), 100));
        double r = ((o.rotation() % 360) + 540) % 360 - 180;
        return o.at(q).turned(round(r == -180 ? 180 : r, 10));
    }

    private boolean overlaps(Obj c, List<Obj> all) {
        double[] a = box(c);
        for (Obj other : all) {
            if (other.id().equals(c.id())) continue;
            Asset oa = asset(other.asset());
            if (oa.weather() || oa.effect()) continue;
            double[] b = box(other);
            if (a[0] < b[1] - TOUCH && b[0] < a[1] - TOUCH && a[2] < b[3] - TOUCH && b[2] < a[3] - TOUCH && a[4] < b[5] - TOUCH && b[4] < a[5] - TOUCH) return true;
        }
        return false;
    }

    /** Axis-aligned bounds {minX, maxX, minY, maxY, minZ, maxZ} of the object's rotated footprint. */
    private double[] box(Obj o) {
        double th = Math.toRadians(o.rotation()), c = Math.abs(Math.cos(th)), s = Math.abs(Math.sin(th));
        double w = width(o), d = depth(o);
        double hx = (w * c + d * s) / 2, hz = (w * s + d * c) / 2;
        Vec p = o.position();
        return new double[] {p.x() - hx, p.x() + hx, p.y(), p.y() + height(o), p.z() - hz, p.z() + hz};
    }

    private boolean structure(Obj o) { return "structure".equals(asset(o.asset()).kind()); }

    private double width(Obj o) { return asset(o.asset()).w() * o.scale(); }
    private double height(Obj o) { return asset(o.asset()).h() * o.scale(); }
    private double depth(Obj o) { return asset(o.asset()).d() * o.scale(); }

    /** The way an object faces: rotation 0 looks at +z (towards the default camera). */
    static Vec forward(double degrees) {
        double t = Math.toRadians(degrees);
        return new Vec(Math.sin(t), 0, Math.cos(t));
    }

    static Vec right(double degrees) {
        double t = Math.toRadians(degrees);
        return new Vec(Math.cos(t), 0, -Math.sin(t));
    }

    // ---- helpers ----

    private Asset asset(String id) {
        return catalogue.asset(id).orElseThrow(() -> new Refusal("unknown asset " + clip(id)));
    }

    private static Obj existing(Scene s, String id) {
        return s.find(id).orElseThrow(() -> new Refusal("no object with id " + clip(id) + " in the scene"));
    }

    private static String nextId(List<Obj> all, String asset) {
        int max = 0;
        for (Obj o : all) {
            if (o.asset().equals(asset)) max = Math.max(max, Integer.parseInt(o.id().substring(o.id().lastIndexOf('-') + 1)));
        }
        return asset + "-" + (max + 1);
    }

    private static String where(Obj o) {
        Vec p = o.position();
        return "%s at x %s, y %s, z %s, rotation %s".formatted(o.id(), Catalogue.num(p.x()), Catalogue.num(p.y()), Catalogue.num(p.z()), Catalogue.num(o.rotation()));
    }

    private static Applied ok(Scene s, String message, List<String> ids) { return new Applied(s, true, message, ids); }

    private static Applied refused(Scene s, String why) { return new Applied(s, false, "refused: " + why, List.of()); }

    private static String text(JsonNode in, String field) { return in.has(field) ? in.get(field).asString() : null; }

    private static double or(Double value, double fallback) { return value == null ? fallback : value; }

    private static double clamp(double v, double lo, double hi) { return Math.max(lo, Math.min(hi, v)); }

    private static double round(double v, double per) { return Math.round(v * per) / per; }

    private static String summary(List<Error> errors) {
        return errors.stream().limit(3).map(e -> clip(e.toString())).collect(Collectors.joining("; "));
    }

    /** Model and client text is echoed back only cut short and on one line. */
    static String clip(String s) {
        if (s == null) return "(none)";
        String one = s.replaceAll("[\\p{Cntrl}\\p{Zl}\\p{Zp}]+", " ").strip();
        return one.length() > 160 ? cut(one, 157) + "..." : one;
    }

    /** The first {@code max} UTF-16 units, without splitting a surrogate pair (a lone half is invalid Unicode to the API). */
    static String cut(String s, int max) {
        if (s.length() <= max) return s;
        int end = Character.isHighSurrogate(s.charAt(max - 1)) ? max - 1 : max;
        return s.substring(0, end);
    }

    /** Resolves {@code #/$defs/...} references by copying them in, so a tool schema stands alone. */
    private static JsonNode inline(JsonNode root, JsonNode node) {
        if (node.isArray()) {
            var out = JsonNodeFactory.instance.arrayNode();
            node.forEach(n -> out.add(inline(root, n)));
            return out;
        }
        if (!node.isObject()) return node;
        if (node.has("$ref")) {
            String ref = node.get("$ref").asString();
            if (!ref.startsWith("#/")) throw new IllegalStateException("only local $refs are supported: " + ref);
            ObjectNode resolved = (ObjectNode) inline(root, root.at(ref.substring(1))).deepCopy();
            node.properties().forEach(e -> { if (!e.getKey().equals("$ref")) resolved.set(e.getKey(), inline(root, e.getValue())); });
            return resolved;
        }
        ObjectNode out = JsonNodeFactory.instance.objectNode();
        node.properties().forEach(e -> out.set(e.getKey(), inline(root, e.getValue())));
        return out;
    }
}
