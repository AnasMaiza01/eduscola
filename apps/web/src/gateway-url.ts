/**
 * API origin for this build.
 *
 * Order:
 *   1. `window.__EDUSCOLA_CONFIG__.gatewayUrl` from `/eduscola-config.js`
 *      (a local install edits that file; `same-origin` uses the page's origin).
 *   2. `VITE_GATEWAY_URL` baked at build time (the hosted build).
 *   3. `http://localhost:4010` (the dev gateway).
 *
 * An empty runtime value does not override the build. The script in `index.html`
 * runs before the module, so this can be read once at startup.
 */
export function gatewayBase(): string {
  const runtime = typeof window !== 'undefined' ? window.__EDUSCOLA_CONFIG__?.gatewayUrl?.trim() : '';
  if (runtime === 'same-origin' && typeof window !== 'undefined') return window.location.origin;
  if (runtime) return runtime.replace(/\/$/, '');
  const baked = import.meta.env.VITE_GATEWAY_URL?.trim();
  return (baked || 'http://localhost:4010').replace(/\/$/, '');
}
