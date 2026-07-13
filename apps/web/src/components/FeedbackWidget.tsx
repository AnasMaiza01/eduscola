import { useEffect, useState, FormEvent } from 'react';
import { Bug, Camera, CheckCircle2, Lightbulb, Loader2, MessageSquarePlus, Send, Wand2, X, XCircle } from 'lucide-react';
import html2canvas from 'html2canvas';
import { apiSubmitFeedback, apiListMyFeedback, Feedback, FeedbackType, FeedbackStatus } from '../api';

/**
 * Floating feedback widget (bottom-right, next to the AI assistant). Any
 * authenticated user reports a bug / feature / improvement with an optional
 * screenshot of the current page (html2canvas → data URI). Submissions feed the
 * AI Fixer pipeline; the panel also shows the user's own feedback with live
 * fix status so they can watch it go pending → fixing → resolved.
 */

const TYPES: { value: FeedbackType; label: string; icon: typeof Bug }[] = [
  { value: 'bug', label: 'Bug', icon: Bug },
  { value: 'feature', label: 'Feature request', icon: Lightbulb },
  { value: 'improvement', label: 'Improvement', icon: Wand2 },
];

const STATUS_META: Record<FeedbackStatus, { label: string; cls: string }> = {
  pending: { label: 'Pending', cls: 'bg-surface-100 text-surface-500 dark:bg-surface-800' },
  analyzing: { label: 'Analyzing', cls: 'bg-brand-100 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300' },
  fixing: { label: 'Fixing', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300' },
  resolved: { label: 'Resolved', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' },
  failed: { label: 'Failed', cls: 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300' },
};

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

export function FeedbackWidget() {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<FeedbackType>('bug');
  const [description, setDescription] = useState('');
  const [withScreenshot, setWithScreenshot] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [mine, setMine] = useState<Feedback[]>([]);

  useEffect(() => {
    if (!open) return;
    apiListMyFeedback().then(setMine).catch(() => undefined);
  }, [open]);

  // While any of the user's feedback is being worked on, poll for status changes.
  useEffect(() => {
    if (!open || !mine.some((f) => f.status === 'analyzing' || f.status === 'fixing')) return;
    const id = setInterval(() => apiListMyFeedback().then(setMine).catch(() => undefined), 4000);
    return () => clearInterval(id);
  }, [open, mine]);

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
      const created = await apiSubmitFeedback({
        type,
        description: description.trim(),
        pageUrl: window.location.pathname,
        ...(screenshotUrl ? { screenshotUrl } : {}),
      });
      setMine((m) => [created, ...m]);
      setDescription('');
      setToast('Feedback submitted! AI is analyzing…');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <div data-feedback-widget>
      {toast && (
        <div className="fixed bottom-24 right-6 z-50 flex items-center gap-2 rounded-xl bg-surface-900 px-4 py-3 text-sm font-medium text-white shadow-elevated dark:bg-surface-100 dark:text-surface-900">
          <CheckCircle2 size={16} className="text-emerald-400 dark:text-emerald-600" /> {toast}
        </div>
      )}

      {!open && (
        <button onClick={() => setOpen(true)} title="Send feedback"
          className="fixed bottom-6 right-24 z-40 grid h-14 w-14 place-items-center rounded-full bg-accent-600 text-white shadow-elevated transition hover:bg-accent-700">
          <MessageSquarePlus size={24} />
        </button>
      )}

      {open && (
        <div className="fixed bottom-6 right-6 z-40 flex max-h-[36rem] w-[92vw] max-w-sm flex-col overflow-hidden rounded-2xl border border-surface-200 bg-white shadow-elevated dark:border-surface-700 dark:bg-surface-900">
          <div className="flex items-center justify-between border-b border-surface-200 bg-accent-600 px-4 py-3 text-white dark:border-surface-700">
            <div className="flex items-center gap-2 font-semibold"><MessageSquarePlus size={18} /> Send feedback</div>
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
              placeholder={type === 'bug' ? 'What went wrong? What did you expect?' : 'Describe your idea…'}
              className="field w-full resize-none" />

            <label className="flex cursor-pointer items-center gap-2 text-sm text-surface-600 dark:text-surface-300">
              <input type="checkbox" checked={withScreenshot} onChange={(e) => setWithScreenshot(e.target.checked)}
                className="rounded border-surface-300" />
              <Camera size={14} /> Attach a screenshot of this page
            </label>

            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

            <button type="submit" className="btn-primary w-full justify-center" disabled={sending || !description.trim()}>
              {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />} Submit feedback
            </button>
          </form>

          {mine.length > 0 && (
            <div className="min-h-0 flex-1 overflow-auto border-t border-surface-200 p-3 dark:border-surface-700">
              <p className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-surface-400">Your feedback</p>
              <ul className="space-y-1.5">
                {mine.map((f) => (
                  <li key={f.id} className="flex items-center gap-2 rounded-lg bg-surface-50 px-2.5 py-2 text-sm dark:bg-surface-800/60">
                    {f.status === 'resolved' ? <CheckCircle2 size={14} className="shrink-0 text-emerald-500" />
                      : f.status === 'failed' ? <XCircle size={14} className="shrink-0 text-red-500" />
                      : f.status === 'fixing' || f.status === 'analyzing' ? <Loader2 size={14} className="shrink-0 animate-spin text-brand-500" />
                      : <Bug size={14} className="shrink-0 text-surface-400" />}
                    <span className="min-w-0 flex-1 truncate text-surface-600 dark:text-surface-300" title={f.description}>{f.description}</span>
                    <span className={'shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ' + STATUS_META[f.status].cls}>{STATUS_META[f.status].label}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
