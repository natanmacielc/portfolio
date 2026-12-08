package solutions.nimbos.portfolio.hire;

/** {@code id} is derived from the Idempotency-Key, so a retried request gets the same id back. */
public record HireResult(String id, String status, String replyWithin) {}
