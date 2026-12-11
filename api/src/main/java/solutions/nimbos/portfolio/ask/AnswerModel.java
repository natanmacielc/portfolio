package solutions.nimbos.portfolio.ask;

import java.util.List;

/** The language model behind Ask Natan. Production uses Claude; tests use a scripted fake. */
public interface AnswerModel {

    /** A passage the model may cite. {@code url} is a site path; it is what citations point back to. */
    record Source(String title, String url, String text) {}

    /**
     * A conversation turn. Only the last user turn carries sources: earlier ones keep just their text. The first
     * {@code stableSources} sources are the same for every question in a language (the profile), so they can be cached.
     */
    record Turn(String role, String text, List<Source> sources, int stableSources) {
        public Turn(String role, String text) { this(role, text, List.of(), 0); }
    }

    /** A passage the answer cites: the API copies {@code quote} verbatim from the source, it is never generated. */
    record Cited(String url, String title, String quote) {}

    record Usage(long input, long output, long cacheRead, long cacheWrite) {}

    /** {@code stopReason} as the API reports it: end_turn, max_tokens, refusal, ... */
    record Result(String text, Usage usage, String stopReason, String model) {
        public boolean refused() { return "refusal".equals(stopReason); }
        public boolean truncated() { return "max_tokens".equals(stopReason); }
    }

    /** Receives the answer as it streams. */
    interface Listener {
        void text(String delta);
        /** Called when a block of text ends, with the passages it cites (an empty list when it cites none). */
        void cited(List<Cited> passages);
    }

    /** Busy upstream (rate limited or overloaded): worth a retry in a moment, unlike other failures. */
    final class Busy extends RuntimeException {
        public Busy(Throwable cause) { super(cause); }
    }

    /** Streams the answer through {@code listener} and returns the finished result. */
    Result answer(String system, List<Turn> conversation, Listener listener);
}
