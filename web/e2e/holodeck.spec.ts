import { chromium, expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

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

// shot() draws at t = 1.5, but stage.set() draws one frame first, at the page's clock. three.js keeps a geometry's
// bounding sphere from the first frame that draws it and orders transparent objects by its centre, so moving sparks
// once swapped places with the flames when that first frame fell on a multiple of their 0.8 s life (ITEM-0012).
test('a shot is the same whatever the page clock reads when the stage first draws', async () => {
  test.setTimeout(60_000); // its own Chromium, and four SwiftShader shots each compiling its shaders
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('../src/lib/holodeck/stage.ts', import.meta.url))],
    tsconfig: fileURLToPath(new URL('../tsconfig.json', import.meta.url)),
    bundle: true, format: 'iife', globalName: 'Holodeck', platform: 'browser', target: 'es2022', write: false, logLevel: 'error',
  });
  // As scripts/holodeck-shot.mjs launches it.
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const p = await browser.newPage({ viewport: { width: 512, height: 512 } });
    await p.route('**/*', (route) => route.abort());
    await p.setContent('<!doctype html><html><body></body></html>');
    await p.addScriptTag({ content: bundle.outputFiles[0].text });
    const shots = await p.evaluate((scene) => [400, 0, 800, 1600].map((ms) => {
      performance.now = () => ms;
      return (globalThis as unknown as { Holodeck: typeof import('../src/lib/holodeck/stage') }).Holodeck.shot(scene as never);
    }), SCENE);
    expect(shots.map((s) => s === shots[0]), 'the shot at a first frame of 400, 0, 800 and 1600 ms').toEqual([true, true, true, true]);
  } finally {
    await browser.close();
  }
});

// ---- /holodeck (ITEM-0009): recorded replays, share links and the live flow against a mocked API ----------------------

import { test as page, expect as pageExpect } from './lib/fixtures';
import replays from '../../content/holodeck/replays.json' with { type: 'json' };

const live = process.env.PUBLIC_HOLODECK_ENABLED === 'true';
const first = replays.replays[0];
const firstFinal = first.fix?.after ?? first.before;
// A throwaway share-signing pair for this run, standing in for HOLODECK_SHARE_KEY: the page fetches the public half
// from /holodeck/share-key.json, routed here; links are signed the way api/.../ShareLinks.java signs them.
const SHARE = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const SHARE_KEY = { alg: 'ES256', spki: SHARE.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
const signedJson = (json: string) => {
  const bytes = Buffer.from(json, 'utf8');
  return `s=${bytes.toString('base64url')}.${sign('sha256', bytes, { key: SHARE.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
};
/** What the API sends as `share`: "s=<scene>.<signature>". */
const signed = (scene: unknown) => signedJson(JSON.stringify(scene));
const hashOf = (scene: unknown) => '#' + signed(scene);
const withShareKey = (p: import('@playwright/test').Page) => p.route('**/holodeck/share-key.json', (r) => r.fulfill({ json: SHARE_KEY }));
const revealed = '.holo__card:not(.is-pending)';
type Page = import('@playwright/test').Page;
/** Until the client:visible island hydrates, a click on its server-rendered buttons does nothing. */
const hydrated = (p: Page) => p.waitForFunction(() => !!document.querySelector('astro-island:not([ssr]) .holo'), null, { timeout: 30_000 });
/** Queues the page's idle callbacks (the Holodeck's auto-play among them) until the test runs them with `idle`. */
const holdIdle = (p: Page) => p.addInitScript(() => {
  const queued: IdleRequestCallback[] = [];
  (window as unknown as { __idle: IdleRequestCallback[] }).__idle = queued;
  window.requestIdleCallback = ((cb: IdleRequestCallback) => queued.push(cb)) as typeof window.requestIdleCallback;
  window.cancelIdleCallback = () => {};
});
/** Runs the queued idle callbacks, then lets the promises they started settle. */
const idle = (p: Page) => p.evaluate(async () => {
  const queued = (window as unknown as { __idle: IdleRequestCallback[] }).__idle;
  for (const cb of queued.splice(0)) cb({ didTimeout: false, timeRemaining: () => 0 });
  await new Promise((r) => setTimeout(r, 200));
});

type StageGl = { __stageGl: WebGLRenderingContext[] };
/** Keeps every WebGL context opened on the Holodeck's canvas; `__stageGl` survives client-side navigation. */
const trackStageGl = (p: Page) => p.addInitScript(() => {
  const w = window as unknown as StageGl;
  w.__stageGl = [];
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
    const ctx = (get as (...a: unknown[]) => RenderingContext | null).call(this, type, ...rest);
    if (type.startsWith('webgl') && this.classList.contains('holo__canvas') && ctx && !w.__stageGl.includes(ctx as WebGLRenderingContext)) {
      w.__stageGl.push(ctx as WebGLRenderingContext);
    }
    return ctx;
  } as typeof get;
});
/** Leaves /holodeck through the header, client-side (the island unmounts; the document stays). */
const leave = async (p: Page) => {
  await p.evaluate(() => { (window as unknown as { __samePage: boolean }).__samePage = true; });
  await p.locator('.header__nav a[href="/portfolio"]').first().click();
  await p.waitForURL('**/portfolio');
  await pageExpect(p.locator('.holo')).toHaveCount(0);
  pageExpect(await p.evaluate(() => (window as unknown as { __samePage?: boolean }).__samePage), 'a client-side navigation').toBe(true);
};

page.describe('Holodeck page', () => {
  page.describe.configure({ timeout: 90_000 });

  page('the first paint is the recorded run’s picture, in the HTML', async ({ request }) => {
    const html = await (await request.get('/holodeck')).text();
    pageExpect(html).toContain(`src="/holodeck/kill/${first.id}-${first.fix ? 'after' : 'before'}.jpg"`);
    pageExpect(html).toContain('fetchpriority="high"');
    pageExpect(html, 'every card of the first run is laid out before JavaScript').toContain(first.prompt);
  });

  page('opens on a recorded run already playing: build, self-check, fix, second look', async ({ page: p }) => {
    await p.goto('/holodeck');
    const canvas = p.locator('canvas.holo__canvas');
    await pageExpect(canvas).toBeVisible({ timeout: 20_000 });
    await pageExpect(p.locator('.holo__poster')).toHaveCount(0);
    const cards = p.locator(revealed);
    await pageExpect(cards.first()).toContainText(first.prompt);
    await pageExpect(p.locator(`${revealed}.holo__card--check`).first()).toContainText(`${first.check.score}/10`, { timeout: 20_000 });
    if (first.fix) {
      await pageExpect(p.locator(`${revealed}.holo__card--fixing`)).toHaveCount(1, { timeout: 20_000 });
      await pageExpect(p.locator(`${revealed}.holo__card--check`).nth(1)).toContainText(`${first.fix.check.score}/10`, { timeout: 30_000 });
    }
    await pageExpect(p.locator(`${revealed}.holo__card--done`)).toContainText(`${first.fix?.check.score ?? first.check.score}/10`, { timeout: 30_000 });
    await pageExpect(canvas).toHaveAttribute('aria-label', new RegExp(`${firstFinal.objects.length} objects`));
  });

  page('under reduced motion nothing autoplays: the picture and every card stay until Play', async ({ page: p }) => {
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await p.goto('/holodeck');
    await p.waitForTimeout(2500);
    await pageExpect(p.locator('.holo__poster')).toBeVisible();
    await pageExpect(p.locator('.holo__card.is-pending')).toHaveCount(0);
    await pageExpect(p.locator('.holo__card--done')).toHaveCount(1);
    await p.getByRole('button', { name: 'Play', exact: true }).click();
    await pageExpect(p.locator('canvas.holo__canvas')).toBeVisible({ timeout: 20_000 });
  });

  page('another recorded run plays from the list', async ({ page: p }) => {
    const other = replays.replays.find((r) => !r.fix)!;
    await p.goto('/holodeck');
    // Click once run 1 is playing, so the island has hydrated. The poster goes with the auto-play's first frame; the
    // cards alone don't show it, as run 1's are in the HTML before JavaScript.
    await pageExpect(p.locator('.holo__poster')).toHaveCount(0, { timeout: 20_000 });
    await pageExpect(p.locator(revealed).first()).toContainText(first.prompt);
    await p.getByRole('button', { name: new RegExp(other.prompt.slice(0, 20)) }).click();
    await pageExpect(p.locator(revealed).first()).toContainText(other.prompt);
    await pageExpect(p.locator(`${revealed}.holo__card--done`)).toContainText('Passed at the first look', { timeout: 30_000 });
  });

  // The auto-play waits for an idle moment, up to 2 s after hydration, and a visitor can pick a run before it: before
  // it starts, or while it loads three.js. Either way the visitor's run must keep the stage. These two hold the idle
  // callback (and, in the second, three.js) so each order is fixed rather than left to the machine's speed.
  page('a run picked before the auto-play starts keeps the stage', async ({ page: p }) => {
    const other = replays.replays.find((r) => !r.fix)!;
    await holdIdle(p);
    await p.goto('/holodeck');
    await hydrated(p);
    await p.getByRole('button', { name: new RegExp(other.prompt.slice(0, 20)) }).click();
    await pageExpect(p.locator(revealed).first()).toContainText(other.prompt, { timeout: 20_000 });
    await idle(p); // now the auto-play's turn: run 1 used to replace the visitor's run here
    await pageExpect(p.locator(revealed).first()).toContainText(other.prompt);
    await pageExpect(p.locator(`${revealed}.holo__card--done`)).toContainText('Passed at the first look', { timeout: 30_000 });
  });

  page('a run picked while the auto-play loads three.js keeps the stage', async ({ page: p }) => {
    const other = replays.replays.find((r) => !r.fix)!;
    await holdIdle(p);
    let release = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    let asked = () => {};
    const requested = new Promise<void>((r) => { asked = r; });
    await p.route('**/_astro/stage.*.js', async (route) => { asked(); await gate; await route.continue(); });
    await p.goto('/holodeck');
    await hydrated(p);
    await idle(p); // the auto-play starts and waits for three.js
    await requested;
    await p.getByRole('button', { name: new RegExp(other.prompt.slice(0, 20)) }).click();
    release();
    await pageExpect(p.locator(revealed).first()).toContainText(other.prompt, { timeout: 20_000 });
    await pageExpect(p.locator(`${revealed}.holo__card--done`)).toContainText('Passed at the first look', { timeout: 30_000 });
  });

  // Leaving through the header (ClientRouter, no page load) unmounts the island. If three.js arrives afterwards, it
  // must not start a Stage on the detached canvas: that held a WebGL context and a render loop until a full load.
  page('leaving the page while three.js loads starts no Stage on the old canvas', async ({ page: p }) => {
    await trackStageGl(p);
    await holdIdle(p);
    let release = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    let asked = (_url: string) => {};
    const requested = new Promise<string>((r) => { asked = r; });
    await p.route('**/_astro/stage.*.js', async (route) => {
      asked(route.request().url());
      try { await gate; } finally { await route.continue(); }
    });
    await p.goto('/holodeck');
    await hydrated(p);
    await idle(p); // the auto-play starts and waits for three.js
    const chunk = await requested;
    await leave(p);
    release();
    // Importing the same chunk settles after the island's own import has resumed boot(), which reacted first.
    await p.evaluate(async (url) => { await import(url); await new Promise((r) => setTimeout(r, 0)); }, chunk);
    pageExpect(await p.evaluate(() => (window as unknown as StageGl).__stageGl.length)).toBe(0);
  });

  page('leaving the page releases the stage’s WebGL context', async ({ page: p }) => {
    await trackStageGl(p);
    await p.goto('/holodeck');
    await pageExpect(p.locator('.holo__poster')).toHaveCount(0, { timeout: 20_000 }); // the stage has drawn
    await leave(p);
    const lost = await p.evaluate(() => (window as unknown as StageGl).__stageGl.map((c) => c.isContextLost()));
    pageExpect(lost, 'one context, lost on leaving').toEqual([true]);
  });

  // A landing #r=/#s= link is opened by the auto-play step. Before that, "Copy share link" shared run 1 and wrote its
  // hash over the landing one, so the visitor's link was lost and run 1 played instead.
  page('a run link the page opens on keeps the stage, and is what “Copy share link” copies', async ({ page: p }) => {
    const other = replays.replays.find((r) => !r.fix)!;
    await holdIdle(p);
    await p.goto(`/holodeck#r=${other.id}`);
    await hydrated(p);
    const copy = p.getByRole('button', { name: 'Copy share link' });
    await pageExpect(copy, 'disabled until the link on the page is opened').toBeDisabled();
    await idle(p);
    await pageExpect(copy).toBeEnabled();
    await copy.click();
    pageExpect(new URL(p.url()).hash).toBe(`#r=${other.id}`);
    await pageExpect(p.getByRole('button', { name: new RegExp(other.prompt.slice(0, 20)) })).toHaveAttribute('aria-pressed', 'true');
    await pageExpect(p.locator(revealed).first()).toContainText(other.prompt, { timeout: 20_000 });
    await pageExpect(p.locator(`${revealed}.holo__card--done`)).toContainText('Passed at the first look', { timeout: 30_000 });
  });

  page('Play pressed before the auto-play step opens the run link the page opened on', async ({ page: p }) => {
    const other = replays.replays.find((r) => !r.fix)!;
    await holdIdle(p);
    await p.goto(`/holodeck#r=${other.id}`);
    await hydrated(p);
    await p.getByRole('button', { name: 'Play', exact: true }).click();
    await pageExpect(p.locator(revealed).first()).toContainText(other.prompt, { timeout: 20_000 });
    pageExpect(new URL(p.url()).hash).toBe(`#r=${other.id}`);
    await idle(p);
    await pageExpect(p.locator(revealed).first()).toContainText(other.prompt);
  });

  page('a signed share link draws its scene with no API call', async ({ page: p }) => {
    const api: string[] = [];
    p.on('request', (r) => { if (new URL(r.url()).pathname.startsWith('/api/')) api.push(r.url()); });
    await withShareKey(p);
    const scene = replays.replays[3].before;
    await p.goto('/holodeck' + hashOf(scene));
    await pageExpect(p.locator('.holo__notice')).toContainText('no model call');
    await pageExpect(p.locator('.holo__source')).toHaveText('Signed by the Holodeck');
    await pageExpect(p.locator('canvas.holo__canvas')).toHaveAttribute('aria-label', new RegExp(`${scene.objects.length} objects`), { timeout: 20_000 });
    await pageExpect(p.locator('.holo__card')).toHaveCount(0);
    await p.waitForTimeout(1500);
    pageExpect(api).toEqual([]);
  });

  page('a link the Holodeck did not sign, or that was changed, shows its scene labelled “Not verified”', async ({ page: p }) => {
    await withShareKey(p);
    const sig = signed(firstFinal).split('.')[1];
    const other = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const json = Buffer.from(JSON.stringify(firstFinal), 'utf8');
    const fewer = { ...firstFinal, objects: firstFinal.objects.slice(1) };
    for (const [hash, objects] of [
      ['#s=' + json.toString('base64url'), firstFinal.objects.length], // the unsigned format
      [`#s=${Buffer.from(JSON.stringify(fewer)).toString('base64url')}.${sig}`, fewer.objects.length], // scene changed
      [`#s=${json.toString('base64url')}.${sign('sha256', json, { key: other.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`, firstFinal.objects.length], // another key
    ] as const) {
      await p.goto('about:blank');
      await p.goto('/holodeck' + hash);
      await pageExpect(p.locator('.holo__notice')).toContainText('wasn’t signed by the Holodeck');
      await pageExpect(p.locator('.holo__source')).toHaveText('Not verified');
      await pageExpect(p.locator('canvas.holo__canvas')).toHaveAttribute('aria-label', new RegExp(`: ${objects} objects`), { timeout: 20_000 });
      await pageExpect(p.getByRole('button', { name: 'Copy share link' }), 'an unverified link is not passed on').toBeDisabled();
    }
    // Signed, but not a scene today's schema accepts: made by an older version, not forged. Nothing is drawn.
    const dragon = { ...firstFinal, objects: [{ ...firstFinal.objects[0], asset: 'dragon' }] };
    await p.goto('about:blank');
    await p.goto('/holodeck' + hashOf(dragon));
    await pageExpect(p.locator('.holo__notice')).toContainText('older version');
    await pageExpect(p.locator('canvas.holo__canvas')).toHaveAttribute('aria-label', /: 0 objects/);
    // Unsigned and not a valid scene: nothing to show.
    await p.goto('about:blank');
    await p.goto('/holodeck#s=' + Buffer.from(JSON.stringify(dragon)).toString('base64url'));
    await pageExpect(p.locator('.holo__notice')).toContainText('does not hold a valid scene');
    await pageExpect(p.locator('canvas.holo__canvas')).toHaveAttribute('aria-label', /: 0 objects/);
  });

  page('without the public key a signed link still shows, as not verified', async ({ page: p }) => {
    await p.route('**/holodeck/share-key.json', (r) => r.abort());
    await p.goto('/holodeck' + hashOf(firstFinal));
    await pageExpect(p.locator('.holo__notice')).toContainText('can’t be checked');
    await pageExpect(p.locator('.holo__source')).toHaveText('Not verified');
    await pageExpect(p.locator('canvas.holo__canvas')).toHaveAttribute('aria-label', new RegExp(`: ${firstFinal.objects.length} objects`), { timeout: 20_000 });
  });

  page('“Copy share link” on a recorded run links to it by name, and the link plays it', async ({ page: p, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const other = replays.replays.find((r) => !r.fix)!;
    await p.goto('/holodeck');
    await hydrated(p);
    await p.getByRole('button', { name: new RegExp(other.prompt.slice(0, 20)) }).click();
    await p.getByRole('button', { name: 'Copy share link' }).click();
    await pageExpect(p.getByRole('button', { name: 'Link copied' })).toBeVisible();
    const url = p.url();
    pageExpect(new URL(url).hash).toBe(`#r=${other.id}`);
    pageExpect(await p.evaluate(() => navigator.clipboard.readText())).toBe(url);
    await p.goto('about:blank');
    await p.goto(url);
    await pageExpect(p.locator(revealed).first()).toContainText(other.prompt);
    await pageExpect(p.getByRole('button', { name: new RegExp(other.prompt.slice(0, 20)) })).toHaveAttribute('aria-pressed', 'true');
    await p.goto('about:blank');
    await p.goto('/holodeck#r=no-such-run');
    await pageExpect(p.locator('.holo__notice')).toContainText('isn’t here');
    await pageExpect(p.locator(revealed).first()).toContainText(first.prompt);
  });

  page('under reduced motion a #r= link shows that run still, and an unknown one falls back to the first', async ({ page: p }) => {
    await p.emulateMedia({ reducedMotion: 'reduce' });
    const other = replays.replays.find((r) => !r.fix)!;
    await p.goto(`/holodeck#r=${other.id}`);
    await pageExpect(p.locator('.holo__poster')).toHaveAttribute('src', `/holodeck/kill/${other.id}-before.jpg`, { timeout: 10_000 });
    await pageExpect(p.locator('.holo__card--done')).toContainText('Passed at the first look');
    await pageExpect(p.locator('.holo__card.is-pending')).toHaveCount(0);
    await p.evaluate(() => { location.hash = '#r=no-such-run'; });
    await pageExpect(p.locator('.holo__notice')).toContainText('isn’t here');
    await pageExpect(p.locator('.holo__poster')).toHaveAttribute('src', new RegExp(`/holodeck/kill/${first.id}-`));
    pageExpect(new URL(p.url()).hash).toBe('');
  });

  page('the control room shows the kill test’s measured totals while live building is off', async ({ page: p }) => {
    page.skip(live, 'built with live building on');
    await p.goto('/holodeck/control');
    const s = replays.summary;
    await pageExpect(p.locator('.kill')).toContainText(`${s.firstTryPasses}/${s.prompts}`);
    await pageExpect(p.locator('.kill')).toContainText(`US$ ${s.costUsd.toFixed(4)}`);
    await pageExpect(p.locator('.kill')).toContainText(`${s.blockedCalls}`);
    await p.goto('/pt/holodeck/control');
    await pageExpect(p.locator('.kill')).toContainText('Aprovadas na primeira olhada');
  });
});

// ---- live flow, mocked API (needs a build with PUBLIC_HOLODECK_ENABLED=true) -------------------------------------------

const sse = (events: [string, unknown][]) => events.map(([e, d]) => `event:${e}\ndata:${JSON.stringify(d)}\n\n`).join('');
const obj = (id: string, asset: string, x: number) => ({ id, asset, position: { x, y: 0, z: -2 }, rotation: 0, scale: 1 });
const BUILT = { version: 1, objects: [obj('wall-1', 'wall', 0), obj('server_rack-1', 'server_rack', -0.5), obj('server_rack-2', 'server_rack', 0.5)], light: { time: 'night' }, camera: { preset: 'wide' } };
const FIRE = { ...obj('fire-1', 'fire', 0.5), position: { x: 0.5, y: 2, z: -2 } };
const FIXED = { ...BUILT, objects: [...BUILT.objects, FIRE] };
// ECDSA signatures are randomised: sign once, so the mock and the assertions hold the same link.
const FIXED_SHARE = signed(FIXED);

page.describe('Holodeck live (mocked API)', () => {
  page.describe.configure({ timeout: 90_000 });

  page('a request builds, looks, fixes and looks again, with the picture sent from the stage', async ({ page: p, context }) => {
    page.skip(!live, 'built without live building');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await withShareKey(p);
    const looks: { token: string; request: string; image: string }[] = [];
    await p.route('**/api/holodeck/session', (r) => r.fulfill({ json: { token: 'h1.test', turnsLeft: 8, expiresAt: Date.now() + 3_600_000 } }));
    await p.route('**/api/holodeck/turn', (r) => r.fulfill({
      status: 200, headers: { 'content-type': 'text/event-stream' },
      body: sse([
        ['narration', { stage: 'build', line: 'Two racks, lights down.' }],
        ['step', { stage: 'build', step: { tool: 'spawn', ok: true, message: 'added', objects: BUILT.objects, removed: [], light: null, camera: null } }],
        ['step', { stage: 'build', step: { tool: 'dragon', ok: false, message: 'unknown tool', objects: [], removed: [], light: null, camera: null } }],
        ['look', { stage: 'build', scene: BUILT }],
      ]),
    }));
    await p.route('**/api/holodeck/look', (r) => {
      looks.push(r.request().postDataJSON());
      const body = looks.length === 1
        ? sse([
          ['check', { stage: 'first', score: 4, missing: ['fire'], wrong: [] }],
          ['narration', { stage: 'fix', line: 'Setting one rack on fire, as asked.' }],
          ['step', { stage: 'fix', step: { tool: 'spawn', ok: true, message: 'added', objects: [FIRE], removed: [], light: null, camera: null } }],
          ['look', { stage: 'fix', scene: FIXED }],
        ])
        : sse([
          ['check', { stage: 'after', score: 8, missing: [], wrong: [] }],
          ['done', { turn: 1, turnsLeft: 7, status: 'done', checkScore: 4, checkScoreAfter: 8, fixed: true, latencyMs: 9400, costUsd: 0.0016, scene: FIXED, share: FIXED_SHARE }],
        ]);
      return r.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body });
    });
    await p.goto('/holodeck');
    await p.getByLabel('Describe a scene').fill('a server room, one rack on fire');
    await p.getByRole('button', { name: 'Build' }).click();
    const cards = p.locator('.holo__card');
    await pageExpect(cards.first()).toContainText('a server room, one rack on fire');
    await pageExpect(p.locator('.holo__card--done')).toContainText('Final score 8/10', { timeout: 30_000 });
    await pageExpect(p.locator('.holo__card--check').first()).toContainText('4/10');
    await pageExpect(p.locator('.holo__card--check').nth(1)).toContainText('(+4)');
    await pageExpect(p.locator('.holo__card--fixing')).toHaveCount(1);
    await pageExpect(p.locator('.holo__card--meta')).toContainText('7 turns left');
    await pageExpect(p.locator('canvas.holo__canvas')).toHaveAttribute('aria-label', /4 objects/);
    pageExpect(looks).toHaveLength(2);
    for (const l of looks) {
      pageExpect(l.token).toBe('h1.test');
      pageExpect(l.request).toBe('a server room, one rack on fire');
      pageExpect(l.image).toMatch(/^data:image\/jpeg;base64,/);
      pageExpect(Math.floor((l.image.length - 23) * 0.75), 'the self-check cap').toBeLessThanOrEqual(100_000);
    }
    // The share button copies the API's signed link, which opens the same scene without the API.
    await p.getByRole('button', { name: 'Copy share link' }).click();
    pageExpect(new URL(p.url()).hash).toBe('#' + FIXED_SHARE);
    await p.goto('about:blank');
    await p.goto('/holodeck#' + FIXED_SHARE);
    await pageExpect(p.locator('.holo__notice')).toContainText('Shared scene');
    await pageExpect(p.locator('canvas.holo__canvas')).toHaveAttribute('aria-label', /4 objects/, { timeout: 20_000 });
  });

  page('when the day’s sessions are used up, the page says it is resting and keeps playing recorded runs', async ({ page: p }) => {
    page.skip(!live, 'built without live building');
    await p.route('**/api/holodeck/session', (r) => r.fulfill({ json: { token: 'h1.test', turnsLeft: 8, expiresAt: Date.now() + 3_600_000 } }));
    // The first turn claims one of the day's slots; with none left the API answers `resting`.
    await p.route('**/api/holodeck/turn', (r) => r.fulfill({ status: 409, contentType: 'application/problem+json', body: JSON.stringify({ code: 'resting' }) }));
    await p.goto('/holodeck');
    await p.getByLabel('Describe a scene').fill('a park at dawn');
    await p.getByRole('button', { name: 'Build' }).click();
    await pageExpect(p.locator('.holo__notice')).toContainText('resting');
    await pageExpect(p.getByLabel('Describe a scene')).toBeDisabled();
    await pageExpect(p.locator('.holo__card').first()).toContainText(first.prompt);
  });
});

page('the live control room shows the aggregates and traces, requests only as filtered (mocked API)', async ({ page: p }) => {
  page.skip(!live, 'built without live building');
  const turn = (n: number, request: string | undefined, extra: object = {}) => ({
    n, status: 'done', startedAt: Date.UTC(2026, 11, 14, 9), ...(request ? { request } : {}), hidden: !request, toolCalls: 6, blocked: 1,
    checkScore: 5, checkScoreAfter: 8, fixed: true, latencyMs: 11200, costUsd: 0.0017,
    steps: [{ stage: 'build', tool: 'spawn', ok: true }, { stage: 'build', tool: 'unknown', ok: false }, { stage: 'fix', tool: 'spawn', ok: true }],
    share: FIXED_SHARE, ...extra,
  });
  await p.route('**/api/holodeck/stats', (r) => r.fulfill({ json: {
    generatedAt: Date.UTC(2026, 11, 14, 10), windowDays: 7, today: { sessions: 2, turns: 3 },
    week: { sessions: 5, turns: 9, costPerSessionUsd: 0.0031, latencyP50Ms: 9800, latencyP95Ms: 15400, firstTryPassRate: 0.25,
      meanFixUplift: 2.5, toolCalls: 60, blockedToolCalls: 4, hiddenRequests: 1, capHits: 0 },
    sessions: [
      { id: 'abcdef0123456789abcdef', day: '2026-12-14', createdAt: Date.UTC(2026, 11, 14, 9), turnsUsed: 2, turns: [turn(1, 'a park at dawn'), turn(2, undefined, { share: undefined })] },
    ],
  } }));
  await p.goto('/holodeck/control');
  const tiles = p.locator('.tiles');
  await pageExpect(tiles).toContainText('US$ 0.0031');
  await pageExpect(tiles).toContainText('9.8 s / 15.4 s');
  await pageExpect(tiles).toContainText('25%');
  await pageExpect(tiles).toContainText('+2.5');
  const turns = p.locator('.turn');
  await pageExpect(turns).toHaveCount(2);
  await pageExpect(turns.first()).toContainText('a park at dawn');
  await pageExpect(turns.nth(1)).toContainText('[request hidden]');
  await pageExpect(turns.first()).toContainText('Self-check 5/10 → 8/10');
  await pageExpect(turns.first().locator('.step--blocked')).toHaveCount(1);
  await pageExpect(turns.first().getByRole('link', { name: 'Replay this scene' })).toHaveAttribute('href', '/holodeck#' + FIXED_SHARE);
  await pageExpect(turns.nth(1).getByRole('link', { name: 'Replay this scene' }), 'no signed link, no replay link').toHaveCount(0);
  await pageExpect(turns.first().getByRole('link', { name: 'Report this trace' })).toHaveAttribute('href', '/contact');
});

page('the live control room says so when the stats cannot load', async ({ page: p }) => {
  page.skip(!live, 'built without live building');
  await p.route('**/api/holodeck/stats', (r) => r.fulfill({ status: 503, json: { code: 'unavailable' } }));
  await p.goto('/pt/holodeck/control');
  await pageExpect(p.locator('.control .notice')).toContainText('Não foi possível carregar');
});

page('a live turn whose stream stops without an ending says so, and the runs list waits for it', async ({ page: p }) => {
  page.skip(!live, 'built without live building');
  await p.route('**/api/holodeck/session', (r) => r.fulfill({ json: { token: 'h1.test', turnsLeft: 8, expiresAt: Date.now() + 3_600_000 } }));
  let release!: () => void;
  const held = new Promise<void>((done) => (release = done));
  await p.route('**/api/holodeck/turn', async (r) => {
    await held;
    await r.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' },
      body: sse([['narration', { stage: 'build', line: 'Starting.' }]]) });
  });
  await p.goto('/holodeck');
  await p.getByLabel('Describe a scene').fill('a desk');
  await p.getByRole('button', { name: 'Build' }).click();
  await pageExpect(p.locator('.holo__run').first()).toBeDisabled();
  await pageExpect(p.getByRole('button', { name: 'Copy share link' })).toBeDisabled();
  release();
  await pageExpect(p.locator('.holo__notice')).toContainText('could not be finished');
  await pageExpect(p.locator('.holo__run').first()).toBeEnabled();
  await pageExpect(p.getByRole('button', { name: 'Copy share link' }), 'no signed result, nothing to share').toBeDisabled();
});

// Leaving the page mid-turn (ClientRouter: the island unmounts, the document stays) cancels the turn's request, and no
// picture or /look follows: that vision check would run, and be paid for, with nobody watching (ITEM-0014).
page('leaving the page mid-turn cancels the turn and sends no /look', async ({ page: p }) => {
  page.skip(!live, 'built without live building');
  page.setTimeout(90_000); // three.js boots under SwiftShader before the turn starts
  const aborted: string[] = [];
  p.on('requestfailed', (r) => { if (r.url().includes('/api/holodeck/')) aborted.push(new URL(r.url()).pathname); });
  let looks = 0;
  await p.route('**/api/holodeck/session', (r) => r.fulfill({ json: { token: 'h1.test', turnsLeft: 8, expiresAt: Date.now() + 3_600_000 } }));
  await p.route('**/api/holodeck/look', (r) => {
    looks++;
    return r.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: sse([['check', { stage: 'first', score: 9, missing: [], wrong: [] }]]) });
  });
  let release!: () => void;
  const held = new Promise<void>((done) => (release = done));
  let asked!: () => void;
  const requested = new Promise<void>((done) => (asked = done));
  let answered!: () => void;
  const settled = new Promise<void>((done) => (answered = done));
  await p.route('**/api/holodeck/turn', async (r) => {
    asked();
    await held;
    // The whole build, ending with the scene to check: a page still listening would take its picture and send /look.
    await r.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: sse([
      ['step', { stage: 'build', step: { tool: 'spawn', ok: true, message: 'added', objects: BUILT.objects, removed: [], light: null, camera: null } }],
      ['look', { stage: 'build', scene: BUILT }],
    ]) }).catch(() => {}); // the page cancelled it
    answered();
  });
  try {
    await p.goto('/holodeck');
    await p.getByLabel('Describe a scene').fill('a server room, one rack on fire');
    await p.getByRole('button', { name: 'Build' }).click();
    await requested;
    await p.locator('.header__nav a[href="/portfolio"]').first().click();
    await p.waitForURL('**/portfolio');
    await pageExpect(p.locator('.holo')).toHaveCount(0);
  } finally {
    release();
  }
  await settled;
  await p.waitForTimeout(5_000); // a page still listening takes the picture and sends /look within about a second
  pageExpect(looks, 'no /look after the visitor left').toBe(0);
  pageExpect(aborted, 'the turn request was cancelled').toContain('/api/holodeck/turn');
});
