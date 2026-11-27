import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HelmetProvider } from 'react-helmet-async';
import * as Sentry from '@sentry/react';
import App, { preloadPublicRoute } from './App';
import { installErrorReporter } from './api';
import { installChunkReload, installStylesheetReload, installHmrCrashRecovery, ErrorFallback } from './chunk-recovery';
import { captureUtm } from './utm';
import { initI18n } from './i18n/runtime';
import { installAnalytics } from './analytics';
import { installPwa } from './pwa/runtime';
import './index.css';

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
// A prerendered public page's own module is awaited too, so React's first commit IS that page
// rather than a spinner over the HTML the visitor is already reading (see sitePage in App.tsx).
// Neither promise rejects; a page that fails to load simply renders through lazy() as before.
const path = window.location.pathname;
Promise.all([initI18n(path.startsWith('/dashboard') ? 'app' : 'site'), preloadPublicRoute(path)]).finally(() => {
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
