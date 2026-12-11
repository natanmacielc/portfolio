<script lang="ts">
  import { onMount } from 'svelte';
  import { ui, type Locale } from '../../i18n/ui';
  import { FILE_TRACKS } from '../../lib/audio/tracks';
  import { GEN_TRACKS, GenPlayer } from '../../lib/audio/synth';

  let { lang }: { lang: Locale } = $props();
  const T = (k: keyof (typeof ui)['en']) => ui[lang][k];

  const useFiles = FILE_TRACKS.length > 0;
  const tracks = useFiles
    ? FILE_TRACKS.map((t) => ({ title: t.title, artist: t.artist ?? '', duration: 0 }))
    : GEN_TRACKS.map((t) => ({ title: t.title, artist: 'generative · webaudio', duration: t.duration }));

  let open = $state(false);
  let playing = $state(false);
  let index = $state(0);
  let progress = $state(0);
  let duration = $state(tracks[0]?.duration ?? 0);
  let gen: GenPlayer | null = null;
  let audio: HTMLAudioElement | null = null;
  let raf = 0;

  function ensure() {
    // Safari plays Web Audio as "ambient" sound by default, which the ring/silent switch mutes: on an iPhone in silent
    // mode, "play" did nothing audible. "playback" is how music players behave (Safari 17+; elsewhere a no-op).
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'playback';
    if (useFiles && !audio) {
      audio = new Audio();
      audio.preload = 'none';
      audio.addEventListener('ended', () => next());
      audio.addEventListener('loadedmetadata', () => (duration = audio!.duration));
    }
    if (!useFiles && !gen) gen = new GenPlayer();
  }

  function tick() {
    if (useFiles && audio) progress = audio.currentTime;
    else if (gen) {
      progress = gen.elapsed;
      if (progress >= duration - 0.2) return next();
    }
    raf = requestAnimationFrame(tick);
  }

  function load(i: number, from = 0) {
    ensure();
    index = (i + tracks.length) % tracks.length;
    if (useFiles && audio) {
      audio.src = FILE_TRACKS[index].src;
      audio.currentTime = from;
      void audio.play();
    } else if (gen) {
      duration = GEN_TRACKS[index].duration;
      gen.play(GEN_TRACKS[index], from);
    }
    playing = true;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  }

  function toggle() {
    if (!playing) {
      if (useFiles && audio?.src) { void audio.play(); playing = true; raf = requestAnimationFrame(tick); }
      else if (gen?.track) { gen.play(gen.track, progress); playing = true; raf = requestAnimationFrame(tick); }
      else load(index);
    } else {
      useFiles ? audio?.pause() : gen?.pause();
      playing = false;
      cancelAnimationFrame(raf);
    }
  }

  const next = () => load(index + 1);
  const prev = () => load(progress > 3 ? index : index - 1);
  const random = () => load(Math.floor(Math.random() * tracks.length));

  function openDeck() {
    open = true;
    window.dispatchEvent(new CustomEvent('nimbos:panel', { detail: 'player' }));
    if (!playing) load(index);
  }

  // The dock (phones) shows whether music is playing and what: tell it on every change.
  $effect(() => {
    window.dispatchEvent(new CustomEvent('nimbos:player-state', { detail: { playing, title: tracks[index].title } }));
  });

  function seek(e: PointerEvent | KeyboardEvent) {
    if (e instanceof KeyboardEvent) {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      return load(index, Math.max(0, Math.min(duration - 1, progress + (e.key === 'ArrowRight' ? 5 : -5))));
    }
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    load(index, ((e.clientX - r.left) / r.width) * duration);
  }

  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  onMount(() => {
    // `nimbos:player` from the dock's terminal sheet: "open" shows the deck, "toggle" plays/pauses without it.
    const command = (e: Event) => ((e as CustomEvent).detail === 'toggle' ? toggle() : openDeck());
    const other = (e: Event) => { if ((e as CustomEvent).detail !== 'player') open = false; };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') open = false; };
    window.addEventListener('nimbos:player', command);
    window.addEventListener('nimbos:panel', other);
    document.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('nimbos:player', command);
      window.removeEventListener('nimbos:panel', other);
      document.removeEventListener('keydown', esc);
      cancelAnimationFrame(raf); audio?.pause(); gen?.pause();
    };
  });
</script>

<button class="deck-fab" class:playing onclick={() => (open ? (open = false) : openDeck())} aria-expanded={open} aria-label={T('player.open')}>
    <svg class="deck-fab__note" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M9 18V5l11-2v13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="6" cy="18" r="3" fill="currentColor"/><circle cx="17" cy="16" r="3" fill="currentColor"/></svg>
  {#if playing}<span class="eq" aria-hidden="true"><i></i><i></i><i></i></span>{/if}
</button>
{#if open}
  <div class="deck" role="region" aria-label={T('player.label')}>
    <div class="deck__top">
      <span class="deck__tag">{playing ? T('player.playing') : T('player.paused')}</span>
      <span class="eq" class:still={!playing} aria-hidden="true"><i></i><i></i><i></i><i></i></span>
      <button class="deck__btn deck__btn--rand" onclick={random} aria-label={T('player.random')}>
        <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
      <button class="deck__btn deck__btn--min" onclick={() => (open = false)} aria-label={T('player.min')}>
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 12h12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      </button>
    </div>
    <p class="deck__title">{tracks[index].title}</p>
    <p class="deck__artist">{tracks[index].artist}</p>
    <!-- The track is 4px to look at but the slider is 28px tall (44px on touch), so a finger can hit it. -->
    <div
      class="deck__bar"
      role="slider"
      tabindex="0"
      aria-label={T('player.progress')}
      aria-valuemin="0"
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(progress)}
      aria-valuetext={`${fmt(progress)} / ${fmt(duration)}`}
      onpointerdown={seek}
      onkeydown={seek}
    >
      <div class="deck__rail"><div class="deck__fill" style:width="{duration ? (progress / duration) * 100 : 0}%"></div></div>
    </div>
    <div class="deck__meta">
      <span>{fmt(progress)} / {fmt(duration)}</span>
      <span>{String(index + 1).padStart(2, '0')}/{String(tracks.length).padStart(2, '0')}</span>
    </div>
    <!-- SVG icons, not the ⏮ ▶ ⏭ characters: iOS draws those as colour emoji. -->
    <div class="deck__controls">
      <button class="deck__btn" onclick={prev} aria-label={T('player.prev')}>
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M19 5 9 12l10 7Z" fill="currentColor"/><path d="M6 5v14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>
      </button>
      <button class="deck__btn deck__btn--play" onclick={toggle} aria-label={playing ? T('player.pause') : T('player.play')}>
        {#if playing}
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M8 5v14M16 5v14" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>
        {:else}
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M7 4.5v15L19.5 12Z" fill="currentColor"/></svg>
        {/if}
      </button>
      <button class="deck__btn" onclick={next} aria-label={T('player.next')}>
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 5l10 7-10 7Z" fill="currentColor"/><path d="M18 5v14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>
      </button>
    </div>
  </div>
{/if}

<style>
  /* One of the three buttons in the desktop pill (.fab-dock in global.css); hidden below 1080px. */
  .deck-fab {
    position: relative; width: 44px; height: 44px; border-radius: 50%;
    display: grid; place-items: center; color: var(--accent);
    transition: background 0.2s, transform 0.3s var(--ease-out);
  }
  .deck-fab[aria-expanded='true'] { background: rgb(0 255 65 / 0.1); } @media (hover: hover) { .deck-fab:hover { background: rgb(0 255 65 / 0.1); } }
  .deck-fab:active { transform: scale(0.92); }
  .deck-fab__note { animation: pulse-note 2.4s ease-in-out infinite; }
  .deck-fab.playing .deck-fab__note { translate: 0 -4px; }
  .deck-fab .eq { position: absolute; bottom: 6px; }
  .deck {
    position: fixed; right: 1.25rem; bottom: 5.4rem; z-index: 61;
    width: min(340px, calc(100vw - 2.5rem));
    background: radial-gradient(120% 70% at 50% 0%, rgb(0 255 65 / 0.06), transparent 70%), #030a06;
    border: 1px solid var(--line-2); border-radius: 16px; padding: 1rem 1.1rem;
    box-shadow: 0 20px 60px rgb(0 0 0 / 0.55);
    animation: deck-in 0.45s var(--ease-out) both;
    font-family: var(--font-mono);
  }
  .deck__top { display: flex; align-items: center; gap: 0.4rem; }
  .deck__tag { font-size: 0.66rem; letter-spacing: 0.12em; color: var(--accent); }
  .deck__btn--rand { margin-left: auto; }
  .deck__btn--min { border: 1px solid var(--line-2); }
  .deck__title { font-family: var(--font-display); font-size: 1.05rem; font-weight: 600; margin-top: 0.7rem; }
  .deck__artist { font-size: 0.7rem; color: var(--muted); margin-top: 0.15rem; }
  .deck__bar { margin-top: 0.45rem; height: 28px; display: flex; align-items: center; cursor: pointer; touch-action: none; }
  .deck__rail { position: relative; width: 100%; height: 4px; border-radius: 2px; background: var(--line-2); overflow: hidden; }
  .deck__fill { position: absolute; inset: 0 auto 0 0; background: var(--accent); border-radius: 2px; box-shadow: 0 0 10px var(--glow); }
  .deck__meta { display: flex; justify-content: space-between; font-size: 0.68rem; color: var(--muted); font-variant-numeric: tabular-nums; }
  .deck__controls { display: flex; justify-content: center; align-items: center; gap: 1.6rem; margin-top: 0.5rem; }
  .deck__btn { width: 38px; height: 38px; border-radius: 50%; display: grid; place-items: center; color: var(--fg-2); transition: background 0.2s, color 0.2s, transform 0.15s var(--ease-out); }
  .deck__btn:active { transform: scale(0.92); }
  .deck__btn--play { width: 48px; height: 48px; background: var(--accent); color: var(--accent-ink); box-shadow: 0 0 18px rgb(0 255 65 / 0.3); }
  @media (hover: hover) {
    .deck__btn:hover { background: var(--surface-2); color: var(--fg); }
    .deck__btn--play:hover { background: #4ade80; color: var(--accent-ink); }
  }
  @media (pointer: coarse) {
    .deck__bar { height: 44px; margin-top: 0.2rem; }
    .deck__btn { width: 44px; height: 44px; }
    .deck__btn--play { width: 52px; height: 52px; }
  }
  .eq { display: inline-flex; align-items: flex-end; gap: 2px; height: 12px; }
  .eq i { width: 3px; background: var(--accent); border-radius: 1px; animation: eq 0.9s ease-in-out infinite; }
  .eq i:nth-child(2) { animation-delay: -0.3s; }
  .eq i:nth-child(3) { animation-delay: -0.6s; }
  .eq i:nth-child(4) { animation-delay: -0.15s; }
  .eq.still i { animation-play-state: paused; height: 3px; }
  /* Phones and tablets: opened from the dock, it rises above it, edge to edge. */
  @media (max-width: 1080px) {
    .deck { left: 0.5rem; right: 0.5rem; width: auto; bottom: calc(var(--dock-h) + var(--safe-b) + 0.5rem); padding: 1rem 1.15rem 0.9rem; }
  }
  @media print { .deck { display: none; } }
  @keyframes eq { 0%, 100% { height: 3px; } 50% { height: 12px; } }
  @keyframes pulse-note { 50% { transform: translateY(-2px) scale(1.06); } }
  @keyframes deck-in { from { opacity: 0; transform: translateY(16px) scale(0.96); } }
</style>
