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
    if (!playing) load(index);
  }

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
  onMount(() => () => { cancelAnimationFrame(raf); audio?.pause(); gen?.pause(); });
</script>

{#if !open}
  <button class="deck-fab" class:playing onclick={openDeck} aria-label={T('player.open')}>
    <span class="deck-fab__note" aria-hidden="true">♪</span>
    {#if playing}<span class="eq" aria-hidden="true"><i></i><i></i><i></i></span>{/if}
  </button>
{:else}
  <div class="deck" role="region" aria-label={T('player.label')}>
    <div class="deck__top">
      <span class="deck__tag">{playing ? T('player.playing') : T('player.paused')}</span>
      <span class="eq" class:still={!playing} aria-hidden="true"><i></i><i></i><i></i><i></i></span>
      <button class="deck__btn deck__btn--min" onclick={() => (open = false)} aria-label={T('player.min')}>–</button>
    </div>
    <p class="deck__title">{tracks[index].title}</p>
    <p class="deck__artist">{tracks[index].artist}</p>
    <div
      class="deck__bar"
      role="slider"
      tabindex="0"
      aria-label={T('player.progress')}
      aria-valuemin="0"
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(progress)}
      onpointerdown={seek}
      onkeydown={seek}
    >
      <div class="deck__fill" style:width="{duration ? (progress / duration) * 100 : 0}%"></div>
    </div>
    <div class="deck__bottom">
      <span class="deck__time">{fmt(progress)} / {fmt(duration)}</span>
      <div class="deck__controls">
        <button class="deck__btn" onclick={prev} aria-label={T('player.prev')}>⏮</button>
        <button class="deck__btn deck__btn--play" onclick={toggle} aria-label={playing ? T('player.pause') : T('player.play')}>{playing ? '❚❚' : '▶'}</button>
        <button class="deck__btn" onclick={next} aria-label={T('player.next')}>⏭</button>
        <button class="deck__btn deck__btn--rand" onclick={random} aria-label={T('player.random')}>⤮</button>
      </div>
      <span class="deck__index">{String(index + 1).padStart(2, '0')}/{String(tracks.length).padStart(2, '0')}</span>
    </div>
  </div>
{/if}

<style>
  .deck-fab {
    position: fixed; right: 1.25rem; bottom: 1.25rem; z-index: 60;
    width: 52px; height: 52px; border-radius: 50%;
    display: grid; place-items: center;
    background: var(--surface); border: 1px solid var(--line-2); color: var(--accent);
    box-shadow: 0 10px 30px rgb(0 0 0 / 0.45);
    transition: transform 0.4s var(--ease-out), border-color 0.2s;
  }
  .deck-fab:hover { transform: scale(1.08) rotate(-8deg); border-color: var(--accent); }
  .deck-fab__note { font-size: 1.3rem; animation: pulse-note 2.4s ease-in-out infinite; }
  .deck-fab .eq { position: absolute; bottom: 9px; }
  .deck {
    position: fixed; right: 1.25rem; bottom: 1.25rem; z-index: 60;
    width: min(320px, calc(100vw - 2.5rem));
    background: color-mix(in srgb, var(--surface) 92%, transparent); backdrop-filter: blur(16px);
    border: 1px solid var(--line-2); border-radius: 16px; padding: 1rem 1.1rem;
    box-shadow: 0 20px 60px rgb(0 0 0 / 0.55);
    animation: deck-in 0.45s var(--ease-out) both;
    font-family: var(--font-mono);
  }
  .deck__top { display: flex; align-items: center; gap: 0.6rem; }
  .deck__tag { font-size: 0.66rem; letter-spacing: 0.12em; color: var(--accent); }
  .deck__btn--min { margin-left: auto; width: 26px; height: 26px; border-radius: 50%; border: 1px solid var(--line-2); line-height: 1; }
  .deck__title { font-family: var(--font-display); font-size: 1.05rem; font-weight: 600; margin-top: 0.7rem; }
  .deck__artist { font-size: 0.7rem; color: var(--muted); margin-top: 0.15rem; }
  .deck__bar { margin-top: 0.85rem; height: 6px; border-radius: 3px; background: var(--line); cursor: pointer; position: relative; overflow: hidden; }
  .deck__fill { position: absolute; inset: 0 auto 0 0; background: var(--accent); border-radius: 3px; }
  .deck__bottom { display: flex; align-items: center; justify-content: space-between; margin-top: 0.75rem; font-size: 0.68rem; color: var(--muted); }
  .deck__controls { display: flex; gap: 0.3rem; }
  .deck__btn { width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; font-size: 0.8rem; color: var(--fg-2); transition: background 0.2s, color 0.2s; }
  .deck__btn:hover { background: var(--surface-2); color: var(--fg); }
  .deck__btn--play { background: var(--accent); color: var(--accent-ink); }
  .deck__btn--play:hover { background: #4ade80; color: var(--accent-ink); }
  .eq { display: inline-flex; align-items: flex-end; gap: 2px; height: 12px; }
  .eq i { width: 3px; background: var(--accent); border-radius: 1px; animation: eq 0.9s ease-in-out infinite; }
  .eq i:nth-child(2) { animation-delay: -0.3s; }
  .eq i:nth-child(3) { animation-delay: -0.6s; }
  .eq i:nth-child(4) { animation-delay: -0.15s; }
  .eq.still i { animation-play-state: paused; height: 3px; }
  @keyframes eq { 0%, 100% { height: 3px; } 50% { height: 12px; } }
  @keyframes pulse-note { 50% { transform: translateY(-2px) scale(1.06); } }
  @keyframes deck-in { from { opacity: 0; transform: translateY(16px) scale(0.96); } }
</style>
