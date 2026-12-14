package solutions.nimbos.portfolio.holodeck;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;
import java.util.Optional;

/**
 * The scene graph ({@code content/holodeck/scene.schema.json}): what the agent builds and the browser renders.
 * Immutable: {@link SceneOps} returns a new scene for every applied tool call, so a refused call leaves nothing behind.
 * Positions are the bottom centre of each object, in metres; rotation is degrees around the vertical axis, 0 facing +z.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record Scene(int version, List<Obj> objects, Light light, Camera camera) {

    public Scene {
        objects = List.copyOf(objects);
    }

    public static Scene empty() {
        return new Scene(1, List.of(), new Light("day", null, null), new Camera("wide", null));
    }

    public Optional<Obj> find(String id) {
        return objects.stream().filter(o -> o.id().equals(id)).findFirst();
    }

    public Scene withObjects(List<Obj> objects) { return new Scene(version, objects, light, camera); }
    public Scene withLight(Light light) { return new Scene(version, objects, light, camera); }
    public Scene withCamera(Camera camera) { return new Scene(version, objects, light, camera); }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Obj(String id, String asset, Vec position, double rotation, double scale, String color, String animation) {
        public Obj at(Vec p) { return new Obj(id, asset, p, rotation, scale, color, animation); }
        public Obj turned(double r) { return new Obj(id, asset, position, r, scale, color, animation); }
        public Obj scaled(double s) { return new Obj(id, asset, position, rotation, s, color, animation); }
        public Obj coloured(String c) { return new Obj(id, asset, position, rotation, scale, c, animation); }
        public Obj animated(String a) { return new Obj(id, asset, position, rotation, scale, color, a); }
    }

    public record Vec(double x, double y, double z) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Light(String time, String color, Double intensity) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Camera(String preset, String target) {}
}
