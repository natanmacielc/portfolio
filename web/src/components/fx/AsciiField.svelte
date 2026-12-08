<script lang="ts">
  /**
   * Sparse, morphing glyph field (rubenmarcus.dev-style): random cells hold a glyph that
   * occasionally mutates or disappears; glyphs near the cursor brighten. An optional
   * ellipse keeps the middle clear for content; `glitch` scrambles fast along the sides.
   */
  import { onMount } from 'svelte';
  import { dpr, visibleLoop } from '../../lib/fx/loop';
  import { ASCII_GLYPHS, KATAKANA } from '../../lib/fx/glyphs';

  type Ellipse = { cx: number; cy: number; rx: number; ry: number };
  let {
    ramp,
    cell = 18,
    intensity = 1,
    density = 0.22,
    morphRate = 1.4,
    opacity = 0.42,
    katakana = true,
    glitch = false,
    glitchSides = 0.18,
    excludeEllipse,
    color = '0, 255, 65',
  }: {
    ramp?: string; cell?: number; intensity?: number; density?: number; morphRate?: number; opacity?: number;
    katakana?: boolean; glitch?: boolean; glitchSides?: number; excludeEllipse?: Ellipse; color?: string;
  } = $props();

  let canvas: HTMLCanvasElement;

  onMount(() => {
    const glyphs = [...(ramp ?? ASCII_GLYPHS + (katakana ? KATAKANA.slice(0, 16) : ''))].filter((c) => c !== ' ');
    const ctx = canvas.getContext('2d')!;
    const d = intensity * density;
    let cols = 0, rows = 0, ratio = 1;
    let grid: Int16Array = new Int16Array(0);
    let mx = -9999, my = -9999, lastMorph = 0;

    const ellipse = (x: number, y: number) => {
      if (!excludeEllipse) return 99;
      const ex = (x + 0.5) / cols - excludeEllipse.cx, ey = (y + 0.5) / rows - excludeEllipse.cy;
      return Math.hypot(ex / excludeEllipse.rx, ey / excludeEllipse.ry);
    };
    const seed = () => {
      grid = new Int16Array(cols * rows);
      for (let i = 0; i < grid.length; i++) {
        const e = ellipse(i % cols, Math.floor(i / cols));
        const local = e < 0.78 ? 0 : e < 1.1 ? d * ((e - 0.78) / 0.32) : d;
        grid[i] = Math.random() < local ? Math.floor(Math.random() * glyphs.length) : -1;
      }
    };
    const resize = () => {
      const r = canvas.getBoundingClientRect();
      ratio = dpr(2);
      canvas.width = Math.max(1, r.width * ratio);
      canvas.height = Math.max(1, r.height * ratio);
      cols = Math.ceil(r.width / cell) + 1;
      rows = Math.ceil(r.height / cell) + 1;
      seed();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    const move = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); mx = e.clientX - r.left; my = e.clientY - r.top; };
    window.addEventListener('pointermove', move, { passive: true });

    const stop = visibleLoop(canvas, (t) => {
      const now = t * 1000;
      if (glitch) {
        for (let k = 0; k < grid.length * 0.08; k++) {
          const i = Math.floor(Math.random() * grid.length), x = i % cols;
          if (ellipse(x, Math.floor(i / cols)) < 1) continue;
          if (x / cols > glitchSides && x / cols < 1 - glitchSides) continue;
          grid[i] = Math.floor(Math.random() * glyphs.length);
        }
      }
      if (now - lastMorph > 1000 / morphRate) {
        lastMorph = now;
        const n = Math.max(4, Math.floor(grid.length * 0.004));
        for (let k = 0; k < n; k++) {
          const i = Math.floor(Math.random() * grid.length);
          if (grid[i] === -1) { if (Math.random() < d) grid[i] = Math.floor(Math.random() * glyphs.length); }
          else grid[i] = Math.random() < 0.18 ? -1 : Math.floor(Math.random() * glyphs.length);
        }
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.font = `${Math.floor(cell * 0.85)}px "JetBrains Mono Variable", monospace`;
      ctx.textBaseline = 'top';
      const R2 = 180 * 180;
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const g = grid[y * cols + x];
          if (g < 0) continue;
          const px = x * cell, py = y * cell;
          const e = ellipse(x, y);
          if (e < 0.78) continue;
          const fade = e < 1.1 ? (e - 0.78) / 0.32 : 1;
          let a = opacity;
          const side = glitch && (x / cols < glitchSides || x / cols > 1 - glitchSides);
          if (side) a = Math.min(1, 0.25 + Math.abs(Math.sin((y / rows + now * 0.0012) * Math.PI * 8)) * 0.28 + Math.random() * 0.08);
          const dd = (px - mx) ** 2 + (py - my) ** 2;
          if (dd < R2) a = Math.min(1, a + (1 - dd / R2) * 0.65);
          a *= fade;
          if (a < 0.01) continue;
          ctx.fillStyle = `rgba(${color}, ${a.toFixed(3)})`;
          ctx.fillText(glyphs[g], px, py);
        }
      }
    });
    return () => { stop(); ro.disconnect(); window.removeEventListener('pointermove', move); };
  });
</script>

<canvas class="ascii-field" bind:this={canvas} aria-hidden="true"></canvas>

<style>
  .ascii-field { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
</style>
