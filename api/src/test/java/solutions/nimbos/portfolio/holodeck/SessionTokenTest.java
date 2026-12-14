package solutions.nimbos.portfolio.holodeck;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class SessionTokenTest {

    final SessionToken tokens = new SessionToken("k".repeat(32).getBytes());
    final SessionToken.Claims claims = new SessionToken.Claims("AbCdEfGhIjKlMnOpQrStUv", "2026-12-14", 2_000L);

    @Test
    void readsBackWhatItIssuedUntilItExpires() {
        String token = tokens.issue(claims);
        assertThat(tokens.read(token, 1_999L)).contains(claims);
        assertThat(tokens.read(token, 2_000L)).isEmpty();
    }

    @Test
    void anyChangeToTheTokenBreaksIt() {
        String token = tokens.issue(claims);
        for (int i = 0; i < token.length(); i++) {
            char c = token.charAt(i);
            String changed = token.substring(0, i) + (c == 'A' ? 'B' : 'A') + token.substring(i + 1);
            assertThat(tokens.read(changed, 0)).as("position %d", i).isEmpty();
        }
        assertThat(tokens.read(new SessionToken("x".repeat(32).getBytes()).issue(claims), 0)).isEmpty();
        assertThat(tokens.read(token.replace("h1.", "h2."), 0)).isEmpty();
        assertThat(tokens.read("x".repeat(300), 0)).isEmpty();
        assertThat(tokens.read(null, 0)).isEmpty();
    }

    @Test
    void onlyWellFormedClaimsAreIssuedBack() {
        String bad = tokens.issue(new SessionToken.Claims("short", "2026-12-14", 2_000L));
        assertThat(tokens.read(bad, 0)).isEmpty();
        assertThat(tokens.read(tokens.issue(new SessionToken.Claims("AbCdEfGhIjKlMnOpQrStUv", "../../etc", 2_000L)), 0)).isEmpty();
    }
}
