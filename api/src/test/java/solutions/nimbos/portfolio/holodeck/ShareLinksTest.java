package solutions.nimbos.portfolio.holodeck;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static solutions.nimbos.portfolio.holodeck.Scripted.JSON;
import static solutions.nimbos.portfolio.holodeck.Scripted.SHARE;
import static solutions.nimbos.portfolio.holodeck.Scripted.SHARE_KEYS;

import java.io.InputStream;
import java.security.KeyFactory;
import java.security.KeyPairGenerator;
import java.security.PublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

class ShareLinksTest {

    static final Scene SCENE = Scene.empty().withObjects(List.of(new Scene.Obj("o1", "lamp", new Scene.Vec(0, 0, 0), 0, 1, null, null)));

    @Test
    void aLinkIsTheSceneJsonAndA64ByteP1363SignatureBothBase64Url() {
        String link = SHARE.link(SCENE);
        assertThat(link).startsWith("s=").matches("s=[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+");
        String[] parts = link.substring(2).split("\\.");
        assertThat(Base64.getUrlDecoder().decode(parts[1])).as("r || s, what WebCrypto's ECDSA verify takes").hasSize(64);
        assertThat(ShareLinks.scene(link, JSON)).isEqualTo(SCENE);
        assertThat(ShareLinks.verify(link, SHARE_KEYS.getPublic())).isTrue();
    }

    @Test
    void aChangedSceneSignatureOrKeyFailsVerification() throws Exception {
        String link = SHARE.link(SCENE);
        String[] parts = link.substring(2).split("\\.");
        String otherJson = Base64.getUrlEncoder().withoutPadding().encodeToString(
                JSON.writeValueAsBytes(Scene.empty()));
        assertThat(ShareLinks.verify("s=" + otherJson + "." + parts[1], SHARE_KEYS.getPublic())).isFalse();
        char last = parts[1].charAt(0);
        String flipped = (last == 'A' ? 'B' : 'A') + parts[1].substring(1);
        assertThat(ShareLinks.verify("s=" + parts[0] + "." + flipped, SHARE_KEYS.getPublic())).isFalse();
        KeyPairGenerator g = KeyPairGenerator.getInstance("EC");
        g.initialize(new ECGenParameterSpec("secp256r1"));
        assertThat(ShareLinks.verify(link, g.generateKeyPair().getPublic())).isFalse();
        assertThat(ShareLinks.verify("s=" + parts[0], SHARE_KEYS.getPublic())).isFalse();
        assertThat(ShareLinks.verify("x=" + parts[0] + "." + parts[1], SHARE_KEYS.getPublic())).isFalse();
    }

    @Test
    void withoutAKeyThereAreNoLinks() {
        ShareLinks none = ShareLinks.none(JSON);
        assertThat(none.enabled()).isFalse();
        assertThat(none.link(SCENE)).isNull();
        assertThat(new ShareLinks("  ", JSON).enabled()).isFalse();
    }

    @Test
    void aKeyThatIsNotP256PkcsEightIsRefusedWithoutEchoingIt() throws Exception {
        assertThatThrownBy(() -> new ShareLinks("not-a-key", JSON))
                .isInstanceOf(IllegalStateException.class).hasMessageNotContaining("not-a-key");
        KeyPairGenerator g = KeyPairGenerator.getInstance("EC");
        g.initialize(new ECGenParameterSpec("secp384r1"));
        String p384 = Base64.getEncoder().encodeToString(g.generateKeyPair().getPrivate().getEncoded());
        assertThatThrownBy(() -> new ShareLinks(p384, JSON)).isInstanceOf(IllegalStateException.class)
                .hasMessageNotContaining(p384);
    }

    @Test
    void theCrossLanguageFixtureVerifiesHereToo() throws Exception {
        JsonNode f;
        try (InputStream in = getClass().getResourceAsStream("/holodeck/share-link.json")) {
            f = JSON.readTree(in);
        }
        PublicKey key = KeyFactory.getInstance("EC")
                .generatePublic(new X509EncodedKeySpec(Base64.getDecoder().decode(f.get("spki").asString())));
        assertThat(ShareLinks.verify(f.get("link").asString(), key)).isTrue();
        assertThat(ShareLinks.scene(f.get("link").asString(), JSON).objects()).isNotEmpty();
    }
}
