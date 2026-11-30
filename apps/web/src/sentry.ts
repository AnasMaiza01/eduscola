import * as Sentry from '@sentry/react';

/**
 * Sentry, loaded on demand. main.tsx imports this module ONLY when
 * VITE_SENTRY_DSN is set, so a build without a DSN (the default) no longer ships
 * the SDK in the entry bundle that every visitor of the public site parses.
 * Captures React errors (AppErrorBoundary) plus Web Vitals (LCP/FID/CLS) and
 * page/navigation performance via browser tracing.
 */
export function initSentry(dsn: string): void {
  Sentry.init({
    dsn,
    environment: import.meta.env.VITE_SENTRY_ENVIRONMENT ?? import.meta.env.MODE,
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: 0.1,
  });
}

export function captureException(error: unknown, componentStack?: string): void {
  Sentry.captureException(error, componentStack ? { contexts: { react: { componentStack } } } : undefined);
}
