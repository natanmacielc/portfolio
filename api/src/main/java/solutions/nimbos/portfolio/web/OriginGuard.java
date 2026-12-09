package solutions.nimbos.portfolio.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import solutions.nimbos.portfolio.AppProperties;
import tools.jackson.databind.ObjectMapper;

/**
 * The Lambda function URL is public, so only CloudFront may call it: CloudFront adds {@code X-Origin-Verify} with
 * the shared secret, and anything without it gets 403. That is also what makes {@code X-Viewer-Address}
 * trustworthy for rate limiting. Off when {@code app.secret} is blank (local runs, tests).
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class OriginGuard extends OncePerRequestFilter {

    public static final String HEADER = "X-Origin-Verify";
    private final byte[] secret;
    /** Accepted too while a rotation propagates: CloudFront may still send the old value for a few minutes. */
    private final byte[] previous;
    private final ObjectMapper json;

    public OriginGuard(AppProperties props, ObjectMapper json) {
        this.json = json;
        this.secret = bytes(props.secret());
        this.previous = bytes(props.secretPrevious());
    }

    private static byte[] bytes(String s) { return s == null ? new byte[0] : s.getBytes(StandardCharsets.UTF_8); }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest req) {
        // The adapter's readiness check comes from inside the sandbox, without the header.
        return secret.length == 0 || req.getRequestURI().equals("/api/health");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain) throws ServletException, IOException {
        String given = req.getHeader(HEADER);
        byte[] g = given == null ? null : given.getBytes(StandardCharsets.UTF_8);
        if (g != null && (MessageDigest.isEqual(secret, g) || (previous.length > 0 && MessageDigest.isEqual(previous, g)))) {
            chain.doFilter(req, res);
            return;
        }
        Problems.write(res, json, Problems.of(HttpStatus.FORBIDDEN, "forbidden", "Call the API through https://natancavalcanti.dev."));
    }
}
