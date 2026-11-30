import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { HelmetProvider } from 'react-helmet-async';
import App, { isHydratableRoute, preloadPublicRoute } from './App';
import { getTenantCode, installErrorReporter } from './api';
import { installChunkReload, installStylesheetReload, installHmrCrashRecovery, AppErrorBoundary } from './chunk-recovery';
import { captureUtm } from './utm';
import { getLanguage, initI18n } from './i18n/runtime';
import { installAnalytics } from './analytics';
import { installPwa } from './pwa/runtime';
import './index.css';

// Sentry — OPT-IN, no-op without VITE_SENTRY_DSN, and then not even downloaded:
// the SDK lives in its own chunk (./sentry.ts), fetched only when a DSN is set.
const sentryDsn = import.meta.env.VITE_SENTRY_DSN;
const sentry = sentryDsn
  ? import('./sentry').then((m) => {
      m.initSentry(sentryDsn);
      return m;
    })
  : null;
const reportToSentry = sentry
  ? (error: unknown, componentStack?: string) => void sentry.then((m) => m.captureException(error, componentStack))
  : undefined;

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
const container = document.getElementById('root')!;
// What scripts/prerender.mjs captured into this document, if anything. Read before
// the app renders anything.
const prerendered = { route: container.dataset.prerendered, lang: container.dataset.prerenderedLang };

/**
 * Hydrate (adopt the prerendered DOM) instead of rebuilding it, when the first
 * client render is the captured one: the same route (nginx falls back to the home
 * page's file for unknown paths), the same language (an English visitor gets the
 * French capture), and the apex (a school's host serves the same file for "/" but
 * renders its sign-in). Rebuilding cost one ~0.9 s task plus a ~0.3 s re-layout
 * of the whole page on a mid-range phone. Should a page still differ, React 18
 * discards the markup and client-renders: the old behaviour, never a broken page.
 */
function canHydrate(): boolean {
  const here = path.length > 1 ? path.replace(/\/+$/, '') : path;
  return (
    container.firstElementChild !== null &&
    prerendered.route === here &&
    isHydratableRoute(here) &&
    prerendered.lang === getLanguage() &&
    !getTenantCode()
  );
}

Promise.all([initI18n(path.startsWith('/dashboard') ? 'app' : 'site'), preloadPublicRoute(path)]).finally(() => {
  const app = (
    <StrictMode>
      <AppErrorBoundary onError={reportToSentry}>
        <HelmetProvider>
          <App />
        </HelmetProvider>
      </AppErrorBoundary>
    </StrictMode>
  );
  if (canHydrate()) hydrateRoot(container, app);
  else createRoot(container).render(app);
});
