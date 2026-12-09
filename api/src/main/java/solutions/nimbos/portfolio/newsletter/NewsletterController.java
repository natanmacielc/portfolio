package solutions.nimbos.portfolio.newsletter;

import io.swagger.v3.oas.annotations.Hidden;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.web.util.HtmlUtils;
import solutions.nimbos.portfolio.AppProperties;
import solutions.nimbos.portfolio.Keys;
import solutions.nimbos.portfolio.ResendApi;
import solutions.nimbos.portfolio.content.ContentService.Lang;
import solutions.nimbos.portfolio.web.ApiException;
import solutions.nimbos.portfolio.web.GlobalLimits;

/**
 * Double opt-in without a database. {@code POST /api/subscribe} adds nobody: it emails the address a signed link
 * ({@code email, lang, expiry}, HMAC-SHA256). Only the owner of the inbox can then confirm, so nobody can sign up a
 * third party (consent, as the LGPD requires) or flood the list. The link opens a page with a button, and the button
 * (a POST) does the subscribing: mail scanners that open every link in a message never press it.
 * The subscriber list itself lives in the Resend audience, where adding an address twice is harmless.
 */
@RestController
@Tag(name = "newsletter", description = "Field notes by email")
public class NewsletterController {

    private static final Logger log = LoggerFactory.getLogger(NewsletterController.class);
    private static final Base64.Encoder B64 = Base64.getUrlEncoder().withoutPadding();
    private static final Base64.Decoder B64D = Base64.getUrlDecoder();
    private static final String PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

    public record Subscribe(@NotBlank @Email @Size(max = 254) String email, @Size(max = 10) String lang) {}
    record Confirmation(String email, Lang lang) {}

    private final AppProperties props;
    private final ResendApi resend;
    private final GlobalLimits limits;
    private final byte[] key;
    private final Clock clock;

    @Autowired
    public NewsletterController(AppProperties props, ResendApi resend, GlobalLimits limits) {
        this(props, resend, limits, Clock.systemUTC());
    }

    NewsletterController(AppProperties props, ResendApi resend, GlobalLimits limits, Clock clock) {
        this.props = props;
        this.resend = resend;
        this.limits = limits;
        this.key = Keys.derive(props, "newsletter-confirm");
        this.clock = clock;
    }

    @PostMapping("/api/subscribe")
    @ResponseStatus(HttpStatus.ACCEPTED)
    @Operation(operationId = "subscribe", summary = "Subscribe to field notes: emails a confirmation link (double opt-in)")
    public Map<String, String> subscribe(@Valid @RequestBody Subscribe body) {
        String email = body.email().trim().toLowerCase(Locale.ROOT);
        Lang lang = Lang.of(body.lang());
        limits.acquire(GlobalLimits.WRITE);
        if (!enabled()) {
            log.info("newsletter disabled; confirmation not sent");
            return Map.of("status", "confirmation_sent");
        }
        // The link is the same all day (it expires at the end of tomorrow, UTC), so a retry sends the same message
        // under the same idempotency key, and Resend delivers it once.
        LocalDate today = LocalDate.now(clock.withZone(ZoneOffset.UTC));
        long expires = today.plusDays(2).atStartOfDay(ZoneOffset.UTC).toEpochSecond();
        String link = props.siteUrl() + "/api/subscribe/confirm?t=" + token(email, lang, expires);
        boolean pt = lang == Lang.PT;
        try {
            resend.sendEmail(Map.of(
                    "from", props.resend().from(),
                    "to", List.of(email),
                    "subject", pt ? "Confirme sua inscrição nas field notes" : "Confirm your field notes subscription",
                    "text", (pt
                            ? "Alguém (provavelmente você) pediu para receber as field notes de natancavalcanti.dev neste endereço.\n\nPara confirmar, abra o link e clique em Confirmar (vale até amanhã):\n%s\n\nSe não foi você, ignore este e-mail: nada acontece sem a confirmação.\n"
                            : "Someone (probably you) asked to get natancavalcanti.dev field notes at this address.\n\nTo confirm, open the link and press Confirm (valid until tomorrow):\n%s\n\nIf this wasn't you, ignore this email: nothing happens without confirmation.\n")
                            .formatted(link)),
                    "subscribe-" + today + "-" + HexFormat.of().formatHex(Keys.hmac(key, email.getBytes(StandardCharsets.UTF_8)), 0, 16));
        } catch (RestClientResponseException e) {
            // 409: today's message for this address is already on its way, which is the same outcome for the visitor.
            if (e.getStatusCode().value() == 409) return Map.of("status", "confirmation_sent");
            log.warn("newsletter confirmation failed: {}", e.getClass().getSimpleName());
            throw ApiException.unavailable("Could not send the confirmation right now. Try again in a moment.");
        } catch (RuntimeException e) {
            log.warn("newsletter confirmation failed: {}", e.getClass().getSimpleName());
            throw ApiException.unavailable("Could not send the confirmation right now. Try again in a moment.");
        }
        return Map.of("status", "confirmation_sent");
    }

    @Hidden
    @GetMapping(value = "/api/subscribe/confirm", produces = MediaType.TEXT_HTML_VALUE)
    public ResponseEntity<String> confirmPage(@RequestParam(name = "t", defaultValue = "") String token) {
        Confirmation c = verify(token);
        if (c == null) return page(HttpStatus.BAD_REQUEST, Lang.EN, "This link is invalid or has expired.",
                "Subscribe again from the site to get a new one.", null);
        boolean pt = c.lang() == Lang.PT;
        return page(HttpStatus.OK, c.lang(), pt ? "Confirmar inscrição" : "Confirm your subscription",
                pt ? "Você vai receber as field notes neste endereço." : "You'll get the field notes at this address.", token);
    }

    @Hidden
    @PostMapping(value = "/api/subscribe/confirm", consumes = MediaType.APPLICATION_FORM_URLENCODED_VALUE, produces = MediaType.TEXT_HTML_VALUE)
    public ResponseEntity<String> confirm(@RequestParam(name = "t", defaultValue = "") String token) {
        Confirmation c = verify(token);
        if (c == null) return page(HttpStatus.BAD_REQUEST, Lang.EN, "This link is invalid or has expired.",
                "Subscribe again from the site to get a new one.", null);
        boolean pt = c.lang() == Lang.PT;
        if (enabled()) {
            try {
                resend.addContact(props.resend().audienceId(), c.email());
            } catch (RuntimeException e) {
                // The class only: Resend's error text can echo the subscriber's address, which never goes to the logs.
                log.warn("Resend audience add failed: {}", e.getClass().getSimpleName());
                return page(HttpStatus.SERVICE_UNAVAILABLE, c.lang(), pt ? "Tente de novo em instantes" : "Try again in a moment",
                        pt ? "Não foi possível confirmar agora." : "The subscription could not be confirmed right now.", token);
            }
        } else {
            log.info("newsletter disabled; confirmed subscription not stored");
        }
        return page(HttpStatus.OK, c.lang(), pt ? "Inscrição confirmada ✓" : "Subscribed ✓",
                pt ? "Obrigado! As próximas field notes chegam neste e-mail." : "Thanks! The next field notes will reach this inbox.", null);
    }

    private boolean enabled() {
        String audience = props.resend().audienceId();
        return resend.enabled() && audience != null && !audience.isBlank();
    }

    // ---- signed confirmation tokens: base64url("email\nlang\nexpires") "." base64url(hmac) ---------------------------

    String token(String email, Lang lang, long expiresEpochSeconds) {
        String payload = B64.encodeToString((email + "\n" + lang.code() + "\n" + expiresEpochSeconds).getBytes(StandardCharsets.UTF_8));
        return payload + "." + Keys.sign(key, payload);
    }

    /** The confirmed address, or null when the token is malformed, forged or expired. */
    Confirmation verify(String token) {
        int dot = token.indexOf('.');
        if (dot <= 0 || token.length() > 1024) return null;
        String payload = token.substring(0, dot);
        if (!Keys.verify(key, payload, token.substring(dot + 1))) return null;
        try {
            String[] parts = new String(B64D.decode(payload), StandardCharsets.UTF_8).split("\n");
            if (parts.length != 3) return null;
            if (Instant.ofEpochSecond(Long.parseLong(parts[2])).isBefore(clock.instant())) return null;
            return new Confirmation(parts[0], Lang.of(parts[1]));
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    /** A minimal standalone page: no scripts, its own strict CSP, every dynamic value escaped. */
    private ResponseEntity<String> page(HttpStatus status, Lang lang, String title, String text, String token) {
        boolean pt = lang == Lang.PT;
        String home = props.siteUrl() + (pt ? "/pt" : "/");
        String form = token == null ? "" : """
                <form method="post" action="/api/subscribe/confirm"><input type="hidden" name="t" value="%s"><button type="submit">%s</button></form>"""
                .formatted(HtmlUtils.htmlEscape(token), pt ? "Confirmar" : "Confirm");
        String html = """
                <!doctype html><html lang="%s"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
                <meta name="robots" content="noindex"><title>%s</title>
                <style>body{font:16px/1.5 system-ui,sans-serif;background:#05070a;color:#e6f1e9;display:grid;place-items:center;min-height:100vh;margin:0}
                main{max-width:28rem;padding:2rem}button{font:inherit;padding:.6rem 1.4rem;border-radius:999px;border:0;background:#3dff8a;color:#05070a;cursor:pointer}
                a{color:#3dff8a}</style></head><body><main><h1>%s</h1><p>%s</p>%s<p><a href="%s">natancavalcanti.dev</a></p></main></body></html>"""
                .formatted(pt ? "pt-BR" : "en", HtmlUtils.htmlEscape(title), HtmlUtils.htmlEscape(title), HtmlUtils.htmlEscape(text), form,
                        HtmlUtils.htmlEscape(home));
        return ResponseEntity.status(status).contentType(MediaType.TEXT_HTML)
                .header("Content-Security-Policy", PAGE_CSP).header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer")
                .body(html);
    }
}
