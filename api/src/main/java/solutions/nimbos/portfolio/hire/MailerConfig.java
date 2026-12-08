package solutions.nimbos.portfolio.hire;

import java.io.IOException;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatusCode;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClientResponseException;
import solutions.nimbos.portfolio.AppProperties;
import solutions.nimbos.portfolio.ResendApi;

@Configuration
class MailerConfig {

    private static final Logger log = LoggerFactory.getLogger(MailerConfig.class);

    @Bean
    Mailer mailer(AppProperties props, ResendApi resend) {
        if (!resend.enabled() || props.ownerEmail() == null || props.ownerEmail().isBlank()) {
            log.warn("RESEND_API_KEY or OWNER_EMAIL not set: hire emails are logged, not sent");
            // The brief holds the sender's name and contact: only its size reaches the logs (DEBUG shows it locally).
            return (subject, text, replyTo, key) -> {
                log.info("[mail:log] {} chars (key={})", text.length(), key);
                log.debug("[mail:log] {}\n{}", subject, text);
            };
        }
        return new ResendMailer(resend, props);
    }

    /**
     * Resend with bounded, jittered exponential backoff on 429/5xx/network errors. Resend answers 409 for its two
     * idempotency outcomes: {@code invalid_idempotent_request} (key reused with another payload) is final, and
     * {@code concurrent_idempotent_requests} (same key still in progress) is retried like a 429.
     */
    static final class ResendMailer implements Mailer {
        private static final int ATTEMPTS = 4;
        /** Only a plain address goes to reply_to: "https://medium.com/@ada" contains "@" but Resend would refuse it. */
        static final Pattern EMAIL = Pattern.compile("[^@\\s<>\"]+@[^@\\s<>\"]+\\.[^@\\s<>\"]+");
        private final ResendApi resend;
        private final AppProperties props;

        ResendMailer(ResendApi resend, AppProperties props) {
            this.resend = resend;
            this.props = props;
        }

        @Override
        public void send(String subject, String text, String replyTo, String idempotencyKey) {
            Map<String, Object> body = new HashMap<>(Map.of(
                    "from", props.resend().from(), "to", List.of(props.ownerEmail()), "subject", subject, "text", text));
            if (replyTo != null && EMAIL.matcher(replyTo.trim()).matches()) body.put("reply_to", replyTo.trim());
            for (int attempt = 1; ; attempt++) {
                try {
                    resend.sendEmail(body, idempotencyKey);
                    return;
                } catch (RestClientResponseException e) {
                    HttpStatusCode s = e.getStatusCode();
                    boolean inFlight = s.value() == 409 && e.getResponseBodyAsString().contains("concurrent_idempotent_requests");
                    if (s.value() == 409 && !inFlight) throw new Mailer.KeyReused();
                    if (attempt >= ATTEMPTS && inFlight) throw new Mailer.InFlight();
                    if (s.is4xxClientError() && s.value() != 429 && !inFlight) throw new Mailer.Rejected(s.value());
                    if (attempt >= ATTEMPTS || !(s.is5xxServerError() || s.value() == 429 || inFlight)) throw e;
                } catch (ResourceAccessException e) {
                    if (attempt >= ATTEMPTS) throw e;
                }
                sleep(attempt);
            }
        }

        private static void sleep(int attempt) {
            long base = 200L << (attempt - 1);
            try {
                Thread.sleep(Duration.ofMillis(base + (long) (Math.random() * base)));
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException(new IOException("interrupted during mail retry"));
            }
        }
    }
}
