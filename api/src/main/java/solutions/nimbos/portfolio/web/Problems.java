package solutions.nimbos.portfolio.web;

import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.net.URI;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import tools.jackson.databind.ObjectMapper;

/**
 * RFC 9457 problem details, built one way for every error the API returns: each carries a stable {@code code}
 * and a {@code type} that links to its entry on /developers.
 */
public final class Problems {

    private Problems() {}

    public static ProblemDetail of(HttpStatusCode status, String code, String detail) {
        ProblemDetail p = ProblemDetail.forStatusAndDetail(status, detail);
        p.setType(URI.create("https://natancavalcanti.dev/developers#" + code));
        p.setProperty("code", code);
        return p;
    }

    /** For servlet filters, which run before Spring MVC's error handling. */
    static void write(HttpServletResponse res, ObjectMapper json, ProblemDetail p) throws IOException {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("type", p.getType().toString());
        body.put("title", p.getTitle());
        body.put("status", p.getStatus());
        body.put("detail", p.getDetail());
        if (p.getProperties() != null) body.putAll(p.getProperties());
        res.setStatus(p.getStatus());
        res.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        json.writeValue(res.getOutputStream(), body);
    }
}
