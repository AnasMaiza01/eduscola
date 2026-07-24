import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HelmetProvider } from 'react-helmet-async';
import * as Sentry from '@sentry/react';
import App from './App';
import { installErrorReporter } from './api';
import { installChunkReload, ErrorFallback } from './chunk-recovery';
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

// Global client-side error reporting (iteam parity) — errors from logged-in
// sessions are POSTed to /errors and reviewed under Admin → Audit & Errors.
installErrorReporter();

// Auto-recover from "stale bundle after deploy" chunk-load failures (reload once
// to pick up the new chunks) instead of surfacing a scary error on navigation.
installChunkReload();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Sentry.ErrorBoundary fallback={({ error }) => <ErrorFallback error={error} />}>
      <HelmetProvider>
        <App />
      </HelmetProvider>
    </Sentry.ErrorBoundary>
  </StrictMode>,
);
