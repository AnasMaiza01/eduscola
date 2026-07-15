import { useEffect, useRef, useState } from 'react';
import { Bug, Image as ImageIcon, Loader2, MessagesSquare, ScrollText, Wrench, X } from 'lucide-react';
import { apiAdminListFeedback, apiTriggerFeedbackFix, apiUpdateFeedbackStatus, Feedback, FeedbackStatus, FeedbackType } from '../api';

/**
 * Admin feedback triage (/dashboard/feedback, Admin-only + @Feature('ai-fixer')).
 * Lists all user feedback with its AI-fix status. "Fix Now" queues the item for
 * the AI Fixer (Claude CLI on the server); the drawer shows the screenshot and
 * the resolution log the fixer recorded. The list polls while a fix is running.
 */

const STATUS_META: Record<FeedbackStatus, { label: string; cls: string }> = {
  pending: { label: 'Pending', cls: 'bg-surface-100 text-surface-500 dark:bg-surface-800' },
  analyzing: { label: 'Analyzing', cls: 'bg-brand-100 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300' },
  fixing: { label: 'Fixing', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300' },
  resolved: { label: 'Resolved', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' },
  failed: { label: 'Failed', cls: 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300' },
};
const TYPE_META: Record<FeedbackType, { label: string; icon: typeof Bug }> = {
  bug: { label: 'Bug', icon: Bug },
  display: { label: 'Display issue', icon: ImageIcon },
  other: { label: 'Other', icon: Wrench },
};
// Legacy rows may carry older type strings (e.g. 'feature'); render them safely.
const typeMeta = (t: FeedbackType) => TYPE_META[t] ?? { label: String(t), icon: Wrench };
// Per the owner's decision, the admin console mirrors the end-user widget: it
// never surfaces un-triaged (pending) or won't-fix (failed) reports. New reports
// are triaged/fixed out-of-band (the `fix next feedback` server workflow).
const HIDDEN_STATUSES: FeedbackStatus[] = ['pending', 'failed'];
const FILTERS: (FeedbackStatus | 'all')[] = ['all', 'analyzing', 'fixing', 'resolved'];
const ACTIVE: FeedbackStatus[] = ['analyzing', 'fixing'];

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function FeedbackAdminPage() {
  const [items, setItems] = useState<Feedback[]>([]);
  const [filter, setFilter] = useState<FeedbackStatus | 'all'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Feedback | null>(null);
  const [fixing, setFixing] = useState<string | null>(null);
  const openRef = useRef<Feedback | null>(null);
  openRef.current = open;

  async function reload(showSpinner = true) {
    if (showSpinner) setLoading(true);
    setError(null);
    try {
      const list = await apiAdminListFeedback(filter === 'all' ? undefined : filter);
      // Never show pending/failed here (owner decision); the tabs don't offer them,
      // but a plain "all" fetch would still include them without this guard.
      setItems(list.filter((f) => !HIDDEN_STATUSES.includes(f.status)));
      // Keep the drawer in sync while a fix is running.
      const cur = openRef.current;
      if (cur) setOpen(list.find((f) => f.id === cur.id) ?? cur);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      if (showSpinner) setLoading(false);
    }
  }

  useEffect(() => {
    reload();
  }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  // Poll while the fixer is working so statuses flip live.
  useEffect(() => {
    if (!items.some((f) => ACTIVE.includes(f.status))) return;
    const id = setInterval(() => reload(false), 4000);
    return () => clearInterval(id);
  }, [items]); // eslint-disable-line react-hooks/exhaustive-deps

  async function fixNow(f: Feedback) {
    setFixing(f.id);
    setError(null);
    try {
      await apiTriggerFeedbackFix(f.id);
      await reload(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setFixing(null);
    }
  }

  async function setStatus(f: Feedback, status: FeedbackStatus) {
    try {
      const updated = await apiUpdateFeedbackStatus(f.id, status);
      setItems((list) => list.map((i) => (i.id === updated.id ? updated : i)));
      if (open?.id === updated.id) setOpen(updated);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Feedback</h1>
        <p className="mt-1 text-surface-500">User feedback from the in-app widget and its AI-fix status.</p>
      </div>

      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={'rounded-full px-3 py-1.5 text-sm font-medium capitalize transition ' + (filter === f ? 'bg-brand-600 text-white' : 'bg-surface-100 text-surface-600 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-300')}
          >
            {f}
          </button>
        ))}
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <MessagesSquare size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">No feedback{filter !== 'all' ? ` marked “${filter}”` : ''} yet.</p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                <th className="px-4 py-3 font-medium">Feedback</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Submitted</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((f) => {
                const TypeIcon = typeMeta(f.type).icon;
                const busy = ACTIVE.includes(f.status);
                return (
                  <tr key={f.id} className="cursor-pointer border-b border-surface-100 last:border-0 hover:bg-surface-50 dark:border-surface-800/60 dark:hover:bg-surface-800/40" onClick={() => setOpen(f)}>
                    <td className="max-w-[18rem] px-4 py-3">
                      <div className="truncate font-medium" title={f.description}>{f.description}</div>
                      <div className="text-xs text-surface-400">{f.userId ?? 'unknown user'}{f.pageUrl ? ` · ${f.pageUrl}` : ''}</div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1.5 text-surface-600 dark:text-surface-300"><TypeIcon size={14} /> {typeMeta(f.type).label}</span>
                    </td>
                    <td className="px-4 py-3 text-surface-500">{formatDate(f.createdAt)}</td>
                    <td className="px-4 py-3">
                      <span className={'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ' + STATUS_META[f.status].cls}>
                        {busy && <Loader2 size={11} className="animate-spin" />}{STATUS_META[f.status].label}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={(e) => { e.stopPropagation(); fixNow(f); }}
                        disabled={busy || fixing === f.id}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-700 disabled:opacity-50"
                        title="Queue this feedback for an AI fix"
                      >
                        {fixing === f.id || busy ? <Loader2 size={13} className="animate-spin" /> : <Wrench size={13} />} Fix Now
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Detail drawer: full description, screenshot, resolution log, manual status. */}
      {open && (
        <div className="fixed inset-0 z-40 flex justify-end bg-black/30" onClick={() => setOpen(null)}>
          <div className="flex h-full w-full max-w-lg flex-col overflow-hidden bg-white shadow-elevated dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-surface-200 px-5 py-4 dark:border-surface-800">
              <div className="flex items-center gap-2 font-semibold"><MessagesSquare size={18} /> Feedback #{open.id}</div>
              <button onClick={() => setOpen(null)} className="text-surface-400 hover:text-surface-600"><X size={18} /></button>
            </div>
            <div className="flex-1 space-y-4 overflow-auto p-5">
              <div className="flex items-center gap-2">
                <span className={'rounded-full px-2 py-0.5 text-xs font-medium ' + STATUS_META[open.status].cls}>{STATUS_META[open.status].label}</span>
                <span className="text-xs text-surface-400">{typeMeta(open.type).label} · {open.userId ?? 'unknown user'} · {formatDate(open.createdAt)}</span>
              </div>
              <p className="whitespace-pre-wrap text-sm text-surface-700 dark:text-surface-200">{open.description}</p>
              {open.pageUrl && <p className="text-xs text-surface-400">Page: <span className="font-mono">{open.pageUrl}</span></p>}
              {open.screenshotUrl && (
                <div>
                  <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-surface-400"><ImageIcon size={13} /> Screenshot</p>
                  <img src={open.screenshotUrl} alt="Feedback screenshot" className="max-h-72 w-full rounded-lg border border-surface-200 object-contain dark:border-surface-700" />
                </div>
              )}
              {open.resolutionLog && (
                <div>
                  <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-surface-400"><ScrollText size={13} /> Resolution log</p>
                  <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-50 p-3 font-mono text-xs text-surface-600 dark:bg-surface-800 dark:text-surface-300">{open.resolutionLog}</pre>
                </div>
              )}
            </div>
            <div className="flex items-center gap-2 border-t border-surface-200 p-4 dark:border-surface-800">
              <button
                onClick={() => fixNow(open)}
                disabled={ACTIVE.includes(open.status) || fixing === open.id}
                className="btn-primary"
              >
                {fixing === open.id || ACTIVE.includes(open.status) ? <Loader2 size={16} className="animate-spin" /> : <Wrench size={16} />} Fix Now
              </button>
              <select
                value={open.status}
                onChange={(e) => setStatus(open, e.target.value as FeedbackStatus)}
                className="rounded-lg border border-surface-200 bg-surface-50 px-2 py-2 text-sm capitalize outline-none dark:border-surface-700 dark:bg-surface-800"
                title="Set status manually"
              >
                {FILTERS.filter((s): s is FeedbackStatus => s !== 'all').map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
