<script lang="ts">
  // Count-up stat tiles. Values like "200M+", "18,000", "100x" animate their
  // numeric part when scrolled into view.
  import { onMount } from 'svelte';
  import { prefersReducedMotion } from '../../lib/fx/loop';
  let { stats }: { stats: { value: string; label: string }[] } = $props();
  let root: HTMLElement;
  let shown = $state(stats.map((s) => s.value));

  const parse = (v: string) => {
    const m = v.match(/^([^\d]*)([\d.,]+)(.*)$/);
    if (!m) return null;
    const sep = m[2].includes(',') ? ',' : m[2].includes('.') && m[2].split('.').pop()!.length === 3 ? '.' : '';
    const n = Number(sep ? m[2].split(sep).join('') : m[2]);
    return Number.isFinite(n) ? { pre: m[1], n, post: m[3], sep } : null;
  };

  onMount(() => {
    if (prefersReducedMotion()) return;
    const parsed = stats.map((s) => parse(s.value));
    shown = stats.map((s, i) => (parsed[i] ? `${parsed[i]!.pre}0${parsed[i]!.post}` : s.value));
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      const start = performance.now();
      const tick = (now: number) => {
        const k = Math.min(1, (now - start) / 1600);
        const ease = 1 - Math.pow(1 - k, 4);
        shown = stats.map((s, i) => {
          const p = parsed[i];
          if (!p) return s.value;
          const v = Math.round(p.n * ease);
          const str = p.sep ? v.toString().replace(/\B(?=(\d{3})+(?!\d))/g, p.sep) : String(v);
          return `${p.pre}${str}${p.post}`;
        });
        if (k < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, { threshold: 0.4 });
    io.observe(root);
    return () => io.disconnect();
  });
</script>

<dl class="hero-stats" bind:this={root}>
  {#each stats as s, i}
    <div class="hero-stats__item">
      <dt>{s.label}</dt>
      <dd><span class="sr-only">{s.value}</span><span aria-hidden="true">{shown[i]}</span></dd>
    </div>
  {/each}
</dl>

<style>
  .hero-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 1px; margin: 0; background: var(--line); border: 1px solid var(--line); border-radius: var(--radius); overflow: hidden; }
  .hero-stats__item { background: var(--bg-2); padding: var(--space-5); display: flex; flex-direction: column-reverse; gap: 0.4rem; }
  dt { font-size: 0.85rem; color: var(--muted); line-height: 1.35; }
  dd { margin: 0; font-family: var(--font-display); font-size: var(--step-3); font-weight: 600; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; color: var(--fg); }
  /* Phones: two columns, and an odd last stat spans both instead of leaving an empty cell. */
  @media (max-width: 600px) {
    .hero-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .hero-stats__item:last-child:nth-child(odd) { grid-column: 1 / -1; }
  }
</style>
