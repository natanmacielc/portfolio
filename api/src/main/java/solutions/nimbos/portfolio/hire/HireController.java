package solutions.nimbos.portfolio.hire;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/hire")
@Tag(name = "hire", description = "Start a project or role conversation")
public class HireController {

    private final HireService hire;

    public HireController(HireService hire) { this.hire = hire; }

    @GetMapping
    @Operation(operationId = "getHireContract", summary = "Describe how to submit a brief")
    public Map<String, Object> contract() {
        return Map.of(
                "method", "POST",
                "content_type", "application/json",
                "headers", Map.of("Idempotency-Key", "recommended; any unique string ≤255 chars. Retries with the same key and body within 24h return the same id and send no second email."),
                "required", List.of("name", "contact", "brief"),
                "optional", List.of("company", "budget", "interests", "agent"),
                "limits", Map.of("name", 120, "contact", 200, "company", 120, "brief", "10–4000", "budget", 60, "interests", "≤5 items", "agent", 80),
                "agents", "Only submit after the user has explicitly confirmed the exact name, contact, and brief.",
                "responses", Map.of("202", "accepted", "400", "validation error (RFC 9457)", "409", "same key in flight", "422", "key reused with a different body", "429", "rate limited — see RateLimit headers"));
    }

    @PostMapping
    @Operation(operationId = "submitHireBrief", summary = "Send a brief to Natan (idempotent with Idempotency-Key)")
    public ResponseEntity<HireResult> submit(
            @Valid @RequestBody HireRequest request,
            @Parameter(description = "Unique key; retries with the same key and body are delivered once")
            @RequestHeader(name = "Idempotency-Key", required = false) String idempotencyKey) {
        return ResponseEntity.status(HttpStatus.ACCEPTED).body(hire.submit(request, idempotencyKey));
    }
}
