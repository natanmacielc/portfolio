<script lang="ts">
  type Item = { slug: string; title: string; org: string; company: string; category: string; period: string; summary: string; tech: string[]; caseStudy: boolean; href: string; site?: string; repo?: string; metric?: { value: string; label: string } };
  let { items, labels }: { items: Item[]; labels: Record<string, string> } = $props();

  let category = $state('all');
  let company = $state('all');
  let tech = $state('all');

  const count = (key: 'category' | 'company', v: string) => items.filter((i) => i[key] === v).length;
  const categories = [...new Set(items.map((i) => i.category))];
  const companies = [...new Set(items.map((i) => i.company))];
  const techs = Object.entries(items.flatMap((i) => i.tech).reduce<Record<string, number>>((a, t) => ((a[t] = (a[t] ?? 0) + 1), a), {}))
    .sort((a, b) => b[1] - a[1]).slice(0, 14);

  const filtered = $derived(items.filter((i) =>
    (category === 'all' || i.category === category) &&
    (company === 'all' || i.company === company) &&
    (tech === 'all' || i.tech.includes(tech))));

  function reset() { category = 'all'; company = 'all'; tech = 'all'; }
</script>

<div class="filters" role="group" aria-label={labels.filters}>
  <div class="filter-row">
    <span class="filter-label mono">{labels.type}</span>
    <button class:on={category === 'all'} aria-pressed={category === 'all'} onclick={() => (category = 'all')}>{labels.all} <sup>{items.length}</sup></button>
    {#each categories as c}
      <button class:on={category === c} aria-pressed={category === c} onclick={() => (category = c)}>{labels[c] ?? c} <sup>{count('category', c)}</sup></button>
    {/each}
  </div>
  <div class="filter-row">
    <span class="filter-label mono">{labels.company}</span>
    <button class:on={company === 'all'} aria-pressed={company === 'all'} onclick={() => (company = 'all')}>{labels.all}</button>
    {#each companies as c}
      <button class:on={company === c} aria-pressed={company === c} onclick={() => (company = c)}>{c} <sup>{count('company', c)}</sup></button>
    {/each}
  </div>
  <div class="filter-row">
    <span class="filter-label mono">{labels.tech}</span>
    <button class:on={tech === 'all'} aria-pressed={tech === 'all'} onclick={() => (tech = 'all')}>{labels.all}</button>
    {#each techs as [t, n]}
      <button class:on={tech === t} aria-pressed={tech === t} onclick={() => (tech = t)}>{t} <sup>{n}</sup></button>
    {/each}
  </div>
</div>

<p class="result mono" aria-live="polite">{filtered.length} {labels.of} {items.length} {labels.projects}
  {#if filtered.length !== items.length}<button class="reset" onclick={reset}>{labels.reset}</button>{/if}
</p>

<ul class="archive">
  {#each filtered as item (item.slug)}
    <li class="archive__item">
      <div class="archive__head">
        <span class="chip" class:chip--accent={item.category !== 'client'}>{labels[item.category]}</span>
        <span class="mono muted small">{item.org} · {item.period}</span>
      </div>
      <h2>{item.title}</h2>
      <p>{item.summary}</p>
      {#if item.metric}<p class="metric"><strong>{item.metric.value}</strong> {item.metric.label}</p>{/if}
      <div class="chips">{#each item.tech.slice(0, 6) as t}<span class="chip">{t}</span>{/each}</div>
      <div class="archive__links">
        {#if item.caseStudy}<a class="link-inline" href={item.href}>{labels.case} →</a>{/if}
        {#if item.site}<a class="link-inline" href={item.site} target="_blank" rel="noopener">{labels.visit} ↗</a>{/if}
        {#if item.repo}<a class="link-inline" href={item.repo} target="_blank" rel="noopener">repo ↗</a>{/if}
      </div>
    </li>
  {/each}
</ul>

<style>
  .filters { display: grid; gap: 0.7rem; padding: var(--space-5); border: 1px solid var(--line); border-radius: var(--radius); background: rgb(255 255 255 / 0.015); }
  .filter-row { display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; }
  .filter-label { font-size: 0.68rem; text-transform: uppercase; letter-spacing: 0.12em; color: var(--muted); width: 84px; }
  .filter-row button { font-size: 0.82rem; padding: 0.35rem 0.8rem; border-radius: 999px; border: 1px solid var(--line); color: var(--fg-2); transition: all 0.2s; }
  .filter-row button:hover { border-color: var(--line-2); color: var(--fg); }
  .filter-row button.on { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }
  sup { font-family: var(--font-mono); font-size: 0.62rem; opacity: 0.7; }
  .result { margin-block: var(--space-6) var(--space-4); font-size: 0.78rem; color: var(--muted); display: flex; gap: 1rem; align-items: center; }
  .reset { color: var(--accent); text-decoration: underline; font-size: 0.78rem; }
  .archive { list-style: none; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 360px), 1fr)); gap: var(--space-4); }
  .archive__item { display: grid; gap: 0.7rem; align-content: start; padding: var(--space-5); border: 1px solid var(--line); border-radius: var(--radius); background: rgb(255 255 255 / 0.015); animation: arch-in 0.5s var(--ease-out) both; transition: border-color 0.3s; }
  .archive__item:hover { border-color: var(--line-2); }
  .archive__head { display: flex; justify-content: space-between; gap: 0.6rem; flex-wrap: wrap; align-items: center; }
  .small { font-size: 0.72rem; }
  h2 { font-size: var(--step-2); }
  p { color: var(--fg-2); }
  .metric strong { color: var(--accent); font-family: var(--font-display); font-size: var(--step-1); }
  .archive__links { display: flex; gap: 1.2rem; margin-top: 0.3rem; }
  @keyframes arch-in { from { opacity: 0; transform: translateY(12px); } }
  @media (max-width: 640px) { .filter-label { width: 100%; } }
</style>
