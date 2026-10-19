/**
 * html2canvas is ~200 kB minified and only ever runs when someone reports a problem, so it is
 * loaded on demand instead of riding in the AppShell chunk every signed-in page downloads.
 *
 * Callers PREFETCH it when the feedback panel opens (`void loadHtml2canvas()`), not at capture
 * time: a failed chunk load triggers chunk-recovery's one-shot reload (vite:preloadError), and on
 * a tab left open across a deploy that reload must happen before the user has typed a report,
 * not when they press Send. A failed load is forgotten so a later attempt retries.
 */
type Html2Canvas = typeof import('html2canvas').default;

let pending: Promise<Html2Canvas> | null = null;

export function loadHtml2canvas(): Promise<Html2Canvas> {
  if (!pending) {
    pending = import('html2canvas').then((m) => m.default);
    pending.catch(() => { pending = null; });
  }
  return pending;
}
