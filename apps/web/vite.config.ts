import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev server for the shell. `host: true` makes it reachable from outside the box.
export default defineConfig({
  // Port 5180 is ours (5173 is taken by the old eduscola app on this box).
  // strictPort: fail loudly instead of silently drifting to another port.
  plugins: [react()],
  server: { host: true, port: 5180, strictPort: true },
});
