package solutions.nimbos.portfolio.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.time.Duration;
import java.util.Map;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.info.BuildProperties;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import solutions.nimbos.portfolio.content.ContentService;
import solutions.nimbos.portfolio.content.ContentService.Lang;
import tools.jackson.databind.JsonNode;

@RestController
@Tag(name = "profile", description = "Resume and health")
public class PublicController {

    private final ContentService content;
    private final String version;

    public PublicController(ContentService content, ObjectProvider<BuildProperties> build) {
        this.content = content;
        this.version = WebConfig.version(build);
    }

    @GetMapping(value = "/api/resume.json", produces = MediaType.APPLICATION_JSON_VALUE)
    @Operation(operationId = "getResume", summary = "Structured resume (Resume.pdf is canonical)")
    public ResponseEntity<JsonNode> resume(@Parameter(description = "en or pt") @RequestParam(defaultValue = "en") String lang) {
        return ResponseEntity.ok().cacheControl(CacheControl.maxAge(Duration.ofMinutes(10)).cachePublic())
                .body(content.resume(Lang.of(lang)));
    }

    @GetMapping("/api/health")
    @Operation(operationId = "getHealth", summary = "Liveness")
    public Map<String, Object> health() {
        // Reachable without the origin header (the adapter's readiness check), so it says no more than it must.
        return Map.of("status", "ok", "version", version);
    }
}
