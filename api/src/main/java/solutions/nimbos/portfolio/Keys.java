package solutions.nimbos.portfolio;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * One HMAC key per purpose, derived from {@code app.secret} as HMAC(secret, label), so a value signed for one feature
 * (an OAuth client id, a newsletter confirmation link, an Ask Natan answer) is never valid for another. Without a
 * secret (local runs, tests) the key is random: signatures then last until restart, which is all a dev session needs.
 */
public final class Keys {

    private static final Base64.Encoder B64 = Base64.getUrlEncoder().withoutPadding();
    private static final SecureRandom RANDOM = new SecureRandom();

    private Keys() {}

    public static byte[] derive(AppProperties props, String label) {
        byte[] secret;
        if (props.secret() == null || props.secret().isBlank()) {
            secret = new byte[32];
            RANDOM.nextBytes(secret);
        } else {
            secret = props.secret().getBytes(StandardCharsets.UTF_8);
        }
        return hmac(secret, label.getBytes(StandardCharsets.UTF_8));
    }

    public static byte[] hmac(byte[] key, byte[] data) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return mac.doFinal(data);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    /** base64url(HMAC(key, text)), for values that travel through clients and come back. */
    public static String sign(byte[] key, String text) {
        return B64.encodeToString(hmac(key, text.getBytes(StandardCharsets.UTF_8)));
    }

    /** Constant-time check of a {@link #sign} result. */
    public static boolean verify(byte[] key, String text, String signature) {
        if (text == null || signature == null) return false;
        return MessageDigest.isEqual(sign(key, text).getBytes(StandardCharsets.UTF_8), signature.getBytes(StandardCharsets.UTF_8));
    }
}
