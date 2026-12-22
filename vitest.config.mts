import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const ts = createRequire(import.meta.url)('typescript') as typeof import('typescript');
const root = import.meta.dirname;

/** The backend's `@eduscola/*` aliases, read from tsconfig.base.json so there is one list. */
const { config } = ts.readConfigFile(resolve(root, 'tsconfig.base.json'), ts.sys.readFile);
const alias = Object.entries(config.compilerOptions.paths as Record<string, string[]>).map(([key, [target]]) => ({
  find: new RegExp(`^${key.replace('*', '(.+)')}$`),
  replacement: resolve(root, target.replace('*', '$1')),
}));

/**
 * The fast tests: no browser, no server, no database.
 *   unit       business rules (node)
 *   component  React components in happy-dom, HTTP mocked by MSW at the network edge
 * Anything that needs real SQL is in apps/server/src/*.e2e.ts (`npm run test:integration`).
 */
export default defineConfig({
  test: {
    coverage: { provider: 'v8', reporter: ['text-summary', 'json-summary'], reportsDirectory: 'test-results/coverage' },
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'unit',
          environment: 'node',
          include: ['packages/**/*.test.ts', 'apps/{core,gateway}/**/*.test.ts', 'plugins/**/*.test.ts'],
          exclude: ['**/node_modules/**', '**/dist/**'],
          testTimeout: 60_000, // node:test had no limit; one test writes a 4 GB+ archive index
        },
      },
      {
        resolve: { alias },
        plugins: [react()],
        define: { __APP_VERSION__: '"test"', __APP_COMMIT__: '""', __BUILD_YEAR__: '2026' },
        test: {
          name: 'component',
          environment: 'happy-dom',
          environmentOptions: { happyDOM: { url: 'http://localhost:5280/' } },
          include: ['apps/web/tests/component/**/*.test.tsx'],
          setupFiles: ['apps/web/tests/component/setup.ts'],
          env: { DEV: '', VITE_GATEWAY_URL: 'http://gateway.test', VITE_SSO_GOOGLE: 'true', VITE_SSO_MICROSOFT: 'true', DEBUG_PRINT_LIMIT: '0' },

          testTimeout: 30_000, // covers the first import of the app on a busy machine
        },
      },
    ],
  },
});
