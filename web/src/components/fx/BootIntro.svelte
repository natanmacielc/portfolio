<script lang="ts">
  /**
   * First-visit terminal boot (~1.2 s). Once per session, skippable with any key/click/scroll,
   * never under reduced motion. Purely decorative: aria-hidden, and the page underneath
   * (including the LCP poster) renders normally behind it.
   */
  import { onMount } from 'svelte';
  import { prefersReducedMotion } from '../../lib/fx/loop';
  let { lang = 'en' }: { lang?: 'en' | 'pt' } = $props();
  const STEP = 150, HOLD = 200, FADE = 250; // ms: ~1.2 s in total, so the hero isn't held back
  // Phones have no keys to press: tell them to tap.
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const SKIP = lang === 'pt' ? (coarse ? 'toque para pular' : 'pressione qualquer tecla') : (coarse ? 'tap to skip' : 'press any key');
  const LINES = lang === 'pt'
    ? ['> conectando a natancavalcanti.dev…', '> carregando natan.profile [IA · CLOUD · JAVA]', '> handshake mcp ok', '> acesso liberado']
    : ['> connecting to natancavalcanti.dev…', '> loading natan.profile [AI · CLOUD · JAVA]', '> mcp handshake ok', '> access granted'];
  let shown = $state(0);
  let on = $state(false);
  let leaving = $state(false);

  onMount(() => {
    if (sessionStorage.getItem('nimbos:boot') || prefersReducedMotion()) return;
    sessionStorage.setItem('nimbos:boot', '1');
    on = true;
    const timers: number[] = [];
    const done = () => {
      if (leaving) return;
      leaving = true;
      timers.push(window.setTimeout(() => (on = false), FADE));
      off();
    };
    const evs = ['keydown', 'pointerdown', 'wheel', 'touchstart'] as const;
    const off = () => evs.forEach((e) => removeEventListener(e, done));
    evs.forEach((e) => addEventListener(e, done, { passive: true }));
    LINES.forEach((_, i) => timers.push(window.setTimeout(() => (shown = i + 1), 80 + i * STEP)));
    timers.push(window.setTimeout(done, 80 + LINES.length * STEP + HOLD));
    return () => { timers.forEach(clearTimeout); off(); };
  });
</script>

{#if on}
  <div class="boot" class:leaving aria-hidden="true">
    <pre>{#each LINES.slice(0, shown) as line, i}<span class:ok={i === LINES.length - 1}>{line}</span>
{/each}<span class="caret"></span></pre>
    <span class="boot__skip">{SKIP}</span>
  </div>
{/if}

<style>
  .boot { position: fixed; inset: 0; z-index: 3000; background: #000; display: grid; place-items: center; transition: opacity 0.25s var(--ease-out), clip-path 0.25s var(--ease-out); clip-path: inset(0 0 0 0); }
  .boot.leaving { opacity: 0; clip-path: inset(0 0 100% 0); }
  .boot::after { content: ''; position: absolute; inset: 0; pointer-events: none; background: repeating-linear-gradient(0deg, rgb(0 0 0 / 0.3) 0 1px, transparent 1px 3px); }
  pre { margin: 0; font-family: var(--font-mono); font-size: clamp(0.78rem, 0.7rem + 0.4vw, 1rem); line-height: 1.9; color: var(--accent-soft); text-shadow: 0 0 12px rgb(0 255 65 / 0.45); min-width: min(90vw, 34ch); }
  .ok { color: var(--accent); font-weight: 700; }
  .boot__skip { position: absolute; bottom: 2rem; font-family: var(--font-mono); font-size: 0.68rem; letter-spacing: 0.2em; text-transform: uppercase; color: var(--muted); }
</style>
