package solutions.nimbos.portfolio.holodeck;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Holodeck settings ({@code app.holodeck.*}). Off unless {@code app.holodeck.enabled=true} (env {@code HOLODECK_ENABLED}):
 * when off, none of its beans exist.
 * <p>Spend is bounded outside the app by the Holodeck's own Anthropic workspace and its hard monthly limit, so the key
 * is deliberately separate from Ask Natan's: there is no fallback to {@code ANTHROPIC_API_KEY} or the SDK's
 * environment lookup, and a blank key means no model call at all.
 *
 * @param enabled        master switch
 * @param apiKey         key of the Holodeck workspace (env {@code HOLODECK_API_KEY}); blank: calls fail before the network
 * @param model          Claude model id for building, fixing and the vision self-check
 * @param effort         output effort (low, medium, high)
 * @param buildMaxTokens output ceiling of one build or fix call (all of a turn's tool calls come in one reply)
 * @param checkMaxTokens output ceiling of one self-check call (a score and two short lists)
 * @param maxRounds      model calls per build or fix stage; a round after the first only happens when calls were refused
 * @param passScore      a self-check score at or above this needs no fix round
 * @param maxImageBytes  largest screenshot the self-check accepts (512 × 512 JPEG)
 * @param turnsPerSession turns one session token allows; counted on the server, so a replayed token can't reset them
 * @param sessionMinutes how long a session token stays valid
 * @param bucket         private S3 bucket for session state and traces; blank keeps them in memory (local runs)
 * @param shareKey       share-link signing key (env {@code HOLODECK_SHARE_KEY}), EC P-256 PKCS#8 in base64; see {@link ShareLinks}
 * @param pricing        USD per million tokens, for the cost of every call
 */
@ConfigurationProperties("app.holodeck")
public record HolodeckProperties(boolean enabled, String apiKey, String model, String effort, long buildMaxTokens,
                                 long checkMaxTokens, int maxRounds, int passScore, int maxImageBytes,
                                 int turnsPerSession, int sessionMinutes, String bucket, String shareKey, Pricing pricing) {

    public static final int IMAGE_SIZE = 512;

    public record Pricing(double input, double output, double cacheRead, double cacheWrite) {}

    public HolodeckProperties {
        if (model == null || model.isBlank()) model = "claude-haiku-5-5";
        if (effort == null || effort.isBlank()) effort = "low";
        if (buildMaxTokens <= 0) buildMaxTokens = 2048;
        if (checkMaxTokens <= 0) checkMaxTokens = 512;
        if (maxRounds <= 0) maxRounds = 2;
        if (passScore <= 0) passScore = 7;
        if (maxImageBytes <= 0 || maxImageBytes > 100_000) maxImageBytes = 100_000; // HolodeckController.LookRequest's bound assumes ≤ 100 KB
        if (turnsPerSession <= 0) turnsPerSession = 8;
        if (sessionMinutes <= 0) sessionMinutes = 120;
        if (bucket != null && bucket.isBlank()) bucket = null;
        if (shareKey != null && shareKey.isBlank()) shareKey = null;
        if (pricing == null) pricing = new Pricing(0.10, 0.50, 0.01, 0.125);
    }

    public boolean hasKey() { return apiKey != null && !apiKey.isBlank(); }
}
