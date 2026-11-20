import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { sentryVitePlugin } from '@sentry/vite-plugin';

// Source maps are uploaded to Sentry only when SENTRY_AUTH_TOKEN is present at
// build time (CI/production). Locally it's a plain react build — no token, no
// upload, no sourcemap emission.
const sentryUpload = Boolean(process.env.SENTRY_AUTH_TOKEN);

/**
 * Emit /sw.js from sw.template.js with a build id stamped in.
 *
 * A browser decides "there is a new version" by comparing the worker file byte
 * for byte, and the template itself rarely changes — so without a stamp a deploy
 * would ship new bundles behind a worker that never updates (and never clears
 * the previous build's cache). Build-only: the dev server serves no worker, and
 * the app only registers one in production (src/pwa/register.ts).
 */
function serviceWorker(): Plugin {
  return {
    name: 'eduscola-service-worker',
    apply: 'build',
    generateBundle() {
      const template = readFileSync(resolve(__dirname, 'sw.template.js'), 'utf8');
      const buildId = createHash('sha256').update(template).update(String(Date.now())).digest('hex').slice(0, 12);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: template.split('__BUILD_ID__').join(buildId) });
    },
  };
}

// Dev server for the shell. Bound to loopback; reach it through an SSH tunnel (see Stage B report).
export default defineConfig({
  // Port 5180 is ours (5173 is taken by the old eduscola app on this box).
  // strictPort: fail loudly instead of silently drifting to another port.
  plugins: [
    react(),
    serviceWorker(),
    ...(sentryUpload
      ? [
          sentryVitePlugin({
            org: process.env.SENTRY_ORG,
            project: process.env.SENTRY_PROJECT,
            authToken: process.env.SENTRY_AUTH_TOKEN,
          }),
        ]
      : []),
  ],
  build: { sourcemap: sentryUpload },
  server: {
    host: '127.0.0.1', // loopback only; reach it through an SSH tunnel (ssh -L 5180:127.0.0.1:5180)
    port: 5180,
    strictPort: true,
    // The Dev Editor (automation/src/dev-editor.js) listens on loopback only;
    // this proxy is the SOLE way in, so no port is exposed and the browser
    // talks same-origin (which is also what lets its SSE stream through).
    proxy: {
      // Mirrors production nginx, where every vhost proxies /api/ to the gateway
      // with the ORIGINAL Host. The app itself calls the gateway by absolute URL
      // (VITE_GATEWAY_URL); this exists for the same-origin, Host-resolved links in
      // index.html — the per-school web app manifest and its icons.
      '^/api/': {
        target: 'http://127.0.0.1:4010',
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
      '/__dev-editor': {
        target: 'http://127.0.0.1:4090',
        rewrite: (path) => path.replace(/^\/__dev-editor/, ''),
      },
    },
  },
});
