// Renders Holodeck scene graphs to 512 × 512 JPEGs (≤ 100 KB, the self-check's caps) in headless Chromium, with the
// renderer the site uses (src/lib/holodeck/stage.ts). HolodeckKillTest calls it for each "look" stage. No network.
// Usage: node web/scripts/holodeck-shot.mjs <scene.json> <out.jpg> [<scene.json> <out.jpg> ...]
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
if (!args.length || args.length % 2) {
  console.error('usage: node web/scripts/holodeck-shot.mjs <scene.json> <out.jpg> [<scene.json> <out.jpg> ...]');
  process.exit(2);
}

const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../src/lib/holodeck/stage.ts', import.meta.url))],
  tsconfig: fileURLToPath(new URL('../tsconfig.json', import.meta.url)),
  bundle: true, format: 'iife', globalName: 'Holodeck', platform: 'browser', target: 'es2022', write: false, logLevel: 'error',
});

// SwiftShader gives headless Chromium WebGL without a GPU, so CI and a laptop draw the same pixels.
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage({ viewport: { width: 512, height: 512 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (route) => route.abort());
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  for (let i = 0; i < args.length; i += 2) {
    const scene = JSON.parse(readFileSync(args[i], 'utf8'));
    const url = await page.evaluate((s) => globalThis.Holodeck.shot(s), scene);
    if (errors.length) throw new Error(errors.join('\n'));
    writeFileSync(args[i + 1], Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
  }
} finally {
  await browser.close();
}
