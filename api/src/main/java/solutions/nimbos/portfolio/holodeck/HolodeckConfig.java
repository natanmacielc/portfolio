package solutions.nimbos.portfolio.holodeck;

import java.time.Clock;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import software.amazon.awssdk.core.checksums.RequestChecksumCalculation;
import software.amazon.awssdk.core.checksums.ResponseChecksumValidation;
import software.amazon.awssdk.http.urlconnection.UrlConnectionHttpClient;
import software.amazon.awssdk.services.s3.S3Client;
import solutions.nimbos.portfolio.AppProperties;
import solutions.nimbos.portfolio.Keys;
import solutions.nimbos.portfolio.web.GlobalLimits;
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

    @Bean
    PublicFilter publicFilter(HolodeckModel model, HolodeckProperties props, ObjectMapper mapper) {
        return new PublicFilter(model, props, mapper);
    }

    /** S3 when {@code HOLODECK_BUCKET} is set (production; ProductionChecks requires it), memory otherwise. */
    @Bean
    SessionStore holodeckSessions(HolodeckProperties props, ObjectMapper mapper) {
        if (props.bucket() == null) return new MemorySessionStore();
        S3Client s3 = S3Client.builder().httpClient(UrlConnectionHttpClient.create())
                // Small JSON objects written once per stage: the default flexible checksums add nothing here.
                .requestChecksumCalculation(RequestChecksumCalculation.WHEN_REQUIRED)
                .responseChecksumValidation(ResponseChecksumValidation.WHEN_REQUIRED)
                .build();
        return new S3SessionStore(s3, props.bucket(), mapper);
    }

    @Bean
    ShareLinks holodeckShareLinks(HolodeckProperties props, ObjectMapper mapper) {
        return new ShareLinks(props.shareKey(), mapper);
    }

    @Bean
    HolodeckService holodeckService(HolodeckAgent agent, SelfCheck selfCheck, PublicFilter filter, SessionStore sessions,
                                    AppProperties app, GlobalLimits limits, HolodeckProperties props, ShareLinks share) {
        return new HolodeckService(agent, selfCheck, filter, sessions, new SessionToken(Keys.derive(app, "holodeck-session")),
                Keys.derive(app, "holodeck-request"), limits, app.limits().holodeckSessionsPerDay(), props, share, Clock.systemUTC());
    }

    @Bean
    HolodeckStats holodeckStats(SessionStore sessions, HolodeckProperties props, ShareLinks share) {
        return new HolodeckStats(sessions, props.passScore(), share, Clock.systemUTC());
    }
}
