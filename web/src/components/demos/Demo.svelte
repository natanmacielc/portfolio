<script lang="ts">
  /**
   * Interactive distributed-systems simulations, drawn on canvas in the site's
   * phosphor style. One component, five kinds — see `kind` below.
   */
  import { onMount } from 'svelte';
  import { fitCanvas, visibleLoop, trackPointer } from '../../lib/fx/loop';

  let { kind, hint }: { kind: 'partitions' | 'backpressure' | 'idempotency' | 'hashring' | 'breaker'; hint: string } = $props();
  let canvas: HTMLCanvasElement;
  // The readout line of each kind. Defaults are the values at t = 0, so the server renders the same text the island
  // starts with: the card has its final height before it hydrates (client:visible), and nothing shifts when it does.
  const say = {
    partitions: (consumers = 2, lag = 0) => `${consumers} consumer${consumers > 1 ? 's' : ''} · total lag ${lag} · same key → same partition → ordered`,
    backpressure: (bp = true, dropped = 0, processed = 0) => `${bp ? 'backpressure ON — producer slows down' : 'backpressure OFF — overflow is dropped'} · dropped ${dropped} · processed ${processed}`,
    idempotency: (charges = 0, dupes = 0, blocked = 0) => `charges ${charges} · double charges ${dupes} · duplicates blocked ${blocked} — click to toggle dedup`,
    hashring: (nodes = 4, moved = 0, keys = 60) => `${nodes} nodes · ${moved} of ${keys} keys moved on last change (~1/n, not all)`,
    breaker: (state = 'closed', ok = 0, failed = 0) => `${state} · ok ${ok} · failed ${failed} · opens after 5 failures, probes after 3s`,
  };
  let readout = $state(say[kind]());

  const A = (a = 1) => `rgba(0,255,65,${a})`;
  const F = (a = 1) => `rgba(242,247,241,${a})`;
  const C = (a = 1) => `rgba(103,232,249,${a})`;
  const R = (a = 1) => `rgba(255,107,107,${a})`;
  const G = (a = 1) => `rgba(123,224,166,${a})`;

  onMount(() => {
    const ctx = canvas.getContext('2d')!;
    let w = 0, h = 0;
    const unfit = fitCanvas(canvas, ctx, (W, H) => { w = W; h = H; ctx.font = '11px "JetBrains Mono Variable", monospace'; });
    const { p, dispose } = trackPointer(canvas);
    let clicks = 0;
    const onClick = () => clicks++;
    canvas.addEventListener('click', onClick);
    const text = (s: string, x: number, y: number, c = F(0.6), align: CanvasTextAlign = 'left') => { ctx.fillStyle = c; ctx.textAlign = align; ctx.fillText(s, x, y); };

    // ---------------------------------------------------------------- state
    // partitions
    const P = 6;
    let consumers = 2, lastClicks = 0;
    const msgs: { p: number; x: number; key: number }[] = [];
    const lag = new Array(P).fill(0);
    // backpressure
    let queue = 0, dropped = 0, processed = 0;
    // idempotency
    let charges = 0, dupes = 0, blocked = 0, idem = true;
    const seen = new Set<number>();
    const inflight: { id: number; x: number; retry: boolean; lane: number }[] = [];
    let nextId = 1;
    // hashring
    let nodes = [0.05, 0.31, 0.58, 0.8];
    const keys = Array.from({ length: 60 }, (_, i) => ((i * 0.6180339) % 1));
    let moved = 0;
    // breaker
    let state: 'closed' | 'open' | 'half-open' = 'closed';
    let fails = 0, openedAt = 0, okCount = 0, failCount = 0;
    const reqs: { x: number; ok: boolean; done: boolean }[] = [];
    let acc = 0;

    const owner = (k: number, ns: number[]) => { const s = [...ns].sort((a, b) => a - b); return s.find((n) => n >= k) ?? s[0]; };

    const stop = visibleLoop(canvas, (t, dt) => {
      ctx.clearRect(0, 0, w, h);
      acc += dt;

      if (kind === 'partitions') {
        if (clicks !== lastClicks) { consumers = consumers >= P ? 1 : consumers + 1; lastClicks = clicks; }
        const top = 30, lh = (h - top - 20) / P, x0 = 90, x1 = w - 150;
        if (Math.random() < 0.5) { const key = Math.floor(Math.random() * 40); msgs.push({ p: key % P, x: 0, key }); }
        for (let i = 0; i < P; i++) {
          const y = top + lh * (i + 0.5);
          ctx.strokeStyle = F(0.12); ctx.strokeRect(x0, y - lh * 0.3, x1 - x0, lh * 0.6);
          text(`p${i}`, x0 - 12, y + 4, F(0.5), 'right');
          const c = i % consumers;
          ctx.fillStyle = C(0.15 + 0.1 * c); ctx.fillRect(x1 + 20, y - lh * 0.3, 110, lh * 0.6);
          text(`consumer-${c}`, x1 + 75, y + 4, C(0.9), 'center');
          lag[i] = msgs.filter((m) => m.p === i).length;
        }
        const perConsumer = P / consumers;
        for (let k = msgs.length - 1; k >= 0; k--) {
          const m = msgs[k];
          m.x += dt * (0.55 / perConsumer + 0.08);
          const y = top + lh * (m.p + 0.5);
          if (m.x >= 1) { msgs.splice(k, 1); continue; }
          ctx.fillStyle = A(0.9); ctx.fillRect(x0 + m.x * (x1 - x0) - 3, y - 3, 6, 6);
        }
        if (msgs.length > 400) msgs.splice(0, msgs.length - 400);
        readout = say.partitions(consumers, lag.reduce((a, b) => a + b, 0));
      }

      else if (kind === 'backpressure') {
        const rate = p.active ? Math.max(0, 1 - p.y) * 60 : 18 + Math.sin(t * 0.7) * 14;
        const cap = 40, consume = 22;
        const bp = clicks % 2 === 0;
        queue += rate * dt;
        const done = Math.min(queue, consume * dt); queue -= done; processed += done;
        if (queue > cap) { if (bp) queue = cap; else { dropped += queue - cap; queue = cap; } }
        const effRate = bp && queue >= cap ? consume : rate;
        const bx = w * 0.35, bw = w * 0.3, by = h * 0.25, bh = h * 0.5;
        ctx.strokeStyle = F(0.3); ctx.strokeRect(bx, by, bw, bh);
        const fill = queue / cap;
        ctx.fillStyle = fill > 0.9 ? R(0.6) : A(0.55); ctx.fillRect(bx, by + bh * (1 - fill), bw, bh * fill);
        text(`queue ${Math.round(queue)}/${cap}`, bx + bw / 2, by - 10, F(0.7), 'center');
        for (let i = 0; i < 8; i++) {
          const yy = by + (bh / 8) * (i + 0.5);
          const px = ((t * effRate * 0.08 + i * 0.37) % 1) * bx;
          ctx.fillStyle = A(0.8); ctx.fillRect(px, yy, 5, 5);
          const cx = bx + bw + ((t * consume * 0.08 + i * 0.29) % 1) * (w - bx - bw);
          ctx.fillStyle = G(0.8); ctx.fillRect(cx, yy, 5, 5);
        }
        text(`producer ${Math.round(effRate)}/s${bp && queue >= cap ? ' (throttled)' : ''}`, 10, h - 14, A(0.9));
        text(`consumer ${consume}/s`, w - 10, h - 14, G(0.9), 'right');
        readout = say.backpressure(bp, Math.round(dropped), Math.round(processed));
      }

      else if (kind === 'idempotency') {
        idem = clicks % 2 === 0;
        if (Math.random() < 0.06) inflight.push({ id: nextId++, x: 0, retry: false, lane: Math.floor(Math.random() * 5) });
        const gate = w * 0.62;
        ctx.strokeStyle = idem ? G(0.6) : R(0.5); ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(gate, 20); ctx.lineTo(gate, h - 30); ctx.stroke(); ctx.setLineDash([]);
        text(idem ? 'dedup by business key' : 'no dedup', gate, 14, idem ? G(0.9) : R(0.9), 'center');
        for (let k = inflight.length - 1; k >= 0; k--) {
          const m = inflight[k];
          const before = m.x * w;
          m.x += dt * 0.22;
          const x = m.x * w, y = 40 + m.lane * ((h - 80) / 4);
          if (before < gate && x >= gate) {
            if (idem && seen.has(m.id)) { blocked++; inflight.splice(k, 1); continue; }
            if (seen.has(m.id)) dupes++;
            seen.add(m.id); charges++;
            // ack lost → broker redelivers the same message
            if (!m.retry && Math.random() < 0.25) inflight.push({ id: m.id, x: 0, retry: true, lane: (m.lane + 2) % 5 });
          }
          if (m.x > 1) { inflight.splice(k, 1); continue; }
          ctx.fillStyle = m.retry ? C(0.95) : A(0.9);
          ctx.fillRect(x - 4, y - 4, 8, 8);
          if (m.retry) text('retry', x + 7, y + 4, C(0.7));
        }
        readout = say.idempotency(charges, dupes, blocked);
      }

      else if (kind === 'hashring') {
        if (clicks !== lastClicks) {
          lastClicks = clicks;
          const before = keys.map((k) => owner(k, nodes));
          if (nodes.length < 7) nodes = [...nodes, Math.random()]; else nodes = nodes.slice(0, 3);
          moved = keys.filter((k, i) => owner(k, nodes) !== before[i]).length;
        }
        const cx = w / 2, cy = h / 2, rad = Math.min(w, h) * 0.36;
        ctx.strokeStyle = F(0.15); ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.stroke();
        const pal = [A, C, G, R, F, A, C];
        const sorted = [...nodes].sort((a, b) => a - b);
        keys.forEach((k) => {
          const a = k * Math.PI * 2 - Math.PI / 2 + t * 0.02;
          const o = sorted.indexOf(owner(k, nodes));
          ctx.fillStyle = pal[o % pal.length](0.85);
          ctx.fillRect(cx + Math.cos(a) * (rad - 14) - 2, cy + Math.sin(a) * (rad - 14) - 2, 4, 4);
        });
        sorted.forEach((n, i) => {
          const a = n * Math.PI * 2 - Math.PI / 2 + t * 0.02;
          ctx.fillStyle = pal[i % pal.length](1);
          ctx.beginPath(); ctx.arc(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad, 7, 0, Math.PI * 2); ctx.fill();
        });
        readout = say.hashring(nodes.length, moved, keys.length);
      }

      else if (kind === 'breaker') {
        const failRate = p.active ? p.x : 0.15 + 0.35 * (0.5 + 0.5 * Math.sin(t * 0.25));
        const now = t;
        if (acc > 0.12) {
          acc = 0;
          if (state === 'open') { if (now - openedAt > 3) state = 'half-open'; }
          else reqs.push({ x: 0, ok: Math.random() > failRate, done: false });
        }
        const svc = w * 0.78;
        for (let k = reqs.length - 1; k >= 0; k--) {
          const r = reqs[k];
          r.x += dt * 0.45;
          const x = r.x * svc, y = h / 2 + Math.sin(k) * 30;
          if (!r.done && x >= svc - 10) {
            r.done = true;
            if (r.ok) { okCount++; fails = Math.max(0, fails - 1); if (state === 'half-open') state = 'closed'; }
            else { failCount++; fails++; if (state === 'half-open' || fails >= 5) { state = 'open'; openedAt = now; fails = 0; } }
          }
          if (r.x > 1) { reqs.splice(k, 1); continue; }
          ctx.fillStyle = r.done ? (r.ok ? G(0.9) : R(0.9)) : A(0.8);
          ctx.fillRect(x - 3, y - 3, 6, 6);
        }
        const col = state === 'closed' ? G : state === 'open' ? R : A;
        ctx.strokeStyle = col(0.9); ctx.lineWidth = 2; ctx.strokeRect(w * 0.42, h / 2 - 50, 70, 100); ctx.lineWidth = 1;
        text(state.toUpperCase(), w * 0.42 + 35, h / 2 + 4, col(1), 'center');
        ctx.strokeStyle = F(0.3); ctx.strokeRect(svc, h / 2 - 40, 60, 80);
        text('service', svc + 30, h / 2 + 4, F(0.7), 'center');
        text(`failure rate ${(failRate * 100).toFixed(0)}% (move pointer →)`, 10, h - 14, F(0.6));
        readout = say.breaker(state, okCount, failCount);
      }
    });

    return () => { stop(); unfit(); dispose(); canvas.removeEventListener('click', onClick); };
  });
</script>

<div class="demo">
  <canvas bind:this={canvas} aria-label={hint} role="img"></canvas>
  <p class="demo__readout mono" aria-live="off">{readout}</p>
</div>

<style>
  .demo { display: grid; gap: 0.5rem; }
  canvas { width: 100%; aspect-ratio: 16 / 9; border: 1px solid var(--line); border-radius: 10px; background: radial-gradient(ellipse at 50% 120%, rgb(0 255 65 / 0.06), transparent 60%), var(--bg); cursor: crosshair; }
  .demo__readout { font-size: 0.72rem; color: var(--fg-2); min-height: 1.2em; }
</style>
