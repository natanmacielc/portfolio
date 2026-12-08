import { test, expect } from '@playwright/test';

// Ask Natan is off unless the site was built with PUBLIC_ASK_ENABLED=true (phase 1 ships without it).
const enabled = process.env.PUBLIC_ASK_ENABLED === 'true';

test('Ask Natan is absent from the default build', async ({ page }) => {
  test.skip(enabled, 'built with Ask Natan on');
  await page.goto('/');
  await expect(page.locator('.ask-fab')).toHaveCount(0);
  await expect(page.locator('[data-ask-open]')).toHaveCount(0);
});

test('Ask Natan streams an answer with citations (mocked API)', async ({ page }) => {
  test.skip(!enabled, 'built without Ask Natan');
  await page.route('**/api/ask', (route) =>
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      body:
        'event:token\ndata:{"t":"Natan scales Itaú\'s automatic debit platform "}\n\n' +
        'event:token\ndata:{"t":"to 200M+ monthly debits on AWS [1]."}\n\n' +
        'event:done\ndata:{"citations":[{"title":"Automatic debit platform migration","url":"/work/itau-auto-debit"}],"latencyMs":1180,"costUsd":0.0004,"model":"claude-haiku-5-5"}\n\n',
    }),
  );
  await page.goto('/');
  await page.locator('[data-ask-open]').click();
  const dialog = page.getByRole('dialog', { name: 'Ask Natan' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /What does Natan do at Itaú/ }).click();
  await expect(dialog).toContainText('200M+ monthly debits');
  await expect(dialog.locator('.ask__cites a')).toHaveAttribute('href', '/work/itau-auto-debit');
  await expect(dialog).toContainText('1.2 s · $0.0004 · claude-haiku-5-5');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});
