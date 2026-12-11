/**
 * Shared lifecycle for canvas effects: runs a frame callback only while the
 * element is on screen and the tab is visible; renders a single static frame
 * under prefers-reduced-motion.
 */
export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export const dpr = (max = 2) => Math.min(window.devicePixelRatio || 1, max);

/**
 * Keeps a 2D canvas's backing store at its CSS size × device pixel ratio, so frames draw in CSS pixels.
 * `onResize` receives the CSS size; resizing a canvas resets its context, so re-apply fonts etc. there.
 * Returns the disposer.
 */
export function fitCanvas(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, onResize: (w: number, h: number) => void, maxDpr = 2) {
  const resize = () => {
    const { width, height } = canvas.getBoundingClientRect();
    const r = dpr(maxDpr);
    canvas.width = Math.max(1, width * r);
    canvas.height = Math.max(1, height * r);
    ctx.setTransform(r, 0, 0, r, 0, 0);
    onResize(width, height);
  };
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  return () => ro.disconnect();
}

export function visibleLoop(el: Element, frame: (t: number, dt: number) => void, opts: { rootMargin?: string } = {}) {
  let raf = 0;
  let onScreen = false;
  let last = performance.now();
  let start = last;
  const reduced = prefersReducedMotion();

  const tick = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    frame((now - start) / 1000, dt);
    raf = requestAnimationFrame(tick);
  };
  const run = () => {
    if (reduced) { frame(2.5, 0); return; }
    if (!raf && onScreen && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(tick); }
  };
  const stop = () => { cancelAnimationFrame(raf); raf = 0; };

  const io = new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting;
    onScreen ? run() : stop();
  }, { rootMargin: opts.rootMargin ?? '100px' });
  io.observe(el);
  const vis = () => (document.hidden ? stop() : run());
  document.addEventListener('visibilitychange', vis);

  return () => { stop(); io.disconnect(); document.removeEventListener('visibilitychange', vis); };
}

/** Tracks pointer position relative to an element, normalized 0..1 (plus raw px). */
export function trackPointer(target: Element | Window = window) {
  const p = { x: 0.5, y: 0.5, px: -9999, py: -9999, active: false, vx: 0, vy: 0 };
  const move = (e: Event) => {
    const ev = e as PointerEvent;
    const r = target instanceof Window ? { left: 0, top: 0, width: innerWidth, height: innerHeight } : (target as Element).getBoundingClientRect();
    const px = ev.clientX - r.left;
    const py = ev.clientY - r.top;
    p.vx = px - p.px; p.vy = py - p.py;
    p.px = px; p.py = py;
    p.x = px / r.width; p.y = py / r.height;
    p.active = true;
  };
  const leave = () => { p.active = false; p.px = -9999; p.py = -9999; };
  target.addEventListener('pointermove', move, { passive: true });
  target.addEventListener('pointerleave', leave);
  return { p, dispose: () => { target.removeEventListener('pointermove', move); target.removeEventListener('pointerleave', leave); } };
}

/** Bayer 8x8 threshold matrix normalized to 0..1. */
export const BAYER8 = (() => {
  const m = [
    0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22,
    3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
  ];
  return m.map((v) => (v + 0.5) / 64);
})();

/** Cheap 2D value noise. */
export function noise2(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const h = (a: number, b: number) => {
    const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
