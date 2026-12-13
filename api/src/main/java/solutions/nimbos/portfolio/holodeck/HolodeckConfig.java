package solutions.nimbos.portfolio.holodeck;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import tools.jackson.databind.ObjectMapper;

/** Wires the Holodeck only when {@code app.holodeck.enabled=true}; otherwise none of these beans exist. */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(prefix = "app.holodeck", name = "enabled", havingValue = "true")
class HolodeckConfig {

    @Bean
    Catalogue holodeckCatalogue(ObjectMapper mapper) {
        return Catalogue.load(mapper);
    }

    @Bean
    SceneOps sceneOps(Catalogue catalogue, ObjectMapper mapper) {
        return new SceneOps(catalogue, mapper);
    }

    @Bean
    HolodeckModel holodeckModel(HolodeckProperties props) {
        return new ClaudeHolodeckModel(props);
    }

    @Bean
    HolodeckAgent holodeckAgent(HolodeckModel model, SceneOps ops, Catalogue catalogue, HolodeckProperties props, ObjectMapper mapper) {
        return new HolodeckAgent(model, ops, catalogue, props, mapper);
    }

    @Bean
    SelfCheck selfCheck(HolodeckModel model, Catalogue catalogue, HolodeckProperties props, ObjectMapper mapper) {
        return new SelfCheck(model, catalogue, props, mapper);
    }
}
