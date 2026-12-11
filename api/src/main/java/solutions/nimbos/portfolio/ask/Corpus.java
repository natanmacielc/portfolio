package solutions.nimbos.portfolio.ask;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import solutions.nimbos.portfolio.content.ContentService;
import solutions.nimbos.portfolio.content.ContentService.Lang;
import tools.jackson.databind.JsonNode;

import static solutions.nimbos.portfolio.content.ContentService.l;
import static solutions.nimbos.portfolio.content.ContentService.strings;

/**
 * The retrieval side of Ask Natan: everything the site publishes about Natan (profile JSON, case studies, blog
 * posts), cut into small chunks per language and ranked with BM25. The corpus is a few hundred chunks, so an
 * in-memory lexical index is fast, needs no embedding model, and its results are easy to test.
 */
public class Corpus {

    /** One retrievable passage. {@code url} is a site path, e.g. /work/itau-auto-debit or /pt/about. */
    public record Chunk(String id, Lang lang, String title, String url, String text) {}
    public record Hit(Chunk chunk, double score) {}

    private static final double K1 = 1.2, B = 0.75;
    private static final Set<String> STOP = Set.copyOf(List.of(
            "a", "an", "the", "and", "or", "of", "to", "in", "on", "for", "with", "is", "are", "was", "were", "be", "been",
            "does", "do", "did", "has", "have", "had", "what", "which", "who", "how", "when", "where", "why", "his", "he", "him",
            "it", "its", "this", "that", "as", "at", "by", "from", "about", "can", "could", "would", "any", "me", "tell", "you",
            "natan", "cavalcanti", "o", "os", "um", "uma", "e", "de", "do", "da", "dos", "das", "em", "no", "na", "nos",
            "nas", "para", "por", "com", "que", "qual", "quais", "como", "ele", "dele", "sua", "seu", "ja", "tem", "sobre", "foi", "se"));

    private static final Map<String, String[]> SKILL_LABELS = Map.of(
            "ai", new String[] {"AI engineering (LLMs, MCP, RAG)", "Engenharia de IA (LLMs, MCP, RAG)"},
            "ai_tools", new String[] {"AI coding tools used daily", "Ferramentas de IA usadas no dia a dia para programar"},
            "cloud", new String[] {"Cloud platforms and infrastructure", "Nuvem e infraestrutura"},
            "languages", new String[] {"Programming languages", "Linguagens de programação"},
            "backend", new String[] {"Backend frameworks and architecture", "Frameworks e arquitetura de backend"},
            "messaging", new String[] {"Messaging and event streaming", "Mensageria e streaming de eventos"},
            "data", new String[] {"Databases", "Bancos de dados"},
            "observability", new String[] {"Observability and monitoring", "Observabilidade e monitoramento"},
            "practices", new String[] {"Engineering practices", "Práticas de engenharia"});

    private final List<Chunk> chunks = new ArrayList<>();
    private final Map<Lang, Index> indexes = new HashMap<>();

    private record Index(List<Chunk> docs, List<Map<String, Integer>> tf, int[] len, Map<String, Integer> df, double avgLen) {}

    public Corpus(ContentService content) {
        for (Lang lang : Lang.values()) {
            profile(content, lang);
            markdown(lang, "work", "/work/");
            markdown(lang, "blog", "/blog/");
        }
        for (Lang lang : Lang.values()) indexes.put(lang, index(chunks.stream().filter(c -> c.lang() == lang).toList()));
    }

    public List<Chunk> chunks() { return chunks; }

    public List<Hit> search(String query, Lang lang, int k) {
        Index ix = indexes.get(lang);
        List<String> terms = tokens(query);
        int n = ix.docs().size();
        List<Hit> hits = new ArrayList<>();
        for (int d = 0; d < n; d++) {
            Map<String, Integer> tf = ix.tf().get(d);
            int len = ix.len()[d];
            double score = 0;
            for (String t : terms) {
                Integer f = tf.get(t);
                if (f == null) continue;
                double idf = Math.log(1 + (n - ix.df().get(t) + 0.5) / (ix.df().get(t) + 0.5));
                score += idf * f * (K1 + 1) / (f + K1 * (1 - B + B * len / ix.avgLen()));
            }
            if (score > 0) hits.add(new Hit(ix.docs().get(d), score));
        }
        hits.sort(Comparator.comparingDouble(Hit::score).reversed());
        return hits.subList(0, Math.min(k, hits.size()));
    }

    // ---- indexing ----------------------------------------------------------------------------------------------

    static List<String> tokens(String text) {
        String plain = Normalizer.normalize(text.toLowerCase(Locale.ROOT), Normalizer.Form.NFD).replaceAll("\\p{M}", "");
        List<String> out = new ArrayList<>();
        for (String t : plain.split("[^a-z0-9+#]+")) {
            if (t.length() < 2 || STOP.contains(t)) continue;
            out.add(stem(t));
        }
        return out;
    }

    /**
     * A light plural/suffix fold, enough for "migrations" ≈ "migration", "sistemas" ≈ "sistema",
     * "certificações" ≈ "certificação" and "educational" ≈ "education" (accents are already stripped).
     */
    static String stem(String t) {
        if (t.length() > 6 && t.endsWith("coes")) return t.substring(0, t.length() - 4) + "cao";
        if (t.length() > 7 && t.endsWith("ional")) return t.substring(0, t.length() - 2);
        if (t.length() > 5 && t.endsWith("ies")) return t.substring(0, t.length() - 3) + "y";
        if (t.length() > 4 && t.endsWith("s") && !t.endsWith("ss")) return t.substring(0, t.length() - 1);
        return t;
    }

    private static Index index(List<Chunk> docs) {
        List<Map<String, Integer>> tf = new ArrayList<>();
        int[] len = new int[docs.size()];
        Map<String, Integer> df = new HashMap<>();
        long total = 0;
        for (int i = 0; i < docs.size(); i++) {
            Chunk c = docs.get(i);
            // The title counts twice: it is the best summary of what a chunk is about.
            List<String> terms = tokens(c.title() + " " + c.title() + " " + c.text());
            Map<String, Integer> f = new HashMap<>();
            for (String t : terms) f.merge(t, 1, Integer::sum);
            f.keySet().forEach(t -> df.merge(t, 1, Integer::sum));
            len[i] = terms.size();
            total += terms.size();
            tf.add(f);
        }
        return new Index(docs, tf, len, df, docs.isEmpty() ? 1 : (double) total / docs.size());
    }

    private void add(Lang lang, String id, String title, String path, String text) {
        String url = (lang == Lang.PT ? "/pt" : "") + path;
        chunks.add(new Chunk(lang.code() + ":" + id, lang, title, url.equals("/pt/") ? "/pt" : url, text.strip()));
    }

    // ---- profile JSON ------------------------------------------------------------------------------------------

    private void profile(ContentService content, Lang lang) {
        boolean pt = lang == Lang.PT;
        JsonNode r = content.resume(lang);
        add(lang, "profile", pt ? "Perfil" : "Profile", "/about",
                "%s — %s. %s. %s %s".formatted(r.path("name").asString(), r.path("role").asString(), r.path("base").asString(),
                        r.path("headline").asString(), r.path("summary").asString()));
        for (JsonNode e : r.path("experience")) {
            add(lang, "exp-" + e.path("id").asString(), "%s — %s".formatted(e.path("role").asString(), e.path("org").asString()), "/about",
                    "%s at %s, %s, %s. %s Stack: %s.".formatted(e.path("role").asString(), e.path("org").asString(),
                            span(e, pt), e.path("location").asString(), join(e.path("highlights"), " "), join(e.path("stack"), ", ")));
        }
        for (JsonNode p : r.path("projects")) {
            add(lang, "project-" + p.path("id").asString(), p.path("name").asString() + " — " + p.path("tagline").asString(),
                    "/work/" + p.path("id").asString(), join(p.path("highlights"), " ") + " Stack: " + join(p.path("stack"), ", ") + ".");
        }
        // One chunk per skill group, labelled in words a visitor would use.
        r.path("skills").properties().forEach(g -> {
            String[] label = SKILL_LABELS.getOrDefault(g.getKey(), new String[] {g.getKey(), g.getKey()});
            add(lang, "skills-" + g.getKey(), (pt ? "Habilidades: " : "Skills: ") + label[pt ? 1 : 0], "/about",
                    label[pt ? 1 : 0] + ": " + join(g.getValue(), ", ") + ".");
        });
        // Career timeline, so "before/after X" and "how long at Y" questions find one passage with the order.
        StringBuilder career = new StringBuilder(pt ? "Linha do tempo profissional, da mais recente para a mais antiga: " : "Work history, most recent first: ");
        for (JsonNode e : r.path("experience")) {
            career.append("%s, %s (%s); %s ".formatted(e.path("org").asString(), e.path("role").asString(), span(e, pt), pt ? "antes disso," : "before that,"));
        }
        add(lang, "career", pt ? "Experiência profissional e empregos anteriores" : "Career history and previous employers", "/about",
                career.toString().replaceFirst("; (antes disso|before that), $", "."));
        StringBuilder edu = new StringBuilder();
        for (JsonNode e : r.path("education")) edu.append(e.toString()).append(' ');
        for (JsonNode c : r.path("certifications")) edu.append(c.path("name").asString()).append(" (").append(c.path("issuer").asString()).append("). ");
        add(lang, "education", pt ? "Formação e certificações" : "Education and certifications", "/about", edu.toString().replaceAll("[{}\"]", " "));

        JsonNode a = content.availability();
        StringBuilder avail = new StringBuilder(l(a.path("summary"), lang)).append(' ')
                .append(pt ? "Vagas CLT: " : "Full-time: ").append(l(a.path("full_time"), lang)).append(". ")
                .append(pt ? "Contratos: " : "Contracts: ").append(l(a.path("contracts"), lang)).append(". ")
                .append(pt ? "Fuso: " : "Timezone: ").append(a.path("timezone").asString()).append(". ")
                .append(l(a.path("overlap"), lang)).append(". ");
        JsonNode rec = a.path("recruiter");
        for (String k : List.of("remote", "english", "work_authorization", "notice")) {
            String v = l(rec.path(k), lang);
            if (!v.isBlank()) avail.append(k.replace('_', ' ')).append(": ").append(v).append(". ");
        }
        add(lang, "availability", pt ? "Disponibilidade" : "Availability", "/contact", avail.toString());

        for (JsonNode s : content.services()) {
            add(lang, "service-" + s.path("slug").asString(), (pt ? "Serviço oferecido: " : "Service offered: ") + l(s.path("title"), lang),
                    "/services/" + s.path("slug").asString(),
                    (pt ? "Trabalho de escopo fechado, por contrato, que o Natan oferece como contratado. " : "A fixed-scope contract engagement Natan offers. ")
                            + l(s.path("summary"), lang) + " " + l(s.path("fit"), lang) + " "
                            + join(s.path("deliverables").path(lang.code()), "; ") + ". " + l(s.path("engagement"), lang));
        }
        for (JsonNode s : content.skills()) {
            add(lang, "playbook-" + s.path("slug").asString(), l(s.path("title"), lang), "/skills",
                    l(s.path("summary"), lang) + " " + l(s.path("evidence"), lang));
        }
        int i = 0;
        for (JsonNode f : content.faq()) add(lang, "faq-" + i++, l(f.path("q"), lang), "/", l(f.path("a"), lang));
        for (JsonNode e : content.aiWork().path("entries")) {
            if (!e.path("confirmed").asBoolean(false)) continue; // unconfirmed intake entries are never used
            add(lang, "ai-" + e.path("id").asString(), l(e.path("title"), lang), "/ai",
                    l(e.path("category"), lang) + ". " + l(e.path("summary"), lang) + " "
                            + l(e.path("role"), lang) + " " + l(e.path("metric"), lang));
        }
    }

    // ---- Markdown / MDX ----------------------------------------------------------------------------------------

    private static final Pattern FRONT = Pattern.compile("\\A---\\s*\\n(.*?)\\n---\\s*\\n", Pattern.DOTALL);

    private void markdown(Lang lang, String dir, String pathPrefix) {
        Resource[] files;
        try {
            files = new PathMatchingResourcePatternResolver().getResources("classpath*:content/" + dir + "/" + lang.code() + "/*.md*");
        } catch (IOException e) {
            throw new IllegalStateException("Cannot list content/" + dir + " — run ./gradlew processResources", e);
        }
        for (Resource f : files) {
            String name = f.getFilename();
            if (name == null) continue;
            String slug = name.replaceFirst("\\.mdx?$", "");
            String src = read(f);
            Map<String, String> meta = new LinkedHashMap<>();
            Matcher m = FRONT.matcher(src);
            if (m.find()) {
                for (String line : m.group(1).split("\\n")) {
                    int c = line.indexOf(':');
                    if (c > 0 && !line.startsWith(" ") && !line.startsWith("-")) meta.put(line.substring(0, c).trim(), unquote(line.substring(c + 1).trim()));
                }
                src = src.substring(m.end());
            }
            String title = meta.getOrDefault("title", slug);
            String lead = String.join(" ", meta.getOrDefault("org", ""), meta.getOrDefault("role", ""), meta.getOrDefault("period", ""),
                    meta.getOrDefault("status", ""), meta.getOrDefault("summary", meta.getOrDefault("description", "")), meta.getOrDefault("stack", ""));
            String path = pathPrefix + slug;
            add(lang, dir + "-" + slug, title, path, lead);
            String body = src.replaceAll("(?m)^(import|export) .*$", "").replaceAll("```.*?```", " ").replaceAll("<[^>]+>", " ");
            int n = 0;
            for (String section : body.split("(?m)^##+ ")) {
                String s = section.strip();
                if (s.isEmpty()) continue;
                int nl = s.indexOf('\n');
                String heading = nl > 0 ? s.substring(0, nl).strip() : "";
                String text = nl > 0 ? s.substring(nl + 1) : s;
                add(lang, dir + "-" + slug + "-" + n++, heading.isEmpty() ? title : title + " — " + heading, path,
                        text.replaceAll("[*_`>#|]", "").replaceAll("\\s+", " "));
            }
        }
    }

    private static String read(Resource r) {
        try (InputStream in = r.getInputStream()) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new IllegalStateException("Cannot read " + r, e);
        }
    }

    private static String unquote(String s) {
        return s.length() > 1 && (s.startsWith("\"") && s.endsWith("\"") || s.startsWith("'") && s.endsWith("'")) ? s.substring(1, s.length() - 1) : s;
    }

    private static String join(JsonNode arr, String sep) { return String.join(sep, strings(arr)); }

    /** "2022-03 to present": the same wording in the experience chunks and the career timeline. */
    private static String span(JsonNode e, boolean pt) {
        String end = e.path("end").isNull() ? (pt ? "atual" : "present") : e.path("end").asString();
        return e.path("start").asString() + " to " + end;
    }
}
