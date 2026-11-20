import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HelmetProvider } from 'react-helmet-async';
import * as Sentry from '@sentry/react';
import App from './App';
import { installErrorReporter } from './api';
import { installChunkReload, installStylesheetReload, installHmrCrashRecovery, ErrorFallback } from './chunk-recovery';
import { captureUtm } from './utm';
import { initI18n } from './i18n/runtime';
import { installAnalytics } from './analytics';
import { installPwa } from './pwa/runtime';
import './index.css';

/**
 * Promote the preloaded Inter stylesheet to an applied one.
 *
 * index.html ships the webfont as `<link rel="preload" as="style" data-font-css>`
 * so it never blocks first paint. Flipping it to `rel="stylesheet"` used to be an
 * inline `onload=""` attribute in the HTML, but the production Content-Security-
 * Policy blocks inline event handlers — a script-src hash does not cover them —
 * so the font silently stopped applying. Doing it from the bundle (same-origin,
 * already allowed by script-src 'self') keeps the non-blocking behaviour without
 * punching a hole in the policy. Non-JS clients get the <noscript> stylesheet.
 */
const fontCss = document.querySelector<HTMLLinkElement>('link[data-font-css]');
if (fontCss) fontCss.rel = 'stylesheet';

// Sentry — OPT-IN, no-op without VITE_SENTRY_DSN. Captures React errors plus Web
// Vitals (LCP/FID/CLS) and page/navigation performance via browser tracing.
const sentryDsn = import.meta.env.VITE_SENTRY_DSN;
if (sentryDsn) {
  Sentry.init({
    dsn: sentryDsn,
    environment: import.meta.env.VITE_SENTRY_ENVIRONMENT ?? import.meta.env.MODE,
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: 0.1,
  });
}

// Installable app: capture the browser's install offer (it fires once, early)
// and register the service worker (production builds only).
installPwa();

// Snapshot the landing URL's utm_* parameters BEFORE the router runs and rewrites
// the location. Read at submit time instead, every lead from a visitor who
// browsed a page before writing to us would be attributed to "direct".
captureUtm();

// §16 analytics: delegated CTA/download/video listeners and the flush-on-exit
// hooks. Installs unconditionally but records NOTHING until the visitor has
// accepted the cookie banner — the gate is in analyticsAllowed().
installAnalytics();

// Global client-side error reporting (iteam parity) — errors from logged-in
// sessions are POSTed to /errors and reviewed under Admin → Audit & Errors.
installErrorReporter();

// Auto-recover from "stale bundle after deploy" chunk-load failures (reload once
// to pick up the new chunks) instead of surfacing a scary error on navigation.
installChunkReload();
// Same recovery for the app's own stylesheet 404ing on initial load (a plain
// <link>, not a dynamic import — see chunk-recovery.tsx for why it needs a
// separate listener).
installStylesheetReload();
// DEV ONLY (compiled out of the production bundle): recover from crashes caused
// by a hot module swap landing mid-render, instead of dead-ending the whole app
// on the error page while a file is being edited.
installHmrCrashRecovery();

// The interface language's catalogues load BEFORE the first render, so the first paint is already
// in the right language (never the English source, then a flip). initI18n never rejects: a failed
// load starts the app in English and the language switcher reports it.
initI18n(window.location.pathname.startsWith('/dashboard') ? 'app' : 'site').finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Sentry.ErrorBoundary fallback={({ error }) => <ErrorFallback error={error} />}>
        <HelmetProvider>
          <App />
        </HelmetProvider>
      </Sentry.ErrorBoundary>
    </StrictMode>,
  );
});
