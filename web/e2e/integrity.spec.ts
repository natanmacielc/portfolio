import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { DIST, htmlFiles, routes } from './lib/routes';

/**
 * Whole-site checks over the built pages in dist/: every page starts with its doctype (so the CSP <meta> applies),
 * every internal link resolves, and no page scrolls sideways on a phone.
 */
const files = htmlFiles(DIST);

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
