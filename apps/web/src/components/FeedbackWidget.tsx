import { useEffect, useRef, useState, FormEvent, PointerEvent } from 'react';
import { Bug, Camera, CheckCircle2, Crop, Image as ImageIcon, Loader2, MessageSquareWarning, Send, Undo2, Wrench, X } from 'lucide-react';
import { loadHtml2canvas } from '../utils/html2canvas';
import { apiSubmitFeedback, FeedbackType } from '../api';
import { useDockedWidgetOpen, useFloatingWidgetCoordination } from '../floatingWidgets';
import { ScreenshotAreaSelector } from './ScreenshotAreaSelector';
import { useModalOpen } from './ui/Modal';
import { msg, useI18n, type TranslationKey } from '../i18n';

/**
 * Floating "Report a problem" widget (bottom-right; stacked above the AI
 * assistant's button where that exists, otherwise in its place).
 * Any authenticated user reports a PROBLEM — a bug, a display/layout issue, or
 * something else that's wrong — with an optional screenshot of the current page
 * (html2canvas → data URI), either the full page or a hand-drawn area (see
 * ScreenshotAreaSelector). This is a problem-report channel, NOT a request box
 * for changing the app. It's submit-only: reporters don't see a list of their
 * past reports here.
 *
 * z-[70]/z-[75] (launcher, panel, toast) — ABOVE every modal tier in the app
 * (base modals z-50, modal-over-modal confirms z-[60]; see components/ui/Modal.tsx)
 * so the widget stays reachable while a modal is open — previously it sat at
 * z-40 and was completely hidden behind any open modal's backdrop, which is
 * backwards for a bug-report tool: a modal with a UI problem is often
 * exactly what someone wants to report. While the panel is open (but NOT
 * mid-selection) a dim scrim sits behind it — visible above any open modal,
 * closes the panel on click, matching the app's own backdrop-close modal
 * convention — so the panel reads clearly rather than fighting an app modal
 * for attention. The scrim is deliberately gone once area-selection starts:
 * ScreenshotAreaSelector needs the real page (and any open modal) at full
 * visibility so the user can actually select it as the capture region.
 */

const TYPES: { value: FeedbackType; label: TranslationKey; icon: typeof Bug }[] = [
  { value: 'bug', label: msg('Something is broken'), icon: Bug },
  { value: 'display', label: msg('Display / layout issue'), icon: ImageIcon },
  { value: 'other', label: msg('Other problem'), icon: Wrench },
];

type ScreenshotMode = 'full' | 'area' | 'none';
type ScreenshotPoint = { x: number; y: number };
type ScreenshotStroke = { points: ScreenshotPoint[] };
const MAX_SCREENSHOT_DATA_URI_LENGTH = 2_000_000;

function drawStrokes(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  strokes: ScreenshotStroke[],
) {
  context.strokeStyle = '#e11d48';
  context.lineWidth = Math.max(4, width * 0.006);
  context.lineCap = 'round';
  context.lineJoin = 'round';
  for (const stroke of strokes) {
    const [first, ...rest] = stroke.points;
    if (!first) continue;
    context.beginPath();
    context.moveTo(first.x * width, first.y * height);
    for (const point of rest) context.lineTo(point.x * width, point.y * height);
    if (rest.length === 0) context.lineTo(first.x * width, first.y * height);
    context.stroke();
  }
}

async function createAnnotatedScreenshot(
  original: string,
  strokes: ScreenshotStroke[],
  errorMessage: string,
): Promise<string> {
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error(errorMessage));
    image.src = original;
  });
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  if (!context) throw new Error(errorMessage);
  context.drawImage(image, 0, 0);
  drawStrokes(context, canvas.width, canvas.height, strokes);
  let encodedCanvas = canvas;
  for (let scale = 1; scale >= 0.5; scale *= 0.8) {
    if (scale < 1) {
      const resized = document.createElement('canvas');
      resized.width = Math.round(canvas.width * scale);
      resized.height = Math.round(canvas.height * scale);
      const resizedContext = resized.getContext('2d');
      if (!resizedContext) throw new Error(errorMessage);
      resizedContext.drawImage(canvas, 0, 0, resized.width, resized.height);
      encodedCanvas = resized;
    }
    for (const quality of [0.85, 0.7, 0.55]) {
      const dataUrl = encodedCanvas.toDataURL('image/jpeg', quality);
      if (dataUrl.length <= MAX_SCREENSHOT_DATA_URI_LENGTH) return dataUrl;
    }
  }
  throw new Error(errorMessage);
}

// html2canvas renders the page's FULL SCROLL HEIGHT, not just the viewport —
// a scale derived from width alone left a long page (a big roster, a long
// gradebook) producing a canvas tens of thousands of pixels tall, which can
// exceed a browser's max canvas size (~16M px² on Safari/iOS) or exhaust
// memory and crash/freeze the tab before any try/catch can run. Capping the
// scale by total AREA, not just width, keeps every capture within budget
// regardless of how tall the page is.
const MAX_CANVAS_PIXELS = 16_000_000;
function safeCaptureScale(width: number, height: number): number {
  const widthScale = Math.min(1, 1200 / width);
  const areaScale = Math.sqrt(MAX_CANVAS_PIXELS / (width * height));
  return Math.min(widthScale, areaScale, 1);
}

/** Capture the page (excluding the widget itself) as a compressed JPEG data URI. */
async function capturePage(): Promise<string> {
  const height = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
  const html2canvas = await loadHtml2canvas();
  const canvas = await html2canvas(document.body, {
    scale: safeCaptureScale(window.innerWidth, height),
    logging: false,
    useCORS: true,
    ignoreElements: (el) => el instanceof HTMLElement && el.dataset.feedbackWidget !== undefined,
  });
  return canvas.toDataURL('image/jpeg', 0.7);
}

/**
 * @param assistantPresent whether the AI assistant's floating button is on the
 *   page (Enterprise only). It occupies bottom-6 right-6, so we take the next
 *   slot over — but when it isn't rendered we must take ITS spot, or we hover
 *   above a gap. The "next slot" is to its LEFT (right-24), on the same
 *   bottom-6 row, in production and dev alike; dev's DevEditor + DevChat
 *   extend that row — see DevEditor.tsx's placement comment.
 */
export function FeedbackWidget({ assistantPresent = false }: { assistantPresent?: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<FeedbackType>('bug');
  const [description, setDescription] = useState('');
  const [screenshotMode, setScreenshotMode] = useState<ScreenshotMode>('full');
  // Only populated in 'area' mode — the crop is captured eagerly (right when
  // drawn) so the preview below can show it, unlike 'full' page capture,
  // which stays lazy (happens at submit) exactly as it always has.
  const [areaImage, setAreaImage] = useState<string | null>(null);
  const [annotations, setAnnotations] = useState<ScreenshotStroke[]>([]);
  const [annotating, setAnnotating] = useState(false);
  const previewImageRef = useRef<HTMLImageElement>(null);
  const annotationCanvasRef = useRef<HTMLCanvasElement>(null);
  const activePointerId = useRef<number | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [sending, setSending] = useState(false);
  const [capturingShot, setCapturingShot] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  // Closes us (and hides our launcher) the moment another floating widget
  // opens, and vice versa — see floatingWidgets.ts.
  const othersOpen = useFloatingWidgetCoordination('feedback', open, setOpen, { besideDocked: true });
  // The assistant docked as a column (≥lg, lg:w-[400px] 2xl:w-[440px] in
  // AssistantSidebar) covers the corner: sit just left of it instead of
  // hiding, so a problem can be reported while it stays open (feedback #678).
  const besideColumn = useDockedWidgetOpen() ? 'right-[424px] 2xl:right-[464px]' : null;
  // Over an open dialog the bottom row lands on the dialog itself (or, beside
  // a docked assistant, under its middle): take the free top-right corner of
  // the backdrop instead (feedback #688). Phones keep the bottom row, where
  // the corner would sit on the dialog's own close button.
  const modalOpen = useModalOpen();
  const launcherPlace = modalOpen
    ? (assistantPresent ? 'right-24' : 'right-6') + ' bottom-6 sm:bottom-auto sm:top-4 sm:right-4'
    : 'bottom-6 ' + (besideColumn ?? (assistantPresent ? 'right-24' : 'right-6'));

  // Fetch the capture library as the panel opens, not on Send (see utils/html2canvas.ts).
  useEffect(() => {
    if (open) loadHtml2canvas().catch(() => undefined);
  }, [open]);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(id);
  }, [toast]);

  function closePanel() {
    setOpen(false);
  }

  function chooseMode(mode: ScreenshotMode) {
    setScreenshotMode(mode);
    if (mode !== 'area') {
      setAreaImage(null);
      setAnnotations([]);
    }
  }

  function startSelection() {
    setSelecting(true);
  }
  function onAreaCaptured(dataUrl: string) {
    setAreaImage(dataUrl);
    setAnnotations([]);
    setScreenshotMode('area');
    setSelecting(false);
    setOpen(true); // the selector portals above everything; make sure the panel is there to return to
  }
  function onSelectionCancelled() {
    setSelecting(false);
  }

  function redrawAnnotations() {
    const image = previewImageRef.current;
    const canvas = annotationCanvasRef.current;
    if (!image?.naturalWidth || !image.naturalHeight || !canvas) return;
    if (canvas.width !== image.naturalWidth) canvas.width = image.naturalWidth;
    if (canvas.height !== image.naturalHeight) canvas.height = image.naturalHeight;
    canvas.style.width = `${image.clientWidth}px`;
    canvas.style.height = `${image.clientHeight}px`;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    drawStrokes(context, canvas.width, canvas.height, annotations);
  }

  useEffect(() => {
    if (!annotating) return;
    redrawAnnotations();
    const image = previewImageRef.current;
    if (!image) return;
    const observer = new ResizeObserver(redrawAnnotations);
    observer.observe(image);
    return () => observer.disconnect();
  }, [areaImage, annotations, annotating]);

  function pointerPoint(event: PointerEvent<HTMLCanvasElement>): ScreenshotPoint {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) / bounds.width,
      y: (event.clientY - bounds.top) / bounds.height,
    };
  }

  function startStroke(event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    activePointerId.current = event.pointerId;
    const point = pointerPoint(event);
    setAnnotations((current) => [...current, { points: [point] }]);
  }

  function continueStroke(event: PointerEvent<HTMLCanvasElement>) {
    if (activePointerId.current !== event.pointerId) return;
    event.preventDefault();
    const point = pointerPoint(event);
    setAnnotations((current) => {
      const updated = [...current];
      const last = updated[updated.length - 1];
      if (last) updated[updated.length - 1] = { points: [...last.points, point] };
      return updated;
    });
  }

  function endStroke(event: PointerEvent<HTMLCanvasElement>) {
    if (activePointerId.current === event.pointerId) activePointerId.current = null;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!description.trim() || sending) return;
    setSending(true);
    setError(null);
    try {
      let screenshotUrl: string | undefined;
      if (screenshotMode === 'area' && areaImage) {
        screenshotUrl = annotations.length
          ? await createAnnotatedScreenshot(areaImage, annotations, t('Unable to prepare screenshot annotations'))
          : areaImage;
      } else if (screenshotMode === 'full') {
        setCapturingShot(true);
        // html2canvas does its DOM-clone/style-compute work synchronously before
        // its first internal microtask, which can block the browser from ever
        // painting the "Sending…" state set above — the click then looks like it
        // did nothing and the whole app seems frozen for the capture's duration.
        // Two rAFs guarantee an actual paint happens first.
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        try {
          screenshotUrl = await capturePage();
        } catch {
          screenshotUrl = undefined; // capture is best-effort — submit without it
        } finally {
          setCapturingShot(false);
        }
      }
      await apiSubmitFeedback({
        type,
        description: description.trim(),
        pageUrl: window.location.pathname,
        ...(screenshotUrl ? { screenshotUrl } : {}),
      });
      setDescription('');
      setAreaImage(null);
      setAnnotations([]);
      setScreenshotMode('full');
      setToast(t('Thanks — your report was sent to the team.'));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <div data-feedback-widget data-assistant-ignore>
      {toast && (
        <div className={'fixed bottom-40 z-[75] flex ' + (besideColumn ?? 'right-6') + ' items-center gap-2 rounded-xl bg-surface-900 px-4 py-3 text-sm font-medium text-white shadow-elevated dark:bg-surface-100 dark:text-surface-900'}>
          <CheckCircle2 size={16} className="text-emerald-400 dark:text-emerald-600" /> {toast}
        </div>
      )}

      {!open && !othersOpen && !selecting && (
        // Next to the AI-assistant button (which sits at bottom-6 right-6),
        // and hidden entirely while another floating widget's panel is open, so
        // they never overlap / hide each other. Where there is no assistant
        // (any tier below Enterprise), drop into its place instead of hovering
        // above an empty slot. The buttons form a ROW on bottom-6 (dev's
        // DevEditor + DevChat extend it further left — see DevEditor.tsx).
        // A vertical stack reached 152px up, and AppShell's end-of-page spacer
        // has to clear the whole stack: on a short laptop screen that left a
        // third of the page blank under the last row (feedback #34). Keep the
        // row one button tall, and keep AppShell's spacer in step with it.
        <button onClick={() => setOpen(true)} title={t('Report a problem')}
          className={
            'fixed z-[70] grid h-14 w-14 place-items-center rounded-full bg-accent-600 text-white shadow-elevated transition hover:bg-accent-700 ' +
            launcherPlace
          }>
          <MessageSquareWarning size={24} />
        </button>
      )}

      {open && !selecting && (
        <>
          {/* Dims whatever is behind the panel — an open app modal included —
              so the panel reads clearly instead of competing with it. Backdrop
              click closes the panel, matching every other overlay in the app. */}
          <div className="fixed inset-0 z-[65] bg-black/40" onClick={closePanel} />
          <div className={'fixed bottom-6 z-[70] flex max-h-[36rem] w-[92vw] max-w-sm flex-col overflow-hidden rounded-2xl border border-surface-200 bg-white shadow-elevated dark:border-surface-700 dark:bg-surface-900 ' + (besideColumn ?? 'right-6')}>
            <div className="flex items-center justify-between border-b border-surface-200 bg-accent-600 px-4 py-3 text-white dark:border-surface-700">
              <div className="flex items-center gap-2 font-semibold"><MessageSquareWarning size={18} /> {t('Report a problem')}</div>
              <button onClick={closePanel} className="text-white/80 hover:text-white" aria-label={t('Close')}><X size={18} /></button>
            </div>

            <form onSubmit={submit} className="space-y-3 overflow-y-auto p-4">
              <div className="flex gap-2">
                {TYPES.map(({ value, label, icon: Icon }) => (
                  <button key={value} type="button" onClick={() => setType(value)}
                    className={'flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs font-medium transition ' +
                      (type === value
                        ? 'border-accent-600 bg-accent-50 text-accent-700 dark:bg-accent-500/10 dark:text-accent-300'
                        : 'border-surface-200 text-surface-500 hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800')}>
                    <Icon size={14} /> {t(label)}
                  </button>
                ))}
              </div>

              <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3}
                placeholder={t('What went wrong? What did you expect to happen? Where did you see it?')}
                className="field w-full resize-none" />

              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-sm font-medium text-surface-600 dark:text-surface-300">
                  <Camera size={14} /> {t('Screenshot')}
                </div>
                <div className="flex gap-1.5">
                  <button type="button" onClick={() => chooseMode('full')}
                    className={'flex-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ' +
                      (screenshotMode === 'full'
                        ? 'border-accent-600 bg-accent-50 text-accent-700 dark:bg-accent-500/10 dark:text-accent-300'
                        : 'border-surface-200 text-surface-500 hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800')}>
                    {t('Full page')}
                  </button>
                  <button type="button" onClick={startSelection}
                    className={'flex flex-1 items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ' +
                      (screenshotMode === 'area'
                        ? 'border-accent-600 bg-accent-50 text-accent-700 dark:bg-accent-500/10 dark:text-accent-300'
                        : 'border-surface-200 text-surface-500 hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800')}>
                    <Crop size={12} /> {t('Select area')}
                  </button>
                  <button type="button" onClick={() => chooseMode('none')}
                    className={'flex-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition ' +
                      (screenshotMode === 'none'
                        ? 'border-accent-600 bg-accent-50 text-accent-700 dark:bg-accent-500/10 dark:text-accent-300'
                        : 'border-surface-200 text-surface-500 hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800')}>
                    {t('screenshot::None')}
                  </button>
                </div>

                {screenshotMode === 'area' && areaImage && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs text-surface-500 dark:text-surface-400">
                      <span>{t('Draw on screenshot')}</span>
                    </div>
                    <div className="relative overflow-hidden rounded-lg border border-surface-200 dark:border-surface-700">
                      <img src={areaImage} alt={t('Selected area preview')}
                        className="block max-h-64 w-full bg-surface-50 object-contain dark:bg-surface-800" />
                      <div className="absolute right-2 top-2 flex gap-1.5">
                        <button type="button" onClick={() => setAnnotating(true)}
                          className="rounded-md bg-black/65 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-black/80">
                          {t('Annotate')}
                        </button>
                        <button type="button" onClick={startSelection}
                          className="rounded-md bg-black/65 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-black/80">
                          {t('Reselect')}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

              <button type="submit" className="btn-primary w-full justify-center" disabled={sending || !description.trim()}>
                {sending ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Send size={16} />}
                {sending ? (capturingShot ? t('Capturing screenshot…') : t('Sending…')) : t('Submit report')}
              </button>
            </form>
          </div>
        </>
      )}

      {annotating && areaImage && (
        <div className="fixed inset-0 z-[80] flex flex-col bg-surface-950 p-3 text-white sm:p-5" data-feedback-widget>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold">{t('Draw on screenshot')}</h2>
              <p className="text-sm text-white/70">{t('Draw with your mouse or finger')}</p>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setAnnotations((current) => current.slice(0, -1))}
                disabled={annotations.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-2 text-sm hover:bg-white/20 disabled:opacity-40">
                <Undo2 size={16} /> {t('Undo last stroke')}
              </button>
              <button type="button" onClick={() => setAnnotations([])} disabled={annotations.length === 0}
                className="rounded-lg bg-white/10 px-3 py-2 text-sm hover:bg-white/20 disabled:opacity-40">
                {t('Clear annotations')}
              </button>
              <button type="button" onClick={() => setAnnotating(false)}
                className="rounded-lg bg-accent-600 px-4 py-2 text-sm font-semibold hover:bg-accent-700">
                {t('Done')}
              </button>
            </div>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl bg-black/30 p-2 sm:p-4">
            <div className="relative inline-block max-h-full max-w-full">
              <img ref={previewImageRef} src={areaImage} alt={t('Selected area preview')}
                onLoad={redrawAnnotations}
                className="block max-h-[calc(100vh-9rem)] max-w-full rounded object-contain" />
              <canvas ref={annotationCanvasRef} role="img" aria-label={t('Draw on screenshot')}
                onPointerDown={startStroke} onPointerMove={continueStroke}
                onPointerUp={endStroke} onPointerCancel={endStroke}
                className="absolute inset-0 h-full w-full touch-none cursor-crosshair" />
            </div>
          </div>
        </div>
      )}

      {selecting && (
        <ScreenshotAreaSelector onCapture={onAreaCaptured} onCancel={onSelectionCancelled} />
      )}
    </div>
  );
}
