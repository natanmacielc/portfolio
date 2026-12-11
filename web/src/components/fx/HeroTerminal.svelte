<script lang="ts">
  /**
   * Live-typing code terminal. Types a Spring AI snippet character by character
   * (22–64 ms, longer after spaces, rare thinking pauses), keeps the last 14 lines, loops.
   * Pauses off-screen; prints statically under reduced motion.
   */
  import { onMount } from 'svelte';
  import { prefersReducedMotion } from '../../lib/fx/loop';

  let { title = 'PortfolioMcp.java' }: { title?: string } = $props();

  const SOURCE = `// spring-ai 2.1 · mcp server · natancavalcanti.dev
@Service
class PortfolioMcp {

  @McpTool(name = "check_availability",
      annotations = @McpTool.McpAnnotations(readOnlyHint = true))
  String checkAvailability(LangArg lang) {
    return json(content.availability(LangArg.of(lang)));
  }

  @McpTool(name = "book_intro",
      annotations = @McpTool.McpAnnotations(idempotentHint = true))
  String bookIntro(String name, String contact, String brief) {
    var req = validated(name, contact, brief); // same rules as /api/hire
    return json(hire.submit(req, keyOf(req))); // emailed once, rate-limited
  }
}`;

  const KEYWORDS = /^(class|return|public|private|final|new|var|if|else|static|void|String|import|package)$/;
  type Tok = { t: string; c: string };
  const tokenize = (line: string): Tok[] => {
    const out: Tok[] = [];
    const re = /(\/\/.*$)|("(?:[^"\\]|\\.)*")|(@[A-Za-z.]+)|([A-Za-z_][A-Za-z0-9_]*)|(\s+)|(.)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line))) {
      const [s, com, str, ann, id] = m;
      let c = 'p';
      if (com) c = 'com';
      else if (str) c = 'str';
      else if (ann) c = 'ann';
      else if (id) c = KEYWORDS.test(id) ? 'kw' : /^[A-Z]/.test(id) ? 'type' : line[m.index + s.length] === '(' ? 'fn' : 'id';
      else if (/\s/.test(s)) c = 'ws';
      out.push({ t: s, c });
    }
    return out;
  };
  const LINES = SOURCE.split('\n').map(tokenize);
  const MAX = 14;

  let shown = $state<Tok[][]>([]);
  let host: HTMLDivElement;
  let body: HTMLPreElement;

  // Phones: lines wrap, so the box is a fixed-height window scrolled to its end. Lines are appended and never trimmed,
  // so the ones on screen never move in the layout (scrolling is not a layout shift; pushing them up was, CLS ~0.05).
  const phone = () => matchMedia('(max-width: 600px)').matches;
  $effect(() => { if (shown.length && body && phone()) body.scrollTop = body.scrollHeight; });

  onMount(() => {
    if (prefersReducedMotion()) { shown = LINES.slice(-MAX); return; }
    let li = 0, ci = 0, timer = 0, visible = true, stopped = false;
    const buf: Tok[][] = [];
    const flat = (line: Tok[]) => line.map((x) => x.t).join('');
    const slice = (line: Tok[], n: number): Tok[] => {
      const res: Tok[] = []; let left = n;
      for (const tk of line) { if (left <= 0) break; res.push({ t: tk.t.slice(0, left), c: tk.c }); left -= tk.t.length; }
      return res;
    };
    const step = () => {
      if (stopped) return;
      if (!visible) { timer = window.setTimeout(step, 400); return; }
      const line = LINES[li];
      const full = flat(line);
      if (ci === 0) buf.push([]);
      ci++;
      buf[buf.length - 1] = slice(line, ci);
      shown = phone() ? buf.slice() : buf.slice(-MAX);
      let delay = 22 + Math.random() * 42;
      const ch = full[ci - 1];
      if (ch === ' ') delay += 30 + Math.random() * 60;
      if (Math.random() < 0.04) delay += 240;
      if (ci >= full.length) {
        li++; ci = 0; delay += 120;
        if (li >= LINES.length) { li = 0; delay = 2600; timer = window.setTimeout(() => { buf.length = 0; step(); }, delay); return; }
        while (li < LINES.length && LINES[li].length === 0) { buf.push([]); li++; }
      }
      timer = window.setTimeout(step, delay);
    };
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; });
    io.observe(host);
    timer = window.setTimeout(step, 700);
    return () => { stopped = true; clearTimeout(timer); io.disconnect(); };
  });
</script>

<div class="term" bind:this={host} aria-hidden="true">
  <div class="term__bar">
    <span class="term__dots"><i></i><i></i><i></i></span>
    <span class="term__title">{title}</span>
    <span class="term__live"><i class="pulse-dot"></i> live</span>
  </div>
  <pre class="term__body" bind:this={body}><code>{#each shown as line, i}<span class="ln">{#each line as tk}<span class={tk.c}>{tk.t}</span>{/each}{#if i === shown.length - 1}<span class="caret"></span>{/if}</span>
{/each}</code></pre>
</div>

<style>
  .term { position: relative; border: 1px solid var(--line-2); border-radius: var(--radius); background: rgb(1 8 4 / 0.82); backdrop-filter: blur(10px);
    box-shadow: 0 30px 80px rgb(0 0 0 / 0.6), 0 0 0 1px rgb(0 255 65 / 0.05), 0 0 60px rgb(0 255 65 / 0.06); overflow: hidden; }
  .term::after { content: ''; position: absolute; inset: 0; pointer-events: none; background: repeating-linear-gradient(0deg, rgb(0 0 0 / 0.18) 0 1px, transparent 1px 3px); }
  .term__bar { display: flex; align-items: center; gap: 0.8rem; padding: 0.6rem 0.9rem; border-bottom: 1px solid var(--line); font-family: var(--font-mono); font-size: 0.7rem; color: var(--muted); }
  .term__dots { display: inline-flex; gap: 6px; }
  .term__dots i { width: 9px; height: 9px; border-radius: 50%; background: rgb(134 239 172 / 0.18); }
  .term__dots i:first-child { background: rgb(0 255 65 / 0.6); }
  .term__live { margin-left: auto; display: inline-flex; align-items: center; gap: 0.45rem; color: var(--accent-soft); text-transform: uppercase; letter-spacing: 0.12em; }
  .term__live :global(.pulse-dot) { width: 6px; height: 6px; }
  .term__body { margin: 0; padding: 1rem 1.1rem 1.2rem; min-height: calc(14 * 1.6em + 2.2rem); font-family: var(--font-mono); font-size: clamp(0.68rem, 0.62rem + 0.25vw, 0.8rem); line-height: 1.6; color: #b8c2cc; white-space: pre; overflow: hidden; }
  .ln { display: inline; }
  .kw { color: #00ff41; }
  .str { color: #86efac; }
  .ann { color: #facc15; }
  .type { color: #67e8f9; }
  .fn { color: #4ade80; }
  .com { color: #5b6b62; font-style: italic; }
  .p { color: #8b978f; }
  .id { color: #d3dbe4; }
  .caret { height: 1em; vertical-align: -0.12em; }
  /* Phones: code wraps instead of running off the right edge, in a smaller face, still typing from the bottom. */
  @media (max-width: 600px) { .term__body { height: calc(9 * 1.6em + 2.2rem); min-height: 0; font-size: 0.66rem; white-space: pre-wrap; word-break: break-all; } }
</style>
