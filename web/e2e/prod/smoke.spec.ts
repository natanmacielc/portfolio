import { test, expect, loads } from '../lib/fixtures';
import { settle, offscreen, underHeader, layoutFingerprint, scrollables, wheelScrolls } from '../lib/invariants';

/**
 * Production, in a browser, read-only (see playwright.prod.config.ts). The HTTP smoke (scripts/smoke.mjs) proves the
 * deploy is up; this proves it looks and works right on a phone and a laptop: the layout rules on the key pages, the
 * menu, the LLM-Ready panel, and a click through the header. Nothing here submits a form.
 */
test.describe.configure({ timeout: 90_000 });
const isMobile = (name: string) => name.startsWith('mobile');

for (const path of ['/', '/pt', '/contact', '/portfolio', '/resume', '/connect', '/blog', '/this-route-does-not-exist']) {
  test(`${path} fits the screen, under the header, without errors`, async ({ page }) => {
    await page.goto(path);
    await settle(page);
    expect([...(await offscreen(page)), ...(await underHeader(page))]).toEqual([]);
  });
}

test('the menu (phone) or the header links (laptop) lead to /contact, laid out as when opened directly', async ({ page }, info) => {
  await page.goto('/');
  await loads(page, 1);
  if (isMobile(info.project.name)) {
    // Phones use the dock (#18): the "More" sheet is the menu, and Contact is a dock item of its own.
    await page.locator('[data-sheet-open="sheet-more"]').click();
    const sheet = page.locator('#sheet-more');
    await expect(sheet.locator('a').first()).toBeVisible();
    await page.waitForTimeout(600); // slides up
    expect(await offscreen(page), 'menu fits the screen').toEqual([]);
    await sheet.locator('[data-sheet-close]').click();
    await expect(sheet).toBeHidden();
    await page.locator('[data-dock] a[href="/contact"]').click();
  } else {
    await page.locator('.header__nav a[href="/contact"]').click();
  }
  await page.waitForURL('**/contact');
  await loads(page, 2);
  await settle(page);
  const soft = await layoutFingerprint(page);
  await page.goto('/contact');
  await settle(page);
  expect(soft).toEqual(await layoutFingerprint(page));
});

test('the LLM-Ready panel scrolls with the wheel', async ({ page }, info) => {
  test.skip(isMobile(info.project.name), 'a mouse wheel is a desktop thing');
  await page.goto('/about');
  await page.waitForFunction(() => !!document.querySelector('astro-island:not([ssr]) .agent-fab'), null, { timeout: 30_000 });
  await page.locator('.agent-fab').click();
  await expect(page.locator('.agent__md, .agent__src').first()).toBeVisible();
  const areas = await scrollables(page, '[role="dialog"]');
  expect(areas.length).toBeGreaterThan(0);
  for (const sel of areas) expect(await wheelScrolls(page, sel), sel).toEqual({ scrolled: true, pageMoved: false });
});
