<script lang="ts">
  // Generative Bayer-dithered cover for blog posts, seeded by slug so each post gets a stable, distinct image.
  // Matrix palette: phosphor green on near-black, brighter toward the top. On hover the field drifts and a
  // scan band sweeps down, lighting the pixels it passes.
  import { onMount } from 'svelte';
  import { BAYER8, noise2, prefersReducedMotion } from '../../lib/fx/loop';
  let { seed = 'post', pixel = 3 }: { seed?: string; pixel?: number } = $props();
  let canvas: HTMLCanvasElement;

  const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967295; };

  onMount(() => {
    const ctx = canvas.getContext('2d')!;
    const s = hash(seed);
    const kind = Math.floor(s * 3);
    let raf = 0, hover = false, t = s * 100, scan = -1;
    const draw = () => {
      const W = Math.max(40, Math.floor(canvas.clientWidth / pixel)), H = Math.max(24, Math.floor(canvas.clientHeight / pixel));
      if (canvas.width !== W) { canvas.width = W; canvas.height = H; }
      const img = ctx.createImageData(W, H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const u = x / W, v = y / H;
        let f: number;
        if (kind === 0) f = noise2(u * 4 + t * 0.1, v * 3 + s * 9) * 0.8 + v * 0.3;
        else if (kind === 1) f = 0.5 + 0.5 * Math.sin((Math.hypot(u - 0.5 - s * 0.3, (v - 0.5) * 0.6) * 18) - t * 0.6) * noise2(u * 3, v * 3 + s);
        else f = noise2(u * 2 + s * 4, v * 6 + t * 0.12) * (1 - Math.abs(v - 0.5)) * 1.4;
        const band = scan < 0 ? 0 : Math.max(0, 1 - Math.abs(v - scan) * 9);
        const on = f * 0.85 + band * 0.4 > BAYER8[(y % 8) * 8 + (x % 8)];
        const i = (y * W + x) * 4;
        if (on) {
          // #00ff41 at the top fading to #15803d, white-hot inside the scan band
          // deep green in the body of the field, phosphor green only where it is densest
          const k = Math.min(1, Math.max(0, (f - 0.35) * 1.6)) * (1 - v * 0.4);
          img.data[i] = (4 + 0 * k + band * 170) | 0; img.data[i + 1] = (70 + 150 * k + band * 35) | 0; img.data[i + 2] = (30 + 30 * k + band * 110) | 0;
        } else {
          img.data[i] = 1; img.data[i + 1] = (8 + band * 20) | 0; img.data[i + 2] = 4;
        }
        img.data[i + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
    };
    const loop = () => {
      t += 0.03;
      scan = hover ? (scan < 0 || scan > 1.15 ? -0.1 : scan + 0.022) : -1;
      draw();
      if (hover) raf = requestAnimationFrame(loop); else { scan = -1; draw(); }
    };
    draw();
    const card = canvas.closest('a, article') ?? canvas;
    const enter = () => { if (prefersReducedMotion()) return; hover = true; cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); };
    const leave = () => { hover = false; cancelAnimationFrame(raf); scan = -1; draw(); };
    card.addEventListener('pointerenter', enter);
    card.addEventListener('pointerleave', leave);
    const ro = new ResizeObserver(draw); ro.observe(canvas);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); card.removeEventListener('pointerenter', enter); card.removeEventListener('pointerleave', leave); };
  });
</script>

<canvas class="dither-cover" bind:this={canvas} aria-hidden="true"></canvas>

<style>
  .dither-cover { width: 100%; height: 100%; image-rendering: pixelated; display: block; background: #010804; }
</style>
