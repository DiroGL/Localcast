import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  workers: 1,
  fullyParallel: false,
  timeout: 120000,
  expect: { timeout: 15000 },
  reporter: 'list',
  outputDir: './artifacts/browser-results',
  use: {
    channel: process.env.LOCALCAST_BROWSER || 'chrome',
    headless: true,
    launchOptions: { args: ['--mute-audio'] },
    baseURL: 'http://127.0.0.1:3110',
    viewport: { width: 1440, height: 1000 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node --disable-warning=ExperimentalWarning dist/apps/server/src/index.js',
    url: 'http://127.0.0.1:3110/api/health',
    timeout: 30000,
    reuseExistingServer: false,
    env: {
      LOCALCAST_TEST: '1',
      LOCALCAST_ADMIN_PORT: '3110',
      LOCALCAST_VIEWER_PORT: '3111',
      LOCALCAST_TEST_INTERFACES: '127.0.0.1,127.0.0.2',
    },
  },
});
