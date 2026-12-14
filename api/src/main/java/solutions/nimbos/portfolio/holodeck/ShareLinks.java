package solutions.nimbos.portfolio.holodeck;

import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.Signature;
import java.security.interfaces.ECPrivateKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.Base64;

import tools.jackson.databind.ObjectMapper;

/**
 * Signed share links for scenes the agent built: {@code s=<base64url scene JSON>.<base64url signature>}, an ECDSA
 * P-256 / SHA-256 signature in the IEEE P1363 form WebCrypto expects, over exactly the JSON bytes in the link. The
 * page verifies it with the public key in {@code web/public/holodeck/share-key.json} (no API call), then checks the
 * scene schema, so a link can only show a scene this API produced. The private key ({@code HOLODECK_SHARE_KEY}, PKCS#8
 * in base64) never leaves the API. Only the scene is signed and carried: never the request or anything the model wrote.
 * Without a key no links are made, and {@code ProductionChecks} refuses to start the Holodeck without one.
 */
public final class ShareLinks {

    static final String ALGORITHM = "SHA256withECDSAinP1363Format";
    private static final Base64.Encoder B64 = Base64.getUrlEncoder().withoutPadding();

    private final PrivateKey key;
    private final ObjectMapper mapper;

    public ShareLinks(String pkcs8Base64, ObjectMapper mapper) {
        this.mapper = mapper;
        this.key = pkcs8Base64 == null || pkcs8Base64.isBlank() ? null : parse(pkcs8Base64.strip());
    }

    /** No key: {@link #link} answers null. */
    public static ShareLinks none(ObjectMapper mapper) { return new ShareLinks(null, mapper); }

    public boolean enabled() { return key != null; }

    /** The fragment (without "#") that shows {@code scene}, or null when no key is configured. */
    public String link(Scene scene) {
        if (key == null || scene == null) return null;
        byte[] json = mapper.writeValueAsBytes(scene);
        try {
            Signature s = Signature.getInstance(ALGORITHM);
            s.initSign(key);
            s.update(json);
            return "s=" + B64.encodeToString(json) + "." + B64.encodeToString(s.sign());
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("could not sign a share link", e);
        }
    }

    /** Whether {@code link} (as {@link #link} makes it) is signed by {@code publicKey}'s private half. For tests and tools. */
    static boolean verify(String link, PublicKey publicKey) {
        if (link == null || !link.startsWith("s=")) return false;
        String[] parts = link.substring(2).split("\\.", -1);
        if (parts.length != 2) return false;
        try {
            Signature s = Signature.getInstance(ALGORITHM);
            s.initVerify(publicKey);
            s.update(Base64.getUrlDecoder().decode(parts[0]));
            return s.verify(Base64.getUrlDecoder().decode(parts[1]));
        } catch (GeneralSecurityException | IllegalArgumentException e) {
            return false;
        }
    }

    /** The scene a link carries, unverified. For tests and tools. */
    static Scene scene(String link, ObjectMapper mapper) {
        return mapper.readValue(Base64.getUrlDecoder().decode(link.substring(2).split("\\.", -1)[0]), Scene.class);
    }

    private static PrivateKey parse(String pkcs8Base64) {
        try {
            PrivateKey k = KeyFactory.getInstance("EC").generatePrivate(new PKCS8EncodedKeySpec(Base64.getDecoder().decode(pkcs8Base64)));
            if (!(k instanceof ECPrivateKey ec) || ec.getParams().getCurve().getField().getFieldSize() != 256) {
                throw new IllegalStateException("HOLODECK_SHARE_KEY must be an EC P-256 private key");
            }
            return k;
        } catch (GeneralSecurityException | IllegalArgumentException e) {
            // Never the key itself in the message.
            throw new IllegalStateException("HOLODECK_SHARE_KEY is not a PKCS#8 EC private key in base64", e);
        }
    }
}
