import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev server for the Super Admin backoffice. Its OWN port (5190) so it never
// collides with the tenant app (5180) — this is a separately-deployed origin
// (admin.eduscola.com in production).
// ADMIN_BASE sets the URL prefix the bundle is served under; '/' is correct for
// the loopback-only vhost (127.0.0.1:8081), which serves the backoffice at its
// root and proxies /api to the live gateway on 4020. The backoffice is
// deliberately NOT reachable from the internet — see
// /etc/nginx/sites-available/eduscola-backoffice-local and deploy.sh.
export default defineConfig({
  base: process.env.ADMIN_BASE ?? '/',
  plugins: [react()],
  // Dev server binds LOOPBACK only and proxies /api to the LIVE gateway (4020 →
  // eduscola2_prod), so even `npm run dev:admin` can never reach the dev stack
  // or be exposed on the network. Reach it over an SSH tunnel like the built
  // bundle: ssh -L 5190:127.0.0.1:5190
  server: {
    host: '127.0.0.1',
    port: 5190,
    strictPort: true,
    proxy: { '/api': { target: 'http://127.0.0.1:4020', changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, '') } },
  },
});
