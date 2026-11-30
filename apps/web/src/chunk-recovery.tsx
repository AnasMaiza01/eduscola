import { Component, type ErrorInfo, type ReactNode, useEffect, useRef, useState } from 'react';
import { reportClientError } from './api';
// The runtime's translate, not the hook: this renders when the app itself has crashed.
import { translate } from './i18n/runtime';

/**
 * Recovery from "stale bundle after deploy" errors.
 *
 * The SPA is code-split into content-hashed chunks loaded on demand (React.lazy).
 * When a new version is deployed, `rsync --delete` removes the PREVIOUS deploy's
 * chunk files — but a tab still running the old index.html asks for those old
 * hashes the next time it lazy-loads a route (e.g. on a redirect/navigation), so
 * the dynamic import 404s and React surfaces an error ("Something went wrong").
 * It is entirely transient: fetching the current index.html — a reload — fixes
 * it, which is exactly why "just refresh" works.
 *
 * Rather than dead-end the user on an error screen, detect this class of error
 * and reload ONCE to pick up the new chunks. Everything is guarded so a genuine,
 * persistent error can never cause a reload loop.
 */

const RELOAD_KEY = 'eduscola:chunk-reload';
const RELOAD_WINDOW_MS = 10_000;

/** True for the "stale/failed dynamic import (or CSS) chunk" class of errors. */
export function isStaleChunkError(err: unknown): boolean {
  const e = err as { name?: unknown; message?: unknown } | null;
  const name = typeof e?.name === 'string' ? e.name : '';
  const message = typeof e?.message === 'string' ? e.message : String(err ?? '');
  return (
    name === 'ChunkLoadError' ||
    /dynamically imported module|importing a module script failed|loading chunk \d|loading css chunk|failed to fetch dynamically imported/i.test(
      message,
    )
  );
}

/**
 * Reload once to pick up the new deploy's chunks. Guarded by a per-TAB timestamp:
 * if we reloaded within the last few seconds the reload clearly did NOT fix it
 * (so it isn't the stale-chunk case, or the new bundle is itself broken) — do NOT
 * loop; return false and let the caller show a real error. Returns true if it
 * triggered a reload.
 */
export function reloadForStaleChunk(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) || '0');
    if (Date.now() - last < RELOAD_WINDOW_MS) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    /* sessionStorage blocked — best effort, fall through to the reload */
  }
  window.location.reload();
  return true;
}

/**
 * Vite fires `vite:preloadError` on window when a dynamic-import chunk fails to
 * load — the fast, direct signal for the stale-bundle case (it fires before the
 * error even reaches React). Recover by reloading once; if the guard blocks it,
 * the error still falls through to the ErrorBoundary below, which handles it too.
 */
export function installChunkReload(): void {
  window.addEventListener('vite:preloadError', () => {
    reloadForStaleChunk();
  });
}

/**
 * Same recovery, for the ONE stale-deploy failure `installChunkReload` cannot
 * see: the app's OWN bundled stylesheet is a plain `<link rel="stylesheet">`
 * baked into index.html at build time (not a dynamic import), so it never
 * fires `vite:preloadError` and a 404 on it throws no catchable JS exception —
 * ErrorBoundary never sees it either. A request landing during the deploy
 * script's publish step (non-atomic: new files are written and old ones
 * removed, not swapped in one move) can get an index.html whose CSS href was
 * just deleted, or not yet written — the page then renders with ZERO styling,
 * every element bare HTML (feedback #413, iteam_university's "structure
 * académique" page: reported as "should have a better UI/UX", but the actual
 * defect was the stylesheet 404ing, not the markup — reproduced by fetching
 * the CSS at that timestamp and finding it briefly absent around a deploy).
 *
 * A `link`'s `error` event does not bubble, so this listens on the CAPTURE
 * phase at `window` — the standard technique for observing resource-load
 * failures. Scoped to our own hashed build assets (`/assets/…`) so an
 * unrelated stylesheet failure (e.g. the Google Fonts link in index.html,
 * loaded from a different origin) never triggers a reload for something a
 * reload cannot fix.
 */
export function installStylesheetReload(): void {
  window.addEventListener(
    'error',
    (e) => {
      const target = e.target;
      if (
        target instanceof HTMLLinkElement &&
        target.rel === 'stylesheet' &&
        /\/assets\//.test(target.getAttribute('href') ?? '')
      ) {
        reloadForStaleChunk();
      }
    },
    true,
  );
}

/**
 * Recovery from "the dev server just hot-swapped a module under us" crashes.
 *
 * The Vite dev app is browsed while files are being edited. React Fast Refresh
 * gives up on any module that exports something other than a component (our
 * providers all export a hook beside their Provider — `useBranding`,
 * `useAcademicYear`, …), logs `hmr invalidate … export is incompatible`, and
 * re-executes the whole importer chain instead. A component that reads a
 * binding from a module caught mid-swap then throws a bare
 * `ReferenceError: X is not defined` (the error log is full of them:
 * PageSkeleton, NotificationsMenu, STATUS_META …) — which the root
 * ErrorBoundary turns into a dead-end "Something went wrong" page for an app
 * that is, in fact, perfectly fine one reload later.
 *
 * So: remember when an HMR update was last applied, and treat a crash landing
 * within a few seconds of one as transient — reload once, exactly like the
 * stale-chunk case. A crash with no recent HMR update is a REAL bug and is
 * still shown (and now reported), because auto-reloading those would hide
 * them. `import.meta.hot` is statically false in a production build, so none
 * of this ships to users.
 */
const HMR_CRASH_WINDOW_MS = 8_000;
let lastHmrUpdate = 0;

export function installHmrCrashRecovery(): void {
  if (!import.meta.hot) return;
  const mark = () => { lastHmrUpdate = Date.now(); };
  import.meta.hot.on('vite:beforeUpdate', mark);
  import.meta.hot.on('vite:afterUpdate', mark);
  import.meta.hot.on('vite:invalidate', mark);
}

/** True when a hot update was applied to this tab just before the crash. */
export function isHmrCrash(): boolean {
  return lastHmrUpdate > 0 && Date.now() - lastHmrUpdate < HMR_CRASH_WINDOW_MS;
}

/**
 * The app's root error boundary (it replaced Sentry's, so the SDK is not in the
 * entry bundle). Shows ErrorFallback, which reports to Admin → Audit & Errors;
 * `onError` additionally forwards to Sentry when main.tsx configured it.
 */
export class AppErrorBoundary extends Component<
  { children: ReactNode; onError?: (error: unknown, componentStack?: string) => void },
  { error: unknown; failed: boolean }
> {
  state = { error: null as unknown, failed: false };

  static getDerivedStateFromError(error: unknown) {
    return { error, failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    this.props.onError?.(error, info.componentStack ?? undefined);
  }

  render() {
    return this.state.failed ? <ErrorFallback error={this.state.error} /> : this.props.children;
  }
}

/**
 * ErrorBoundary fallback. A stale-chunk error is benign and transient → reload
 * silently (showing a neutral "updating" note, never the scary message). Any
 * OTHER error, or a stale-chunk error that a reload already failed to fix, shows
 * the real message with a manual Reload.
 */
export function ErrorFallback({ error }: { error: unknown }) {
  const transient = isStaleChunkError(error) || isHmrCrash();
  const [recovering, setRecovering] = useState(transient);
  const reported = useRef(false);

  useEffect(() => {
    // If the reload is blocked by the loop-guard, stop pretending to recover and
    // surface the real error instead.
    if (transient && !reloadForStaleChunk()) setRecovering(false);
  }, [transient]);

  useEffect(() => {
    /*
     * Report the crash. An error caught by a boundary does NOT reach
     * window.onerror in a production React build, so installErrorReporter()
     * never saw any of these — the whole class of "the app showed the error
     * page" was invisible in Admin → Audit & Errors, which is why there was
     * nothing to diagnose from. Skipped while recovering: a transient
     * stale-chunk/HMR reload is not an incident worth a row.
     */
    if (recovering || reported.current) return;
    reported.current = true;
    const e = error as { message?: unknown; stack?: unknown } | null;
    const message = typeof e?.message === 'string' ? e.message : String(error ?? 'Unknown error');
    reportClientError(`App crashed: ${message}`, typeof e?.stack === 'string' ? e.stack : undefined);
  }, [error, recovering]);

  if (recovering) {
    return <p style={{ padding: 24, fontFamily: 'system-ui, sans-serif' }}>{translate('Updating to the latest version…')}</p>;
  }
  const detail = (error as { message?: unknown } | null)?.message;
  return (
    <div style={{ padding: 24, fontFamily: 'system-ui, sans-serif' }}>
      <p style={{ margin: 0 }}>{translate('Something went wrong. Please reload.')}</p>
      {/* The message was hidden, so a report of this page could only ever say
          "it happened again". Showing it costs nothing and is the difference
          between a reproducible bug and an anecdote. */}
      {typeof detail === 'string' && detail && (
        <p style={{ margin: '8px 0 0', fontSize: 13, color: '#64748b', wordBreak: 'break-word' }}>{detail}</p>
      )}
      <button
        onClick={() => window.location.reload()}
        style={{ marginTop: 12, padding: '6px 16px', cursor: 'pointer', borderRadius: 6, border: '1px solid #cbd5e1' }}
      >
        {translate('Reload')}
      </button>
    </div>
  );
}
