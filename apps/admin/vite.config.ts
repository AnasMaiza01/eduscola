import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev server for the Super Admin backoffice. Its OWN port (5190) so it never
// collides with the tenant app (5180) — this is a separately-deployed origin
// (admin.eduscola.com in production).
export default defineConfig({
  plugins: [react()],
  server: { host: true, port: 5190, strictPort: true },
});
