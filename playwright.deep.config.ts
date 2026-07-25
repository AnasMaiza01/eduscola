import { defineConfig, devices } from '@playwright/test';
import {
  ADMIN_APP_PORT,
  ADMIN_APP_URL,
  backendEnv,
  GATEWAY_PORT,
  GATEWAY_URL,
  GRAPH_MOCK_PORT,
  GRAPH_MOCK_URL,
  WEB_PORT,
  WEB_URL,
} from './apps/web/tests/utils/env';

/**
 * Deep-tier UI suite (`npm run test:ui:deep`) — exhaustive coverage with no
 * time budget: per-form validation sweeps, empty-state sweeps, pagination/
 * search/export, a full role×route permission matrix, a wider responsive
 * breakpoint set, soft-assertion performance timing, and a browser-level
 * tenant-isolation check. Everything else (webServer stack, isolation
 * guarantees, `.env.test`, the shared fixtures/seed) is IDENTICAL to
 * `playwright.config.ts` (the smoke tier, `npm run test:ui`) — only `testDir`
 * and the report/output locations differ, so the two suites' artifacts never
 * clobber each other.
 *
 * Not part of the routine verify loop: run this on-demand or nightly, not on
 * every change (see apps/web/tests/README.md).
 */
export default defineConfig({
  testDir: './apps/web/tests/e2e-deep',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  // Sequential: the suite shares one tenant, so parallel writes would race.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['html', { open: 'never', outputFolder: 'playwright-report-deep' }], ['list']],
  outputDir: './test-results-deep',

  use: {
    baseURL: WEB_URL,
    launchOptions: { args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'] },
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },

  projects: [
    { name: 'setup', testDir: './apps/web/tests/setup', testMatch: /.*\.setup\.ts/ },
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
      dependencies: ['setup'],
    },
  ],

  webServer: [
    {
      name: 'graph-mock',
      command: 'node apps/web/tests/mocks/graph-mock.cjs',
      url: `${GRAPH_MOCK_URL}/__health`,
      env: { E2E_UI_GRAPH_MOCK_PORT: String(GRAPH_MOCK_PORT) },
      reuseExistingServer: false,
      timeout: 30_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      name: 'backend',
      command: 'npm run dev:server',
      url: `${GATEWAY_URL}/health`,
      env: backendEnv(),
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      name: 'web',
      command: `npm run dev:web -- --port ${WEB_PORT} --strictPort`,
      url: WEB_URL,
      env: {
        VITE_GATEWAY_URL: GATEWAY_URL,
        VITE_SSO_GOOGLE: 'true',
        VITE_SSO_MICROSOFT: 'true',
      },
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      name: 'admin',
      command: `npm run dev:admin -- --port ${ADMIN_APP_PORT} --strictPort`,
      url: ADMIN_APP_URL,
      env: { VITE_GATEWAY_URL: GATEWAY_URL },
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
  ],
});
