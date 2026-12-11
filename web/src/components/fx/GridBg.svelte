<script lang="ts">
  /** Hero backdrop: soft green blooms + a perspective floor grid whose vanishing point leans toward the cursor. */
  import { onMount } from 'svelte';
  import { fitCanvas, visibleLoop } from '../../lib/fx/loop';

  let canvas: HTMLCanvasElement;

  onMount(() => {
    const ctx = canvas.getContext('2d')!;
    // Everything but the scrolling floor lines only moves with the cursor (and never on a phone), so it is drawn once
    // into an offscreen layer and redrawn only when the cursor has moved; a frame is one drawImage + 14 lines, at 30 fps.
    const layer = document.createElement('canvas');
    const lctx = layer.getContext('2d')!;
    let w = 0, h = 0, lcx = -1, lcy = -1, acc = 0;
    let tx = 0.5, ty = 0.5, cx = 0.5, cy = 0.5;
    const unfit = fitCanvas(canvas, ctx, (W, H) => {
      w = W; h = H;
      layer.width = canvas.width; layer.height = canvas.height;
      lctx.setTransform(canvas.width / Math.max(1, W), 0, 0, canvas.height / Math.max(1, H), 0, 0);
      lcx = -1;
    }, 1.5);
    const move = (e: PointerEvent) => { tx = e.clientX / innerWidth; ty = e.clientY / innerHeight; };
    window.addEventListener('pointermove', move, { passive: true });

    const horizonAt = () => h * (0.62 + (cy - 0.5) * 0.04);

    const drawLayer = () => {
      lcx = cx; lcy = cy;
      lctx.clearRect(0, 0, w, h);
      // A single faint bloom on the copy side; nothing glows behind the portrait.
      const bx = 0.18 - (cx - 0.5) * 0.04, by = 0.78, br = 0.45, a = 0.06;
      const g = lctx.createRadialGradient(bx * w, by * h, 0, bx * w, by * h, br * Math.max(w, h));
      g.addColorStop(0, `rgba(0,255,65,${a})`);
      g.addColorStop(1, 'rgba(0,255,65,0)');
      lctx.fillStyle = g; lctx.fillRect(0, 0, w, h);

      // floor grid: lines from the vanishing point
      const horizon = horizonAt();
      const vx = w * (0.5 + (cx - 0.5) * 0.3);
      lctx.lineWidth = 1;
      const lines = 26;
      for (let i = -lines; i <= lines; i++) {
        const x = vx + (i / lines) * w * 1.8;
        const la = 0.18 * (1 - Math.abs(i) / lines);
        const lg = lctx.createLinearGradient(0, horizon, 0, h);
        lg.addColorStop(0, 'rgba(0,255,65,0)');
        lg.addColorStop(1, `rgba(0,255,65,${la})`);
        lctx.strokeStyle = lg;
        lctx.beginPath(); lctx.moveTo(vx, horizon); lctx.lineTo(x, h); lctx.stroke();
      }
      // horizon glow
      const hg = lctx.createLinearGradient(0, horizon - 40, 0, horizon + 40);
      hg.addColorStop(0, 'rgba(0,255,65,0)'); hg.addColorStop(0.5, 'rgba(0,255,65,0.08)'); hg.addColorStop(1, 'rgba(0,255,65,0)');
      lctx.fillStyle = hg; lctx.fillRect(0, horizon - 40, w, 80);
    };

    const stop = visibleLoop(canvas, (t, dt) => {
      acc += dt;
      if (dt && acc < 1 / 30) return;
      acc = 0;
      cx += (tx - cx) * 0.1; cy += (ty - cy) * 0.1;
      if (Math.abs(cx - lcx) + Math.abs(cy - lcy) > 0.0015) drawLayer();

      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(layer, 0, 0, w, h);
      const horizon = horizonAt();
      ctx.lineWidth = 1;
      const scroll = (t * 0.18) % 1;
      for (let k = 0; k < 14; k++) {
        const z = (k + scroll) / 14;
        const y = horizon + (h - horizon) * z * z;
        ctx.strokeStyle = `rgba(0,255,65,${0.2 * z})`;
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      }
    });
    return () => { stop(); unfit(); window.removeEventListener('pointermove', move); };
  });
</script>

<canvas class="grid-bg" bind:this={canvas} aria-hidden="true"></canvas>

<style>
  .grid-bg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none;
    mask-image: linear-gradient(180deg, transparent 0%, #000 22%, #000 80%, transparent 100%); }
</style>
