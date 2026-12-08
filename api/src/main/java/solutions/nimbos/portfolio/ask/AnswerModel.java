package solutions.nimbos.portfolio.ask;

import java.util.List;
import java.util.function.Consumer;

/** The language model behind Ask Natan. Production uses Claude; tests use a scripted fake. */
public interface AnswerModel {

    record Turn(String role, String text) {}
    record Usage(long input, long output, long cacheRead, long cacheWrite) {}
    record Result(String text, Usage usage, boolean refused, String model) {}

    /** Streams the answer's text through {@code onText} and returns the finished result. */
    Result answer(String system, List<Turn> conversation, Consumer<String> onText);
}
