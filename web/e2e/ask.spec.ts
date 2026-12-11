import { test, expect } from '@playwright/test';

// Ask Natan is off unless the site was built with PUBLIC_ASK_ENABLED=true (phase 1 ships without it).
const enabled = process.env.PUBLIC_ASK_ENABLED === 'true';

test('Ask Natan is absent from the default build', async ({ page }) => {
  test.skip(enabled, 'built with Ask Natan on');
  await page.goto('/');
  await expect(page.locator('.ask-fab')).toHaveCount(0);
  await expect(page.locator('[data-ask-open]')).toHaveCount(0);
});

const sse = (events: [string, unknown][]) => events.map(([e, d]) => `event:${e}\ndata:${JSON.stringify(d)}\n\n`).join('');

test('Ask Natan streams an answer with linked citation markers (mocked API)', async ({ page }) => {
  test.skip(!enabled, 'built without Ask Natan');
  const quote = 'Automatic debit platform: 200M+ debits a month';
  await page.route('**/api/ask', (route) =>
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      body: sse([
        ['token', { t: "Natan scales Itaú's automatic debit platform " }],
        ['token', { t: 'to 200M+ monthly debits on AWS' }],
        ['token', { t: '[1]' }],
        ['token', { t: '.' }],
        ['done', { citations: [{ title: 'Automatic debit platform migration', url: '/work/itau-auto-debit', quote }],
          latencyMs: 1180, costUsd: 0.0004, model: 'claude-haiku-5-5', sig: 'x', grounded: true }],
      ]),
    }),
  );
  await page.goto('/');
  await page.locator('[data-ask-open]').click();
  const dialog = page.getByRole('dialog', { name: 'Ask Natan' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /What does Natan do at Itaú/ }).click();
  await expect(dialog).toContainText('200M+ monthly debits on AWS1.');
  const mark = dialog.locator('.ask__mark a');
  await expect(mark).toHaveAttribute('href', '/work/itau-auto-debit');
  await expect(mark).toHaveAttribute('title', quote);
  await expect(dialog.locator('.ask__cites a')).toHaveAttribute('href', '/work/itau-auto-debit');
  await expect(dialog.locator('.ask__unverified')).toHaveCount(0);
  await expect(dialog).toContainText('1.2 s · $0.0004 · claude-haiku-5-5');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('Ask Natan labels an answer that failed the grounding check (mocked API)', async ({ page }) => {
  test.skip(!enabled, 'built without Ask Natan');
  await page.route('**/api/ask', (route) =>
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      body: sse([
        ['token', { t: 'He speaks fluent Japanese.' }],
        ['done', { citations: [], latencyMs: 900, costUsd: 0.0003, model: 'claude-haiku-5-5', sig: 'x', grounded: false }],
      ]),
    }),
  );
  await page.goto('/');
  await page.locator('[data-ask-open]').click();
  const dialog = page.getByRole('dialog', { name: 'Ask Natan' });
  await dialog.getByRole('textbox').fill('Does he speak Japanese?');
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog.locator('.ask__unverified')).toContainText('not verified');
});

test('Ask Natan says when the API is busy (mocked API)', async ({ page }) => {
  test.skip(!enabled, 'built without Ask Natan');
  await page.route('**/api/ask', (route) =>
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      body: sse([['error', { code: 'busy', detail: 'busy' }]]),
    }),
  );
  await page.goto('/');
  await page.locator('[data-ask-open]').click();
  const dialog = page.getByRole('dialog', { name: 'Ask Natan' });
  await dialog.getByRole('textbox').fill('Is he open to new roles?');
  await dialog.getByRole('button', { name: 'Send' }).click();
  await expect(dialog).toContainText('Try again in a minute');
});
