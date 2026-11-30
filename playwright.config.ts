import { defineConfig, devices } from '@playwright/test';
import { E2E } from './tests/e2e/support/env';

/**
 * Phase 6A browser E2E + accessibility. Runs the production build on localhost against an isolated store
 * (a throwaway local PostgreSQL when E2E_DATABASE_URL is set — CI — otherwise a fresh JSON data directory).
 * Never point it at Production or the Preview database.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1, // one shared server + a store reset before every test → deterministic order-independent tests
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  outputDir: 'test-results/e2e',
  use: {
    baseURL: E2E.baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    locale: 'ar-EG',
    timezoneId: 'Africa/Cairo',
    // Locally you can reuse an installed browser, e.g. E2E_BROWSER_CHANNEL=msedge; CI uses Playwright's Chromium.
    ...(process.env.E2E_BROWSER_CHANNEL ? { channel: process.env.E2E_BROWSER_CHANNEL } : {}),
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  // Two servers on the same isolated store: the primary one mirrors today's Production (no CRON_SECRET), the second
  // has a synthetic CRON_SECRET so the scheduled-retention path and its dashboard states can be exercised.
  webServer: [
    { port: E2E.port, cronSecret: '', wipe: '1' },
    { port: E2E.cronPort, cronSecret: E2E.cronSecret, wipe: '0' },
  ].map(({ port, cronSecret, wipe }) => ({
    command: 'node tests/e2e/support/server.mjs',
    url: `http://127.0.0.1:${port}/api/auth`,
    reuseExistingServer: false,
    timeout: 180_000,
    stdout: 'pipe' as const,
    stderr: 'pipe' as const,
    env: {
      PORT: String(port),
      NODE_ENV: 'production',
      AUTH_SECRET: E2E.authSecret,
      ADMIN_PASSWORD: E2E.ownerPassword,
      DATABASE_URL: E2E.databaseUrl,
      POSTGRES_URL: '',
      DC_DATA_DIR: E2E.dataDir,
      DC_E2E_WIPE: wipe,
      VERCEL_ENV: '',
      CRON_SECRET: cronSecret,
      NEXT_TELEMETRY_DISABLED: '1',
    },
  })),
});
