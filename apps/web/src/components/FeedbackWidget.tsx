import { useEffect, useState, FormEvent } from 'react';
import { Bug, Camera, CheckCircle2, Image as ImageIcon, Loader2, MessageSquareWarning, Send, Wrench, X } from 'lucide-react';
import html2canvas from 'html2canvas';
import { apiSubmitFeedback, FeedbackType } from '../api';

/**
 * Floating "Report a problem" widget (bottom-right; stacked above the AI
 * assistant's button where that exists, otherwise in its place).
 * Any authenticated user reports a PROBLEM — a bug, a display/layout issue, or
 * something else that's wrong — with an optional screenshot of the current page
 * (html2canvas → data URI). This is a problem-report channel, NOT a request box
 * for changing the app. It's submit-only: reporters don't see a list of their
 * past reports here.
 */

const TYPES: { value: FeedbackType; label: string; icon: typeof Bug }[] = [
  { value: 'bug', label: 'Something is broken', icon: Bug },
  { value: 'display', label: 'Display / layout issue', icon: ImageIcon },
  { value: 'other', label: 'Other problem', icon: Wrench },
];

/** Capture the page (excluding the widget itself) as a compressed JPEG data URI. */
async function capturePage(): Promise<string> {
  const canvas = await html2canvas(document.body, {
    scale: Math.min(1, 1200 / window.innerWidth),
    logging: false,
    useCORS: true,
    ignoreElements: (el) => el instanceof HTMLElement && el.dataset.feedbackWidget !== undefined,
  });
  return canvas.toDataURL('image/jpeg', 0.7);
}

/**
 * @param assistantPresent whether the AI assistant's floating button is on the
 *   page (Enterprise only). It occupies bottom-6, so we stack above it — but
 *   when it isn't rendered we must take that spot, or we hover above a gap.
 */
export function FeedbackWidget({ assistantPresent = false }: { assistantPresent?: boolean }) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<FeedbackType>('bug');
  const [description, setDescription] = useState('');
  const [withScreenshot, setWithScreenshot] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [assistantOpen, setAssistantOpen] = useState(false); // is the AI assistant open?

  // Announce our open state, and hide our launcher while the AI assistant is
  // open, so the two floating buttons never overlap each other's panels.
  useEffect(() => { window.dispatchEvent(new CustomEvent('feedback:toggle', { detail: { open } })); }, [open]);
  useEffect(() => {
    const h = (e: Event) => setAssistantOpen(Boolean((e as CustomEvent).detail?.open));
    window.addEventListener('assistant:toggle', h);
    return () => window.removeEventListener('assistant:toggle', h);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(id);
  }, [toast]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!description.trim() || sending) return;
    setSending(true);
    setError(null);
    try {
      let screenshotUrl: string | undefined;
      if (withScreenshot) {
        try {
          screenshotUrl = await capturePage();
        } catch {
          screenshotUrl = undefined; // capture is best-effort — submit without it
        }
      }
      await apiSubmitFeedback({
        type,
        description: description.trim(),
        pageUrl: window.location.pathname,
        ...(screenshotUrl ? { screenshotUrl } : {}),
      });
      setDescription('');
      setToast('Thanks — your report was sent to the team.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <div data-feedback-widget>
      {toast && (
        <div className="fixed bottom-40 right-6 z-50 flex items-center gap-2 rounded-xl bg-surface-900 px-4 py-3 text-sm font-medium text-white shadow-elevated dark:bg-surface-100 dark:text-surface-900">
          <CheckCircle2 size={16} className="text-emerald-400 dark:text-emerald-600" /> {toast}
        </div>
      )}

      {!open && !assistantOpen && (
        // Stacked ABOVE the AI-assistant button (which sits at bottom-6 right-6),
        // and hidden entirely while the assistant panel is open, so the two
        // floating buttons never overlap / hide each other. Where there is no
        // assistant (any tier below Enterprise), drop into its place instead of
        // hovering above an empty slot.
        <button onClick={() => setOpen(true)} title="Report a problem"
          className={
            'fixed right-6 z-40 grid h-14 w-14 place-items-center rounded-full bg-accent-600 text-white shadow-elevated transition hover:bg-accent-700 ' +
            (assistantPresent ? 'bottom-24' : 'bottom-6')
          }>
          <MessageSquareWarning size={24} />
        </button>
      )}

      {open && (
        <div className="fixed bottom-6 right-6 z-40 flex max-h-[36rem] w-[92vw] max-w-sm flex-col overflow-hidden rounded-2xl border border-surface-200 bg-white shadow-elevated dark:border-surface-700 dark:bg-surface-900">
          <div className="flex items-center justify-between border-b border-surface-200 bg-accent-600 px-4 py-3 text-white dark:border-surface-700">
            <div className="flex items-center gap-2 font-semibold"><MessageSquareWarning size={18} /> Report a problem</div>
            <button onClick={() => setOpen(false)} className="text-white/80 hover:text-white"><X size={18} /></button>
          </div>

          <form onSubmit={submit} className="space-y-3 p-4">
            <div className="flex gap-2">
              {TYPES.map(({ value, label, icon: Icon }) => (
                <button key={value} type="button" onClick={() => setType(value)}
                  className={'flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-2 py-1.5 text-xs font-medium transition ' +
                    (type === value
                      ? 'border-accent-600 bg-accent-50 text-accent-700 dark:bg-accent-500/10 dark:text-accent-300'
                      : 'border-surface-200 text-surface-500 hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800')}>
                  <Icon size={14} /> {label}
                </button>
              ))}
            </div>

            <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3}
              placeholder="What went wrong? What did you expect to happen? Where did you see it?"
              className="field w-full resize-none" />

            <label className="flex cursor-pointer items-center gap-2 text-sm text-surface-600 dark:text-surface-300">
              <input type="checkbox" checked={withScreenshot} onChange={(e) => setWithScreenshot(e.target.checked)}
                className="rounded border-surface-300" />
              <Camera size={14} /> Attach a screenshot of this page
            </label>

            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

            <button type="submit" className="btn-primary w-full justify-center" disabled={sending || !description.trim()}>
              {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />} Submit report
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
