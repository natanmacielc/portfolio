<script lang="ts">
  /**
   * Full-page Matrix field (replaces the old smoke). One fragment shader:
   *   1. a dark-green FBM turbulence field sampled per cell,
   *   2. rendered as 5×5 bitmap glyphs by luminance (ASCII pass),
   *   3. sparse digital-rain columns (katakana + code glyphs) on top,
   *   4. cursor glow, scanlines, vignette.
   * Runs at ~30 fps (~12 on phones, Save-Data and when idle), pauses when the tab is hidden, draws one still frame under reduced motion.
   * Plain WebGL2 (one triangle, one program) rather than three.js: it is on every page, so it must stay tiny.
   */
  import { onMount } from 'svelte';
  import { prefersReducedMotion } from '../../lib/fx/loop';
  import { GLYPH_GLSL } from '../../lib/fx/bitmaps';

  let { rain = 0.26, cell = 14 }: { rain?: number; cell?: number } = $props();
  let host: HTMLDivElement;

  onMount(() => {
    const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
    const canvas = document.createElement('canvas');
    // failIfMajorPerformanceCaveat: no context when WebGL would run in software (a blocklisted GPU on a cheap phone,
    // a GPU-less VM). A full-screen shader there takes the whole main thread, so the CSS dot grid is the better background.
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true });
    if (!gl) return; // the CSS dot grid on body::before stays as the background
    host.appendChild(canvas);

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) console.warn('[matrix-field]', gl.getShaderInfoLog(sh));
      return sh;
    };
    const vert = `#version 300 es
      in vec2 aPos; out vec2 vUv;
      void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;
    const frag = `#version 300 es
          #define varying in
          #define gl_FragColor fragColor
          precision highp float;
          out highp vec4 fragColor;
          precision highp int;
          varying vec2 vUv;
          uniform float uTime; uniform vec2 uRes; uniform vec2 uMouse; uniform float uCell; uniform float uScroll; uniform float uRain;
          ${GLYPH_GLSL}
          float hash21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
          float noise(vec2 p) {
            vec2 i = floor(p); vec2 f = fract(p);
            float a = hash21(i), b = hash21(i + vec2(1, 0)), c = hash21(i + vec2(0, 1)), d = hash21(i + vec2(1, 1));
            vec2 u = f * f * (3.0 - 2.0 * f);
            return mix(a, b, u.x) + (c - a) * u.y * (1.0 - u.x) + (d - b) * u.x * u.y;
          }
          float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.05; a *= 0.5; } return v; }

          void main() {
            vec2 pix = gl_FragCoord.xy;
            vec2 cell = floor(pix / uCell);
            vec2 cuv = (cell * uCell + uCell * 0.5) / uRes;
            vec2 ar = vec2(uRes.x / uRes.y, 1.0);
            vec2 p = (cuv - 0.5) * ar;
            float t = uTime;
            vec2 sc = vec2(0.0, uScroll * 0.35);

            // 1. turbulence field
            float l1 = fbm(p * 1.7 + vec2(t * 0.032, t * 0.012) + sc);
            float l2 = fbm(p * 2.3 + vec2(-t * 0.018, t * 0.024) + vec2(3.7, 1.4) + sc);
            float warp = fbm(p * 1.4 + vec2(l1 * 1.8, l2 * 1.4) + t * 0.015);
            float gray = l1 * 0.45 + l2 * 0.3 + warp * 0.25;
            gray = smoothstep(0.42, 0.9, gray) * 0.5;
            gray *= 1.0 - smoothstep(0.45, 1.05, length(p));

            // cursor halo
            float md = length((pix - uMouse) / uRes.y);
            float halo = smoothstep(0.2, 0.0, md);
            gray = clamp(gray + halo * 0.3, 0.0, 1.0);

            // 2. ASCII glyph by luminance
            int level = int(clamp(floor(gray * 9.0), 0.0, 8.0));
            vec2 cp = mod(pix, uCell) / uCell * 2.0 - 1.0;
            float ch = gray > 0.04 ? glyph(RAMP[level], cp * 1.35) : 0.0;
            vec3 green = vec3(0.0, 1.0, 0.255);
            vec3 col = vec3(0.0, 0.008, 0.004) + green * ch * (0.06 + gray * 0.5);
            col += green * halo * 0.035;

            // 3. digital rain
            float rows = uRes.y / uCell;
            float h = hash21(vec2(cell.x, 7.0));
            float speed = 5.0 + h * 9.0;
            float period = rows + 16.0 + h * rows * 1.4;
            float travel = t * speed + h * 613.0;
            float head = mod(travel, period);
            float cycle = floor(travel / period);
            float fromTop = rows - cell.y - 1.0;
            float d = head - fromTop;
            float trail = 10.0 + h * 18.0;
            float on = step(0.72, hash21(vec2(cell.x, cycle)));
            if (on > 0.0 && d >= 0.0 && d < trail) {
              float k = 1.0 - d / trail;
              int gi = int(floor(hash21(cell + floor(t * (3.0 + h * 5.0))) * 16.0));
              float rc = glyph(RAIN[gi], cp * 1.3);
              vec3 rcol = d < 1.0 ? vec3(0.75, 1.0, 0.82) : green * (0.25 + 0.75 * k * k);
              col += rcol * rc * k * uRain;
            }

            // 4. scanlines + vignette
            col *= 0.94 + 0.06 * sin(pix.y * 3.14159);
            col *= clamp(1.0 - length(vUv - 0.5) * 0.9, 0.0, 1.0);
            gl_FragColor = vec4(col, 1.0);
          }`;
    const prog = gl.createProgram()!;
    const vs = compile(gl.VERTEX_SHADER, vert), fs = compile(gl.FRAGMENT_SHADER, frag);
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.warn('[matrix-field]', gl.getProgramInfoLog(prog)); canvas.remove(); return; }
    gl.useProgram(prog);
    // One oversized triangle covers the viewport.
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    const u = (n: string) => gl.getUniformLocation(prog, n);
    const uTime = u('uTime'), uRes = u('uRes'), uMouse = u('uMouse'), uScroll = u('uScroll');
    gl.uniform1f(u('uCell'), cell * ratio);
    gl.uniform1f(u('uRain'), rain);

    const resize = () => {
      canvas.width = Math.round(innerWidth * ratio);
      canvas.height = Math.round(innerHeight * ratio);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(uRes, canvas.width, canvas.height);
    };
    resize();
    window.addEventListener('resize', resize);
    const target = { x: -9999, y: -9999 }, mouse = { x: -9999, y: -9999 };
    let active = performance.now();
    const move = (e: PointerEvent) => { active = performance.now(); target.x = e.clientX * ratio; target.y = (innerHeight - e.clientY) * ratio; };
    const touched = () => { active = performance.now(); };
    window.addEventListener('scroll', touched, { passive: true });
    window.addEventListener('pointermove', move, { passive: true });

    const draw = (t: number) => {
      gl.uniform1f(uTime, t);
      gl.uniform2f(uMouse, mouse.x, mouse.y);
      gl.uniform1f(uScroll, scrollY / innerHeight);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const reduced = prefersReducedMotion();
    // Phones and Save-Data visitors get a slow drift (~12 fps), and so does everyone once the page sits idle for 3 s:
    // it's a background, and a full-screen shader at 30 fps costs battery for nothing.
    const light = matchMedia('(pointer: coarse)').matches
      || (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
    let raf = 0;
    let last = 0;
    const start = performance.now();
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const interval = light || now - active > 3000 ? 83 : 33; // ~30 fps while in use is plenty for a background
      // A sheet (dock menu) covers the page with its backdrop: nothing to draw for.
      if (now - last < interval || document.documentElement.classList.contains('sheet-open')) return;
      last = now;
      const k = target.x < 0 ? 1 : 0.15;
      mouse.x += (target.x - mouse.x) * k; mouse.y += (target.y - mouse.y) * k;
      draw((now - start) / 1000 + 30);
    };
    const vis = () => { cancelAnimationFrame(raf); raf = 0; if (!document.hidden && !reduced) raf = requestAnimationFrame(frame); };
    reduced ? draw(42) : (raf = requestAnimationFrame(frame));
    document.addEventListener('visibilitychange', vis);
    // The GPU can drop the context (driver reset, too many tabs): stop drawing and let the CSS background show.
    const lost = (e: Event) => { e.preventDefault(); cancelAnimationFrame(raf); raf = 0; host.classList.remove('ready'); };
    canvas.addEventListener('webglcontextlost', lost);
    host.classList.add('ready');

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('scroll', touched);
      canvas.removeEventListener('webglcontextlost', lost);
      document.removeEventListener('visibilitychange', vis);
      gl.deleteProgram(prog); gl.deleteShader(vs); gl.deleteShader(fs); gl.deleteBuffer(buf);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      canvas.remove();
    };
  });
</script>

<div class="matrix-field" bind:this={host} aria-hidden="true"></div>

<style>
  .matrix-field { position: fixed; inset: 0; z-index: -2; pointer-events: none; opacity: 0; transition: opacity 1.2s ease; background: #000; }
  .matrix-field:global(.ready) { opacity: 1; }
  .matrix-field :global(canvas) { width: 100% !important; height: 100% !important; }
</style>
