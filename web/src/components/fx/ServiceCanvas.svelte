<script lang="ts">
  // Small generative motif per service card:
  //  stream — events flowing through partitions, some retried (idempotent dedupe)
  //  ring   — consistent-hash ring with nodes migrating (legacy → cloud)
  //  tokens — tokens flowing between an agent and tool boxes (MCP)
  import { onMount } from 'svelte';
  import { fitCanvas, visibleLoop, trackPointer } from '../../lib/fx/loop';
  let { motif = 'stream' }: { motif?: 'stream' | 'ring' | 'tokens' } = $props();
  let canvas: HTMLCanvasElement;

  onMount(() => {
    const ctx = canvas.getContext('2d')!;
    let w = 0, h = 0;
    const unfit = fitCanvas(canvas, ctx, (W, H) => { w = W; h = H; });
    const { p, dispose } = trackPointer(canvas.closest('a') ?? canvas);
    const A = 'rgba(0,255,65,', F = 'rgba(242,247,241,';

    const events = Array.from({ length: 26 }, (_, i) => ({ lane: i % 4, x: Math.random(), speed: 0.08 + Math.random() * 0.1, dup: Math.random() < 0.15 }));

    const stop = visibleLoop(canvas, (t, dt) => {
      ctx.clearRect(0, 0, w, h);
      const boost = p.active ? 2.2 : 1;
      if (motif === 'stream') {
        const lanes = 4, pad = 14, lh = (h - pad * 2) / lanes;
        for (let l = 0; l < lanes; l++) {
          const y = pad + lh * (l + 0.5);
          ctx.strokeStyle = F + '0.08)'; ctx.setLineDash([2, 5]);
          ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
        }
        ctx.setLineDash([]);
        const gate = w * 0.72;
        ctx.strokeStyle = A + '0.5)'; ctx.beginPath(); ctx.moveTo(gate, 6); ctx.lineTo(gate, h - 6); ctx.stroke();
        for (const e of events) {
          e.x += e.speed * dt * boost;
          if (e.x > 1.05) { e.x = -0.05; e.dup = Math.random() < 0.15; e.lane = Math.floor(Math.random() * 4); }
          const x = e.x * w, y = pad + lh * (e.lane + 0.5);
          const passed = x > gate;
          if (e.dup && passed) { ctx.fillStyle = F + '0.15)'; ctx.fillRect(x - 3, y - 3, 6, 6); continue; } // deduped
          ctx.fillStyle = e.dup ? 'rgba(103,232,249,0.9)' : A + (passed ? '1)' : '0.65)');
          ctx.fillRect(x - 3, y - 3, 6, 6);
        }
      } else if (motif === 'ring') {
        const cx = w / 2, cy = h / 2, R = Math.min(w, h) * 0.36;
        ctx.strokeStyle = F + '0.12)'; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
        const n = 12;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + t * 0.15 * boost;
          const migrated = ((t * 0.4 + i * 0.37) % 4) > 2;
          const r = migrated ? R : R * 0.55;
          const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
          ctx.strokeStyle = F + '0.07)'; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x, y); ctx.stroke();
          ctx.fillStyle = migrated ? A + '1)' : F + '0.35)';
          ctx.beginPath(); ctx.arc(x, y, migrated ? 4 : 3, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = F + '0.5)'; ctx.font = '10px "JetBrains Mono Variable", monospace'; ctx.textAlign = 'center';
        ctx.fillText('COBOL → AWS', cx, cy + 3);
      } else {
        const agentX = w * 0.16, cy = h / 2;
        const tools = [0.22, 0.5, 0.78].map((f) => ({ x: w * 0.82, y: h * f }));
        ctx.strokeStyle = A + '0.8)'; ctx.strokeRect(agentX - 14, cy - 14, 28, 28);
        tools.forEach((tl) => { ctx.strokeStyle = F + '0.3)'; ctx.strokeRect(tl.x - 10, tl.y - 10, 20, 20); });
        for (let k = 0; k < 18; k++) {
          const tl = tools[k % 3];
          const ph = ((t * 0.35 * boost + k / 18) % 1);
          const back = ph > 0.5;
          const q = back ? (ph - 0.5) * 2 : ph * 2;
          const x0 = back ? tl.x : agentX, y0 = back ? tl.y : cy, x1 = back ? agentX : tl.x, y1 = back ? cy : tl.y;
          const mx = (x0 + x1) / 2, my = (y0 + y1) / 2 + (back ? 18 : -18);
          const x = (1 - q) ** 2 * x0 + 2 * (1 - q) * q * mx + q * q * x1;
          const y = (1 - q) ** 2 * y0 + 2 * (1 - q) * q * my + q * q * y1;
          ctx.fillStyle = back ? 'rgba(103,232,249,0.85)' : A + '0.9)';
          ctx.fillRect(x - 2, y - 2, 4, 4);
        }
      }
    });
    return () => { stop(); unfit(); dispose(); };
  });
</script>

<canvas class="svc-canvas" bind:this={canvas} aria-hidden="true"></canvas>

<style>
  .svc-canvas { width: 100%; height: 100%; display: block; }
</style>
