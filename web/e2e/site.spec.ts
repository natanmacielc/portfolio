import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { routes } from './lib/routes';

/** Collect uncaught page errors (WebGL, hydration, etc.). */
function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

// The API isn't running in e2e: answer widget calls with fixtures.
test.beforeEach(async ({ page }) => {
  await page.route('**/api/github-stats.json', (r) => r.fulfill({ json: { available: true, total: 812, month: 64, today: 3, days: Array(30).fill(2) } }));
});

test('home renders hero, nav, and sections without errors', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await expect(page.locator('h1').first()).toContainText('AI-ready backends');
  await expect(page.locator('#home-ai-title')).toBeAttached();
  await expect(page.locator('.matrix__row').first()).toContainText('AI engineering');
  await expect(page.locator('main')).toContainText('Natan Cavalcanti');
  await expect(page.getByRole('navigation').first()).toBeVisible();
  await expect(page.locator('a[href="/portfolio"]').first()).toBeVisible();
  await page.mouse.wheel(0, 4000);
  await page.waitForTimeout(800);
  expect(errors).toEqual([]);
});

test('language switch goes to the Portuguese mirror', async ({ page }) => {
  await page.goto('/about');
  await page.locator('a[hreflang="pt-BR"]').first().click();
  await expect(page).toHaveURL(/\/pt\/about$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR');
});

test('portfolio filters narrow the archive', async ({ page }) => {
  await page.goto('/portfolio');
  const result = page.locator('.result');
  const total = (await result.textContent())!.trim().split(' ')[0];
  await page.locator('.filters button[aria-pressed="false"]').first().click();
  await expect(result).not.toHaveText(new RegExp(`^${total} .* ${total}`));
  await page.locator('.result .reset').click();
  await expect(result).toContainText(`${total}`);
});

test('contact form sends an idempotent brief', async ({ page }) => {
  let key = '';
  await page.route('**/api/hire', async (route) => {
    key = route.request().headers()['idempotency-key'] ?? '';
    await route.fulfill({ status: 202, json: { id: 'hire_test', status: 'received', replyWithin: '1-2 business days' } });
  });
  await page.goto('/contact');
  await page.locator('form.form input[autocomplete="name"]').fill('Ada Lovelace');
  await page.locator('form.form input[type="email"]').fill('ada@example.com');
  await page.locator('form.form textarea').fill('We need to move a settlement batch onto Kafka.');
  await page.locator('form.form button[type="submit"]').click();
  await expect(page.locator('.sent')).toContainText('200 OK');
  expect(key).toMatch(/[0-9a-f-]{36}/);
});

test('contact form explains API errors in the visitor language, per field', async ({ page }) => {
  let replies = [
    { status: 400, json: { code: 'validation_failed', errors: [{ field: 'brief', message: 'size must be between 10 and 4000' }] } },
    { status: 429, headers: { 'retry-after': '600' }, json: { code: 'rate_limited' } },
  ];
  await page.route('**/api/hire', (route) => { const [next, ...rest] = replies; replies = rest; return route.fulfill(next); });
  await page.goto('/pt/contact');
  await page.locator('form.form input[autocomplete="name"]').fill('Ada Lovelace');
  await page.locator('form.form input[type="email"]').fill('ada@example.com');
  await page.locator('form.form textarea').fill('Um lote de liquidação no Kafka.');
  await page.locator('form.form button[type="submit"]').click();
  await expect(page.getByRole('alert')).toHaveText('Revise os campos destacados.');
  await expect(page.locator('form.form textarea')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#err-brief')).toHaveText('Escreva pelo menos 10 caracteres.');
  await page.locator('form.form button[type="submit"]').click();
  await expect(page.getByRole('alert')).toContainText('em 10 min');
  await expect(page.locator('form.form textarea')).toHaveAttribute('aria-invalid', 'false');
});

test('an #anchor in the URL is kept after the page loads', async ({ page }) => {
  await page.goto('/skills#evm-node');
  await page.waitForTimeout(600);
  await expect(page.locator('#evm-node')).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
});

test('the "More" sheet keeps focus inside and returns it to its button', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/about');
  const more = page.locator('[data-sheet-open="sheet-more"]');
  await more.click();
  await expect(page.locator('#sheet-more')).toBeVisible();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  // A modal dialog makes the rest of the page inert: nothing behind it can take focus.
  const focusBehind = () => page.evaluate(() => { const a = document.querySelector<HTMLElement>('main a')!; a.focus(); return document.activeElement === a; });
  expect(await focusBehind(), 'page behind the sheet is inert').toBe(false);
  await page.keyboard.press('Escape');
  await expect(page.locator('#sheet-more')).toBeHidden();
  await expect(more).toBeFocused();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  expect(await focusBehind(), 'page is usable again').toBe(true);
});

test('the AI menu (header dropdown and phone sheet) links to the Holodeck, current on its pages', async ({ page }) => {
  const ai = ['/ai', '/holodeck', '/skills', '/agents', '/connect'];
  const hrefs = (links: ReturnType<Page['locator']>) => links.evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  const dropdown = page.locator('#menu-nav-ai');
  const sheet = page.locator('#sheet-more .more__group').first();
  for (const lang of ['', '/pt']) {
    await page.goto(`${lang}/about`, { waitUntil: 'domcontentloaded' });
    const want = ai.map((p) => lang + p);
    expect(await hrefs(dropdown.locator('a')), `${lang || 'en'} dropdown`).toEqual(want);
    expect(await hrefs(sheet.locator('a')), `${lang || 'en'} sheet`).toEqual(want);
    await expect(dropdown.locator(`a[href="${lang}/holodeck"]`)).toContainText('Holodeck');
    await expect(sheet.locator(`a[href="${lang}/holodeck"]`)).toContainText('Holodeck');
  }
  // Which links are current, as "href=aria-current", in the whole dropdown and the whole sheet. Holodeck is the page on
  // /holodeck and the menu's current item on the control room; the AI overview only on /ai, never below it (/ai/evals
  // is built only when published eval results exist). The AI button and the dock's "More" light up with any of them.
  const cases: [string, string[], boolean][] = [
    ['/holodeck', ['/holodeck=page'], true],
    ['/holodeck/control', ['/holodeck=true'], true],
    ['/ai', ['/ai=page'], true],
    ...(routes.includes('/ai/evals') ? [['/ai/evals', [], true] as [string, string[], boolean]] : []),
    ['/contact', [], false],
  ];
  const current = (links: ReturnType<Page['locator']>) =>
    links.evaluateAll((as) => as.flatMap((a) => (a.hasAttribute('aria-current') ? [`${a.getAttribute('href')}=${a.getAttribute('aria-current')}`] : [])));
  for (const lang of ['', '/pt']) {
    for (const [path, want, lit] of cases) {
      const at = lang + path;
      await page.goto(at, { waitUntil: 'domcontentloaded' });
      const wantHere = want.map((w) => lang + w);
      expect(await current(dropdown.locator('a')), `${at}: dropdown`).toEqual(wantHere);
      expect(await current(page.locator('#sheet-more .more__link')), `${at}: sheet`).toEqual(wantHere);
      const ai = page.locator('[aria-controls="menu-nav-ai"]');
      const more = page.locator('[data-sheet-open="sheet-more"]');
      if (lit) {
        await expect(ai, `${at}: AI button`).toHaveClass(/\bactive\b/);
        await expect(more, `${at}: More`).toHaveClass(/\bis-active\b/);
      } else {
        await expect(ai, `${at}: AI button`).not.toHaveClass(/\bactive\b/);
        await expect(more, `${at}: More`).not.toHaveClass(/\bis-active\b/);
      }
    }
  }
});

test('reduced motion: no canvas or script errors', async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = trackErrors(page);
  for (const path of ['/', '/demos', '/connect']) await page.goto(path);
  expect(errors).toEqual([]);
  await context.close();
});

test('agent surfaces are published', async ({ request }) => {
  const card = await (await request.get('/.well-known/mcp/server-card.json')).json();
  // The card's tool list (web/src/lib/site.ts) is written by hand: it must name exactly the tools the API serves,
  // as recorded in the MCP contract the API's McpContractTest keeps current.
  const contract = JSON.parse(readFileSync(new URL('../../api/src/test/resources/mcp-contract.json', import.meta.url), 'utf8'));
  const names = (tools: { name: string }[]) => tools.map((t) => t.name).sort();
  expect(names(card.tools)).toEqual(names(contract.tools));
  expect(await (await request.get('/llms.txt')).text()).toContain('/api/mcp');
  expect(await (await request.get('/about.md')).text()).toMatch(/^---\ntitle:/);
  expect((await request.get('/og/index.png')).headers()['content-type']).toBe('image/png');
});

test('edge routing: clean URLs, Markdown twins, terminal resume and discovery headers', async ({ request }) => {
  const page = await request.get('/about');
  expect(page.headers()['content-type']).toContain('text/html');
  expect(page.headers()['vary']).toBe('Accept, User-Agent');
  expect(page.headers()['link']).toContain('rel="mcp"');

  const md = await request.get('/pt/about', { headers: { accept: 'text/markdown' } });
  expect(md.headers()['content-type']).toBe('text/markdown; charset=utf-8');
  expect(await md.text()).toContain('lang: "pt-BR"');
  expect(await (await request.get('/', { headers: { accept: 'text/markdown' } })).text()).toMatch(/^---\ntitle:/);

  const curl = await request.get('/resume', { headers: { 'user-agent': 'curl/8.7.1', accept: '*/*' } });
  expect(await curl.text()).toContain('\x1b[');
  // Other pages give terminals their Markdown twin, and a missing page is a 404, not the resume.
  const about = await request.get('/about', { headers: { 'user-agent': 'curl/8.7.1', accept: '*/*' } });
  expect(await about.text()).toMatch(/^---\ntitle:/);
  expect((await request.get('/nao-existe', { headers: { 'user-agent': 'curl/8.7.1', accept: '*/*' } })).status()).toBe(404);
  const wget = await request.get('/', { headers: { 'user-agent': 'Wget/1.21', accept: '*/*' } });
  expect(await wget.text()).not.toContain('\x1b[');

  const slash = await request.get('/about/?x=1', { maxRedirects: 0 });
  expect(slash.status()).toBe(301);
  expect(slash.headers()['location']).toBe('/about?x=1');

  const catalog = await request.get('/.well-known/api-catalog');
  expect(catalog.headers()['content-type']).toBe('application/linkset+json');
  expect(catalog.headers()['access-control-allow-origin']).toBe('*');
  expect((await request.get('/no/such/page')).status()).toBe(404);
});

test('agent view shows the page as Markdown', async ({ page }) => {
  await page.goto('/about');
  await page.getByRole('button', { name: 'View as an agent' }).click();
  const panel = page.getByRole('dialog', { name: 'Agent view' });
  await expect(panel.locator('.agent__md h1')).toContainText('About');
  await panel.getByRole('tab', { name: 'Source' }).click();
  await expect(panel.locator('.agent__src')).toContainText('canonical:');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
});

test('resume page, PDFs and terminal resume are published without a phone number', async ({ page, request }) => {
  await page.goto('/resume');
  await expect(page.locator('article.resume h1')).toContainText('Natan Cavalcanti');
  for (const f of ['/cv.pdf', '/cv-pt.pdf']) expect((await request.get(f)).headers()['content-type']).toContain('pdf');
  const ansi = await (await request.get('/resume.ansi.txt')).text();
  expect(ansi).toContain('\x1b[1;92m');
  expect(ansi).not.toMatch(/\+\s?55[\s().-]*\d{2}/);
});

test('404 is a terminal with working links, localised under /pt', async ({ page }) => {
  await page.goto('/nope/here');
  await expect(page.locator('.nf__path')).toHaveText('/nope/here');
  await expect(page.locator('.nf__ls a').first()).toHaveAttribute('href', '/');
  await page.goto('/pt/nada');
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR');
  await expect(page.locator('.nf__ls a').nth(2)).toHaveText('portfólio/');
  await expect(page.locator('.nf__ls a').nth(2)).toHaveAttribute('href', '/pt/portfolio');
  // The whole page is Portuguese (dock too) and the address bar keeps what was typed.
  await expect(page).toHaveURL(/\/pt\/nada$/);
  await expect(page.locator('.nf__path')).toHaveText('/pt/nada');
  await expect(page.locator('[data-dock]')).toContainText(/contato/i);
});

test('icon set is published and linked', async ({ page, request }) => {
  await page.goto('/');
  for (const sel of ['link[rel="icon"][type="image/svg+xml"]', 'link[rel="apple-touch-icon"]', 'link[rel="manifest"]']) await expect(page.locator(sel)).toHaveCount(1);
  const svg = await (await request.get('/favicon.svg')).text();
  expect(svg).toContain('#00ff41');
  expect((await request.get('/favicon.ico')).status()).toBe(200);
  const manifest = await (await request.get('/site.webmanifest')).json();
  expect(manifest.icons.map((i: { src: string }) => i.src)).toContain('/icon-512.png');
});
