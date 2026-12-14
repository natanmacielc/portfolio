package solutions.nimbos.portfolio.web;

import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.info.Contact;
import io.swagger.v3.oas.models.info.Info;
import io.swagger.v3.oas.models.info.License;
import io.swagger.v3.oas.models.servers.Server;
import java.util.List;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.info.BuildProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import solutions.nimbos.portfolio.AppProperties;

@Configuration
@EnableScheduling
public class WebConfig implements WebMvcConfigurer {

    private final AppProperties props;

    public WebConfig(AppProperties props) { this.props = props; }

    /**
     * Endpoints that send email or spend money answer only the site itself (and local dev servers when running locally):
     * otherwise any web page could make its visitors' browsers call them, spreading an abuse campaign over thousands
     * of real IPs. Reads and the MCP endpoint stay open to every origin; the one MCP tool that sends email,
     * {@code book_intro}, is held to the same rule by {@link RateLimitFilter}. The first matching mapping wins.
     */
    @Override
    public void addCorsMappings(CorsRegistry registry) {
        String[] own = OwnOrigins.patterns(props);
        for (String path : new String[] {"/api/hire", "/api/subscribe", "/api/subscribe/**", "/api/ask", "/api/holodeck/**"}) {
            registry.addMapping(path)
                    .allowedOriginPatterns(own)
                    .allowedMethods("GET", "POST", "OPTIONS")
                    .allowedHeaders("Content-Type", "Accept", "Idempotency-Key")
                    .exposedHeaders("RateLimit", "RateLimit-Policy", "Retry-After")
                    .maxAge(86_400);
        }
        registry.addMapping("/**")
                .allowedOriginPatterns("*")
                .allowedMethods("GET", "POST", "OPTIONS")
                .allowedHeaders("*")
                .exposedHeaders("RateLimit", "RateLimit-Policy", "Retry-After", "Mcp-Protocol-Version")
                .maxAge(86_400);
    }

    /** The Gradle project version (build-info.properties); "dev" when run without it, e.g. from an IDE. */
    static String version(ObjectProvider<BuildProperties> build) {
        BuildProperties b = build.getIfAvailable();
        return b != null ? b.getVersion() : "dev";
    }

    @Bean
    OpenAPI portfolioOpenApi(AppProperties props, ObjectProvider<BuildProperties> build) {
        return new OpenAPI()
                .info(new Info().title("Natan Cavalcanti — Portfolio API").version(version(build))
                        .description("""
                                Public, unauthenticated API behind natancavalcanti.dev. Errors are RFC 9457 problem+json; \
                                rate-limited responses carry RateLimit / RateLimit-Policy headers. The MCP server lives at \
                                /api/mcp (Streamable HTTP) and is described at /.well-known/mcp/server-card.json.""")
                        .contact(new Contact().name("Natan Cavalcanti").url(props.siteUrl() + "/contact"))
                        .license(new License().name("Content © Natan Cavalcanti")))
                .servers(List.of(new Server().url(props.siteUrl()).description("Production (CloudFront → AWS Lambda)")));
    }
}
