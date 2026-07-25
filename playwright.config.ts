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
 * Browser-level UI suite (`npm run test:ui`).
 *
 * Runs the WHOLE stack itself, isolated from the demo deployment:
 *   • backend  — `npm run dev:server` (gateway + core in one process) on port
 *                4310, against its own database `eduscola2_e2e_ui`. The PM2 demo
 *                stack on 4010/5180 and the `eduscola2` database are untouched.
 *   • frontend — vite on port 5280, built against the test gateway, with the SSO
 *                flags on so the login page's SSO buttons exist.
 *   • graph    — a mock Microsoft Graph, so Teams provisioning never calls Azure.
 *
 * Ports/DB/credentials all come from `.env.test`. The `setup` project wipes and
 * re-seeds the dedicated test tenant before every run, which is what makes the
 * suite idempotent — see apps/web/tests/utils/seed.ts.
 */
export default defineConfig({
  testDir: './apps/web/tests/e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  // Sequential: the suite shares one tenant, so parallel writes would race.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['html', { open: 'never' }], ['list']],

  use: {
    baseURL: WEB_URL,
    // Cut the browser off from the internet: every host except the local test
    // stack fails to resolve. The suite must behave identically when external
    // services are down, so it can never silently start depending on a CDN,
    // Google Fonts, the real Microsoft Graph or a live LLM. Enforced by the
    // browser (not per-request interception) so it costs nothing.
    launchOptions: { args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'] },
    // Desktop-first: the shell only shows the global search at ≥1280px, and the
    // responsive spec resizes per-test anyway.
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },

  projects: [
    // Runs after the webServers are up and before every other project.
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
      // .cjs: apps/web is an ESM package ("type": "module").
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
      // First boot compiles the whole TS backend and migrates a fresh database.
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
      // Super Admin backoffice (apps/admin) — a SEPARATE SPA. Its vite config
      // hardcodes a proxy to the PROD gateway (127.0.0.1:4020) as a safety net
      // for real dev use, but setting VITE_GATEWAY_URL here makes the app fetch
      // that ABSOLUTE test-gateway URL directly, bypassing the proxy entirely —
      // so this can never reach prod, same guarantee the `web` entry above has.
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
