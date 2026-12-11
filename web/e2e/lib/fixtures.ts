import { test as base, expect } from '@playwright/test';

/**
 * `test` for the layout, interaction and production specs. Every page these tests open is watched for the problems a
 * person browsing would never see but that mean something broke: uncaught exceptions, console errors, CSP violations
 * (a blocked script or stylesheet) and same-origin requests that fail. The test fails at the end with the full list.
 *
 * `apiMode` picks what happens to /api calls: 'mock' (CI, no API running) answers them with an empty 404; 'readonly'
 * (production) lets GET/HEAD through and refuses anything else, so a smoke run can never send a form.
 */
export type ApiMode = 'mock' | 'readonly';

export const test = base.extend<{ apiMode: ApiMode; issues: string[] }>({
  apiMode: ['mock', { option: true }],
  issues: [
    async ({ page, apiMode, baseURL }, use, testInfo) => {
      const issues: string[] = [];
      const origin = new URL(baseURL!).origin;
      page.on('pageerror', (e) => issues.push(`uncaught: ${e.message}`));
      page.on('console', (m) => {
        // Failed loads are reported (with their URL) by the response listener below.
        if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) issues.push(`console.error: ${m.text()}`);
      });
      page.on('response', (r) => {
        const url = new URL(r.url());
        const req = r.request();
        // The 404 page is meant to answer 404; /api is mocked or checked by the API's own tests.
        if (url.origin !== origin || url.pathname.startsWith('/api/') || req.resourceType() === 'document') return;
        if (r.status() >= 400) issues.push(`HTTP ${r.status()} ${req.method()} ${url.pathname}`);
      });
      await page.exposeFunction('__e2eIssue', (s: string) => issues.push(s));
      await page.addInitScript(() => {
        // The first-visit boot intro covers the page for ~1.2 s: mark it seen.
        try { sessionStorage.setItem('nimbos:boot', '1'); } catch { /* opaque origin */ }
        document.addEventListener('securitypolicyviolation', (e) =>
          (window as unknown as { __e2eIssue(s: string): void }).__e2eIssue(`CSP ${e.effectiveDirective} blocked ${e.blockedURI || 'inline'} ${e.sample}`.trim()));
        // Counts finished navigations (first load and each ClientRouter swap), for tests that click through the site.
        (window as unknown as { __loads: number }).__loads = 0;
        document.addEventListener('astro:page-load', () => (window as unknown as { __loads: number }).__loads++);
      });
      await page.route('**/api/**', (route) => {
        const method = route.request().method();
        if (apiMode === 'mock') return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
        if (method === 'GET' || method === 'HEAD') return route.continue();
        issues.push(`refused ${method} ${new URL(route.request().url()).pathname}: production smoke tests are read-only`);
        return route.abort('blockedbyclient');
      });
      // /openapi.json comes from the API too (CloudFront routes it there); /docs/api renders it.
      if (apiMode === 'mock')
        await page.route('**/openapi.json', (route) => route.fulfill({ json: { openapi: '3.1.0', info: { title: 'e2e', version: '0' }, paths: {} } }));
      await use(issues);
      // A test that already failed gets a failure screenshot, and in WebKit the style Playwright injects for it trips
      // the CSP: attach what was seen instead of failing a second time over it.
      if (testInfo.status !== testInfo.expectedStatus) {
        if (issues.length) await testInfo.attach('page-issues.txt', { body: issues.join('\n'), contentType: 'text/plain' });
        return;
      }
      expect(issues, 'errors while the page was open').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** Waits until the page has finished `n` navigations (first load = 1, each client-side swap adds one). */
export async function loads(page: import('@playwright/test').Page, n: number) {
  await page.waitForFunction((k) => (window as unknown as { __loads: number }).__loads >= k, n, { timeout: 15_000 });
}
