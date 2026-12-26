import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ConfirmModal, modalHost } from '../components/ui/Modal';
import { Bug, ChevronLeft, ChevronRight, Image as ImageIcon, Loader2, MessagesSquare, ScrollText, Wrench, X } from 'lucide-react';
import { apiAdminListFeedback, apiUpdateFeedbackStatus, Feedback, FeedbackStatus, FeedbackType } from '../api';
import { msg, useI18n, type TranslationKey } from '../i18n';
import { formatDateTime } from '../i18n/runtime';

/**
 * Admin feedback triage (/dashboard/feedback, Admin-only + @Feature('ai-fixer')).
 * Lists user feedback with its status; the drawer shows the screenshot and any
 * resolution log. Triage is STATUS-ONLY — there is no button that hands a report
 * to the AI Fixer (see the note in the component). The list polls while an item
 * is still analyzing/fixing, e.g. when the out-of-band watcher is working.
 */

const STATUS_META: Record<FeedbackStatus, { label: TranslationKey; cls: string }> = {
  pending: { label: msg('Pending'), cls: 'bg-surface-100 text-surface-500 dark:bg-surface-800' },
  analyzing: { label: msg('Analyzing'), cls: 'bg-brand-100 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300' },
  fixing: { label: msg('Fixing'), cls: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300' },
  resolved: { label: msg('feedback::Resolved'), cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' },
  failed: { label: msg('Rejected'), cls: 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300' },
};
const TYPE_META: Record<FeedbackType, { label: TranslationKey; icon: typeof Bug }> = {
  bug: { label: msg('Bug'), icon: Bug },
  display: { label: msg('Display issue'), icon: ImageIcon },
  other: { label: msg('Other'), icon: Wrench },
};
// Legacy rows may carry older type strings (e.g. 'feature'); render them safely (as stored).
const typeMeta = (type: FeedbackType): { label: TranslationKey | null; raw: string; icon: typeof Bug } =>
  TYPE_META[type] ? { ...TYPE_META[type], raw: type } : { label: null, raw: String(type), icon: Wrench };
// `failed` is shown to the school as "Rejected": it leaves the open list ("All")
// and stays, with its history, under its own filter.
const FILTERS: (FeedbackStatus | 'all')[] = ['all', 'pending', 'analyzing', 'fixing', 'resolved', 'failed'];
const listed = (list: Feedback[], filter: FeedbackStatus | 'all') => (filter === 'all' ? list.filter((f) => f.status !== 'failed') : list);
// Mirrors the server's rules (canMoveFeedback): rejecting is its own button, and a
// rejected report can only be reopened.
const OPEN_STATUSES: FeedbackStatus[] = ['pending', 'analyzing', 'fixing', 'resolved'];
const statusChoices = (status: FeedbackStatus): FeedbackStatus[] => (status === 'failed' ? ['failed', 'pending', 'analyzing'] : OPEN_STATUSES);
const REJECTABLE: FeedbackStatus[] = ['pending', 'analyzing'];
const ACTIVE: FeedbackStatus[] = ['analyzing', 'fixing'];
const PAGE_SIZE = 15;

/** In the interface language; the page re-renders on a language switch (useI18n). */
function formatDate(iso: string): string {
  return formatDateTime(iso);
}

export function FeedbackAdminPage() {
  const { t, rich, plural } = useI18n();
  const typeLabel = (type: FeedbackType) => {
    const m = typeMeta(type);
    return m.label ? t(m.label) : m.raw;
  };
  const statusLabel = (status: FeedbackStatus) => (STATUS_META[status] ? t(STATUS_META[status].label) : status);
  const [items, setItems] = useState<Feedback[]>([]);
  const [filter, setFilter] = useState<FeedbackStatus | 'all'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<Feedback | null>(null);
  const [rejecting, setRejecting] = useState<Feedback | null>(null);
  const openRef = useRef<Feedback | null>(null);
  openRef.current = open;

  async function reload(showSpinner = true) {
    if (showSpinner) setLoading(true);
    setError(null);
    try {
      const list = await apiAdminListFeedback(filter === 'all' ? undefined : filter);
      setItems(listed(list, filter));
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
    setPage(1);
    reload();
  }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  // Poll while the fixer is working so statuses flip live.
  useEffect(() => {
    if (!items.some((f) => ACTIVE.includes(f.status))) return;
    const id = setInterval(() => reload(false), 4000);
    return () => clearInterval(id);
  }, [items]); // eslint-disable-line react-hooks/exhaustive-deps

  const pageCount = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  // The 4 s poll can shrink the list under the reader; never sit past the last page.
  const currentPage = Math.min(page, pageCount);
  const pageItems = useMemo(() => items.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE), [items, currentPage]);

  // NOTE: the "Fix Now" action was deliberately removed. Queueing an item sent
  // it to `analyzing` and asked the AI Fixer to write code from user-submitted
  // text; triage is status-only now. The backend (POST /feedback/:id/fix and the
  // plugin's queueForFix op) is intentionally still there for the automation
  // watcher — do not re-add a UI trigger for it.

  async function setStatus(f: Feedback, status: FeedbackStatus) {
    try {
      const updated = await apiUpdateFeedbackStatus(f.id, status);
      setItems((list) => listed(list.map((i) => (i.id === updated.id ? updated : i)), filter));
      if (open?.id === updated.id) setOpen(updated);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Feedback')}</h1>
        <p className="mt-1 text-surface-500">{t('User feedback from the in-app widget and its AI-fix status.')}</p>
      </div>

      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={'rounded-full px-3 py-1.5 text-sm font-medium capitalize transition ' + (filter === f ? 'bg-brand-600 text-white' : 'bg-surface-100 text-surface-600 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-300')}
          >
            {f === 'all' ? t('feedback::All') : statusLabel(f)}
          </button>
        ))}
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <MessagesSquare size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{filter === 'all' ? t('No feedback yet.') : t('No feedback marked “{status}” yet.', { status: statusLabel(filter) })}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">{t('Feedback')}</th>
                  <th className="px-4 py-3 font-medium">{t('Type')}</th>
                  <th className="px-4 py-3 font-medium">{t('feedback::Submitted')}</th>
                  <th className="px-4 py-3 font-medium">{t('Status')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map((f) => {
                  const TypeIcon = typeMeta(f.type).icon;
                  const busy = ACTIVE.includes(f.status);
                  return (
                    <tr key={f.id} className="cursor-pointer border-b border-surface-100 last:border-0 hover:bg-surface-50 dark:border-surface-800/60 dark:hover:bg-surface-800/40" onClick={() => setOpen(f)}>
                      <td className="max-w-[18rem] px-4 py-3">
                        <div className="truncate font-medium" title={f.description}>{f.description}</div>
                        <div className="text-xs text-surface-400">{f.userId ?? t('unknown user')}{f.pageUrl ? ` · ${f.pageUrl}` : ''}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center gap-1.5 text-surface-600 dark:text-surface-300"><TypeIcon size={14} /> {typeLabel(f.type)}</span>
                      </td>
                      <td className="px-4 py-3 text-surface-500">{formatDate(f.createdAt)}</td>
                      <td className="px-4 py-3">
                        <span className={'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ' + STATUS_META[f.status].cls}>
                          {busy && <Loader2 size={11} className="animate-spin" />}{statusLabel(f.status)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right text-xs text-surface-400">
                        {/* "Fix Now" removed — see the note on fixNow(). Open the row to triage. */}
                        {t('Open to manage')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {items.length > PAGE_SIZE && (
              <div className="flex items-center justify-between border-t border-surface-200 px-4 py-3 text-sm text-surface-500 dark:border-surface-800">
                <span>
                  {plural(items.length, { one: '{count} report · page {page} of {pages}', other: '{count} reports · page {page} of {pages}' }, { page: currentPage, pages: pageCount })}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800"
                    disabled={currentPage <= 1}
                    onClick={() => setPage(currentPage - 1)}
                    aria-label={t('Previous page')}
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <button
                    className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800"
                    disabled={currentPage >= pageCount}
                    onClick={() => setPage(currentPage + 1)}
                    aria-label={t('Next page')}
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Detail drawer: full description, screenshot, resolution log, manual status. */}
      {open && createPortal(
        <div className="fixed inset-0 z-40 flex justify-end bg-black/60 backdrop-blur-sm" onClick={() => setOpen(null)}>
          <div className="flex h-full w-full max-w-lg flex-col overflow-hidden bg-white shadow-elevated dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-surface-200 px-5 py-4 dark:border-surface-800">
              <div className="flex items-center gap-2 font-semibold"><MessagesSquare size={18} /> {t('Feedback #{id}', { id: open.id })}</div>
              <button onClick={() => setOpen(null)} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
            </div>
            <div className="flex-1 space-y-4 overflow-auto p-5">
              <div className="flex items-center gap-2">
                <span className={'rounded-full px-2 py-0.5 text-xs font-medium ' + STATUS_META[open.status].cls}>{statusLabel(open.status)}</span>
                <span className="text-xs text-surface-400">{typeLabel(open.type)} · {open.userId ?? t('unknown user')} · {formatDate(open.createdAt)}</span>
                {/* Up here, not in the footer: the floating buttons sit on the bottom-right corner of a phone. */}
                {REJECTABLE.includes(open.status) && (
                  <button
                    className="ml-auto shrink-0 rounded-lg border border-red-200 px-3 py-1.5 text-sm font-semibold text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:text-red-300 dark:hover:bg-red-500/10"
                    onClick={() => setRejecting(open)}
                  >
                    {t('Reject')}
                  </button>
                )}
              </div>
              <p className="whitespace-pre-wrap text-sm text-surface-700 dark:text-surface-200">{open.description}</p>
              {open.pageUrl && <p className="text-xs text-surface-400">{rich('Page: <m>{url}</m>', { m: (c) => <span className="font-mono">{c}</span>, url: open.pageUrl })}</p>}
              {open.screenshotUrl && (
                <div>
                  <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-surface-400"><ImageIcon size={13} /> {t('Screenshot')}</p>
                  <img src={open.screenshotUrl} alt={t('Feedback screenshot')} className="max-h-72 w-full rounded-lg border border-surface-200 object-contain dark:border-surface-700" />
                </div>
              )}
              {open.resolutionLog && (
                <div>
                  <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-surface-400"><ScrollText size={13} /> {t('Resolution log')}</p>
                  <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-50 p-3 font-mono text-xs text-surface-600 dark:bg-surface-800 dark:text-surface-300">{open.resolutionLog}</pre>
                </div>
              )}
            </div>
            <div className="flex items-center gap-2 border-t border-surface-200 p-4 dark:border-surface-800">
              <select
                value={open.status}
                onChange={(e) => setStatus(open, e.target.value as FeedbackStatus)}
                className="rounded-lg border border-surface-200 bg-surface-50 px-2 py-2 text-sm capitalize outline-none dark:border-surface-700 dark:bg-surface-800"
                title={t('Set status manually')}
              >
                {statusChoices(open.status).map((s) => (
                  <option key={s} value={s}>{statusLabel(s)}</option>
                ))}
              </select>
            </div>
          </div>
        </div>,
        modalHost(),
      )}

      {rejecting && (
        <ConfirmModal
          title={t('Reject this report?')}
          description={t('It leaves the open list and stays under “Rejected”, where it can be reopened.')}
          confirmLabel={t('Reject')}
          onClose={() => setRejecting(null)}
          onConfirm={() => {
            setRejecting(null);
            setStatus(rejecting, 'failed');
          }}
        />
      )}
    </div>
  );
}
