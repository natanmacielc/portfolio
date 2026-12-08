/**
 * Tiny generative ambient synth for the audio deck. Used when no audio files
 * are configured, so the player works without licensed music.
 * Each "track" is a seed + scale + tempo; playback is fully deterministic.
 */
export type GenTrack = { title: string; seed: number; root: number; scale: number[]; bpm: number; duration: number };

export const GEN_TRACKS: GenTrack[] = [
  { title: 'Partition Drift', seed: 7, root: 45, scale: [0, 3, 5, 7, 10], bpm: 72, duration: 150 },
  { title: 'Backpressure', seed: 19, root: 41, scale: [0, 2, 3, 7, 8], bpm: 64, duration: 150 },
  { title: 'Idempotent Loop', seed: 31, root: 48, scale: [0, 2, 4, 7, 9], bpm: 80, duration: 150 },
  { title: 'Settlement at 3am', seed: 53, root: 43, scale: [0, 3, 5, 8, 10], bpm: 58, duration: 150 },
];

const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class GenPlayer {
  ctx: AudioContext;
  master: GainNode;
  analyser: AnalyserNode;
  private delay: DelayNode;
  private timer: number | null = null;
  private nextTime = 0;
  private step = 0;
  private startedAt = 0;
  private offset = 0;
  track: GenTrack | null = null;
  private rand = rng(1);

  constructor() {
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.0001;
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 64;
    this.delay = this.ctx.createDelay(1);
    const fb = this.ctx.createGain();
    fb.gain.value = 0.38;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2400;
    this.delay.connect(lp).connect(fb).connect(this.delay);
    this.delay.connect(this.master);
    this.master.connect(this.analyser).connect(this.ctx.destination);
  }

  get elapsed() {
    if (!this.track) return 0;
    const t = this.timer != null ? this.ctx.currentTime - this.startedAt + this.offset : this.offset;
    return t % this.track.duration;
  }

  play(track: GenTrack, from = 0) {
    this.stopScheduler();
    this.track = track;
    this.rand = rng(track.seed + Math.floor(from));
    this.offset = from;
    this.step = Math.floor((from * track.bpm) / 60 * 2);
    void this.ctx.resume();
    this.startedAt = this.ctx.currentTime;
    this.nextTime = this.ctx.currentTime + 0.05;
    this.master.gain.cancelScheduledValues(this.ctx.currentTime);
    this.master.gain.setTargetAtTime(0.55, this.ctx.currentTime, 0.6);
    this.timer = window.setInterval(() => this.schedule(), 50);
  }

  pause() {
    this.offset = this.elapsed;
    this.master.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.15);
    this.stopScheduler();
  }

  private stopScheduler() {
    if (this.timer != null) window.clearInterval(this.timer);
    this.timer = null;
  }

  private schedule() {
    const tr = this.track!;
    const stepDur = 60 / tr.bpm / 2; // eighth notes
    while (this.nextTime < this.ctx.currentTime + 0.25) {
      const bar = Math.floor(this.step / 16);
      const pos = this.step % 16;
      const chordRoot = tr.root + tr.scale[(bar * 2 + (tr.seed % 3)) % tr.scale.length];
      if (pos === 0) this.pad(chordRoot, this.nextTime, stepDur * 16);
      if (pos % 8 === 0) this.bass(chordRoot - 12, this.nextTime, stepDur * 6);
      if (this.rand() < 0.42) {
        const deg = tr.scale[Math.floor(this.rand() * tr.scale.length)];
        const oct = this.rand() < 0.3 ? 24 : 12;
        this.pluck(tr.root + deg + oct, this.nextTime, 0.06 + this.rand() * 0.05);
      }
      if (pos % 4 === 2 && this.rand() < 0.5) this.tick(this.nextTime);
      this.nextTime += stepDur;
      this.step++;
    }
  }

  private pad(note: number, t: number, dur: number) {
    const out = this.ctx.createGain();
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(500, t);
    f.frequency.linearRampToValueAtTime(1100, t + dur / 2);
    f.frequency.linearRampToValueAtTime(500, t + dur);
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(0.05, t + 1.2);
    out.gain.linearRampToValueAtTime(0, t + dur + 0.5);
    f.connect(out).connect(this.master);
    for (const [i, n] of [note, note + 7, note + 12].entries()) {
      const o = this.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = midi(n);
      o.detune.value = (i - 1) * 7;
      o.connect(f);
      o.start(t);
      o.stop(t + dur + 0.6);
    }
  }

  private bass(note: number, t: number, dur: number) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'sine';
    o.frequency.value = midi(note);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.16, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private pluck(note: number, t: number, vel: number) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = 'triangle';
    o.frequency.value = midi(note);
    g.gain.setValueAtTime(vel, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    o.connect(g);
    g.connect(this.master);
    g.connect(this.delay);
    o.start(t);
    o.stop(t + 0.75);
  }

  private tick(t: number) {
    const len = Math.floor(this.ctx.sampleRate * 0.03);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    const src = this.ctx.createBufferSource();
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 6000;
    const g = this.ctx.createGain();
    g.gain.value = 0.05;
    src.buffer = buf;
    src.connect(hp).connect(g).connect(this.master);
    src.start(t);
  }
}
