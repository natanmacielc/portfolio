import { test, expect } from './lib/fixtures';
import { routes, NOT_FOUND } from './lib/routes';
import { settle, offscreen, underHeader, underDock } from './lib/invariants';

/**
 * Every page, at the widths people actually use, mobile first: nothing sticks out of the screen, the page's first
 * content starts below the fixed header, the footer ends above the phone's dock, and nothing errors (console, CSP,
 * failed requests: see lib/fixtures). New pages are covered as soon as they are built.
 *
 * Under reduced motion: the WebGL background draws one still frame and there are no reveals or smooth scrolling, so
 * this measures the final layout, quickly and the same way every run. What motion does (scrolling, the menu,
 * client-side navigation) is interactions.spec.ts, and the production smoke runs with motion on, in WebKit too.
 */
test.use({ reducedMotion: 'reduce' });
// Real visible areas (browser bars take their share), not device sizes: short screens are where content collides with
// the fixed header. 768 is the burger layout on a tablet; 1100 is the tightest the full navigation gets (its
// breakpoint is 1080px); 1366×650 is a laptop with its browser bars.
const SIZES: Record<string, [number, number][]> = {
  'mobile-chromium': [[320, 568], [390, 664]],
  'desktop-chromium': [[768, 1024], [1100, 700], [1366, 650]],
};

test.describe('layout', () => {
  test.describe.configure({ timeout: 90_000 });

  for (const route of [...routes, NOT_FOUND]) {
    test(`${route === NOT_FOUND ? '404' : route} fits the screen`, async ({ page }, info) => {
      const problems: string[] = [];
      for (const [width, height] of SIZES[info.project.name] ?? [[390, 664]]) {
        await page.setViewportSize({ width, height });
        await page.goto(route, { waitUntil: 'load' });
        await settle(page);
        for (const p of [...(await offscreen(page)), ...(await underHeader(page)), ...(await underDock(page))]) problems.push(`@${width}x${height} ${p}`);
      }
      expect(problems).toEqual([]);
    });
  }
});
