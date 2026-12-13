package solutions.nimbos.portfolio.hire;

import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import org.springframework.web.client.RestClient;
import solutions.nimbos.portfolio.AppProperties;
import solutions.nimbos.portfolio.ResendApi;

/** Exposes HireService's package-private helpers to tests in other packages. */
public final class HireServiceAccess {
    private HireServiceAccess() {}
    public static String oneLine(String s) { return HireService.oneLine(s); }

    /**
     * The JSON body the production mailer would POST to Resend for this message. The ResendApi here only records it:
     * nothing is sent, and no API key exists.
     */
    public static Map<String, Object> resendBody(String subject, String text, String replyTo) {
        var props = new AppProperties(null, null, null, "owner@example.com",
                new AppProperties.Resend(null, "site@example.com", null), null, null, null);
        var body = new AtomicReference<Map<String, Object>>();
        ResendApi recorder = new ResendApi(props, RestClient.builder()) {
            @Override public void sendEmail(Map<String, Object> b, String idempotencyKey) { body.set(Map.copyOf(b)); }
        };
        new MailerConfig.ResendMailer(recorder, props).send(subject, text, replyTo, "test-key");
        return body.get();
    }
}
