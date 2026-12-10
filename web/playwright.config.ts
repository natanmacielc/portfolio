import { defineConfig, devices } from '@playwright/test';

// Specs written for every viewport (mobile first). The older specs stay desktop-only, as they were.
const EVERY_VIEWPORT = /(layout|interactions|a11y)\.spec\.ts/;

export default defineConfig({
  testDir: './e2e',
  testIgnore: 'prod/**', // production smoke: playwright.prod.config.ts
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  // CI keeps an HTML report (with traces and screenshots of failures) for the artifact.
  reporter: process.env.CI ? [['dot'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: 'http://localhost:4322', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  // Locally, reuse the installed Google Chrome; CI installs Playwright's Chromium (and WebKit, for iOS Safari).
  projects: [
    { name: 'mobile-chromium', testMatch: EVERY_VIEWPORT, use: { ...devices['Pixel 7'], channel: process.env.CI ? undefined : 'chrome' } },
    { name: 'mobile-webkit', testMatch: /layout\.spec\.ts/, use: { ...devices['iPhone 13'] } },
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'], channel: process.env.CI ? undefined : 'chrome' } },
  ],
  webServer: { command: 'node e2e/serve.mjs', url: 'http://localhost:4322', reuseExistingServer: !process.env.CI },
});
