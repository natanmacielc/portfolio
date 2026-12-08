import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  use: { baseURL: 'http://localhost:4322', trace: 'retain-on-failure' },
  // Locally, reuse the installed Google Chrome; CI installs Playwright's Chromium.
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], channel: process.env.CI ? undefined : 'chrome' } }],
  webServer: { command: 'node e2e/serve.mjs', url: 'http://localhost:4322', reuseExistingServer: !process.env.CI },
});
