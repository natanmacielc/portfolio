<script lang="ts">
  // Isometric voxel glyph that slowly "breathes"; shape chosen by variant.
  import { onMount } from 'svelte';
  import { dpr, visibleLoop } from '../../lib/fx/loop';
  let { variant = 0, size = 56 }: { variant?: number; size?: number } = $props();
  let canvas: HTMLCanvasElement;
  const shapes = [
    [[0,0,0],[1,0,0],[2,0,0],[0,1,0],[0,2,0],[1,1,1],[2,2,0],[2,1,0],[1,2,0]],
    [[1,1,0],[1,1,1],[1,1,2],[0,1,0],[2,1,0],[1,0,0],[1,2,0]],
    [[0,0,0],[2,0,0],[0,2,0],[2,2,0],[1,1,1],[0,0,2],[2,2,2]],
    [[0,0,0],[1,0,0],[1,0,1],[1,1,1],[1,2,1],[2,2,1],[2,2,2]],
  ];
  onMount(() => {
    const ctx = canvas.getContext('2d')!;
    canvas.width = canvas.height = size * dpr();
    ctx.scale(dpr(), dpr());
    const cubes = shapes[variant % shapes.length];
    const s = size / 7;
    const iso = (x: number, y: number, z: number) => [size / 2 + (x - y) * s * 0.87, size / 2 + (x + y) * s * 0.5 - z * s - s * 0.2];
    const stop = visibleLoop(canvas, (t) => {
      ctx.clearRect(0, 0, size, size);
      const sorted = [...cubes].sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
      sorted.forEach(([x, y, z], i) => {
        const lift = Math.max(0, Math.sin(t * 1.6 - i * 0.6)) * 0.25;
        const [cx, cy] = iso(x - 1, y - 1, z + lift);
        const top = [[cx, cy - s * 0.5], [cx + s * 0.87, cy], [cx, cy + s * 0.5], [cx - s * 0.87, cy]];
        const poly = (pts: number[][], fill: string) => { ctx.beginPath(); pts.forEach(([px, py], k) => (k ? ctx.lineTo(px, py) : ctx.moveTo(px, py))); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); };
        poly(top, '#00ff41');
        poly([[cx - s * 0.87, cy], [cx, cy + s * 0.5], [cx, cy + s * 1.5], [cx - s * 0.87, cy + s]], '#15803d');
        poly([[cx + s * 0.87, cy], [cx, cy + s * 0.5], [cx, cy + s * 1.5], [cx + s * 0.87, cy + s]], '#0a4a22');
      });
    });
    return stop;
  });
</script>

<canvas bind:this={canvas} style:width="{size}px" style:height="{size}px" aria-hidden="true"></canvas>
