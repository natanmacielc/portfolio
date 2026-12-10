import { readFileSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';
import type { ApiMode } from './e2e/lib/fixtures';

/**
 * Browser smoke test against the live site (npm run smoke:browser): the same layout rules as e2e/layout.spec.ts, on
 * real phones' sizes and a laptop, after every deploy and on the smoke.yml schedule. Read-only: the fixture refuses
 * any /api call other than GET/HEAD. SMOKE_BASE_URL overrides the target (default: the domain in infra/cdk.json).
 */
const domain = JSON.parse(readFileSync(new URL('../infra/cdk.json', import.meta.url), 'utf8')).context.domain as string;
const baseURL = (process.env.SMOKE_BASE_URL ?? `https://${domain}`).replace(/\/$/, '');
const apiMode: ApiMode = 'readonly';

export default defineConfig<{ apiMode: ApiMode }>({
  testDir: './e2e/prod',
  fullyParallel: true,
  retries: 2, // the network, not the site, is the usual flake here
  reporter: process.env.CI ? [['line'], ['html', { open: 'never' }]] : 'line',
  use: { baseURL, apiMode, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'], channel: process.env.CI ? undefined : 'chrome' } },
    { name: 'mobile-webkit', use: { ...devices['iPhone 13'] } },
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 650 }, channel: process.env.CI ? undefined : 'chrome' } },
  ],
});
