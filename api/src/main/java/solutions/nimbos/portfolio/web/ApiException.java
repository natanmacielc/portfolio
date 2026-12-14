package solutions.nimbos.portfolio.web;

import org.springframework.http.HttpStatus;
import org.springframework.web.ErrorResponseException;

/** Typed RFC 9457 errors: every failure the API raises renders as application/problem+json. */
public class ApiException extends ErrorResponseException {

    private ApiException(HttpStatus status, String code, String detail) {
        super(status, Problems.of(status, code, detail), null);
    }

    /** Any other typed error, e.g. the Holodeck's session states. */
    public static ApiException of(HttpStatus status, String code, String d) { return new ApiException(status, code, d); }

    public static ApiException badRequest(String d) { return new ApiException(HttpStatus.BAD_REQUEST, "bad_request", d); }
    public static ApiException conflict(String d) { return new ApiException(HttpStatus.CONFLICT, "idempotency_in_flight", d); }
    public static ApiException unprocessable(String d) { return new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, "idempotency_key_reused", d); }
    public static ApiException unavailable(String d) { return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "upstream_unavailable", d); }
    /** A failure the client can't fix by retrying (e.g. the email provider refused the message). */
    public static ApiException rejected(String d) { return new ApiException(HttpStatus.UNPROCESSABLE_CONTENT, "delivery_rejected", d); }

    public static ApiException rateLimited(String d, long retryAfterSeconds) {
        ApiException e = new ApiException(HttpStatus.TOO_MANY_REQUESTS, "rate_limited", d);
        e.getBody().setProperty("retryAfter", retryAfterSeconds);
        return e;
    }
}
