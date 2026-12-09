package solutions.nimbos.portfolio.web;

import java.net.URI;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.lang.Nullable;
import org.springframework.web.ErrorResponse;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

@RestControllerAdvice
public class ProblemHandler extends ResponseEntityExceptionHandler {

    /** Stable codes for the errors Spring MVC raises itself, so every problem carries a {@code type} and a {@code code}. */
    private static final Map<Integer, String> CODES = Map.of(
            400, "malformed_request", 404, "not_found", 405, "method_not_allowed", 406, "not_acceptable",
            413, "payload_too_large", 415, "unsupported_media_type");

    /** Spring's 400/404/405/415 problems get the same shape as {@link Problems#of}; 404 stops naming internals. */
    @Override
    protected @Nullable ResponseEntity<Object> handleExceptionInternal(
            Exception ex, @Nullable Object body, HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        // Spring passes null for its own exceptions and resolves their ProblemDetail later: resolve it here instead.
        if (body == null && ex instanceof ErrorResponse er) body = er.getBody();
        if (body instanceof ProblemDetail p && (p.getProperties() == null || !p.getProperties().containsKey("code"))) {
            String code = CODES.getOrDefault(status.value(), status.is5xxServerError() ? "internal_error" : "bad_request");
            p.setType(URI.create("https://natancavalcanti.dev/developers#" + code));
            p.setProperty("code", code);
            if (status.value() == 404) p.setDetail("No such endpoint. The API is described at /openapi.json.");
            if (status.value() == 400 && "Failed to read request".equals(p.getDetail())) {
                p.setDetail("The request body is not valid JSON, or a field has the wrong type.");
            }
        }
        return super.handleExceptionInternal(ex, body, headers, status, request);
    }

    /** Validation errors list every offending field so an agent can fix its call in one retry. */
    @Override
    protected @Nullable ResponseEntity<Object> handleMethodArgumentNotValid(
            MethodArgumentNotValidException ex, HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        ProblemDetail p = Problems.of(status, "validation_failed", "The request body failed validation.");
        List<Map<String, String>> errors = ex.getBindingResult().getFieldErrors().stream()
                .map(f -> Map.of("field", f.getField(), "message", String.valueOf(f.getDefaultMessage()))).toList();
        p.setProperty("errors", errors);
        return handleExceptionInternal(ex, p, headers, status, request);
    }
}
