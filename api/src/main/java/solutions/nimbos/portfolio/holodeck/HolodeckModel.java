package solutions.nimbos.portfolio.holodeck;

import com.anthropic.models.messages.Message;
import com.anthropic.models.messages.MessageCreateParams;

/** One Messages API call. Behind an interface so tests script the model and nothing in CI reaches the network. */
@FunctionalInterface
public interface HolodeckModel {

    Message create(MessageCreateParams params);

    /** Token counts of one or more calls, and what they cost at the configured prices. */
    record Usage(long input, long output, long cacheRead, long cacheWrite) {
        public static final Usage NONE = new Usage(0, 0, 0, 0);

        public static Usage of(Message m) {
            var u = m.usage();
            return new Usage(u.inputTokens(), u.outputTokens(), u.cacheReadInputTokens().orElse(0L), u.cacheCreationInputTokens().orElse(0L));
        }

        public Usage plus(Usage o) {
            return new Usage(input + o.input, output + o.output, cacheRead + o.cacheRead, cacheWrite + o.cacheWrite);
        }

        public double costUsd(HolodeckProperties.Pricing p) {
            return (input * p.input() + output * p.output() + cacheRead * p.cacheRead() + cacheWrite * p.cacheWrite()) / 1_000_000;
        }
    }
}
