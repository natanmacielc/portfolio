import { test, expect } from '@playwright/test';
import { routes } from './lib/routes';

// The Content-Security-Policy (Astro's <meta> with script/style hashes, plus frame-ancestors from the CloudFront
// viewer-response function, which the e2e server runs) must not block anything the site itself uses. A violation here
// means a page would break in production: add the source to astro.config.mjs (security.csp), never 'unsafe-inline'.
const PAGES = [
  '/', '/pt', '/about', '/portfolio', '/ai', '/skills', '/connect', '/demos', '/blog', '/resume', '/contact',
  '/developers', '/privacy', '/agents', '/pt/about', '/blog/idempotency-in-settlement', '/work/itau-auto-debit',
  '/services/event-driven-backends', '/docs/api', '/holodeck', '/pt/holodeck', '/holodeck/control',
  // Built only once a live eval run is published (web/src/lib/evals.ts).
  ...(routes.includes('/ai/evals') ? ['/ai/evals'] : []),
];

test.describe('Content-Security-Policy', () => {
  // WebGL effects render on the CPU in headless Chromium; under parallel load a page can take a while to settle.
  test.describe.configure({ timeout: 60_000 });
  for (const path of PAGES) {
    test(`${path} runs without CSP violations`, async ({ page }) => {
      await page.addInitScript(() => {
        (window as unknown as { __csp: string[] }).__csp = [];
        document.addEventListener('securitypolicyviolation', (e) =>
          (window as unknown as { __csp: string[] }).__csp.push(`${e.effectiveDirective} ${e.blockedURI || 'inline'} ${e.sample}`));
      });
      // The site calls the API on some pages; there is no API in this server, and that's not what is tested here.
      await page.route('**/api/**', (route) => route.fulfill({ status: 404, contentType: 'application/json', body: '{}' }));
      const res = await page.goto(path, { waitUntil: 'load' });
      await page.waitForTimeout(1200); // islands hydrate on idle/visible
      expect(res?.status()).toBe(200);
      expect(await page.locator('meta[http-equiv="content-security-policy"]').count()).toBe(1);
      await page.mouse.wheel(0, 2500); // scroll-triggered effects
      await page.waitForTimeout(400);
      expect(await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)).toEqual([]);
    });
  }

  test('pages refuse to be framed', async ({ request }) => {
    const res = await request.get('/about');
    expect(res.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
  });
});
