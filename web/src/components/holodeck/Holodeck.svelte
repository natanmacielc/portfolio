<script lang="ts">
  /**
   * The Holodeck stage (ITEM-0009). It opens on a recorded run (content/holodeck/replays.json, from a real kill-test
   * run): the kill test's picture of the final scene is the first paint, then three.js loads and the build replays
   * object by object with its self-check cards. Under reduced motion nothing autoplays and the cards show at once.
   * `live` (PUBLIC_HOLODECK_ENABLED) adds the request box: session → /turn → picture → /look, streamed. A #r= link
   * opens a recorded run; a #s= link shows its scene once it passes the scene schema, labelled as signed by the API or
   * "not verified" (lib/holodeck/share.ts), with no API call.
   */
  import { onMount } from 'svelte';
  import data from '@content/holodeck/replays.json';
  import { ui, type UiKey } from '../../i18n/ui';
  import { finalScene, grow, poster, timeline, type Beat, type Card, type ReplayFile } from '../../lib/holodeck/replay';
  import { applyStep, look, Refused, startSession, turn, type LiveEvent } from '../../lib/holodeck/live';
  import {
    SHARE_KEY_URL, importShareKey, isShareHash, replayHash, replayIdFromHash, sceneFromHash, signedHash,
  } from '../../lib/holodeck/share';
  import { emptyScene, type Scene } from '../../lib/holodeck/scene';

  let { lang, live = false, turnsPerSession = 8 }: { lang: 'en' | 'pt'; live?: boolean; turnsPerSession?: number } = $props();

  const L = ui[lang];
  const T = (key: UiKey, vars: Record<string, string | number> = {}) =>
    (L[key] as string).replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
  const file = data as ReplayFile;
  const PASS = file.source.passScore;
  const runDate = new Intl.DateTimeFormat(lang === 'pt' ? 'pt-BR' : 'en-GB', { dateStyle: 'long', timeZone: 'UTC' })
    .format(new Date(`${file.source.runDate}T00:00:00Z`));
  const usd = (n: number) => `US$ ${n.toFixed(4)}`;

  type Mode = 'replay' | 'shared' | 'live';
  type Shown = Card | { kind: 'looking' } | { kind: 'meta'; text: string };

  let current = $state(0);
  let mode = $state<Mode>('replay');
  // A replay's cards are all there from the first paint and revealed one by one, so nothing below them moves.
  let cards = $state.raw<Shown[]>([]);
  let revealed = $state(Infinity);
  let scene = $state.raw<Scene>(finalScene(file.replays[0]));
  let playing = $state(false);
  let badLink = $state(false);
  let sharedHash = $state(''); // the verified #s= link on screen
  let sharedVerified = $state(false);
  let liveShare = $state<string | null>(null); // the signed link to the last live turn's scene; null without a key
  let drawn = $state(false); // the canvas has a frame, so the poster can go
  let noGl = $state(false);
  let notice = $state('');
  let copied = $state(false);
  let reduced = $state(false);
  // A #r=/#s= link the page opened on, not taken up yet. Until it is, "Copy share link" would copy run 1 over it.
  let pending = $state(false);

  // live
  let input = $state('');
  let busy = $state(false);
  let resting = $state(false);
  let token: string | null = null;
  let sessionTurns = 0;
  /** The session's scene as the API last sent it: each live turn starts from it, whatever was shown meanwhile. */
  let sessionScene: Scene = emptyScene();
  // Aborted when the island unmounts (a ClientRouter navigation): the requests in flight stop, and no picture is taken
  // or /look sent for a visitor who has left. The API still finishes a stage it started; no later one is asked for.
  const gone = new AbortController();

  let canvas: HTMLCanvasElement | undefined = $state();
  let stage: import('../../lib/holodeck/stage').Stage | null = null;
  let shot: typeof import('../../lib/holodeck/stage').shot | null = null;
  let timer = 0;
  let run = 0;
  let disposed = false; // unmounted (a ClientRouter navigation): nothing may draw on the old canvas

  const replay = $derived(file.replays[current]);
  // An unverified link is shown, labelled, but the page doesn't pass it on.
  const shareable = $derived(mode === 'replay' ? replayHash(replay.id) : mode === 'shared' ? (sharedVerified ? sharedHash : null) : liveShare);
  const time = $derived(T(`holodeck.time.${scene.light.time}` as UiKey));

  /** Every card of a replay at once: what reduced motion shows instead of playing it. */
  const allCards = (i: number): Shown[] => timeline(file.replays[i], PASS).flatMap((b) => (b.card ? [b.card] : []));
  cards = allCards(0);

  function show(s: Scene) {
    scene = s;
    if (stage) { stage.set(s); drawn = true; }
  }

  function stop() {
    run++;
    pending = false; // whatever takes the stage has dealt with the landing link
    clearTimeout(timer);
    playing = false;
    revealed = Infinity;
  }

  /** Plays `beats`: scenes go to the stage, and their cards (all laid out already) are revealed in turn. */
  function play(beats: Beat[]) {
    stop();
    const id = run;
    cards = beats.flatMap((b) => (b.card ? [b.card] : []));
    revealed = 0;
    playing = true;
    let i = 0;
    const next = () => {
      if (id !== run) return;
      const b = beats[i++];
      if (!b) { playing = false; revealed = Infinity; return; }
      if (b.scene) show(b.scene);
      if (b.card) revealed++;
      timer = window.setTimeout(next, beats[i]?.wait ?? 0);
    };
    timer = window.setTimeout(next, beats[0]?.wait ?? 0);
  }

  let booting: Promise<boolean> | null = null;
  /** Loads three.js and draws on the canvas; false when this browser has no WebGL. Callers share one load. */
  function boot(): Promise<boolean> {
    if (stage) return Promise.resolve(true);
    if (disposed || noGl || !canvas) return Promise.resolve(false);
    const el = canvas;
    return (booting ??= (async () => {
      try {
        const mod = await import('../../lib/holodeck/stage');
        // Left the page while three.js loaded: no Stage, so no WebGL context or render loop on a detached canvas.
        if (disposed) return false;
        stage = new mod.Stage(el, { reducedMotion: reduced });
        shot = mod.shot;
        fit();
        stage.start();
        return true;
      } catch {
        noGl = true;
        return false;
      }
    })());
  }

  function fit() {
    if (!stage || !canvas) return;
    const { width, height } = canvas.getBoundingClientRect();
    if (width > 0 && height > 0) { stage.resize(width, height); if (scene) stage.set(scene); }
  }

  async function pick(i: number, keepHash = false) {
    if (busy && !resting) return; // a live turn owns the stage until it ends
    current = i;
    mode = 'replay';
    notice = resting ? L['holodeck.resting'] : '';
    if (location.hash && !keepHash) history.replaceState(null, '', location.pathname + location.search);
    stop(); // before the await: a shared link still being checked must not take the stage back
    const id = run;
    const ok = await boot();
    if (id !== run) return;
    if (ok) play(timeline(file.replays[i], PASS));
    else cards = allCards(i);
  }

  /** A #r= link: that recorded run, played unless motion is reduced; an unknown id falls back to the first run. */
  async function openReplay(hash: string) {
    const id = replayIdFromHash(hash);
    const found = file.replays.findIndex((r) => r.id === id);
    const i = Math.max(found, 0);
    if (found < 0) history.replaceState(null, '', location.pathname + location.search);
    if (reduced) {
      stop();
      mode = 'replay';
      current = i;
      cards = allCards(i);
      show(finalScene(file.replays[i]));
      notice = resting ? L['holodeck.resting'] : '';
    } else {
      await pick(i, found >= 0);
    }
    if (found < 0) notice = L['holodeck.unknownRun'];
  }

  let shareKey: Promise<CryptoKey> | null = null;
  /** The public key, fetched once and only when a #s= link is opened. */
  const loadShareKey = () => (shareKey ??= fetch(SHARE_KEY_URL)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`share key: HTTP ${r.status}`))))
    .then((json) => importShareKey(json))
    .catch((e: unknown) => { shareKey = null; throw e; }));

  async function openShared(hash: string) {
    stop();
    const id = run;
    mode = 'shared';
    cards = [];
    sharedHash = ''; // nothing to share until this link checks out
    sharedVerified = false;
    badLink = false;
    let key: CryptoKey | null = null;
    try {
      key = await loadShareKey();
    } catch {
      // No key (offline, plain HTTP): the scene can still be shown, labelled as not verified.
    }
    const [{ sceneValidator }, schema] = await Promise.all([
      import('../../lib/holodeck/validate'),
      import('@content/holodeck/scene.schema.json'),
    ]);
    const opened = await sceneFromHash(hash, key, sceneValidator(schema.default as Record<string, unknown>));
    if (id !== run) return; // the visitor picked something else meanwhile
    if (!opened.ok) {
      badLink = true;
      notice = L[opened.reason === 'old' ? 'holodeck.oldLink' : 'holodeck.badLink'];
      scene = emptyScene();
      stage?.set(scene);
      return;
    }
    const s = opened.scene;
    sharedHash = hash;
    sharedVerified = opened.verified;
    notice = opened.verified ? L['holodeck.shared'] : key ? L['holodeck.unverified'] : L['holodeck.unverifiable'];
    const ok = await boot();
    if (id !== run) return;
    if (!ok) { scene = s; return; }
    if (reduced) show(s);
    else play(grow(s));
  }

  const openHash = (hash: string) => (hash.startsWith('#r=') ? openReplay(hash) : openShared(hash));

  async function share() {
    const hash = shareable;
    if (!hash) return;
    history.replaceState(null, '', hash);
    try {
      await navigator.clipboard.writeText(location.href);
      copied = true;
      setTimeout(() => (copied = false), 2500);
    } catch {
      // No clipboard permission: the address bar now holds the link.
    }
  }

  // ---- live ----

  const message = (e: unknown): string => {
    if (!(e instanceof Refused)) return L['holodeck.error'];
    if (e.status === 429) return L['holodeck.limited'];
    if (e.code === 'invalid_session') { token = null; return L['holodeck.expired']; }
    if (e.code === 'session_spent') { token = null; return T('holodeck.spent', { turns: sessionTurns || turnsPerSession }); }
    if (e.code === 'session_busy' || e.code === 'busy') return L['holodeck.busy'];
    return L['holodeck.error'];
  };

  /** Reads one stream; true when the turn reached `done` or `error`, false when the stream just stopped. */
  async function follow(stream: AsyncGenerator<LiveEvent>, request: string, firstScore?: number): Promise<boolean> {
    let picture: Scene | null = null;
    let first = firstScore;
    let cur: Scene = sessionScene;
    for await (const ev of stream) {
      if (ev.event === 'narration') cards = [...cards, { kind: 'narration', text: ev.data.line }];
      else if (ev.event === 'step') { cur = applyStep(cur, ev.data.step); show(cur); }
      else if (ev.event === 'look') {
        cur = sessionScene = ev.data.scene;
        show(cur);
        picture = cur;
        if (ev.data.stage === 'build') cards = [...cards, { kind: 'built', objects: cur.objects.length }];
      } else if (ev.event === 'check') {
        const { score, missing, wrong } = ev.data;
        const after = ev.data.stage === 'after';
        cards = [...cards, { kind: 'check', stage: after ? 'after' : 'first', score, missing, wrong, pass: score >= PASS, before: after ? first : undefined }];
        if (!after) { first = score; if (score < PASS) cards = [...cards, { kind: 'fixing' }]; }
      } else if (ev.event === 'done') {
        const d = ev.data;
        show((sessionScene = d.scene));
        liveShare = signedHash(d.share);
        // After a fix, only the second look's score describes the scene on screen.
        const final = d.fixed ? d.checkScoreAfter : d.checkScore;
        if (final == null) cards = [...cards, { kind: 'meta', text: L['holodeck.noScore'] }];
        else cards = [...cards, { kind: 'done', final, fixed: d.fixed }];
        cards = [...cards, { kind: 'meta', text: T('holodeck.meta', { cost: usd(d.costUsd), seconds: (d.latencyMs / 1000).toFixed(1), left: d.turnsLeft }) }];
        if (d.turnsLeft <= 0) { token = null; notice = T('holodeck.spent', { turns: sessionTurns || turnsPerSession }); }
        return true;
      } else if (ev.event === 'error') {
        notice = ev.data.code === 'busy' || ev.data.code === 'session_busy' ? L['holodeck.busy'] : L['holodeck.error'];
        return true;
      }
    }
    if (picture && token && shot && !gone.signal.aborted) {
      cards = [...cards, { kind: 'looking' }];
      return follow(look(token, request, shot(picture), gone.signal), request, first);
    }
    return false;
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    const request = input.trim();
    if (!request || busy || resting) return;
    busy = true;
    notice = '';
    stop();
    mode = 'live';
    liveShare = null;
    try {
      if (!(await boot())) { notice = L['holodeck.noWebgl']; return; }
      if (!token) {
        const s = await startSession(gone.signal);
        token = s.token;
        sessionTurns = s.turnsLeft;
        sessionScene = emptyScene();
      }
      if (location.hash) history.replaceState(null, '', location.pathname + location.search);
      show(sessionScene);
      cards = [{ kind: 'request', text: request }];
      // A stream that stops without an ending (a timeout, a dropped connection) still tells the visitor.
      if (!(await follow(turn(token, request, gone.signal), request))) notice = L['holodeck.error'];
      input = '';
    } catch (err) {
      if (gone.signal.aborted) return; // left the page: nobody to tell
      if (err instanceof Refused && err.code === 'resting') {
        resting = true;
        await pick(current);
        return;
      }
      notice = message(err);
    } finally {
      busy = false;
    }
  }

  onMount(() => {
    reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const onHash = () => { if (!busy && isShareHash(location.hash)) void openHash(location.hash); };
    window.addEventListener('hashchange', onHash);
    const ro = new ResizeObserver(fit);
    if (canvas) ro.observe(canvas);
    // Draw only while the stage is on screen; requestAnimationFrame already stops in background tabs.
    const io = new IntersectionObserver(([e]) => { if (stage) (e.isIntersecting ? stage.start() : stage.stop()); });
    if (canvas) io.observe(canvas);
    // A pick, a live turn or anything else that takes the stage bumps `run`. Whatever took it before the idle
    // callback keeps it, so the auto-play never overwrites a run the visitor chose.
    const mounted = run;
    pending = isShareHash(location.hash);
    const begin = async () => {
      pending = false; // a landing link is opened just below, before anything renders
      if (run !== mounted) return;
      if (isShareHash(location.hash)) return openHash(location.hash);
      if (reduced) return; // the poster and every card stay; Play starts it
      if ((await boot()) && run === mounted) play(timeline(file.replays[0], PASS));
    };
    // After the page is idle, so three.js doesn't compete with the first paint.
    const ric = typeof window.requestIdleCallback === 'function';
    const idle = ric ? window.requestIdleCallback(() => void begin(), { timeout: 2000 }) : window.setTimeout(begin, 500);
    return () => {
      disposed = true;
      if (ric) window.cancelIdleCallback(idle); else clearTimeout(idle);
      window.removeEventListener('hashchange', onHash);
      ro.disconnect();
      io.disconnect();
      stop();
      gone.abort();
      stage?.dispose();
      stage = null;
    };
  });
</script>

<div class="holo">
  <div class="holo__view">
    <div class="holo__stage">
      {#if mode === 'replay' && !drawn}
        <img class="holo__poster" src={poster(replay)} width="512" height="512" fetchpriority="high"
             alt={T('holodeck.posterAlt', { prompt: replay.prompt })} />
      {/if}
      <canvas bind:this={canvas} class="holo__canvas" class:is-hidden={mode === 'replay' && !drawn} role="img"
              aria-label={T('holodeck.canvas', { n: scene.objects.length, time })}></canvas>
    </div>
    <p class="holo__source mono">
      {#if mode === 'replay'}{T('holodeck.recorded', { date: runDate, model: file.source.model })}
      {:else if mode === 'shared' && !badLink && sharedHash}<span class:holo__warn={!sharedVerified}>{sharedVerified ? L['holodeck.verified'] : L['holodeck.notVerified']}</span>{/if}
    </p>
    <div class="holo__actions">
      {#if mode === 'replay'}
        <!-- Before the auto-play step has opened a landing #r=/#s= link, Play opens that link, not run 1 over it. -->
        <button class="btn btn-secondary" type="button"
                onclick={() => (playing ? stop() : pending && isShareHash(location.hash) ? openHash(location.hash) : pick(current))}>
          {playing ? L['holodeck.pause'] : drawn ? L['holodeck.replay'] : L['holodeck.play']}
        </button>
      {/if}
      <button class="btn btn-secondary" type="button" onclick={share} disabled={busy || pending || !shareable}>
        {copied ? L['holodeck.copied'] : L['holodeck.share']}
      </button>
    </div>
    <p class="holo__note muted">{L['holodeck.shareNote']}</p>
    {#if noGl}<p class="holo__notice" role="status">{L['holodeck.noWebgl']}</p>{/if}
    <nav class="holo__runs" aria-label={L['holodeck.runs']}>
      <p class="holo__label mono">{L['holodeck.runs']}</p>
      <ul>
        {#each file.replays as r, i (r.id)}
          <li>
            <button type="button" class="holo__run" aria-pressed={mode === 'replay' && current === i} disabled={busy}
                    onclick={() => pick(i)}>
              <span class="holo__run-prompt">{r.prompt}</span>
              <span class="holo__run-score mono">{r.check.score}{r.fix ? ` → ${r.fix.check.score}` : ''}/10</span>
            </button>
          </li>
        {/each}
      </ul>
    </nav>
  </div>

  <div class="holo__side">
    {#if live}
      <form class="holo__form" onsubmit={submit}>
        <label class="holo__label mono" for="holo-input">{L['holodeck.input']}</label>
        <div class="holo__row">
          <input id="holo-input" class="holo__input" type="text" maxlength="300" autocomplete="off" bind:value={input}
                 placeholder={L['holodeck.placeholder']} disabled={busy || resting} />
          <button class="btn btn-primary" type="submit" disabled={busy || resting || !input.trim()}>
            {busy ? L['holodeck.building'] : L['holodeck.build']}
          </button>
        </div>
        <p class="holo__note muted">{L['holodeck.disclaimer']}</p>
      </form>
    {:else}
      <p class="holo__note muted">{L['holodeck.off']}</p>
    {/if}
    {#if mode === 'replay'}<p class="holo__note muted">{L['holodeck.recordedNote']}</p>{/if}

    {#if notice}<p class="holo__notice" role="status">{notice}</p>{/if}


    <section class="holo__cards" aria-labelledby="holo-steps" aria-live={mode === 'live' ? 'polite' : 'off'} aria-busy={busy}>
      <h2 id="holo-steps" class="holo__label mono">{L['holodeck.steps']}</h2>
      <ol>
        {#each cards as c, i (i)}
          <li class="card holo__card holo__card--{c.kind}" class:is-instant={reduced} class:is-pending={i >= revealed}
              aria-hidden={i >= revealed}>
            {#if c.kind === 'request'}
              <span class="holo__tag mono">{L['holodeck.request']}</span> <span lang="en">{c.text}</span>
            {:else if c.kind === 'narration'}
              <span class="holo__tag mono">{L['holodeck.agent']}</span> <span lang="en">{c.text}</span>
            {:else if c.kind === 'built'}
              {T('holodeck.built', { n: c.objects })}
            {:else if c.kind === 'looking'}
              {L['holodeck.looking']}
            {:else if c.kind === 'check'}
              <p class="holo__score">
                <span class="holo__tag mono">{c.stage === 'after' ? L['holodeck.selfCheckAfter'] : L['holodeck.selfCheck']}</span>
                <strong class="mono">{c.score}/10</strong>
                {#if c.before !== undefined}<span class="mono">({c.score - c.before >= 0 ? '+' : ''}{c.score - c.before})</span>{/if}
                <span class="chip" class:chip--accent={c.pass} class:chip--warn={!c.pass}>
                  {c.pass ? L['holodeck.pass'] : T('holodeck.under', { pass: PASS })}
                </span>
              </p>
              {#if c.missing.length || c.wrong.length}
                <dl class="holo__findings">
                  {#if c.missing.length}<div><dt>{L['holodeck.missing']}</dt> <dd lang="en">{c.missing.join(' · ')}</dd></div>{/if}
                  {#if c.wrong.length}<div><dt>{L['holodeck.wrong']}</dt> <dd lang="en">{c.wrong.join(' · ')}</dd></div>{/if}
                </dl>
                <p class="holo__note muted">{L['holodeck.modelWords']}</p>
              {/if}
            {:else if c.kind === 'fixing'}
              {L['holodeck.fixing']}
            {:else if c.kind === 'done'}
              <strong>{T('holodeck.final', { score: c.final })}</strong>
              {#if !c.fixed} {L['holodeck.firstTry']}{/if}
            {:else if c.kind === 'meta'}
              <span class="mono">{c.text}</span>
            {/if}
          </li>
        {/each}
      </ol>
    </section>
  </div>
</div>

<style>
  .holo { display: grid; gap: 1.5rem; grid-template-columns: minmax(0, 1fr); }
  @media (min-width: 900px) { .holo { grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); align-items: start; } }
  .holo__view { min-width: 0; }
  .holo__stage {
    position: relative; width: 100%; aspect-ratio: 1; max-height: 70vh; margin-inline: auto; overflow: hidden;
    border: 1px solid var(--line); border-radius: var(--radius); background: #0a0f1f;
  }
  .holo__poster, .holo__canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  .holo__poster { object-fit: cover; }
  .holo__canvas.is-hidden { visibility: hidden; }
  .holo__source { min-height: 1.2em; margin: 0.5rem 0 0; font-size: 0.75rem; color: var(--fg-2); }
  .holo__actions { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.75rem; }
  .holo__side { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 1rem; }
  .holo__label { display: block; margin: 0 0 0.4rem; font-size: 0.75rem; letter-spacing: 0.08em; text-transform: uppercase; color: var(--accent); }
  .holo__row { display: flex; flex-wrap: wrap; gap: 0.5rem; }
  .holo__input {
    flex: 1 1 12rem; min-width: 0; padding: 0.6rem 0.75rem; border-radius: 8px; font: inherit; color: inherit;
    border: 1px solid var(--line-2); background: var(--bg-tint);
  }
  .holo__note { margin: 0.4rem 0 0; font-size: 0.8rem; }
  .holo__notice { margin: 0; padding: 0.6rem 0.75rem; border-radius: 8px; border: 1px solid rgb(250 204 21 / 0.4); color: var(--fg-2); font-size: 0.9rem; }
  .holo__warn { color: var(--warn); }
  .chip--warn { color: var(--warn); border-color: rgb(250 204 21 / 0.4); background: rgb(250 204 21 / 0.06); }
  .holo__runs { margin-top: var(--space-5); }
  .holo__runs ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.35rem; }
  .holo__run {
    width: 100%; display: flex; gap: 0.75rem; justify-content: space-between; align-items: baseline; text-align: start;
    padding: 0.5rem 0.65rem; border-radius: 8px; font: inherit; font-size: 0.85rem; color: inherit; cursor: pointer;
    border: 1px solid var(--line); background: transparent;
  }
  .holo__run:disabled { cursor: default; opacity: 0.6; }
  .holo__run[aria-pressed='true'] { border-color: var(--line-bright); color: var(--accent-soft); }
  @media (hover: hover) { .holo__run:hover { border-color: var(--line-bright); } }
  .holo__run-prompt { min-width: 0; overflow-wrap: anywhere; }
  .holo__run-score { flex: none; }
  .holo__cards ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
  .holo__card { padding: var(--space-3) var(--space-4); font-size: 0.9rem; overflow-wrap: anywhere; animation: holo-in 0.25s ease-out; }
  .holo__card.is-instant { animation: none; }
  .holo__card.is-pending { visibility: hidden; animation: none; }
  .holo__tag { margin-inline-end: 0.35rem; font-size: 0.72rem; letter-spacing: 0.06em; text-transform: uppercase; opacity: 0.75; }
  .holo__score { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: baseline; margin: 0; }
  .holo__findings { margin: 0.4rem 0 0; display: grid; gap: 0.25rem; font-size: 0.85rem; }
  .holo__findings dt { display: inline; font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--fg-2); }
  .holo__findings dd { display: inline; margin: 0; }
  @keyframes holo-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
  @media (prefers-reduced-motion: reduce) { .holo__card { animation: none; } }
</style>
