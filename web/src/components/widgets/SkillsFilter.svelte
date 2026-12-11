<script lang="ts">
  type S = { slug: string; group: string; title: string; summary: string; contract: string; evidence: string; proof: string; status: string };
  let { skills, groups, labels }: { skills: S[]; groups: Record<string, string>; labels: Record<string, string> } = $props();
  let group = $state('all');
  let q = $state('');
  const filtered = $derived(skills.filter((s) => (group === 'all' || s.group === group) && (!q || (s.title + s.summary + s.contract + s.evidence).toLowerCase().includes(q.toLowerCase()))));
  const count = (g: string) => skills.filter((s) => s.group === g).length;
</script>

<div class="bar">
  <div class="tabs" role="group" aria-label={labels.filter}>
    <button class:on={group === 'all'} aria-pressed={group === 'all'} onclick={() => (group = 'all')}>{labels.all} <sup>{skills.length}</sup></button>
    {#each Object.entries(groups) as [k, v]}
      <button class:on={group === k} aria-pressed={group === k} onclick={() => (group = k)}>{v} <sup>{count(k)}</sup></button>
    {/each}
  </div>
  <label class="search"><span class="sr-only">{labels.search}</span><input type="search" bind:value={q} placeholder={labels.search} /></label>
</div>
<p class="mono muted count" aria-live="polite">{labels.showing} {filtered.length}</p>

<ol class="skills">
  {#each filtered as s, i (s.slug)}
    <li class="skill" id={s.slug}>
      <div class="skill__head">
        <span class="num">{String(i + 1).padStart(2, '0')}</span>
        <span class="mono muted small">{groups[s.group]} · {s.status}</span>
      </div>
      <h2>{s.title}</h2>
      <p class="sum">{s.summary}</p>
      <dl>
        <div><dt>{labels.contract}</dt><dd>{s.contract}</dd></div>
        <div><dt>{labels.evidence}</dt><dd>{s.evidence} <a class="underline" href={s.proof}>{labels.proof} →</a></dd></div>
      </dl>
    </li>
  {/each}
</ol>

<style>
  .bar { display: flex; flex-wrap: wrap; gap: var(--space-4); justify-content: space-between; align-items: center; }
  .tabs { display: flex; flex-wrap: wrap; gap: 0.4rem; }
  .tabs button { font-size: 0.84rem; padding: 0.4rem 0.85rem; border-radius: 999px; border: 1px solid var(--line); color: var(--fg-2); transition: all 0.2s; }
  .tabs button.on { background: var(--accent); color: var(--accent-ink); border-color: var(--accent); }
  sup { font-family: var(--font-mono); font-size: 0.62rem; opacity: 0.7; }
  .search input { background: var(--bg-2); border: 1px solid var(--line); border-radius: 999px; padding: 0.5rem 1rem; min-width: 240px; }
  .search input:focus { outline: none; border-color: var(--accent); }
  .count { font-size: 0.75rem; margin-block: var(--space-5); }
  .skills { list-style: none; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 460px), 1fr)); gap: var(--space-4); }
  .skill { border: 1px solid var(--line); border-radius: var(--radius); padding: var(--space-5); display: grid; gap: var(--space-3); align-content: start; animation: in 0.45s var(--ease-out) both; background: rgb(255 255 255 / 0.015); }
  .skill:target { border-color: var(--accent); }
  .skill__head { display: flex; justify-content: space-between; }
  .small { font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.08em; }
  h2 { font-size: var(--step-2); }
  .sum { color: var(--fg-2); }
  dl { margin: 0; display: grid; gap: 0.6rem; }
  dl div { display: grid; grid-template-columns: 6.5rem 1fr; gap: 0.6rem; padding-top: 0.6rem; border-top: 1px solid var(--line); font-size: 0.9rem; }
  dt { font-family: var(--font-mono); font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.1em; color: var(--accent); padding-top: 0.15rem; }
  dd { margin: 0; color: var(--fg-2); }
  @keyframes in { from { opacity: 0; transform: translateY(10px); } }
  /* Phones: the group tabs scroll sideways in one line and the search takes the full width. */
  @media (max-width: 640px) {
    .bar { gap: var(--space-3); }
    .tabs {
      flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; overscroll-behavior-x: contain; width: calc(100% + var(--gutter));
      margin-right: calc(-1 * var(--gutter)); padding: 0.2rem var(--gutter) 0.2rem 0;
      mask-image: linear-gradient(90deg, #000 calc(100% - 2.5rem), transparent);
    }
    .tabs::-webkit-scrollbar { display: none; }
    .tabs button { flex: none; white-space: nowrap; min-height: 38px; }
    .search, .search input { width: 100%; min-width: 0; }
    .skill { padding: var(--space-4); }
    dl div { grid-template-columns: 5.2rem minmax(0, 1fr); }
  }
</style>
