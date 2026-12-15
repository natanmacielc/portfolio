import { chromium, expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

// The Holodeck's three.js stage (src/lib/holodeck/stage.ts) on its own, in headless Chromium with SwiftShader, as
// scripts/holodeck-shot.mjs runs it. No site, no network.

const obj = (id: string, asset: string, x: number, y = 0) => ({ id, asset, position: { x, y, z: -2 }, rotation: 0, scale: 1 });
const EMPTY = { version: 1, objects: [], light: { time: 'night' }, camera: { preset: 'wide' } };
// Every particle asset (Points: sparks, smoke, snow; LineSegments: rain) next to plain meshes.
const WEATHER = {
  ...EMPTY,
  objects: [obj('wall-1', 'wall', 0), obj('server_rack-1', 'server_rack', 0.5), obj('fire-1', 'fire', 0.5, 2), obj('smoke-1', 'smoke', -1),
    obj('snow-1', 'snow', 0), obj('rain-1', 'rain', 0)],
};

// A scene swap drops the objects that left; their GPU buffers must go with them, or a long visit (replays, live
// turns) keeps every particle system it ever drew (ITEM-0014).
test('replacing a scene frees every buffer its objects used, particles and rain included', async () => {
  test.setTimeout(60_000); // its own Chromium, and SwiftShader compiles each shader
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('../src/lib/holodeck/stage.ts', import.meta.url))],
    tsconfig: fileURLToPath(new URL('../tsconfig.json', import.meta.url)),
    bundle: true, format: 'iife', globalName: 'Holodeck', platform: 'browser', target: 'es2022', write: false, logLevel: 'error',
  });
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const p = await browser.newPage({ viewport: { width: 256, height: 256 } });
    await p.route('**/*', (route) => route.abort());
    await p.setContent('<!doctype html><html><body></body></html>');
    await p.addScriptTag({ content: bundle.outputFiles[0].text });
    const counts = await p.evaluate(([empty, weather]) => {
      const { Stage } = (globalThis as unknown as { Holodeck: typeof import('../src/lib/holodeck/stage') }).Holodeck;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 256;
      // Reduced motion: set() draws one frame and starts no loop, so the counts are read after a known draw.
      const stage = new Stage(canvas, { reducedMotion: true, pixelRatio: 1 });
      const geometries = () => stage.renderer.info.memory.geometries;
      stage.set(empty as never);
      const base = geometries();
      stage.set(weather as never);
      const drawn = geometries();
      stage.set(empty as never);
      const after = geometries();
      stage.dispose();
      return { base, drawn, after };
    }, [EMPTY, WEATHER]);
    expect(counts.drawn, 'the scene uploaded its buffers').toBeGreaterThan(counts.base);
    expect(counts.after, 'back to the empty stage: every buffer of the dropped objects freed').toBe(counts.base);
  } finally {
    await browser.close();
  }
});
