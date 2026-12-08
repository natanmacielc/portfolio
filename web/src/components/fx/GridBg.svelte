<script lang="ts">
  /** Hero backdrop: soft green blooms + a perspective floor grid whose vanishing point leans toward the cursor. */
  import { onMount } from 'svelte';
  import { fitCanvas, visibleLoop } from '../../lib/fx/loop';

  let canvas: HTMLCanvasElement;

  onMount(() => {
    const ctx = canvas.getContext('2d')!;
    let w = 0, h = 0;
    let tx = 0.5, ty = 0.5, cx = 0.5, cy = 0.5;
    const unfit = fitCanvas(canvas, ctx, (W, H) => { w = W; h = H; });
    const move = (e: PointerEvent) => { tx = e.clientX / innerWidth; ty = e.clientY / innerHeight; };
    window.addEventListener('pointermove', move, { passive: true });

    const stop = visibleLoop(canvas, (t) => {
      cx += (tx - cx) * 0.05; cy += (ty - cy) * 0.05;
      ctx.clearRect(0, 0, w, h);

      // blooms
      // A single faint bloom on the copy side; nothing glows behind the portrait.
      const blooms: [number, number, number, number][] = [
        [0.18 - (cx - 0.5) * 0.04, 0.78, 0.45, 0.06],
      ];
      for (const [bx, by, br, a] of blooms) {
        const g = ctx.createRadialGradient(bx * w, by * h, 0, bx * w, by * h, br * Math.max(w, h));
        g.addColorStop(0, `rgba(0,255,65,${a})`);
        g.addColorStop(1, 'rgba(0,255,65,0)');
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      }

      // floor grid
      const horizon = h * (0.62 + (cy - 0.5) * 0.04);
      const vx = w * (0.5 + (cx - 0.5) * 0.3);
      ctx.lineWidth = 1;
      const lines = 26;
      for (let i = -lines; i <= lines; i++) {
        const x = vx + (i / lines) * w * 1.8;
        const a = 0.18 * (1 - Math.abs(i) / lines);
        const g = ctx.createLinearGradient(0, horizon, 0, h);
        g.addColorStop(0, 'rgba(0,255,65,0)');
        g.addColorStop(1, `rgba(0,255,65,${a})`);
        ctx.strokeStyle = g;
        ctx.beginPath(); ctx.moveTo(vx, horizon); ctx.lineTo(x, h); ctx.stroke();
      }
      const scroll = (t * 0.18) % 1;
      for (let k = 0; k < 14; k++) {
        const z = (k + scroll) / 14;
        const y = horizon + (h - horizon) * z * z;
        ctx.strokeStyle = `rgba(0,255,65,${0.2 * z})`;
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      }
      // horizon glow
      const hg = ctx.createLinearGradient(0, horizon - 40, 0, horizon + 40);
      hg.addColorStop(0, 'rgba(0,255,65,0)'); hg.addColorStop(0.5, 'rgba(0,255,65,0.08)'); hg.addColorStop(1, 'rgba(0,255,65,0)');
      ctx.fillStyle = hg; ctx.fillRect(0, horizon - 40, w, 80);
    });
    return () => { stop(); unfit(); window.removeEventListener('pointermove', move); };
  });
</script>

<canvas class="grid-bg" bind:this={canvas} aria-hidden="true"></canvas>

<style>
  .grid-bg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none;
    mask-image: linear-gradient(180deg, transparent 0%, #000 22%, #000 80%, transparent 100%); }
</style>
