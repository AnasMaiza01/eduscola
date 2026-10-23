import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, X } from 'lucide-react';
import { loadHtml2canvas } from '../utils/html2canvas';
import { useI18n } from '../i18n';

/**
 * Full-screen "drag to select an area" screenshot picker for the feedback
 * widget (feedback capture request: area-selection screenshots). A classic
 * screen-region picker (macOS Cmd+Shift+4, Slack's screenshot tool) built with
 * plain divs — this app has no component library (no shadcn/ui, no
 * react-modal, no headlessui; see components/ui/Modal.tsx and
 * pages/PedagogiquesPage.tsx's RowMenu for the established hand-rolled
 * pattern) and html2canvas is already a dependency, already used by
 * FeedbackWidget's full-page capture, and already supports region cropping
 * via its own `x`/`y`/`width`/`height` options — no new library, no browser
 * screen-capture permission prompt needed.
 *
 * Portaled to document.body at a z-index ABOVE every modal tier in the app
 * (z-50 base modals, z-[60] modal-over-modal confirms — see Modal.tsx) so it
 * can select a region that includes an open modal. The four dimming bands
 * are `pointer-events-none` decoration; the fixed root container is what
 * actually tracks the drag, so events pass through the bands to it.
 */

type Box = { x: number; y: number; width: number; height: number };
type Corner = 'nw' | 'ne' | 'sw' | 'se';

/** Smaller than this reads as an accidental click, not a real selection. */
const MIN_SIZE = 12;
const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);

/** Exclude the widget's own UI from the capture — the same flag FeedbackWidget's full-page capture already uses. */
const ignoreWidget = (el: Element) => el instanceof HTMLElement && el.dataset.feedbackWidget !== undefined;

async function captureRegion(box: Box): Promise<string> {
  const html2canvas = await loadHtml2canvas();
  const canvas = await html2canvas(document.body, {
    x: Math.round(box.x + window.scrollX),
    y: Math.round(box.y + window.scrollY),
    width: Math.round(box.width),
    height: Math.round(box.height),
    scale: 1,
    logging: false,
    useCORS: true,
    ignoreElements: ignoreWidget,
  });
  return canvas.toDataURL('image/jpeg', 0.85);
}

// Same area-capped scale as FeedbackWidget's capturePage() — html2canvas
// renders the full scroll height, not just the viewport, so a width-only
// scale can produce an oversized canvas on a long page (memory pressure /
// tab crash, not a catchable error). Kept in sync with FeedbackWidget.tsx.
const MAX_CANVAS_PIXELS = 16_000_000;
function safeCaptureScale(width: number, height: number): number {
  const widthScale = Math.min(1, 1200 / width);
  const areaScale = Math.sqrt(MAX_CANVAS_PIXELS / (width * height));
  return Math.min(widthScale, areaScale, 1);
}

/** Fallback when a region capture fails — the same full-page capture FeedbackWidget's "Full page" mode uses. */
async function captureFullPage(): Promise<string> {
  const height = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
  const html2canvas = await loadHtml2canvas();
  const canvas = await html2canvas(document.body, {
    scale: safeCaptureScale(window.innerWidth, height),
    logging: false,
    useCORS: true,
    ignoreElements: ignoreWidget,
  });
  return canvas.toDataURL('image/jpeg', 0.7);
}

export function ScreenshotAreaSelector({
  onCapture,
  onCancel,
}: {
  onCapture: (dataUrl: string) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [box, setBox] = useState<Box | null>(null);
  const [dragging, setDragging] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const originRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    // Lock page scroll while selecting — same reasoning as the app's other
    // full-screen overlays (Modal.tsx): a scrolled backdrop would desync the
    // viewport coordinates this component tracks in.
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onCancel]);

  function onRootMouseDown(e: React.MouseEvent) {
    if (capturing) return;
    originRef.current = { x: e.clientX, y: e.clientY };
    setBox({ x: e.clientX, y: e.clientY, width: 0, height: 0 });
    setDragging(true);
  }
  function onRootMouseMove(e: React.MouseEvent) {
    if (!dragging || !originRef.current) return;
    const { x: ox, y: oy } = originRef.current;
    setBox({
      x: Math.min(ox, e.clientX),
      y: Math.min(oy, e.clientY),
      width: Math.abs(e.clientX - ox),
      height: Math.abs(e.clientY - oy),
    });
  }
  function onRootMouseUp() {
    setDragging(false);
  }

  function startMove(e: React.MouseEvent) {
    e.stopPropagation();
    if (!box) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const startBox = box;
    function onMove(ev: MouseEvent) {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      setBox({
        ...startBox,
        x: clamp(startBox.x + dx, 0, window.innerWidth - startBox.width),
        y: clamp(startBox.y + dy, 0, window.innerHeight - startBox.height),
      });
    }
    function onUp() {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    }
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  /** Resize by dragging one corner; the OPPOSITE corner stays anchored in place. */
  function startResize(corner: Corner) {
    return (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!box) return;
      const anchorX = corner === 'nw' || corner === 'sw' ? box.x + box.width : box.x;
      const anchorY = corner === 'nw' || corner === 'ne' ? box.y + box.height : box.y;
      function onMove(ev: MouseEvent) {
        const x = Math.min(anchorX, ev.clientX);
        const y = Math.min(anchorY, ev.clientY);
        setBox({ x, y, width: Math.abs(ev.clientX - anchorX), height: Math.abs(ev.clientY - anchorY) });
      }
      function onUp() {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      }
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    };
  }

  async function confirm() {
    if (!box || box.width < MIN_SIZE || box.height < MIN_SIZE || capturing) return;
    setCapturing(true);
    setError(null);
    // Let the "Capture…" button label actually paint before html2canvas's
    // synchronous DOM-clone/style-compute work blocks the main thread — see
    // the matching comment in FeedbackWidget.submit().
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    try {
      onCapture(await captureRegion(box));
    } catch {
      try {
        onCapture(await captureFullPage());
      } catch {
        setError(t('Screenshot failed — try again or submit without one.'));
        setCapturing(false);
      }
    }
  }

  const readyBox = box && box.width >= MIN_SIZE && box.height >= MIN_SIZE && !dragging;
  // Prefer the toolbar just below the box; flip above it if that would run off the bottom edge.
  const toolbarTop = box ? (box.y + box.height + 44 <= window.innerHeight ? box.y + box.height + 8 : Math.max(8, box.y - 44)) : 0;
  const toolbarLeft = box ? clamp(box.x, 8, window.innerWidth - 168) : 0;

  return createPortal(
    <div
      data-feedback-widget
      role="dialog"
      aria-modal="true"
      aria-label={t('Select a screenshot area')}
      className="fixed inset-0 z-[90] cursor-crosshair select-none"
      onMouseDown={onRootMouseDown}
      onMouseMove={onRootMouseMove}
      onMouseUp={onRootMouseUp}
    >
      {box ? (
        <>
          <div className="pointer-events-none absolute inset-x-0 top-0 bg-black/55" style={{ height: box.y }} />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/55" style={{ top: box.y + box.height }} />
          <div className="pointer-events-none absolute bg-black/55" style={{ top: box.y, left: 0, width: box.x, height: box.height }} />
          <div className="pointer-events-none absolute bg-black/55" style={{ top: box.y, left: box.x + box.width, right: 0, height: box.height }} />
          <div
            className="absolute cursor-move border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.4)]"
            style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
            onMouseDown={startMove}
          >
            {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
              <div
                key={corner}
                onMouseDown={startResize(corner)}
                className={
                  'absolute h-3 w-3 rounded-full border-2 border-accent-600 bg-white shadow ' +
                  (corner === 'nw' ? '-left-1.5 -top-1.5 cursor-nwse-resize'
                    : corner === 'se' ? '-bottom-1.5 -right-1.5 cursor-nwse-resize'
                    : corner === 'ne' ? '-right-1.5 -top-1.5 cursor-nesw-resize'
                    : '-bottom-1.5 -left-1.5 cursor-nesw-resize')
                }
              />
            ))}
          </div>
        </>
      ) : (
        <div className="absolute inset-0 bg-black/55" />
      )}

      {readyBox && (
        <div
          className="absolute flex items-center gap-2 rounded-lg bg-surface-900 p-1.5 shadow-elevated"
          style={{ top: toolbarTop, left: toolbarLeft }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button type="button" onClick={confirm} disabled={capturing} className="flex items-center gap-1.5 rounded-md bg-accent-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-700 disabled:opacity-60">
            <Check size={13} /> {capturing ? t('Capturing…') : t('Capture')}
          </button>
          <button type="button" onClick={onCancel} disabled={capturing} className="flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-white/80 hover:text-white disabled:opacity-60">
            <X size={13} /> {t('Cancel')}
          </button>
        </div>
      )}

      {!box && (
        <div className="absolute left-1/2 top-6 flex -translate-x-1/2 items-center gap-3 rounded-full bg-surface-900/90 px-4 py-2 text-sm text-white shadow-elevated" onMouseDown={(e) => e.stopPropagation()}>
          <span>{t('Drag to select an area')}</span>
          <button type="button" onClick={onCancel} className="font-medium text-white/80 hover:text-white">{t('Cancel')}</button>
        </div>
      )}

      {error && (
        <div className="absolute bottom-6 left-1/2 -translate-x-1/2 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white shadow-elevated" onMouseDown={(e) => e.stopPropagation()}>
          {error}
        </div>
      )}
    </div>,
    document.body,
  );
}
