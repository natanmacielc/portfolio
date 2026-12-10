import type { Page } from '@playwright/test';
import { test, expect, loads } from './lib/fixtures';
import { NOT_FOUND } from './lib/routes';
import { settle, offscreen, underHeader, layoutFingerprint, scrollables, wheelScrolls } from './lib/invariants';

/**
 * What people do, with motion on (smooth scrolling, reveals): scroll inside panels, open the menu on a phone, click
 * through the header, Tab through a page. Each test checks a rule for every element of its kind, not one component.
 */
test.describe.configure({ timeout: 90_000 });

const isMobile = (name: string) => name.startsWith('mobile');
/** The island holding `selector` has hydrated (on a busy CPU, client:idle can take a while). */
const hydrated = (page: Page, selector: string) =>
  page.waitForFunction((sel) => !!document.querySelector(`astro-island:not([ssr]) ${sel}`), selector, { timeout: 30_000 });

test.describe('scrolling inside panels (wheel / trackpad)', () => {
  test.beforeEach(({}, info) => test.skip(isMobile(info.project.name), 'a mouse wheel is a desktop thing'));

  for (const path of ['/', '/about']) {
    test(`the "LLM-Ready" panel scrolls on ${path}`, async ({ page }) => {
      await page.goto(path);
      await hydrated(page, '.agent-fab');
      await page.locator('.agent-fab').click();
      await expect(page.locator('.agent__md, .agent__src').first()).toBeVisible();
      const areas = await scrollables(page, '[role="dialog"]');
      expect(areas.length, 'the panel has more content than room').toBeGreaterThan(0);
      for (const sel of areas) expect(await wheelScrolls(page, sel), sel).toEqual({ scrolled: true, pageMoved: false });
    });
  }

  for (const path of ['/connect', '/docs/api', '/resume', '/blog/idempotency-in-settlement']) {
    test(`every scrollable area on ${path} scrolls`, async ({ page }) => {
      await page.goto(path);
      await settle(page);
      for (const sel of await scrollables(page, 'main')) {
        await page.locator(sel).scrollIntoViewIfNeeded();
        expect(await wheelScrolls(page, sel), sel).toEqual({ scrolled: true, pageMoved: false });
      }
    });
  }
});

test.describe('mobile menu', () => {
  test.beforeEach(({}, info) => test.skip(!isMobile(info.project.name), 'the burger menu is the phone layout'));
  test.use({ viewport: { width: 360, height: 560 } });

  test('the burger is on screen, and the open menu covers the screen and scrolls, even after scrolling down', async ({ page }) => {
    await page.goto('/about');
    await settle(page);
    await page.evaluate(() => window.scrollTo(0, 900));
    await page.waitForTimeout(700); // the header slides up while scrolling down
    const burger = page.locator('[data-burger]');
    const onTop = await burger.evaluate((b) => {
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0, hit: !!hit && b.contains(hit) };
    });
    expect(onTop, 'burger fully on screen and not covered').toEqual({ inside: true, hit: true });

    await burger.click();
    const overlay = page.locator('[data-overlay]');
    await expect(overlay).toBeVisible();
    await page.waitForTimeout(900); // menu items animate in
    const cover = await overlay.evaluate((o) => {
      const r = o.getBoundingClientRect();
      return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)].join(',');
    });
    expect(cover, 'menu covers the viewport').toBe(`0,0,360,560`);
    expect(await offscreen(page)).toEqual([]);

    // A swipe over the menu scrolls it (Chromium-only gesture through CDP).
    // From the top: focus on the first link may have scrolled it already.
    const before = await overlay.evaluate((o) => { o.scrollTop = 0; return { can: o.scrollHeight > o.clientHeight, top: o.scrollTop }; });
    if (before.can) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.synthesizeScrollGesture', { x: 180, y: 420, yDistance: -250, gestureSourceType: 'touch', speed: 800 });
      await page.waitForTimeout(400);
      expect(await overlay.evaluate((o) => o.scrollTop), 'menu scrolls with a swipe').toBeGreaterThan(before.top);
    }
  });
});

/**
 * The header's links navigate client-side (Astro's ClientRouter): the next page arrives without a full load, and has
 * to look exactly as it does when opened directly. CSS the browser refuses on the way (CSP) shows up here.
 */
test.describe('client-side navigation matches a direct load', () => {
  const targets = ['/portfolio', '/ai', '/skills', '/agents', '/connect', '/demos', '/blog', '/about', '/contact'];
  for (const lang of ['', '/pt']) {
    for (const target of targets) {
      const to = `${lang}${target}`;
      test(`${lang || '/'} → ${to}`, async ({ page }, info) => {
        // No waiting for islands here: the header works without them (its script runs on astro:page-load), and on a busy
        // CPU the idle ones may take long to hydrate.
        await page.goto(lang || '/');
        await loads(page, 1);
        if (isMobile(info.project.name)) {
          await page.locator('[data-burger]').click();
          await page.locator(`[data-overlay] a[href="${to}"]`).click();
        } else {
          const link = page.locator(`.header__nav a[href="${to}"]`).first();
          if (!(await link.isVisible())) await link.locator('xpath=ancestor::li[contains(@class,"has-menu")]//button').click();
          await link.click();
        }
        await page.waitForURL(`**${to}`);
        await loads(page, 2);
        await settle(page);
        const soft = await layoutFingerprint(page);
        expect([...(await offscreen(page)), ...(await underHeader(page))]).toEqual([]);

        await page.goto(to);
        await settle(page);
        expect(soft, 'layout after clicking through = layout when opened directly').toEqual(await layoutFingerprint(page));
      });
    }
  }
});

test.describe('keyboard focus stays visible', () => {
  for (const path of ['/', '/contact', NOT_FOUND]) {
    test(`Tab through ${path === NOT_FOUND ? '404' : path}`, async ({ page }) => {
      await page.goto(path);
      await settle(page);
      const hidden: string[] = [];
      for (let i = 0; i < 60; i++) {
        await page.keyboard.press('Tab');
        const bad = await page.evaluate(async () => {
          const el = document.activeElement as HTMLElement | null;
          if (!el || el === document.body) return null;
          // Some elements slide in on focus (the skip link): measure where they end up, not mid-transition.
          await Promise.all(el.getAnimations({ subtree: false }).map((a) => a.finished.catch(() => {})));
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const r = el.getBoundingClientRect();
          const header = document.querySelector('.header-wrap')!.getBoundingClientRect().bottom;
          let fixed = false;
          for (let p: HTMLElement | null = el; p; p = p.parentElement) if (getComputedStyle(p).position === 'fixed') fixed = true;
          const label = `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30)}"`;
          // Browsers scroll a focused element only as far as needed: its top edge, where the outline and the start of the
          // text are, must be in view. Something taller than the screen (a whole section) can't be, and is left out.
          if (r.height > innerHeight) return null;
          if (r.right > innerWidth + 1 || r.left < -1 || r.top < -1 || r.top > innerHeight - 24) return `${label} is off screen (top ${Math.round(r.top)}px)`;
          if (!fixed && r.top < header - 1) return `${label} is under the header (top ${Math.round(r.top)}px)`;
          return null;
        });
        if (bad) hidden.push(bad);
      }
      expect(hidden).toEqual([]);
    });
  }
});
