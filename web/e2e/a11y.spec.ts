import AxeBuilder from '@axe-core/playwright';
import { test, expect } from './lib/fixtures';
import { routes, NOT_FOUND } from './lib/routes';
import { settle } from './lib/invariants';

/**
 * axe-core on every page, on a phone (mobile first): WCAG 2.2 A/AA, including target-size (touch targets of at least
 * 24×24 px, or spaced so they can't be mis-tapped). Only serious and critical findings fail the build.
 *
 * KNOWN lists rules that are accepted for now, each with its reason. Keep it short: fix and remove, don't add.
 */
const KNOWN: Record<string, string> = {};

test.use({ reducedMotion: 'reduce' }); // the final layout, not mid-animation (see layout.spec.ts)

test.describe('accessibility (axe)', () => {
  test.describe.configure({ timeout: 60_000 });
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'mobile-chromium', 'runs once, on the phone layout'));

  for (const route of [...routes, NOT_FOUND]) {
    test(`${route === NOT_FOUND ? '404' : route} has no serious accessibility issues`, async ({ page }) => {
      await page.goto(route);
      await settle(page);
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .disableRules(Object.keys(KNOWN))
        // Decorative canvases/ASCII fields are aria-hidden and outside the content.
        .exclude('[aria-hidden="true"]')
        .analyze();
      const serious = violations
        .filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => `${v.id} (${v.impact}): ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
      expect(serious).toEqual([]);
    });
  }
});
