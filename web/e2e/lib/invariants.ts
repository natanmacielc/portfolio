import type { Page } from '@playwright/test';

/**
 * Layout rules every page must keep, at every width. They run against the built site in CI (e2e/layout.spec.ts and
 * friends) and against production after a deploy (e2e/prod/), so a page or component added later is covered without
 * a test of its own. Each returns a list of problems: empty means the page is fine.
 */

/** Short, stable name for an element in a failure message: tag#id.class "text". */
export const describe = `(el) => {
  const cls = typeof el.className === 'string' ? el.className.trim().split(/\\s+/).filter((c) => !c.startsWith('astro-') && !c.startsWith('svelte-')).slice(0, 2).join('.') : '';
  const text = (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 30);
  return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (cls ? '.' + cls : '') + (text ? ' "' + text + '"' : '');
}`;

/**
 * Runs `fn(name, arg)` in the page, where `name` is `describe`. Passed as source, not as a function, because a
 * `new Function` inside the page would be an eval that the site's CSP blocks (and the e2e fixture reports).
 */
function inPage<A, R>(page: Page, fn: (name: (el: Element) => string, arg: A) => R | Promise<R>, arg?: A): Promise<R> {
  return page.evaluate(`(${fn.toString()})(${describe}, ${JSON.stringify(arg ?? null)})`) as Promise<R>;
}

/**
 * Scrolls through the page and back to the top, so scroll-triggered reveals have played and lazy islands are
 * mounted, then waits for fonts and the end of the reveal tweens. Measuring before this flags half-played animations.
 */
export async function settle(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const lenis = (window as unknown as { __lenis?: { scrollTo(y: number, o: object): void } }).__lenis;
    const to = (y: number) => (lenis ? lenis.scrollTo(y, { immediate: true, force: true }) : window.scrollTo(0, y));
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    for (let y = 0; y < document.documentElement.scrollHeight; y += innerHeight * 0.8) { to(y); await frame(); }
    to(0);
    await frame();
  });
  const reduced = await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  if (!reduced) await page.waitForTimeout(1300); // the longest reveal tween is 1.1 s
}

/**
 * Visible elements that stick out of the viewport sideways. `body { overflow-x: clip }` hides them instead of making
 * the page scroll, so document.scrollWidth never shows them: this measures each element. Content inside a container
 * that scrolls or clips horizontally (a code block, a carousel) is that container's business, and an element marked
 * [data-allow-offscreen] (decorative FX) may bleed. Only the outermost offender is listed.
 */
export function offscreen(page: Page): Promise<string[]> {
  return inPage(page, (name) => {
    const W = document.documentElement.clientWidth;
    const clipped = (el: Element) => {
      for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement)
        if (getComputedStyle(p).overflowX !== 'visible') return true;
      return false;
    };
    const bad: Element[] = [];
    for (const el of document.querySelectorAll('body *')) {
      if (bad.some((b) => b.contains(el))) continue;
      if (el.closest('[data-allow-offscreen], [aria-hidden="true"], .sr-only, .skip-link, script, style, template')) continue;
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if ((r.right > W + 1 || r.left < -1) && !clipped(el)) bad.push(el);
    }
    return bad.map((el) => {
      const r = el.getBoundingClientRect();
      return `${name(el)} spans ${Math.round(r.left)}..${Math.round(r.right)}px (viewport ${W}px)`;
    });
  });
}

/**
 * At the top of the page, the first heading and the first text the page shows must start below the fixed header
 * (marquee band + bar). A page that forgets the header offset hides its own title under it, as the 404 did.
 */
export function underHeader(page: Page): Promise<string[]> {
  return inPage(page, async (name) => {
    window.scrollTo(0, 0);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const header = document.querySelector('.header-wrap');
    if (!header) return [];
    const bottom = header.getBoundingClientRect().bottom;
    const visible = (el: Element) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.getBoundingClientRect().height > 0;
    const firstText = [...document.querySelectorAll('main :is(h1, h2, h3, p, a, button, li, pre, label, input, img, svg)')].find(visible);
    const h1 = [...document.querySelectorAll('main h1')].find(visible);
    return [...new Set([h1, firstText])]
      .filter((el): el is Element => !!el && el.getBoundingClientRect().top < bottom - 1)
      .map((el) => `${name(el)} starts at ${Math.round(el.getBoundingClientRect().top)}px, under the header (ends at ${Math.round(bottom)}px)`);
  });
}

/**
 * At the end of the page, nothing the page shows may sit behind the phone's dock (fixed at the bottom of the screen):
 * the last line of the footer has to end above it. Desktop layouts have no dock and pass.
 */
export function underDock(page: Page): Promise<string[]> {
  return inPage(page, async (name) => {
    const dock = document.querySelector('.dock');
    if (!dock || !dock.checkVisibility()) return [];
    // Through Lenis when it runs: it would put a plain window.scrollTo back on its next frame.
    const lenis = (window as unknown as { __lenis?: { scrollTo(y: number, o: object): void } }).__lenis;
    const to = (y: number) => (lenis ? lenis.scrollTo(y, { immediate: true, force: true }) : window.scrollTo(0, y));
    to(document.documentElement.scrollHeight);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const top = dock.getBoundingClientRect().top;
    const leaves = [...document.querySelectorAll('footer *')].filter((el) =>
      !el.children.length && (el.textContent ?? '').trim() && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
    const last = leaves.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0];
    const bottom = last?.getBoundingClientRect().bottom ?? 0;
    to(0);
    return last && bottom > top + 1 ? [`${name(last)} ends at ${Math.round(bottom)}px, behind the dock (starts at ${Math.round(top)}px)`] : [];
  });
}

/**
 * The page's layout in a comparable form: the box of each element down to three levels inside <main>, in page
 * coordinates, plus the display and grid columns that shape it. Two loads of the same URL at the same size must agree;
 * a client-side navigation that loses the page's CSS does not.
 */
export function layoutFingerprint(page: Page): Promise<string[]> {
  return inPage(page, (name) => {
    const round = (n: number) => Math.round(n / 4) * 4;
    return [...document.querySelectorAll('main > *, main > * > *, main > * > * > *')]
      .filter((el) => !el.closest('[data-allow-offscreen], astro-island, [aria-hidden="true"]'))
      .map((el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        const grid = s.display.includes('grid') ? ` cols=${s.gridTemplateColumns.split(' ').length}` : '';
        // No text: counters and typing effects change it between two loads.
        return `${name(el).replace(/ ".*$/s, '')} ${s.display}${grid} x=${round(r.left)} y=${round(r.top + scrollY)} w=${round(r.width)} h=${round(r.height)}`;
      });
  });
}

/**
 * Elements that can scroll vertically (overflow auto/scroll with more content than room) inside `root`. The page
 * itself is left out: it scrolls through Lenis.
 */
export function scrollables(page: Page, root: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const out: string[] = [];
    document.querySelectorAll(sel).forEach((r, ri) => {
      [r, ...r.querySelectorAll('*')].forEach((el, i) => {
        const s = getComputedStyle(el);
        if (!/(auto|scroll)/.test(s.overflowY) || el.scrollHeight <= el.clientHeight + 4 || !el.checkVisibility()) return;
        el.setAttribute('data-e2e-scroll', `${ri}-${i}`);
        out.push(`[data-e2e-scroll="${ri}-${i}"]`);
      });
    });
    return out;
  }, root);
}

/**
 * Wheels over `selector` and reports whether the element itself scrolled (and the page stayed put). This is what a
 * mouse or trackpad does; a smooth-scroll library that swallows the wheel makes the element unscrollable.
 */
export async function wheelScrolls(page: Page, selector: string) {
  const el = page.locator(selector);
  const box = (await el.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 60));
  const before = await page.evaluate((s) => ({ el: document.querySelector(s)!.scrollTop, win: scrollY }), selector);
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(600);
  const after = await page.evaluate((s) => ({ el: document.querySelector(s)!.scrollTop, win: scrollY }), selector);
  return { scrolled: after.el > before.el, pageMoved: Math.abs(after.win - before.win) > 2 };
}
