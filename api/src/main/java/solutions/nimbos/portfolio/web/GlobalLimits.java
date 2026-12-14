package solutions.nimbos.portfolio.web;

import io.github.bucket4j.Bucket;
import io.github.bucket4j.ConsumptionProbe;
import jakarta.servlet.http.HttpServletResponse;
import java.time.Duration;
import java.util.Map;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import solutions.nimbos.portfolio.AppProperties;
import solutions.nimbos.portfolio.web.RateLimitFilter.Policy;

/**
 * Per-instance ceilings shared by every client, for the actions that send email or spend money. They are taken where
 * the action happens (after validation, CORS and the honeypot), not in {@link RateLimitFilter}: otherwise anyone could
 * use up the shared budget with malformed or cross-origin requests and lock every visitor out of the contact form.
 */
@Component
public class GlobalLimits {

    public static final String WRITE = "write";
    public static final String ASK = "ask";
    public static final String REGISTER = "register";
    public static final String HOLODECK = "holodeck";

    private record Ceiling(Policy policy, Bucket bucket) {}
    private final Map<String, Ceiling> ceilings;

    public GlobalLimits(AppProperties props) {
        AppProperties.Limits l = props.limits();
        this.ceilings = Map.of(
                WRITE, ceiling(new Policy("write-global", l.writesPerHour(), Duration.ofHours(1))),
                ASK, ceiling(new Policy("ask-global", l.asksPerHour(), Duration.ofHours(1))),
                REGISTER, ceiling(new Policy("register-global", l.registrationsPerHour(), Duration.ofHours(1))),
                HOLODECK, ceiling(new Policy("holodeck-global", l.holodeckSessionsPerDay(), Duration.ofDays(1))));
    }

    private static Ceiling ceiling(Policy p) {
        return new Ceiling(p, Bucket.builder().addLimit(limit -> limit.capacity(p.quota()).refillGreedy(p.quota(), p.window())).build());
    }

    /** Takes one unit of the shared ceiling if there is one left; for callers that degrade instead of refusing. */
    public boolean tryAcquire(String name) {
        return ceilings.get(name).bucket().tryConsume(1);
    }

    /** Takes one unit of the shared ceiling, or throws a 429 problem (with Retry-After) when it is used up. */
    public void acquire(String name) {
        Ceiling c = ceilings.get(name);
        ConsumptionProbe probe = c.bucket().tryConsumeAndReturnRemaining(1);
        if (probe.isConsumed()) return;
        long retry = Math.max(1, (long) Math.ceil(probe.getNanosToWaitForRefill() / 1e9));
        Policy p = c.policy();
        if (RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs && attrs.getResponse() != null) {
            HttpServletResponse res = attrs.getResponse();
            // Describe the policy that refused the request, not the client's own bucket the filter reported.
            res.setHeader("RateLimit-Policy", p.header());
            res.setHeader("RateLimit", "\"%s\";r=0;t=%d".formatted(p.name(), retry));
            res.setHeader("Retry-After", Long.toString(retry));
        }
        throw ApiException.rateLimited("Policy '%s' allows %d requests per %d seconds. Retry after %d seconds."
                .formatted(p.name(), p.quota(), p.window().toSeconds(), retry), retry);
    }
}
