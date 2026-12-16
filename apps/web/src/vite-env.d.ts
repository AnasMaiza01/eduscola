/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_GATEWAY_URL?: string;
  readonly VITE_SENTRY_DSN?: string;
  readonly VITE_SENTRY_ENVIRONMENT?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** Set by `/eduscola-config.js` before the app module loads. Empty gatewayUrl keeps the build-time URL. */
interface EduscolaRuntimeConfig {
  gatewayUrl?: string;
}
interface Window {
  __EDUSCOLA_CONFIG__?: EduscolaRuntimeConfig;
}

/** Stamped by the build (vite.config.ts `appVersion`): `2026.11.23.1612`, or `dev` on the dev server. */
declare const __APP_VERSION__: string;
/** Short commit the bundle was built from; empty when git is unavailable. */
declare const __APP_COMMIT__: string;
/** The year the bundle was built (vite.config.ts): fixed for the build, so the prerendered HTML and the client agree. */
declare const __BUILD_YEAR__: number;
