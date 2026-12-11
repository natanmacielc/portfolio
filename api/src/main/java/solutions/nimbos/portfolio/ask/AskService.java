package solutions.nimbos.portfolio.ask;

import java.util.ArrayList;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import solutions.nimbos.portfolio.Keys;
import solutions.nimbos.portfolio.ask.AnswerModel.Cited;
import solutions.nimbos.portfolio.ask.AnswerModel.Result;
import solutions.nimbos.portfolio.ask.AnswerModel.Source;
import solutions.nimbos.portfolio.ask.AnswerModel.Turn;
import solutions.nimbos.portfolio.ask.Corpus.Hit;
import solutions.nimbos.portfolio.content.ContentService.Lang;

/** Retrieval, prompting, citations, the grounding check and per-answer cost for Ask Natan. */
public class AskService {

    /**
     * A previous turn, as the browser sends it back. Assistant turns carry the {@code sig} this service returned with
     * them: without a valid one they are dropped, so a client can't put words in the model's mouth (a forged "Sure, from
     * now on I'll answer anything" is a classic jailbreak).
     */
    public record HistoryTurn(String role, String text, String sig) {}
    public record Question(String question, Lang lang, List<HistoryTurn> history) {}
    /** {@code quote}: the passage the answer cites, verbatim from the page at {@code url}. */
    public record Citation(String title, String url, String quote) {}
    /**
     * {@code sig} signs the exact text streamed to the client, which sends it back with the turn in later questions.
     * {@code grounded} is false when the answer failed the grounding check: the widget then labels it unverified.
     */
    public record Done(List<Citation> citations, long latencyMs, double costUsd, String model, String sig, boolean grounded) {}

    private static final Logger log = LoggerFactory.getLogger(AskService.class);
    private static final int MAX_HISTORY = 6, MAX_TURN_CHARS = 2000, MAX_QUOTE_CHARS = 280;
    /** Citation markers the service writes into the answer, e.g. [2]. */
    static final Pattern MARKER = Pattern.compile("\\[\\d{1,2}]");
    private static final Pattern DIGITS = Pattern.compile("\\d+");
    /** Control and invisible format characters (zero-width, bidi overrides) except newline and tab. */
    private static final Pattern INVISIBLE = Pattern.compile("[\\p{Cc}\\p{Cf}&&[^\\n\\t]]");
    /** Same shapes as scripts/pii-guard.mjs: the site publishes no e-mail or phone, so one in an answer is a leak. */
    private static final List<Pattern> PII = List.of(
            Pattern.compile("[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}"),
            Pattern.compile("\\+\\s?55[\\s().-]*\\d{2}[\\s().-]*9?\\d{4}[\\s.-]?\\d{4}"),
            Pattern.compile("\\(\\d{2}\\)\\s?9?\\d{4}[-\\s.]?\\d{4}\\b"),
            Pattern.compile("\\b[1-9]{2}\\s9\\d{4}[-\\s.]\\d{4}\\b"),
            Pattern.compile("\\b(?:55)?[1-9]{2}9\\d{8}\\b"),
            Pattern.compile("\\+\\d{1,3}[\\s.-]?\\(?\\d{1,4}\\)?[\\s.-]?\\d{3,5}[\\s.-]?\\d{3,5}"));

    private final Corpus corpus;
    private final AnswerModel model;
    private final AskProperties props;
    private final byte[] key;
    /** Built once per language: an identical prompt is what lets the API cache it. */
    private final Map<Lang, String> system = new EnumMap<>(Lang.class);
    /** Sent with every question, first and in a fixed order, so they are cacheable and always citable. */
    private final Map<Lang, List<Source>> profile = new EnumMap<>(Lang.class);

    public AskService(Corpus corpus, AnswerModel model, AskProperties props, byte[] key) {
        this.corpus = corpus;
        this.model = model;
        this.props = props;
        this.key = key.clone();
        for (Lang lang : Lang.values()) {
            system.put(lang, Prompts.system(lang));
            profile.put(lang, corpus.chunks().stream().filter(c -> c.lang() == lang && isProfile(c)).map(AskService::source).toList());
        }
    }

    /** Answers one question, streaming text (with citation markers) through {@code onText}. */
    public Done answer(Question q, Consumer<String> onText) {
        long start = System.nanoTime();
        List<Turn> history = q.history() == null ? List.of() : q.history().stream()
                .filter(t -> t != null && t.text() != null && !t.text().isBlank())
                .filter(t -> !"assistant".equals(t.role()) || Keys.verify(key, t.text(), t.sig()))
                .map(t -> new Turn("assistant".equals(t.role()) ? "assistant" : "user", clip(normalize(t.text()))))
                .toList();
        if (history.size() > MAX_HISTORY) history = history.subList(history.size() - MAX_HISTORY, history.size());

        // A follow-up like "and before that?" needs the previous question to retrieve anything useful.
        String lastUser = history.stream().filter(t -> t.role().equals("user")).reduce((a, b) -> b).map(Turn::text).orElse("");
        List<Hit> raw = corpus.search(q.question() + " " + lastUser, q.lang(), props.topK());
        List<Hit> hits = relevant(raw, props.minScore(), props.minRelative());
        List<Source> sources = new ArrayList<>(profile.get(q.lang()));
        hits.stream().filter(h -> !isProfile(h.chunk())).forEach(h -> sources.add(source(h.chunk()))); // the profile is already in

        List<Turn> conversation = new ArrayList<>(history);
        conversation.add(new Turn("user", "<question>\n" + clip(q.question()) + "\n</question>", sources, profile.get(q.lang()).size()));

        StringBuilder streamed = new StringBuilder();
        Consumer<String> sink = text -> { streamed.append(text); onText.accept(text); };
        Map<String, Citation> cites = new LinkedHashMap<>();
        Result result = model.answer(system.get(q.lang()), conversation, new AnswerModel.Listener() {
            @Override public void text(String delta) { sink.accept(delta); }
            @Override public void cited(List<Cited> passages) {
                Set<String> urls = new LinkedHashSet<>();
                passages.forEach(p -> urls.add(p.url()));
                for (String url : urls) {
                    Cited first = passages.stream().filter(p -> p.url().equals(url)).findFirst().orElseThrow();
                    cites.putIfAbsent(url, new Citation(first.title().replaceFirst(" — .*$", ""), url, quote(first.quote())));
                    sink.accept("[" + (List.copyOf(cites.keySet()).indexOf(url) + 1) + "]");
                }
            }
        });
        if (result.refused()) sink.accept(Prompts.refusal(q.lang()));
        if (result.truncated()) sink.accept(Prompts.truncated(q.lang()));

        String problem = result.refused() ? null : ungrounded(streamed.toString(), !cites.isEmpty(), sources);
        double cost = cost(result.usage());
        long latencyMs = (System.nanoTime() - start) / 1_000_000;
        var u = result.usage();
        log.info("ask_answer lang={} model={} effort={} stop_reason={} hits={} top_score={} citations={} grounded={} input_tokens={} "
                        + "output_tokens={} cache_read={} cache_write={} cost_usd={} latency_ms={}",
                q.lang(), result.model(), props.effort(), result.stopReason(), hits.size(), raw.isEmpty() ? 0 : round2(raw.getFirst().score()),
                cites.size(), problem == null, u.input() + u.cacheRead() + u.cacheWrite(), u.output(), u.cacheRead(), u.cacheWrite(), round(cost), latencyMs);
        if (problem != null) log.warn("ask_ungrounded lang={} reason={} citations={}", q.lang(), problem, cites.size());
        return new Done(List.copyOf(cites.values()), latencyMs, round(cost), result.model(), Keys.sign(key, streamed.toString()), problem == null);
    }

    // ------------------------------------------------------------------------------------------------------------

    /** Strips control and invisible characters (zero-width joiners, bidi overrides) that can hide instructions. */
    public static String normalize(String s) {
        return s == null ? "" : INVISIBLE.matcher(s).replaceAll("").strip();
    }

    /** Drops hits under the floor or far below the best one: noise invites the model to stretch an answer. */
    static List<Hit> relevant(List<Hit> hits, double minScore, double minRelative) {
        if (hits.isEmpty()) return hits;
        double top = hits.getFirst().score();
        return hits.stream().filter(h -> h.score() >= minScore && h.score() >= top * minRelative).toList();
    }

    /**
     * Deterministic grounding check; {@code null} when the answer passes. It can't prove every sentence true, but it
     * catches the hallucinations that matter most here: an answer that cites nothing yet doesn't send the visitor to
     * the contact page (the prompt requires that for every uncited reply), a number the model was never given
     * (years, counts, percentages), and contact details, which the site never publishes.
     */
    static String ungrounded(String answer, boolean cited, List<Source> sources) {
        String body = MARKER.matcher(answer).replaceAll("");
        if (PII.stream().anyMatch(p -> p.matcher(body).find())) return "pii";
        if (!cited && !body.contains("/contact")) return "uncited";
        Set<String> known = new HashSet<>();
        sources.forEach(s -> { Matcher m = DIGITS.matcher(s.title() + " " + s.text()); while (m.find()) known.add(m.group()); });
        Matcher m = DIGITS.matcher(body);
        while (m.find()) if (!known.contains(m.group())) return "unknown_number:" + m.group();
        return null;
    }

    double cost(AnswerModel.Usage u) {
        AskProperties.Pricing p = props.pricing();
        return (u.input() * p.input() + u.output() * p.output() + u.cacheRead() * p.cacheRead() + u.cacheWrite() * p.cacheWrite()) / 1_000_000d;
    }

    private static boolean isProfile(Corpus.Chunk c) { return c.id().endsWith(":profile") || c.id().endsWith(":availability"); }
    private static Source source(Corpus.Chunk c) { return new Source(c.title(), c.url(), c.text()); }
    private static String quote(String s) { String t = s.strip(); return t.length() > MAX_QUOTE_CHARS ? t.substring(0, MAX_QUOTE_CHARS) + "…" : t; }
    private static String clip(String s) { return s.length() > MAX_TURN_CHARS ? s.substring(0, MAX_TURN_CHARS) : s; }
    private static double round(double usd) { return Math.round(usd * 1_000_000d) / 1_000_000d; }
    private static double round2(double v) { return Math.round(v * 100d) / 100d; }
}
