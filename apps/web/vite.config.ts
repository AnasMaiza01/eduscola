import { execSync } from 'child_process';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { sentryVitePlugin } from '@sentry/vite-plugin';

// Source maps are uploaded to Sentry only when SENTRY_AUTH_TOKEN is present at
// build time (CI/production). Locally it's a plain react build — no token, no
// upload, no sourcemap emission.
const sentryUpload = Boolean(process.env.SENTRY_AUTH_TOKEN);

/**
 * The version shown at the bottom of the sidebar: the build's date and time
 * (`2026.11.23.1612`) plus the commit it was built from. Stamped by the build, so
 * every `./deploy.sh` yields a new one with no file to bump by hand; the dev
 * server just says `dev`.
 */
function appVersion(command: string): { version: string; commit: string } {
  let commit = '';
  try {
    commit = execSync('git rev-parse --short HEAD', { cwd: __dirname, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    // No git (a tarball build): the version alone is shown.
  }
  if (command !== 'build') return { version: 'dev', commit };
  const d = new Date();
  const p2 = (n: number) => String(n).padStart(2, '0');
  return { version: `${d.getFullYear()}.${p2(d.getMonth() + 1)}.${p2(d.getDate())}.${p2(d.getHours())}${p2(d.getMinutes())}`, commit };
}

// Dev server for the shell. Bound to loopback; reach it through an SSH tunnel (see Stage B report).
export default defineConfig(({ command }) => ({
  define: {
    __APP_VERSION__: JSON.stringify(appVersion(command).version),
    __APP_COMMIT__: JSON.stringify(appVersion(command).commit),
    __BUILD_YEAR__: JSON.stringify(new Date().getFullYear()),
  },
  // Port 5180 is ours (5173 is taken by the old eduscola app on this box).
  // strictPort: fail loudly instead of silently drifting to another port.
  plugins: [
    react(),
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
      '/__dev-editor': {
        target: 'http://127.0.0.1:4090',
        rewrite: (path) => path.replace(/^\/__dev-editor/, ''),
      },
    },
  },
}));
