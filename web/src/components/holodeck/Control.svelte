<script lang="ts">
  /**
   * The live part of /holodeck/control: GET /api/holodeck/stats (cached 5 minutes by the API) as aggregates plus the
   * last 20 sessions. Requests show only as the public filter left them; each turn's final scene opens on /holodeck
   * as the signed share link the API made for it, so a replay costs no model call. Rendered only with PUBLIC_HOLODECK_ENABLED.
   */
  import { onMount } from 'svelte';
  import { ui, type UiKey } from '../../i18n/ui';
  import { signedHash } from '../../lib/holodeck/share';
  import type { Stats, TraceTurn } from '../../lib/holodeck/stats';

  let { lang, holodeckHref, contactHref }: { lang: 'en' | 'pt'; holodeckHref: string; contactHref: string } = $props();
  const L = ui[lang];
  const T = (key: UiKey, vars: Record<string, string | number> = {}) =>
    (L[key] as string).replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
  const locale = lang === 'pt' ? 'pt-BR' : 'en-GB';

  let stats = $state.raw<Stats | null>(null);
  let failed = $state(false);

  const none = L['control.notMeasured'];
  const usd = (n: number | null) => (n == null ? none : `US$ ${n.toFixed(4)}`);
  const secs = (ms: number | null | undefined) => (ms == null ? none : `${(ms / 1000).toFixed(1)} s`);
  const pct = (n: number | null) => (n == null ? none : new Intl.NumberFormat(locale, { style: 'percent' }).format(n));
  const signed = (n: number | null) => (n == null ? none : `${n >= 0 ? '+' : ''}${n.toFixed(1)}`);
  const when = (ms: number) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms));
  const score = (n: number | undefined) => (n == null ? '–' : `${n}/10`);
  const status = (t: TraceTurn) => L[`control.status.${t.status}` as UiKey] ?? t.status;

  onMount(() => {
    const ctl = new AbortController();
    fetch('/api/holodeck/stats', { headers: { accept: 'application/json' }, signal: ctl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((s: Stats) => (stats = s))
      .catch(() => { if (!ctl.signal.aborted) failed = true; });
    return () => ctl.abort();
  });
</script>

{#if failed}
  <p class="notice" role="status">{L['control.unavailable']}</p>
{:else if !stats}
  <p class="muted" role="status">{L['control.loading']}</p>
{:else}
  {@const w = stats.week}
  <dl class="tiles">
    <div class="card tile"><dt>{L['control.today']}</dt><dd class="tile__value">{stats.today.sessions}</dd><dd class="muted mono">{stats.today.turns} {L['control.turns']}</dd></div>
    <div class="card tile"><dt>{L['control.week']}</dt><dd class="tile__value">{w.sessions}</dd><dd class="muted mono">{w.turns} {L['control.turns']}</dd></div>
    <div class="card tile"><dt>{L['control.costPerSession']}</dt><dd class="tile__value">{usd(w.costPerSessionUsd)}</dd></div>
    <div class="card tile"><dt>{L['control.latency']}</dt><dd class="tile__value">{secs(w.latencyP50Ms)} / {secs(w.latencyP95Ms)}</dd></div>
    <div class="card tile"><dt>{L['control.passRate']}</dt><dd class="tile__value">{pct(w.firstTryPassRate)}</dd></div>
    <div class="card tile"><dt>{L['control.uplift']}</dt><dd class="tile__value">{signed(w.meanFixUplift)}</dd><dd class="muted">{L['control.upliftHint']}</dd></div>
    <div class="card tile"><dt>{L['control.blocked']}</dt><dd class="tile__value">{w.blockedToolCalls}</dd><dd class="muted mono">/ {w.toolCalls}</dd></div>
    <div class="card tile"><dt>{L['control.hidden']}</dt><dd class="tile__value">{w.hiddenRequests}</dd></div>
    <div class="card tile"><dt>{L['control.capHits']}</dt><dd class="tile__value">{w.capHits}</dd><dd class="muted">{L['control.capHitsHint']}</dd></div>
  </dl>
  <p class="muted mono updated">{T('control.updated', { time: when(stats.generatedAt) })}</p>

  <h2>{L['control.recent']}</h2>
  {#if !stats.sessions.length}
    <p class="muted">{L['control.none']}</p>
  {:else}
    <ol class="sessions">
      {#each stats.sessions as s (s.id)}
        <li class="card session">
          <p class="session__head mono">{T('control.session', { id: s.id.slice(0, 6) })} · {when(s.createdAt)}</p>
          <ol class="turns">
            {#each s.turns as turn (turn.n)}
              <li class="turn">
                <p class="turn__request">
                  <span class="mono turn__n">{T('control.turn', { n: turn.n })}</span>
                  {#if turn.request && !turn.hidden}<span lang="en">{turn.request}</span>{:else}<span class="muted">{L['control.hiddenRequest']}</span>{/if}
                </p>
                <p class="turn__facts mono">
                  <span class="chip">{status(turn)}</span>
                  <span>{T('control.scores', { first: score(turn.checkScore), after: turn.fixed ? score(turn.checkScoreAfter) : '–' })}</span>
                  <span>{T('control.tools', { calls: turn.toolCalls, blocked: turn.blocked })}</span>
                  <span>{usd(turn.costUsd)} · {secs(turn.latencyMs)}</span>
                </p>
                {#if turn.steps.length}
                  <p class="turn__steps mono">
                    {#each turn.steps as step, i (i)}<span class="step" class:step--blocked={!step.ok}>{step.stage === 'fix' ? 'fix:' : ''}{step.tool}</span>{/each}
                  </p>
                {/if}
                <p class="turn__links">
                  {#if signedHash(turn.share)}<a class="link-inline" href={holodeckHref + signedHash(turn.share)}>{L['control.replay']}</a>{/if}
                  <a class="link-inline" href={contactHref}>{L['control.report']}</a>
                </p>
              </li>
            {/each}
          </ol>
        </li>
      {/each}
    </ol>
  {/if}
{/if}

<style>
  h2 { font-size: var(--step-3); margin-top: var(--space-6); }
  dl, dd { margin: 0; }
  .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: var(--space-4); }
  .tile { display: grid; gap: var(--space-2); align-content: start; }
  .tile dt { color: var(--fg-2); }
  .tile__value { font-family: var(--font-display); font-size: var(--step-3); color: var(--fg); overflow-wrap: anywhere; }
  .updated { font-size: 0.8rem; margin-top: var(--space-3); }
  .notice { padding: 0.6rem 0.75rem; border-radius: 8px; border: 1px solid rgb(250 204 21 / 0.4); color: var(--fg-2); }
  .sessions, .turns { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-4); }
  .session { display: grid; gap: var(--space-3); padding: var(--space-4); }
  .session__head { margin: 0; font-size: 0.8rem; color: var(--accent); }
  .turn { display: grid; gap: 0.35rem; padding-top: var(--space-3); border-top: 1px solid var(--line); overflow-wrap: anywhere; }
  .turn p { margin: 0; }
  .turn__n { margin-inline-end: 0.5rem; font-size: 0.75rem; color: var(--fg-2); }
  .turn__facts { display: flex; flex-wrap: wrap; gap: 0.4rem 1rem; align-items: center; font-size: 0.8rem; color: var(--fg-2); }
  .turn__steps { display: flex; flex-wrap: wrap; gap: 0.3rem; font-size: 0.72rem; }
  .step { padding: 0.1em 0.45em; border: 1px solid var(--line); border-radius: 4px; color: var(--fg-2); }
  .step--blocked { color: var(--warn); border-color: rgb(250 204 21 / 0.4); text-decoration: line-through; }
  .turn__links { display: flex; flex-wrap: wrap; gap: 1rem; font-size: 0.85rem; }
</style>
