package solutions.nimbos.portfolio;

import java.util.ArrayList;
import java.util.List;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

/**
 * In production (where {@code APP_SSM_PATH} is set, see {@link SsmParameters}) a missing secret must stop the API from
 * starting. Each one has a lenient local default that would otherwise fail silently: without {@code APP_SECRET} the
 * origin check is off and every HMAC key is random per instance; without Resend or {@code OWNER_EMAIL}, contact briefs
 * and newsletter confirmations answer "sent" while nothing is sent; with Ask Natan on but no Anthropic key, the widget
 * shows up and every answer fails; with the Holodeck on but no bucket, its caps would count per instance.
 */
@Component
class ProductionChecks {

    ProductionChecks(Environment env, AppProperties props) {
        String ssm = env.getProperty("APP_SSM_PATH");
        if (ssm == null || ssm.isBlank()) return;
        List<String> missing = new ArrayList<>();
        if (blank(props.secret())) missing.add("APP_SECRET");
        if (blank(props.ownerEmail())) missing.add("OWNER_EMAIL");
        if (props.resend() == null || blank(props.resend().apiKey())) missing.add("RESEND_API_KEY");
        if (props.resend() == null || blank(props.resend().audienceId())) missing.add("RESEND_AUDIENCE_ID");
        if (env.getProperty("app.ask.enabled", Boolean.class, false) && blank(env.getProperty("app.ask.api-key"))) missing.add("ANTHROPIC_API_KEY");
        if (env.getProperty("app.holodeck.enabled", Boolean.class, false)) {
            // Its own workspace key (the spend ceiling is that workspace's hard limit), and the bucket that makes its
            // turn count and daily cap hold across instances; in memory they would reset per instance.
            if (blank(env.getProperty("app.holodeck.api-key"))) missing.add("HOLODECK_API_KEY");
            if (blank(env.getProperty("app.holodeck.bucket"))) missing.add("HOLODECK_BUCKET");
            // Without it no share link is made, and the page would offer none: the public half ships with the site.
            if (blank(env.getProperty("app.holodeck.share-key"))) missing.add("HOLODECK_SHARE_KEY");
        }
        if (!missing.isEmpty()) {
            throw new IllegalStateException("Missing production settings under " + ssm + ": " + String.join(", ", missing)
                    + " (see infra/README.md, step 2).");
        }
    }

    private static boolean blank(String s) { return s == null || s.isBlank(); }
}
