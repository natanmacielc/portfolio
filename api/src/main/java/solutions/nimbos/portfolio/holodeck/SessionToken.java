package solutions.nimbos.portfolio.holodeck;

import java.util.Optional;
import java.util.regex.Pattern;
import solutions.nimbos.portfolio.Keys;

/**
 * {@code h1.<id>.<day>.<expiresAt>.<hmac>}: says which session a request belongs to and until when. It carries no
 * count: the turns left live with the session on the server ({@link SessionStore}), so replaying an old token can't
 * give them back. The key is derived for this purpose only ({@link Keys#derive}).
 */
public final class SessionToken {

    public record Claims(String id, String day, long expiresAt) {}

    private static final Pattern ID = Pattern.compile("[A-Za-z0-9_-]{22}");
    private static final Pattern DAY = Pattern.compile("\\d{4}-\\d{2}-\\d{2}");

    private final byte[] key;

    public SessionToken(byte[] key) { this.key = key; }

    public String issue(Claims c) {
        String body = "h1." + c.id() + "." + c.day() + "." + c.expiresAt();
        return body + "." + Keys.sign(key, body);
    }

    /** The claims of a token this server issued and that hasn't expired; empty for anything else. */
    public Optional<Claims> read(String token, long now) {
        if (token == null || token.length() > 200) return Optional.empty();
        int sig = token.lastIndexOf('.');
        if (sig < 0) return Optional.empty();
        String body = token.substring(0, sig);
        if (!Keys.verify(key, body, token.substring(sig + 1))) return Optional.empty();
        String[] p = body.split("\\.", -1);
        if (p.length != 4 || !"h1".equals(p[0]) || !ID.matcher(p[1]).matches() || !DAY.matcher(p[2]).matches()) return Optional.empty();
        long exp;
        try {
            exp = Long.parseLong(p[3]);
        } catch (NumberFormatException e) {
            return Optional.empty();
        }
        return exp > now ? Optional.of(new Claims(p[1], p[2], exp)) : Optional.empty();
    }
}
