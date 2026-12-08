import { test, expect } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Whole-site checks over the built pages in dist/: every page starts with its doctype (so the CSP <meta> applies),
 * every internal link resolves, and no page scrolls sideways on a phone.
 */
const DIST = new URL('../dist/', import.meta.url).pathname;

function htmlFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? htmlFiles(p) : e.name.endsWith('.html') ? [p] : [];
  });
}

const files = htmlFiles(DIST);
/** dist/about/index.html → /about, dist/index.html → /, dist/404.html → (skipped). */
const routes = files
  .map((f) => '/' + relative(DIST, f).replace(/(^|\/)index\.html$/, '').replace(/\.html$/, ''))
  .filter((r) => r !== '/404')
  .map((r) => (r.length > 1 ? r.replace(/\/$/, '') : r))
  .sort();

test('every page starts with <!DOCTYPE html><html', () => {
  expect(files.length).toBeGreaterThan(20);
  const bad = files.filter((f) => !/^<!DOCTYPE html>\s*<html[\s>]/i.test(readFileSync(f, 'utf8')));
  expect(bad.map((f) => relative(DIST, f))).toEqual([]);
});

test('every internal link resolves', async ({ request }) => {
  test.setTimeout(120_000);
  const links = new Set<string>();
  for (const f of files) {
    for (const [, h] of readFileSync(f, 'utf8').matchAll(/\shref="(\/[^"#?]*)/g)) {
      // The API isn't running in e2e: its links are checked by the API's own tests.
      if (/^\/(api|oauth)\/|^\/openapi\.json$|^\/\//.test(h)) continue;
      links.add(h);
    }
  }
  const broken: string[] = [];
  for (const h of links) {
    const res = await request.get(h, { headers: { accept: 'text/html' }, maxRedirects: 2 });
    if (res.status() >= 400) broken.push(`${h} → ${res.status()}`);
  }
  expect(broken).toEqual([]);
});

for (const width of [360, 390]) {
  test(`no page scrolls sideways at ${width}px`, async ({ browser }) => {
    test.setTimeout(240_000);
    const ctx = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion: 'reduce', hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await page.route('**/api/**', (r) => r.fulfill({ status: 404, json: {} }));
    const wide: string[] = [];
    for (const route of routes) {
      await page.goto(route, { waitUntil: 'load' });
      const { scroll, inner } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: innerWidth }));
      if (scroll > inner) wide.push(`${route}: ${scroll}px`);
    }
    await ctx.close();
    expect(wide).toEqual([]);
  });
}
