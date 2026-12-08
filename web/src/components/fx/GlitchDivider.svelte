<script lang="ts">
  // Scanline + RGB-split strip that bursts when it scrolls into view, then idles
  // with occasional micro-glitches.
  import { onMount } from 'svelte';
  import { fitCanvas, visibleLoop, noise2 } from '../../lib/fx/loop';
  let { label = 'SYSTEM // NOMINAL' }: { label?: string } = $props();
  let canvas: HTMLCanvasElement;

  onMount(() => {
    const ctx = canvas.getContext('2d')!;
    let w = 0, h = 0, burst = 1.2;
    const unfit = fitCanvas(canvas, ctx, (W, H) => { w = W; h = H; });
    const stop = visibleLoop(canvas, (t, dt) => {
      burst = Math.max(0, burst - dt * 0.9);
      if (Math.random() < 0.006) burst = 0.35;
      ctx.clearRect(0, 0, w, h);
      const mid = h / 2;
      for (let x = 0; x < w; x += 3) {
        const n = noise2(x * 0.012 + t * 0.8, t * 0.3);
        const amp = (2 + burst * 18) * (n - 0.5);
        const glitch = burst > 0 && Math.random() < burst * 0.08 ? (Math.random() - 0.5) * 30 * burst : 0;
        ctx.fillStyle = 'rgba(0,255,65,0.85)';
        ctx.fillRect(x + glitch, mid + amp, 2, 1.2);
        if (burst > 0.05) {
          ctx.fillStyle = `rgba(103,232,249,${0.5 * burst})`;
          ctx.fillRect(x - 3 * burst + glitch, mid + amp - 2, 2, 1);
          ctx.fillStyle = `rgba(255,80,80,${0.5 * burst})`;
          ctx.fillRect(x + 3 * burst + glitch, mid + amp + 2, 2, 1);
        }
      }
      // scanlines
      ctx.fillStyle = 'rgba(255,255,255,0.025)';
      for (let y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1);
      if (burst > 0.2) {
        const sy = Math.random() * h;
        ctx.fillStyle = `rgba(0,255,65,${0.15 * burst})`;
        ctx.fillRect(0, sy, w, 2 + Math.random() * 6);
      }
    });
    return () => { stop(); unfit(); };
  });
</script>

<div class="glitch" aria-hidden="true">
  <canvas bind:this={canvas}></canvas>
  <span class="glitch__label">{label}</span>
</div>

<style>
  .glitch { position: relative; height: 72px; margin-block: var(--space-6); }
  canvas { width: 100%; height: 100%; }
  .glitch__label { position: absolute; right: var(--gutter); top: 0; font-family: var(--font-mono); font-size: 0.66rem; letter-spacing: 0.14em; color: var(--muted); }
</style>
