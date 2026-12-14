package solutions.nimbos.portfolio.holodeck;

import com.anthropic.core.JsonValue;
import com.anthropic.core.ObjectMappers;
import com.anthropic.models.messages.ContentBlock;
import com.anthropic.models.messages.DirectCaller;
import com.anthropic.models.messages.Message;
import com.anthropic.models.messages.MessageCreateParams;
import com.anthropic.models.messages.StopReason;
import com.anthropic.models.messages.TextBlock;
import com.anthropic.models.messages.ToolUseBlock;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.security.GeneralSecurityException;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.spec.ECGenParameterSpec;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Deque;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import javax.imageio.ImageIO;
import tools.jackson.databind.ObjectMapper;

/** A {@link HolodeckModel} that replays fixed replies and records every request: the tests never reach the network. */
final class Scripted implements HolodeckModel {

    static final ObjectMapper JSON = new ObjectMapper();
    static final HolodeckProperties PROPS = new HolodeckProperties(true, "", null, null, 0, 0, 0, 0, 0, 0, 0, null, null, null);
    /** A share-signing pair made for this test run only: its private half lives in memory and is never written. */
    static final KeyPair SHARE_KEYS = shareKeys();
    static final ShareLinks SHARE = new ShareLinks(Base64.getEncoder().encodeToString(SHARE_KEYS.getPrivate().getEncoded()), JSON);
    private static final AtomicInteger IDS = new AtomicInteger();

    private static KeyPair shareKeys() {
        try {
            KeyPairGenerator g = KeyPairGenerator.getInstance("EC");
            g.initialize(new ECGenParameterSpec("secp256r1"));
            return g.generateKeyPair();
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    final List<MessageCreateParams> requests = new ArrayList<>();
    private final Deque<Message> replies;

    Scripted(Message... replies) {
        this.replies = new ArrayDeque<>(List.of(replies));
    }

    @Override
    public synchronized Message create(MessageCreateParams params) {
        requests.add(params);
        if (replies.isEmpty()) throw new IllegalStateException("the script has no reply left for call " + requests.size());
        return replies.removeFirst();
    }

    int left() { return replies.size(); }

    /** The request body as the API would receive it. */
    static String body(MessageCreateParams params) {
        try {
            return ObjectMappers.jsonMapper().writeValueAsString(params._body());
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    static Message reply(StopReason stop, long in, long out, ContentBlock... content) {
        return Message.builder().id("msg_scripted").model("claude-haiku-5-5").content(List.of(content)).stopReason(stop)
                .stopSequence(Optional.empty()).container(Optional.empty()).diagnostics(Optional.empty()).stopDetails(Optional.empty())
                .usage(com.anthropic.models.messages.Usage.builder().inputTokens(in).outputTokens(out).cacheCreationInputTokens(0L).cacheReadInputTokens(0L)
                        .cacheCreation(Optional.empty()).inferenceGeo(Optional.empty()).outputTokensDetails(Optional.empty())
                        .serverToolUse(Optional.empty()).serviceTier(Optional.empty()).speed(Optional.empty()).build())
                .build();
    }

    static Message tools(ContentBlock... content) { return reply(StopReason.TOOL_USE, 1000, 100, content); }

    static Message done(String text) { return reply(StopReason.END_TURN, 1000, 100, text(text)); }

    static ContentBlock text(String s) {
        return ContentBlock.ofText(TextBlock.builder().text(s).citations(Optional.empty()).build());
    }

    /** A tool call with arguments given as JSON text. */
    static ContentBlock use(String tool, String json) {
        Object input = JSON.readValue(json, Object.class);
        return ContentBlock.ofToolUse(ToolUseBlock.builder().caller(DirectCaller.builder().build())
                .id("toolu_" + IDS.incrementAndGet()).name(tool).input(JsonValue.from(input)).build());
    }

    static Message verdict(int score, List<String> missing, List<String> wrong) {
        return reply(StopReason.END_TURN, 900, 60, text(JSON.writeValueAsString(Map.of("score", score, "missing", missing, "wrong", wrong))));
    }

    /** A real JPEG of the given size (a flat grey picture). */
    static byte[] jpeg(int w, int h) {
        BufferedImage img = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
        for (int x = 0; x < w; x++) for (int y = 0; y < h; y++) img.setRGB(x, y, 0x404050 + (x % 7));
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            ImageIO.write(img, "jpg", out);
            return out.toByteArray();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
