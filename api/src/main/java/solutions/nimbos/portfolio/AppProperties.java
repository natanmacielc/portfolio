package solutions.nimbos.portfolio;

import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * @param siteUrl        public origin of the website (CloudFront serves the API under it)
 * @param secret         shared with CloudFront ({@code X-Origin-Verify}); also the root that per-purpose HMAC keys are
 *                       derived from (see {@link Keys}). Blank disables the origin check (local runs, tests)
 * @param secretPrevious the previous origin secret, still accepted while a rotation propagates; blank otherwise
 * @param ownerEmail     where hire briefs are delivered
 * @param resend         Resend credentials; when absent, mail is logged instead of sent
 * @param github         GitHub login + token for contribution stats
 * @param oauth          hosts the OAuth shim may redirect to (loopback is always allowed)
 * @param limits         per-instance ceilings shared by every client, on top of the per-client buckets
 */
@ConfigurationProperties("app")
public record AppProperties(String siteUrl, String secret, String secretPrevious, String ownerEmail, Resend resend,
                            Github github, Oauth oauth, Limits limits) {

    public AppProperties {
        if (oauth == null) oauth = new Oauth(null);
        if (limits == null) limits = new Limits(0, 0, 0, 0);
    }

    public record Resend(String apiKey, String from, String audienceId) {
        public boolean enabled() { return apiKey != null && !apiKey.isBlank(); }
    }

    public record Github(String login, String token) {
        public boolean enabled() { return token != null && !token.isBlank(); }
    }

    public record Oauth(List<String> redirectHosts) {
        public Oauth {
            redirectHosts = redirectHosts == null ? List.of() : List.copyOf(redirectHosts);
        }
    }

    /**
     * Per Lambda instance, whatever the client: with reserved concurrency N, the global ceiling is N × these.
     *
     * @param writesPerHour        emails sent (hire briefs, book_intro, newsletter confirmations)
     * @param asksPerHour          Ask Natan answers
     * @param registrationsPerHour OAuth dynamic client registrations
     * @param holodeckSessionsPerDay Holodeck sessions started (each allows a few paid turns); the Holodeck also keeps
     *                               one global count across instances, see holodeck.SessionStore
     */
    public record Limits(int writesPerHour, int asksPerHour, int registrationsPerHour, int holodeckSessionsPerDay) {
        public Limits {
            if (writesPerHour <= 0) writesPerHour = 20;
            if (asksPerHour <= 0) asksPerHour = 60;
            if (registrationsPerHour <= 0) registrationsPerHour = 30;
            if (holodeckSessionsPerDay <= 0) holodeckSessionsPerDay = 10;
        }
    }
}
