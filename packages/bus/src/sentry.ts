/**
 * Sentry error/performance monitoring for the backend — shared by the gateway
 * and core. OPT-IN and fail-open: with no SENTRY_DSN the SDK is never even
 * loaded and every helper is a no-op, so nothing changes. `tracesSampleRate`
 * defaults to 0.1 (10%). Secrets (the DSN) live in .env, never in code.
 */
type SentryNode = typeof import('@sentry/node');

let sentry: SentryNode | null = null;
let enabled = false;

export function initSentry(service = process.env.SERVICE_NAME ?? 'eduscola'): void {
  if (sentry) return;
  const dsn = (process.env.SENTRY_DSN ?? '').trim();
  if (!dsn) {
    enabled = false;
    return;
  }
  // Loaded lazily so the (heavy) SDK is absent from the hot path when disabled.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const Sentry = require('@sentry/node') as SentryNode;
  Sentry.init({
    dsn,
    environment: process.env.SENTRY_ENVIRONMENT ?? process.env.NODE_ENV ?? 'development',
    release: process.env.SENTRY_RELEASE || undefined,
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? 0.1),
    initialScope: { tags: { service } },
  });
  sentry = Sentry;
  enabled = true;
}

export function sentryEnabled(): boolean {
  return enabled;
}

/** Report an exception (no-op unless Sentry is configured). */
export function captureError(err: unknown, context?: Record<string, unknown>): void {
  if (!sentry) return;
  sentry.captureException(err, context ? { extra: context } : undefined);
}
