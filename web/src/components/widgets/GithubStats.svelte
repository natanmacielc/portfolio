<script lang="ts">
  import { onMount } from 'svelte';
  let { title, labels }: { title: string; labels: { total: string; month: string; today: string } } = $props();
  type Stats = { total: number; month: number; today: number; days?: number[] };
  let stats = $state<Stats | null>(null);
  let failed = $state(false);

  onMount(async () => {
    try {
      const res = await fetch('/api/github-stats.json');
      if (!res.ok) throw new Error(String(res.status));
      stats = await res.json();
    } catch {
      failed = true;
    }
  });
  const fmt = (n: number | undefined) => (n == null ? '—' : n.toLocaleString());
  const max = $derived(Math.max(1, ...(stats?.days ?? [1])));
</script>

<section class="github-stats" aria-label={title}>
  <p class="gs__title"><span class="gs__pulse" class:live={!!stats}></span>{title}</p>
  <dl class="gs__grid">
    <div><dt>{labels.total}</dt><dd>{failed ? '—' : fmt(stats?.total)}</dd></div>
    <div><dt>{labels.month}</dt><dd>{failed ? '—' : fmt(stats?.month)}</dd></div>
    <div><dt>{labels.today}</dt><dd>{failed ? '—' : fmt(stats?.today)}</dd></div>
  </dl>
  {#if stats?.days?.length}
    <div class="gs__spark" aria-hidden="true">
      {#each stats.days as d}<span style:height="{Math.max(6, (d / max) * 100)}%" class:zero={d === 0}></span>{/each}
    </div>
  {/if}
</section>

<style>
  .github-stats { border: 1px solid var(--line); border-radius: 12px; padding: 0.9rem 1rem; display: grid; gap: 0.6rem; }
  .gs__title { font-family: var(--font-mono); font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.1em; color: var(--muted); display: flex; align-items: center; gap: 0.5rem; }
  .gs__pulse { width: 7px; height: 7px; border-radius: 50%; background: var(--muted); }
  .gs__pulse.live { background: var(--ok); animation: github-pulse 2s ease-out infinite; }
  .gs__grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.5rem; margin: 0; }
  dt { font-size: 0.7rem; color: var(--muted); font-family: var(--font-mono); }
  dd { margin: 0; font-family: var(--font-display); font-size: 1.25rem; font-weight: 600; font-variant-numeric: tabular-nums; }
  .gs__spark { display: flex; align-items: flex-end; gap: 2px; height: 28px; }
  .gs__spark span { flex: 1; background: var(--accent); opacity: 0.75; border-radius: 1px; }
  .gs__spark span.zero { background: var(--line-2); opacity: 1; }
  @keyframes github-pulse { 0% { box-shadow: 0 0 0 0 rgb(123 224 166 / 0.6); } 70% { box-shadow: 0 0 0 7px rgb(123 224 166 / 0); } 100% { box-shadow: 0 0 0 0 rgb(123 224 166 / 0); } }
</style>
