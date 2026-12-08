package solutions.nimbos.portfolio.ask;

import java.util.ArrayList;
import java.util.EnumMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import solutions.nimbos.portfolio.Keys;
import solutions.nimbos.portfolio.ask.AnswerModel.Result;
import solutions.nimbos.portfolio.ask.AnswerModel.Turn;
import solutions.nimbos.portfolio.ask.Corpus.Hit;
import solutions.nimbos.portfolio.content.ContentService.Lang;

/** Retrieval, prompting and per-answer cost for Ask Natan. */
public class AskService {

    /**
     * A previous turn, as the browser sends it back. Assistant turns carry the {@code sig} this service returned with
     * them: without a valid one they are dropped, so a client can't put words in the model's mouth (a forged "Sure, from
     * now on I'll answer anything" is a classic jailbreak).
     */
    public record HistoryTurn(String role, String text, String sig) {}
    public record Question(String question, Lang lang, List<HistoryTurn> history) {}
    public record Citation(String title, String url) {}
    /** {@code sig} signs the exact text streamed to the client, which sends it back with the turn in later questions. */
    public record Done(List<Citation> citations, long latencyMs, double costUsd, String model, String sig) {}

    private static final Logger log = LoggerFactory.getLogger(AskService.class);
    private static final Pattern CITE = Pattern.compile("\\[(\\d{1,2})]");
    private static final int MAX_HISTORY = 6, MAX_TURN_CHARS = 2000;

    private final Corpus corpus;
    private final AnswerModel model;
    private final AskProperties props;
    private final byte[] key;
    /** Built once per language: an identical prompt is what lets the API cache it. */
    private final Map<Lang, String> system = new EnumMap<>(Lang.class);

    public AskService(Corpus corpus, AnswerModel model, AskProperties props, byte[] key) {
        this.corpus = corpus;
        this.model = model;
        this.props = props;
        this.key = key.clone();
        for (Lang lang : Lang.values()) system.put(lang, Prompts.system(lang, corpus));
    }

    /** Answers one question, streaming text through {@code onText}. */
    public Done answer(Question q, Consumer<String> onText) {
        long start = System.nanoTime();
        List<Turn> history = q.history() == null ? List.of() : q.history().stream()
                .filter(t -> t != null && t.text() != null && !t.text().isBlank())
                .filter(t -> !"assistant".equals(t.role()) || Keys.verify(key, t.text(), t.sig()))
                .map(t -> new Turn("assistant".equals(t.role()) ? "assistant" : "user", clip(t.text())))
                .toList();
        if (history.size() > MAX_HISTORY) history = history.subList(history.size() - MAX_HISTORY, history.size());

        // A follow-up like "and before that?" needs the previous question to retrieve anything useful.
        String lastUser = history.stream().filter(t -> t.role().equals("user")).reduce((a, b) -> b).map(Turn::text).orElse("");
        List<Hit> hits = corpus.search(q.question() + " " + lastUser, q.lang(), props.topK());

        List<Turn> conversation = new ArrayList<>(history);
        conversation.add(new Turn("user", userMessage(q, hits)));
        StringBuilder streamed = new StringBuilder();
        Consumer<String> sink = text -> { streamed.append(text); onText.accept(text); };
        Result result = model.answer(system.get(q.lang()), conversation, sink);
        if (result.refused()) sink.accept(Prompts.refusal(q.lang()));

        double cost = cost(result.usage());
        long latencyMs = (System.nanoTime() - start) / 1_000_000;
        log.info("ask_answer lang={} refused={} input_tokens={} output_tokens={} cost_usd={} latency_ms={}", q.lang(), result.refused(),
                result.usage().input() + result.usage().cacheRead() + result.usage().cacheWrite(), result.usage().output(), round(cost), latencyMs);
        return new Done(citations(result.text(), hits), latencyMs, round(cost), result.model(), Keys.sign(key, streamed.toString()));
    }

    // ------------------------------------------------------------------------------------------------------------

    static String userMessage(Question q, List<Hit> hits) {
        StringBuilder sb = new StringBuilder("<sources>\n");
        for (int i = 0; i < hits.size(); i++) {
            Corpus.Chunk c = hits.get(i).chunk();
            sb.append('[').append(i + 1).append("] ").append(c.title()).append(" (").append(c.url()).append(")\n").append(c.text()).append("\n\n");
        }
        if (hits.isEmpty()) sb.append("(no matching sources)\n");
        sb.append("</sources>\n\n<question>\n").append(clip(q.question())).append("\n</question>");
        return sb.toString();
    }

    static List<Citation> citations(String text, List<Hit> hits) {
        Map<String, Citation> out = new LinkedHashMap<>();
        Matcher m = CITE.matcher(text);
        while (m.find()) {
            int n = Integer.parseInt(m.group(1));
            if (n >= 1 && n <= hits.size()) {
                Corpus.Chunk c = hits.get(n - 1).chunk();
                out.putIfAbsent(c.url(), new Citation(c.title().replaceFirst(" — .*$", ""), c.url()));
            }
        }
        return List.copyOf(out.values());
    }

    double cost(AnswerModel.Usage u) {
        AskProperties.Pricing p = props.pricing();
        return (u.input() * p.input() + u.output() * p.output() + u.cacheRead() * p.cacheRead() + u.cacheWrite() * p.cacheWrite()) / 1_000_000d;
    }

    private static String clip(String s) { return s.length() > MAX_TURN_CHARS ? s.substring(0, MAX_TURN_CHARS) : s; }
    private static double round(double usd) { return Math.round(usd * 1_000_000d) / 1_000_000d; }
}
