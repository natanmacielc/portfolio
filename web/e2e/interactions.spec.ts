import type { Page } from '@playwright/test';
import { test, expect, loads } from './lib/fixtures';
import { settle, offscreen, underHeader, layoutFingerprint, scrollables, wheelScrolls } from './lib/invariants';

/**
 * What people do, with motion on (smooth scrolling, reveals): scroll inside panels, use the dock on a phone, click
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

test.describe('mobile dock', () => {
  test.beforeEach(({}, info) => test.skip(!isMobile(info.project.name), 'the dock is the phone layout'));
  test.use({ viewport: { width: 360, height: 560 } });

  test('the dock stays on screen and on top after scrolling, and "More" opens a sheet that fits and scrolls', async ({ page }) => {
    await page.goto('/about');
    await settle(page);
    await page.evaluate(() => window.scrollTo(0, 900));
    await page.waitForTimeout(700);
    const covered = await page.locator('.dock > *').evaluateAll((items) => items.flatMap((b) => {
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const ok = r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight + 1 && !!hit && b.contains(hit);
      return ok ? [] : [b.textContent?.trim() || b.getAttribute('aria-label')];
    }));
    expect(covered, 'dock items on screen and not covered').toEqual([]);

    await page.locator('[data-sheet-open="sheet-more"]').click();
    const sheet = page.locator('#sheet-more');
    await expect(sheet).toBeVisible();
    await page.waitForTimeout(600); // slides up
    const box = (await sheet.locator('.sheet__panel').boundingBox())!;
    expect([Math.round(box.x), Math.round(box.x + box.width), Math.round(box.y + box.height)], 'sheet spans the bottom').toEqual([0, 360, 560]);
    expect(await offscreen(page)).toEqual([]);

    // The page's smooth scroll is stopped while the sheet is open; the sheet itself must still scroll.
    const body = sheet.locator('.sheet__body');
    if (await body.evaluate((b) => { b.scrollTop = 0; return b.scrollHeight > b.clientHeight; })) {
      const r = (await body.boundingBox())!;
      await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
      await page.mouse.wheel(0, 250);
      await page.waitForTimeout(400);
      expect(await body.evaluate((b) => b.scrollTop), 'sheet scrolls').toBeGreaterThan(0);
    }
  });

  test('the terminal sheet opens the agent view above the dock, and plays music', async ({ page }) => {
    await page.goto('/about');
    await hydrated(page, '.agent-fab');
    await page.locator('[data-sheet-open="sheet-tools"]').click();
    await expect(page.locator('#sheet-tools')).toBeVisible();
    await page.locator('#sheet-tools [data-tool="nimbos:agent"]').click();
    const panel = page.locator('.agent');
    await expect(panel).toBeVisible();
    await expect(page.locator('#sheet-tools')).toBeHidden();
    const [panelBottom, dockTop] = await page.evaluate(() => [
      document.querySelector('.agent')!.getBoundingClientRect().bottom,
      document.querySelector('.dock')!.getBoundingClientRect().top,
    ]);
    expect(panelBottom, 'panel ends above the dock').toBeLessThanOrEqual(dockTop);
    expect(await offscreen(page)).toEqual([]);

    await page.locator('[data-sheet-open="sheet-tools"]').click();
    await expect(panel, 'one panel at a time: the sheet is on top, the panel stays until another opens').toBeAttached();
    await page.locator('#sheet-tools [data-music-toggle]').click();
    await expect(page.locator('html')).toHaveClass(/music-on/);
    await expect(page.locator('[data-music-sub]')).toContainText('♪');
  });
});

/**
 * The header's links navigate client-side (Astro's ClientRouter): the next page arrives without a full load, and has
 * to look exactly as it does when opened directly. CSS the browser refuses on the way (CSP) shows up here.
 */
test.describe('client-side navigation matches a direct load', () => {
  const targets = ['/portfolio', '/ai', '/holodeck', '/skills', '/agents', '/connect', '/demos', '/blog', '/about', '/contact'];
  // English only: the Portuguese pages navigate the same way, through the same header.
  for (const lang of ['']) {
    for (const target of targets) {
      const to = `${lang}${target}`;
      test(`${lang || '/'} → ${to}`, async ({ page }, info) => {
        // No waiting for islands here: the header works without them (its script runs on astro:page-load), and on a busy
        // CPU the idle ones may take long to hydrate.
        await page.goto(lang || '/');
        await loads(page, 1);
        if (isMobile(info.project.name)) {
          // Home, Work and Contact are in the dock; every other page is in the "More" sheet.
          const inDock = page.locator(`.dock a[href="${to}"]`);
          if (await inDock.count()) await inDock.click();
          else {
            await page.locator('[data-sheet-open="sheet-more"]').click();
            await page.locator(`#sheet-more a[href="${to}"]`).click();
          }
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
