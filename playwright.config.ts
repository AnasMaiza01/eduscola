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
 * Browser-level UI suite. Run it with `npm run test:e2e` (scripts/e2e.mjs), which provides what this
 * config expects: a throwaway migrated database, the two apps built once, and one isolated stack
 * (backend, ports, seed) per shard. Specs of a shard run one after the other because they share a
 * school; the shards run in parallel because they share nothing.
 *
 *   • backend  gateway + core in one process
 *   • web      the built apps/web, SSO flags on so the login page's SSO buttons exist
 *   • admin    the built apps/admin (backoffice), talking to the TEST gateway only
 *   • graph    a mock Microsoft Graph, so Teams provisioning never calls Azure
 *
 * Credentials come from `.env.test`. The `setup` project seeds the test school through the API
 * (apps/web/tests/utils/seed.ts).
 */
const shard = process.env.E2E_UI_SHARD;
const { E2E_UI_WEB_DIST: web, E2E_UI_ADMIN_DIST: admin } = process.env;
if (!web || !admin) throw new Error('Run the browser suite with `npm run test:e2e` (it builds the apps and creates the database).');

export default defineConfig({
  testDir: './apps/web/tests/e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  outputDir: `test-results/ui/${shard}`,
  // Merged into one HTML report by scripts/e2e.mjs.
  reporter: [['blob', { outputDir: `test-results/ui-blob/${shard}`, fileName: `report-${shard}.zip` }], ['line']],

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
      command: 'node -r ./scripts/lib/register-ts.cjs apps/server/src/dev.ts',
      url: `${GATEWAY_URL}/health`,
      env: backendEnv(),
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      name: 'web',
      command: `node scripts/lib/serve-spa.mjs ${web} ${WEB_PORT} ${GATEWAY_URL}`,
      url: WEB_URL,
      reuseExistingServer: false,
      timeout: 30_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      name: 'admin',
      command: `node scripts/lib/serve-spa.mjs ${admin} ${ADMIN_APP_PORT} ${GATEWAY_URL}`,
      url: ADMIN_APP_URL,
      reuseExistingServer: false,
      timeout: 30_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
  ],
});
