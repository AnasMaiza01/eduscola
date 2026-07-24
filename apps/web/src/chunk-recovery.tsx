import { useEffect, useState } from 'react';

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
 * ErrorBoundary fallback. A stale-chunk error is benign and transient → reload
 * silently (showing a neutral "updating" note, never the scary message). Any
 * OTHER error, or a stale-chunk error that a reload already failed to fix, shows
 * the real message with a manual Reload.
 */
export function ErrorFallback({ error }: { error: unknown }) {
  const stale = isStaleChunkError(error);
  const [recovering, setRecovering] = useState(stale);

  useEffect(() => {
    // If the reload is blocked by the loop-guard, stop pretending to recover and
    // surface the real error instead.
    if (stale && !reloadForStaleChunk()) setRecovering(false);
  }, [stale]);

  if (recovering) {
    return <p style={{ padding: 24, fontFamily: 'system-ui, sans-serif' }}>Updating to the latest version…</p>;
  }
  return (
    <div style={{ padding: 24, fontFamily: 'system-ui, sans-serif' }}>
      <p style={{ margin: 0 }}>Something went wrong. Please reload.</p>
      <button
        onClick={() => window.location.reload()}
        style={{ marginTop: 12, padding: '6px 16px', cursor: 'pointer', borderRadius: 6, border: '1px solid #cbd5e1' }}
      >
        Reload
      </button>
    </div>
  );
}
