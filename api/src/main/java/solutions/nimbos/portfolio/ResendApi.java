package solutions.nimbos.portfolio;

import java.util.Map;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

/** The one Resend HTTP client (mail and newsletter audience). Absent when {@code RESEND_API_KEY} is not set. */
@Component
public class ResendApi {

    private final RestClient client;

    public ResendApi(AppProperties props, RestClient.Builder builder) {
        this.client = props.resend().enabled()
                ? builder.baseUrl("https://api.resend.com").defaultHeader("Authorization", "Bearer " + props.resend().apiKey()).build()
                : null;
    }

    public boolean enabled() { return client != null; }

    /** POST /emails. The provider deduplicates on {@code idempotencyKey}. */
    public void sendEmail(Map<String, Object> body, String idempotencyKey) {
        client.post().uri("/emails").header("Idempotency-Key", idempotencyKey).body(body).retrieve().toBodilessEntity();
    }

    /** POST /audiences/{id}/contacts. */
    public void addContact(String audienceId, String email) {
        client.post().uri("/audiences/{id}/contacts", audienceId)
                .body(Map.of("email", email, "unsubscribed", false)).retrieve().toBodilessEntity();
    }
}
