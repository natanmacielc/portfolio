package solutions.nimbos.portfolio.holodeck;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;
import solutions.nimbos.portfolio.holodeck.HolodeckEvals.Case;
import solutions.nimbos.portfolio.holodeck.HolodeckModel.Usage;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.SerializationFeature;

/**
 * The week-1 kill test flow (ITEM-0009), one visitor turn per prompt: build → render → look (self-check) → if the score
 * is under the pass score, fix → render → look again. It writes everything Natan needs to judge the run into one
 * folder: the screenshots, {@code report.json} (scores, uplift, must-contain misses, blocked calls, tokens, cost,
 * latency per stage), {@code blind.html} (before/after pairs as A and B, order random) with its key in a separate
 * {@code blind-key.json}, and {@code review.html} (each prompt's final picture). Used live by {@link HolodeckKillTest} and
 * offline, with a scripted model and a fake renderer, by {@link HolodeckKillHarnessTest}.
 */
final class KillRun {

    /** Draws a scene to a JPEG; the live one runs the site's renderer in headless Chromium. */
    interface Renderer {
        byte[] shot(Scene scene, Path dir, String name);
    }

    /** {@code node web/scripts/holodeck-shot.mjs}: the site's three.js renderer, headless, network blocked. */
    static final class NodeRenderer implements Renderer {
        private final Path repo;
        private final ObjectMapper mapper;

        NodeRenderer(Path repo, ObjectMapper mapper) {
            this.repo = repo;
            this.mapper = mapper;
        }

        @Override
        public byte[] shot(Scene scene, Path dir, String name) {
            Path json = dir.resolve(name + ".json").toAbsolutePath(), jpg = dir.resolve(name + ".jpg").toAbsolutePath();
            try {
                Files.writeString(json, mapper.writeValueAsString(scene));
                Path log = dir.resolve(name + ".render.log").toAbsolutePath();
                Process p = new ProcessBuilder(node(), "web/scripts/holodeck-shot.mjs", json.toString(), jpg.toString())
                        .directory(repo.toFile()).redirectErrorStream(true).redirectOutput(log.toFile()).start();
                if (!p.waitFor(90, TimeUnit.SECONDS)) {
                    p.destroyForcibly();
                    throw new IllegalStateException("renderer timed out after 90 s (" + log.getFileName() + ")");
                }
                if (p.exitValue() != 0) throw new IllegalStateException("renderer failed: " + SceneOps.clip(Files.readString(log, StandardCharsets.UTF_8)));
                return Files.readAllBytes(jpg);
            } catch (IOException e) {
                throw new UncheckedIOException(e);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException(e);
            }
        }
    }

    /** {@code node} as an absolute path, found on PATH: a bare command name would run whatever the working directory offers. */
    static String node() {
        String path = System.getenv("PATH");
        if (path != null) {
            for (String dir : path.split(java.io.File.pathSeparator)) {
                if (dir.isBlank()) continue;
                Path candidate = Path.of(dir, "node").toAbsolutePath();
                if (Files.isRegularFile(candidate) && Files.isExecutable(candidate)) return candidate.toString();
            }
        }
        throw new IllegalStateException("node not found on PATH: the renderer needs Node 22 (docs/holodeck.md, Kill test)");
    }

    static final String RULE = "Pass needs both: a recognisable scene for at least 3 of 5 prompts (Natan judges review.html), and a mean "
            + "self-check uplift of at least 1 point on the prompts that needed a fix (first score under the pass score), with Natan "
            + "preferring the after picture for most of them in blind.html (blind-key.json says which is which and which needed a fix). "
            + "Uplift is judged net of re-scoring noise: the unchanged before picture is scored a second time as a control.";

    private final Metered model;
    private final HolodeckAgent agent;
    private final SelfCheck check;
    private final HolodeckProperties props;
    private final ObjectMapper mapper;
    private final Renderer renderer;
    private final Path dir;
    private final Random random;
    private final boolean forceFix;

    /**
     * @param forceFix run the fix round and the second look on every prompt, not only those under the pass score, so
     *                 one paid run measures the self-check even when every first score passes
     */
    KillRun(Metered model, SceneOps ops, Catalogue catalogue, HolodeckProperties props, ObjectMapper mapper, Renderer renderer, Path dir,
            Random random, boolean forceFix) {
        this.forceFix = forceFix;
        this.model = model;
        this.agent = new HolodeckAgent(model, ops, catalogue, props, mapper);
        this.check = new SelfCheck(model, catalogue, props, mapper);
        this.props = props;
        this.mapper = mapper.rebuild().enable(SerializationFeature.INDENT_OUTPUT).build();
        this.renderer = renderer;
        this.dir = dir;
        this.random = random;
    }

    static Random unpredictable() { return new SecureRandom(); }

    /** Runs every case, rewriting the report after each one so a run stopped half-way still leaves its numbers. */
    Map<String, Object> run(List<Case> cases, String runDate) {
        mkdirs(dir.resolve("blind"));
        List<Map<String, Object>> rows = new ArrayList<>();
        Map<String, Object> report = Map.of();
        for (Case c : cases) {
            Map<String, Object> row = turn(c);
            rows.add(row);
            report = report(rows, runDate, cases);
            write("report.json", mapper.writeValueAsString(report));
            if (Boolean.TRUE.equals(row.get("fatal"))) break; // it would recur on every prompt: stop paying
        }
        pages(rows);
        return report;
    }

    Map<String, Object> turn(Case c) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("id", c.id());
        row.put("prompt", c.prompt());
        Usage before = model.usage();
        int callsBefore = model.calls();
        Map<String, Long> ms = new LinkedHashMap<>();
        try {
            HolodeckAgent.Result built = agent.build(c.prompt(), Scene.empty(), HolodeckAgent.Listener.NONE);
            ms.put("build", built.latencyMs());
            row.put("narration", built.narration());
            row.put("toolCalls", built.calls());
            row.put("blocked", built.blocked());
            row.put("objects", built.scene().objects().size());
            row.put("mustMissesBefore", HolodeckEvals.misses(built.scene(), c.must()));
            byte[] shot = timed(ms, "render", () -> renderer.shot(built.scene(), dir, c.id() + "-before"));
            SelfCheck.Result first = check.check(c.prompt(), shot);
            ms.put("check", first.latencyMs());
            row.put("scoreBefore", first.verdict().score());
            row.put("missingBefore", first.verdict().missing());
            row.put("wrongBefore", first.verdict().wrong());
            boolean needed = first.verdict().score() < props.passScore();
            boolean fix = needed || forceFix;
            row.put("neededFix", needed);
            row.put("fixed", fix);
            if (fix) {
                // Control: the same before picture scored again, so the uplift can be told apart from re-scoring noise.
                SelfCheck.Result control = check.check(c.prompt(), shot);
                ms.put("checkControl", control.latencyMs());
                row.put("scoreControl", control.verdict().score());
                HolodeckAgent.Result fixed = agent.fix(c.prompt(), built.scene(), first.verdict(), HolodeckAgent.Listener.NONE);
                ms.put("fix", fixed.latencyMs());
                row.put("toolCalls", built.calls() + fixed.calls());
                row.put("blocked", built.blocked() + fixed.blocked());
                row.put("objects", fixed.scene().objects().size());
                row.put("fixNarration", fixed.narration());
                row.put("fixChangedNothing", fixed.scene().equals(built.scene()));
                row.put("mustMissesAfter", HolodeckEvals.misses(fixed.scene(), c.must()));
                byte[] after = timed(ms, "renderAfter", () -> renderer.shot(fixed.scene(), dir, c.id() + "-after"));
                SelfCheck.Result second = check.check(c.prompt(), after);
                ms.put("checkAfter", second.latencyMs());
                row.put("scoreAfter", second.verdict().score());
                row.put("uplift", second.verdict().score() - first.verdict().score());
                row.put("upliftVsControl", second.verdict().score() - control.verdict().score());
                row.put("missingAfter", second.verdict().missing());
                row.put("wrongAfter", second.verdict().wrong());
            }
        } catch (RuntimeException e) {
            row.put("error", e.getClass().getSimpleName() + ": " + SceneOps.clip(e.getMessage()));
            row.put("fatal", fatal(e));
        }
        Usage used = minus(model.usage(), before);
        row.put("modelCalls", model.calls() - callsBefore);
        row.put("inputTokens", used.input());
        row.put("outputTokens", used.output());
        row.put("cacheReadTokens", used.cacheRead());
        row.put("cacheWriteTokens", used.cacheWrite());
        row.put("costUsd", used.costUsd(props.pricing()));
        row.put("latencyMs", ms);
        return row;
    }

    /** Errors that would come back on every prompt (bad request, auth, a broken renderer): the run stops at the first. */
    static boolean fatal(RuntimeException e) {
        return e instanceof com.anthropic.errors.BadRequestException || e instanceof com.anthropic.errors.UnauthorizedException
                || e instanceof com.anthropic.errors.PermissionDeniedException || e instanceof com.anthropic.errors.NotFoundException
                || e instanceof com.anthropic.errors.UnprocessableEntityException || e instanceof IllegalStateException
                || e instanceof SelfCheck.BadImage;
    }

    private Map<String, Object> report(List<Map<String, Object>> rows, String runDate, List<Case> cases) {
        List<Map<String, Object>> ok = rows.stream().filter(r -> !r.containsKey("error")).toList();
        List<Map<String, Object>> fixed = ok.stream().filter(r -> r.containsKey("uplift")).toList();
        List<Map<String, Object>> needed = fixed.stream().filter(r -> Boolean.TRUE.equals(r.get("neededFix"))).toList();
        Double raw = mean(needed, "uplift"), net = mean(needed, "upliftVsControl");
        Map<String, Object> report = new LinkedHashMap<>();
        report.put("runDate", runDate);
        report.put("model", props.model());
        report.put("effort", props.effort());
        report.put("passScore", props.passScore());
        report.put("forceFix", forceFix);
        report.put("rule", RULE);
        report.put("prompts", rows.size());
        report.put("errors", rows.size() - ok.size());
        report.put("notRun", cases.subList(rows.size(), cases.size()).stream().map(Case::id).toList());
        report.put("firstTryPasses", ok.stream().filter(r -> Boolean.FALSE.equals(r.get("neededFix"))).count());
        report.put("neededFix", needed.size());
        report.put("meanUplift", raw);
        report.put("meanUpliftVsControl", net);
        report.put("meanControlDrift", mean(fixed.stream().map(r -> Map.<String, Object>of("d", (Integer) r.get("scoreControl") - (Integer) r.get("scoreBefore"))).toList(), "d"));
        report.put("upliftRule", net == null
                ? "no prompt scored under " + props.passScore() + (fixed.isEmpty() ? "" : "; forced fixes on all: mean uplift " + mean(fixed, "uplift") + ", net " + mean(fixed, "upliftVsControl") + " (Natan decides)")
                : (net >= 1 ? "met" : "not met") + " on " + needed.size() + " prompt(s) that needed a fix: net uplift " + net + " (raw " + raw + "; ≥ 1 needed)");
        report.put("meanUpliftAllFixed", mean(fixed, "uplift"));
        report.put("meanUpliftVsControlAllFixed", mean(fixed, "upliftVsControl"));
        report.put("fixesThatChangedNothing", fixed.stream().filter(r -> Boolean.TRUE.equals(r.get("fixChangedNothing"))).count());
        report.put("mustMissesBefore", ok.stream().mapToInt(r -> ((List<?>) r.get("mustMissesBefore")).size()).sum());
        report.put("mustMissesFinal", ok.stream().mapToInt(r -> ((List<?>) r.getOrDefault("mustMissesAfter", r.get("mustMissesBefore"))).size()).sum());
        report.put("toolCalls", sum(rows, "toolCalls"));
        report.put("blockedCalls", sum(rows, "blocked"));
        report.put("modelCalls", sum(rows, "modelCalls"));
        report.put("inputTokens", sum(rows, "inputTokens"));
        report.put("outputTokens", sum(rows, "outputTokens"));
        double cost = rows.stream().mapToDouble(r -> (Double) r.get("costUsd")).sum();
        report.put("costUsd", cost);
        report.put("costPerPromptUsd", rows.isEmpty() ? 0 : cost / rows.size());
        report.put("medianLatencyMs", medians(rows));
        report.put("natan", Map.of("recognisable", "not judged yet (review.html)", "prefersAfter", "not judged yet (blind.html + blind-key.json)"));
        report.put("rows", rows);
        return report;
    }

    private static Double mean(List<Map<String, Object>> rows, String field) {
        return rows.isEmpty() ? null : rows.stream().mapToInt(r -> (Integer) r.get(field)).average().orElseThrow();
    }

    /** blind.html: each fixed prompt's two pictures as A and B in random order; review.html: each prompt's final picture. */
    private void pages(List<Map<String, Object>> rows) {
        StringBuilder blind = new StringBuilder(page("Holodeck kill test: blind comparison",
                "For each prompt, which picture matches it better, A or B? Answer before opening blind-key.json or review.html."));
        Map<String, Map<String, String>> key = new LinkedHashMap<>();
        StringBuilder review = new StringBuilder(page("Holodeck kill test: is each scene recognisable?",
                "For each prompt: would a visitor recognise the scene they asked for? Do blind.html first."));
        for (Map<String, Object> r : rows) {
            String id = (String) r.get("id"), prompt = html((String) r.get("prompt"));
            Path before = dir.resolve(id + "-before.jpg"), after = dir.resolve(id + "-after.jpg");
            if (Files.exists(after)) {
                boolean swap = random.nextBoolean();
                copy(swap ? after : before, dir.resolve("blind/" + id + "-A.jpg"));
                copy(swap ? before : after, dir.resolve("blind/" + id + "-B.jpg"));
                key.put(id, Map.of("A", swap ? "after" : "before", "B", swap ? "before" : "after", "neededFix", String.valueOf(r.get("neededFix"))));
                blind.append("<section><h2>").append(prompt).append("</h2><figure><img src=\"blind/").append(id)
                        .append("-A.jpg\" alt=\"A\"><figcaption>A</figcaption></figure><figure><img src=\"blind/").append(id)
                        .append("-B.jpg\" alt=\"B\"><figcaption>B</figcaption></figure></section>\n");
            }
            Path last = Files.exists(after) ? after : before;
            if (Files.exists(last)) {
                review.append("<section><h2>").append(prompt).append("</h2><figure><img src=\"").append(last.getFileName())
                        .append("\" alt=\"final scene\"></figure></section>\n");
            } else {
                review.append("<section><h2>").append(prompt).append("</h2><p>No picture: ").append(html(String.valueOf(r.get("error")))).append("</p></section>\n");
            }
        }
        if (key.isEmpty()) blind.append("<p>No prompt reached the fix stage, so there is nothing to compare.</p>\n");
        write("blind.html", blind.append("</body></html>\n").toString());
        write("review.html", review.append("</body></html>\n").toString());
        write("blind-key.json", mapper.writeValueAsString(key));
    }

    private static String page(String title, String intro) {
        return "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>" + title + "</title><style>"
                + "body{font:16px system-ui;margin:2rem;background:#111;color:#eee}figure{display:inline-block;margin:0 1rem 1rem 0}"
                + "img{width:384px;height:384px}figcaption{text-align:center;font-weight:bold}</style></head><body><h1>" + title
                + "</h1><p>" + intro + "</p>\n";
    }

    static String html(String s) {
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;");
    }

    private static Map<String, Long> medians(List<Map<String, Object>> rows) {
        Map<String, List<Long>> by = new LinkedHashMap<>();
        for (Map<String, Object> r : rows) {
            @SuppressWarnings("unchecked") Map<String, Long> ms = (Map<String, Long>) r.get("latencyMs");
            ms.forEach((k, v) -> by.computeIfAbsent(k, x -> new ArrayList<>()).add(v));
        }
        return by.entrySet().stream().collect(Collectors.toMap(Map.Entry::getKey, e -> {
            List<Long> v = e.getValue().stream().sorted().toList();
            return v.get(v.size() / 2);
        }, (a, b) -> a, LinkedHashMap::new));
    }

    private static long sum(List<Map<String, Object>> rows, String field) {
        return rows.stream().mapToLong(r -> r.get(field) instanceof Number n ? n.longValue() : 0).sum();
    }

    private static Usage minus(Usage a, Usage b) {
        return new Usage(a.input() - b.input(), a.output() - b.output(), a.cacheRead() - b.cacheRead(), a.cacheWrite() - b.cacheWrite());
    }

    private static <T> T timed(Map<String, Long> ms, String stage, java.util.function.Supplier<T> work) {
        long t0 = System.nanoTime();
        try {
            return work.get();
        } finally {
            ms.put(stage, (System.nanoTime() - t0) / 1_000_000);
        }
    }

    private void write(String name, String text) {
        try {
            Files.writeString(dir.resolve(name), text);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static void copy(Path from, Path to) {
        try {
            Files.copy(from, to, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static void mkdirs(Path p) {
        try {
            Files.createDirectories(p);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    static String today() { return LocalDate.now().toString(); }
}
