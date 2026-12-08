package solutions.nimbos.portfolio.hire;

public interface Mailer {
    /**
     * Sends an email. {@code idempotencyKey} is forwarded to the provider, which keeps it for 24 h: the same key with
     * the same message is delivered once, the same key with a different message is refused.
     *
     * @throws KeyReused if the key was already used for a different message
     * @throws InFlight  if a request with this key is still being processed
     * @throws Rejected  if the provider refused the message itself (a 4xx other than 409/429): retrying won't help
     */
    void send(String subject, String text, String replyTo, String idempotencyKey);

    final class KeyReused extends RuntimeException {
        public KeyReused() { super("idempotency key reused with a different message"); }
    }

    final class InFlight extends RuntimeException {
        public InFlight() { super("a request with this idempotency key is in progress"); }
    }

    final class Rejected extends RuntimeException {
        private final int status;
        public Rejected(int status) { super("message rejected by the email provider (HTTP " + status + ")"); this.status = status; }
        public int status() { return status; }
    }
}
