import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The Holodeck's "look" stage needs a picture of the scene. scripts/holodeck-shot.mjs draws one with the site's
// renderer in headless Chromium; HolodeckKillTest (api) calls it. No network, no model.

const SCENE = {
  version: 1,
  objects: [
    { id: 'wall-1', asset: 'wall', position: { x: 0, y: 0, z: -3 }, rotation: 0, scale: 1 },
    { id: 'window-1', asset: 'window', position: { x: 1, y: 1, z: -2.84 }, rotation: 0, scale: 1 },
    { id: 'server_rack-1', asset: 'server_rack', position: { x: -0.4, y: 0, z: -2.1 }, rotation: 0, scale: 1 },
    { id: 'server_rack-2', asset: 'server_rack', position: { x: 0.3, y: 0, z: -2.1 }, rotation: 0, scale: 1 },
    { id: 'fire-1', asset: 'fire', position: { x: 0.3, y: 2, z: -2.1 }, rotation: 0, scale: 1, animation: 'flicker' },
    { id: 'rain-1', asset: 'rain', position: { x: 0, y: 0, z: 0 }, rotation: 0, scale: 1 },
  ],
  light: { time: 'night' },
  camera: { preset: 'wide' },
};

/** Width and height from the first JPEG frame header. */
function jpegSize(b: Buffer): [number, number] {
  let i = 2;
  while (i < b.length) {
    const marker = b[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
    i += 2 + b.readUInt16BE(i + 2);
  }
  throw new Error('no JPEG frame header');
}

test('a scene graph renders to a 512 × 512 JPEG under the self-check cap, the same every time', () => {
  const dir = mkdtempSync(join(tmpdir(), 'holodeck-'));
  const scene = join(dir, 'scene.json');
  const odd = join(dir, 'odd.json');
  writeFileSync(scene, JSON.stringify(SCENE));
  writeFileSync(odd, JSON.stringify({ ...SCENE, objects: [...SCENE.objects, { id: 'dragon-1', asset: 'dragon', position: { x: 0, y: 0, z: 0 }, rotation: 0, scale: 1 }] }));
  const [a, b, c] = ['a.jpg', 'b.jpg', 'c.jpg'].map((f) => join(dir, f));
  execFileSync('node', ['scripts/holodeck-shot.mjs', scene, a, scene, b, odd, c], { stdio: 'pipe', timeout: 60_000 });
  const shot = readFileSync(a);
  expect(shot.subarray(0, 2).toString('hex')).toBe('ffd8');
  expect(jpegSize(shot)).toEqual([512, 512]);
  expect(shot.length).toBeLessThanOrEqual(100_000);
  expect(shot.length, 'a flat picture compresses to a few KB; a scene does not').toBeGreaterThan(8_000);
  expect(readFileSync(b).equals(shot), 'same scene, same time → same picture').toBe(true);
  expect(readFileSync(c).equals(shot), 'an unknown asset is skipped, not drawn and not fatal').toBe(true);
});
