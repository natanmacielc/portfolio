package solutions.nimbos.portfolio.hire;

import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import java.util.List;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;
import solutions.nimbos.portfolio.web.ApiException;
import solutions.nimbos.portfolio.web.GlobalLimits;

/**
 * Accepts briefs exactly once per Idempotency-Key, without a database: the key goes to the email provider (Resend),
 * which delivers a repeated key with the same message once and refuses it with a different message. The brief id is
 * derived from the key, so the message, and the response, are identical on every retry.
 */
@Service
public class HireService {

    private static final Logger log = LoggerFactory.getLogger(HireService.class);

    /** Printable ASCII only: the key travels as an HTTP header to the email provider. */
    private static final Pattern KEY = Pattern.compile("[\\x21-\\x7E]{1,255}");

    private final Mailer mailer;
    private final GlobalLimits limits;

    public HireService(Mailer mailer, GlobalLimits limits) {
        this.mailer = mailer;
        this.limits = limits;
    }

    /**
     * Without an Idempotency-Key the key is derived from the brief itself, so a client that retries a request it never
     * got an answer for (a double submit, a timeout) still sends one email, not two.
     */
    static String contentKey(HireRequest r) {
        String canonical = String.join("\u0000", List.of(nz(r.name()), nz(r.contact()), nz(r.company()), nz(r.brief()),
                nz(r.budget()), r.interests() == null ? "" : String.join(",", r.interests()), nz(r.agent())));
        return "auto-" + UUID.nameUUIDFromBytes(canonical.getBytes(StandardCharsets.UTF_8));
    }

    public HireResult submit(HireRequest req, String idempotencyKey) {
        String key = idempotencyKey == null || idempotencyKey.isBlank() ? contentKey(req) : idempotencyKey.trim();
        if (!KEY.matcher(key).matches()) {
            throw ApiException.badRequest("Idempotency-Key must be 1–255 printable ASCII characters, without spaces.");
        }
        HireResult result = new HireResult("hire_" + UUID.nameUUIDFromBytes(key.getBytes(StandardCharsets.UTF_8)).toString().substring(0, 8),
                "received", "1-2 business days");
        if (req.isSpam()) {
            log.info("honeypot triggered; brief dropped");
            return result;
        }
        limits.acquire(GlobalLimits.WRITE);
        try {
            mailer.send(subject(req), body(req, result.id()), req.contact(), key);
        } catch (Mailer.KeyReused e) {
            throw ApiException.unprocessable("This Idempotency-Key was already used with a different request body.");
        } catch (Mailer.InFlight e) {
            throw ApiException.conflict("A request with this Idempotency-Key is still being processed. Retry shortly.");
        } catch (Mailer.Rejected e) {
            log.warn("brief rejected by the email provider: status={}", e.status());
            throw ApiException.rejected("The brief could not be delivered as sent. Check the contact field, or email directly.");
        } catch (RuntimeException e) {
            log.warn("brief delivery failed: {}", e.getClass().getSimpleName());
            throw ApiException.unavailable("Could not deliver the brief right now. Retry with the same Idempotency-Key.");
        }
        log.info("brief delivered id={} source={}", result.id(), oneLine(req.agent()));
        return result;
    }

    private static String subject(HireRequest r) {
        return oneLine("[nimbos] " + r.name() + (r.company() == null || r.company().isBlank() ? "" : " · " + r.company())
                + (r.agent() == null || r.agent().isBlank() || r.agent().equals("website") ? "" : " (via " + r.agent() + ")"));
    }

    /**
     * Everything below the first line was typed by whoever filled in the form, and the email comes from this site's own
     * domain with their contact as Reply-To: the banner is a reminder not to trust its links or requests.
     */
    private static String body(HireRequest r, String id) {
        return """
                New brief %s
                ⚠ Sender-supplied and unverified: check who they are before opening links or sending documents.

                Name:      %s
                Contact:   %s
                Company:   %s
                Budget:    %s
                Interests: %s
                Source:    %s

                %s
                """.formatted(id, oneLine(r.name()), oneLine(r.contact()), dash(oneLine(r.company())), dash(oneLine(r.budget())),
                r.interests() == null ? "—" : oneLine(String.join(", ", r.interests())), dash(oneLine(r.agent())), r.brief());
    }

    private static String nz(String s) { return s == null ? "" : s; }
    private static String dash(String s) { return s == null || s.isBlank() ? "—" : s; }

    /**
     * Control characters (CR, LF, tabs…) and invisible format characters (bidi overrides, zero-width…) out of headers,
     * log lines and the labelled lines of the email, so none of them can be forged or visually reordered.
     */
    static String oneLine(String s) { return s == null ? null : s.replaceAll("[\\p{Cntrl}\\p{Cf}]", " ").strip(); }
}
