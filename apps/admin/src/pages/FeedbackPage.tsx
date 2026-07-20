import { useCallback, useEffect, useState } from 'react';
import { Bug, Image as ImageIcon, HelpCircle, Wrench, Ban, Loader2, Search } from 'lucide-react';
import {
  AdminFeedbackItem,
  FEEDBACK_STATUSES,
  ListFeedbackResult,
  fixFeedback,
  getFeedback,
  listFeedback,
  setFeedbackStatus,
} from '../api';
import { ErrorNote, Modal, PageHeader, Spinner, fmtDate } from '../ui';

const PAGE = 25;

const STATUS_STYLE: Record<string, string> = {
  pending: 'bg-surface-100 text-surface-600 ring-surface-200',
  analyzing: 'bg-amber-50 text-amber-700 ring-amber-200',
  fixing: 'bg-brand-50 text-brand-700 ring-brand-200',
  resolved: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  failed: 'bg-red-50 text-red-700 ring-red-200',
};

function StatusPill({ status }: { status: string }) {
  return (
    <span className={'rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ring-1 ring-inset ' + (STATUS_STYLE[status] ?? STATUS_STYLE.pending)}>
      {status}
    </span>
  );
}

const TYPE_META: Record<string, { icon: typeof Bug; className: string; label: string }> = {
  bug: { icon: Bug, className: 'bg-red-50 text-red-600', label: 'Bug' },
  display: { icon: ImageIcon, className: 'bg-amber-50 text-amber-600', label: 'Display' },
  other: { icon: HelpCircle, className: 'bg-surface-100 text-surface-500', label: 'Other' },
};

function TypeIcon({ type }: { type: string }) {
  const meta = TYPE_META[type] ?? TYPE_META.other;
  const Icon = meta.icon;
  return (
    <span className={'grid h-8 w-8 shrink-0 place-items-center rounded-lg ' + meta.className} title={meta.label}>
      <Icon size={16} />
    </span>
  );
}

export function FeedbackPage() {
  const [data, setData] = useState<ListFeedbackResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [offset, setOffset] = useState(0);
  const [detailId, setDetailId] = useState<{ tenantId: string; id: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Debounce the search box so we don't fire a request per keystroke.
  useEffect(() => {
    const id = setTimeout(() => {
      setOffset(0);
      setSearch(searchInput.trim());
    }, 300);
    return () => clearTimeout(id);
  }, [searchInput]);

  const load = useCallback(() => {
    setData(null);
    listFeedback({ search: search || undefined, status: status || undefined, type: type || undefined, limit: PAGE, offset })
      .then(setData)
      .catch((e) => setError(e.message));
  }, [search, status, type, offset]);

  useEffect(() => {
    load();
  }, [load]);

  // NOTE: the "Fix" action was deliberately removed from this page. Queueing an
  // item sent it to `analyzing` and asked the AI Fixer to write code from
  // user-submitted text; triage here is status-only now. The backend
  // (POST /admin/feedback/:tenant/:id/fix → adminQueueFeedbackFix → the
  // feedback plugin's queueForFix op) is intentionally left in place for the
  // automation watcher — do not re-add a UI trigger for it.

  const counts = data?.statusCounts ?? {};
  const totalAll = Object.values(counts).reduce((a, b) => a + b, 0);
  const rows = data?.items ?? [];

  return (
    <div>
      <PageHeader title="Feedback" subtitle="Problem reports across every tenant — triage, fix, or reject." />

      {/* Clickable status summary — doubles as the status filter. */}
      <div className="mb-5 flex flex-wrap gap-2">
        <SummaryChip label="All" count={totalAll} active={status === ''} onClick={() => { setOffset(0); setStatus(''); }} />
        {FEEDBACK_STATUSES.map((s) => (
          <SummaryChip
            key={s}
            label={s}
            count={counts[s] ?? 0}
            status={s}
            active={status === s}
            onClick={() => { setOffset(0); setStatus(s); }}
          />
        ))}
      </div>

      <div className="mb-4 flex flex-wrap gap-3">
        <div className="relative max-w-md flex-1">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
          <input
            className="field w-full pl-9"
            placeholder="Search report, reporter, tenant, or page…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </div>
        <select className="field max-w-[11rem]" value={type} onChange={(e) => { setOffset(0); setType(e.target.value); }}>
          <option value="">All types</option>
          <option value="bug">Bug</option>
          <option value="display">Display</option>
          <option value="other">Other</option>
        </select>
      </div>

      {error && <ErrorNote message={error} />}
      {!data ? (
        <Spinner />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-surface-200 bg-white shadow-card">
          <table className="w-full text-sm">
            <thead className="bg-surface-50 text-left text-xs uppercase tracking-wide text-surface-500">
              <tr>
                <th className="px-4 py-3">Report</th>
                <th className="px-4 py-3">Tenant</th>
                <th className="px-4 py-3">Reporter</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100">
              {rows.map((f) => (
                <tr
                  key={`${f.tenantId}:${f.id}`}
                  className="cursor-pointer align-middle transition hover:bg-surface-50"
                  onClick={() => setDetailId({ tenantId: f.tenantId, id: f.id })}
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <TypeIcon type={f.type} />
                      <div className="min-w-0 max-w-md">
                        <div className="truncate font-medium text-surface-800">{f.description}</div>
                        {f.pageUrl && <div className="truncate text-xs text-surface-400">{f.pageUrl}</div>}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-surface-600">{f.tenantName ?? f.tenantId}</td>
                  <td className="px-4 py-3 text-surface-600">
                    {f.reporterEmail ?? f.reporterUserId ?? <span className="text-surface-400">anonymous</span>}
                  </td>
                  <td className="px-4 py-3"><StatusPill status={f.status} /></td>
                  <td className="whitespace-nowrap px-4 py-3 text-surface-500">{fmtDate(f.createdAt)}</td>
                  <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        className="btn-secondary"
                        title="View & manage"
                        onClick={() => setDetailId({ tenantId: f.tenantId, id: f.id })}
                      >
                        Manage
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-surface-500">
                    No feedback matches these filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <div className="flex items-center justify-between border-t border-surface-200 px-4 py-3 text-sm text-surface-500">
            <span>
              {search || status || type
                ? `${data.total} result${data.total === 1 ? '' : 's'}`
                : `${data.total} total`}
              {data.total > 0 ? ` · showing ${data.offset + 1}–${Math.min(data.offset + PAGE, data.total)}` : ''}
            </span>
            <div className="flex gap-2">
              <button className="btn-secondary" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
                Previous
              </button>
              <button className="btn-secondary" disabled={offset + PAGE >= data.total} onClick={() => setOffset(offset + PAGE)}>
                Next
              </button>
            </div>
          </div>
        </div>
      )}

      {detailId && (
        <DetailModal
          tenantId={detailId.tenantId}
          id={detailId.id}
          onClose={() => setDetailId(null)}
          onChanged={() => { setDetailId(null); load(); }}
          onFixMessage={setMessage}
        />
      )}

      {message && (
        <Modal title="Queued for the AI Fixer" onClose={() => setMessage(null)}>
          <p className="text-sm text-surface-700">{message}</p>
          <div className="mt-4 flex justify-end">
            <button className="btn-primary" onClick={() => setMessage(null)}>Got it</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function SummaryChip({
  label,
  count,
  status,
  active,
  onClick,
}: {
  label: string;
  count: number;
  status?: string;
  active: boolean;
  onClick: () => void;
}) {
  const dot = status ? (STATUS_STYLE[status] ?? '').split(' ')[1] : 'text-surface-500';
  return (
    <button
      onClick={onClick}
      className={
        'flex items-center gap-2 rounded-xl border px-3 py-2 text-sm transition ' +
        (active ? 'border-brand-500 bg-brand-50/60 text-brand-700 shadow-sm' : 'border-surface-200 bg-white text-surface-600 hover:bg-surface-50')
      }
    >
      {status && <span className={'text-lg leading-none ' + dot}>•</span>}
      <span className="font-medium capitalize">{label}</span>
      <span className="rounded-md bg-surface-100 px-1.5 py-0.5 text-xs font-bold text-surface-600">{count}</span>
    </button>
  );
}

function DetailModal({
  tenantId,
  id,
  onClose,
  onChanged,
  onFixMessage,
}: {
  tenantId: string;
  id: string;
  onClose: () => void;
  onChanged: () => void;
  onFixMessage: (m: string) => void;
}) {
  const [item, setItem] = useState<AdminFeedbackItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<null | 'save' | 'fix' | 'reject'>(null);

  useEffect(() => {
    getFeedback(tenantId, id)
      .then(({ feedback }) => {
        setItem(feedback);
        setStatus(feedback.status);
        setNote(feedback.resolutionLog ?? '');
      })
      .catch((e) => setError(e.message));
  }, [tenantId, id]);

  async function save() {
    setBusy('save');
    try {
      await setFeedbackStatus(tenantId, id, status, note.trim() || undefined);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  }
  async function fix() {
    setBusy('fix');
    try {
      const { message } = await fixFeedback(tenantId, id);
      onFixMessage(message);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  }
  async function reject() {
    setBusy('reject');
    try {
      await setFeedbackStatus(tenantId, id, 'failed', note.trim() ? `Rejected: ${note.trim()}` : 'Rejected by platform admin');
      onChanged();
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  }

  return (
    <Modal title="Feedback report" onClose={onClose} wide>
      {error && <ErrorNote message={error} />}
      {!item ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <TypeIcon type={item.type} />
            <span className="font-semibold text-surface-900">{item.tenantName ?? item.tenantId}</span>
            <StatusPill status={item.status} />
            <span className="text-surface-400">· {fmtDate(item.createdAt)}</span>
          </div>

          <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
            <Field k="Reporter" v={item.reporterEmail ?? item.reporterUserId ?? 'anonymous'} />
            <Field k="Page" v={item.pageUrl ?? '—'} />
          </dl>

          <div className="whitespace-pre-wrap rounded-xl bg-surface-50 px-4 py-3 text-sm text-surface-800">{item.description}</div>

          {item.screenshotUrl && (
            <div>
              <div className="mb-1 text-xs font-medium uppercase tracking-wide text-surface-400">Screenshot</div>
              <img
                src={item.screenshotUrl}
                alt="Reporter screenshot"
                className="max-h-80 w-full rounded-xl border border-surface-200 object-contain"
              />
            </div>
          )}

          <div className="rounded-xl border border-surface-200 p-4">
            <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-sm">
                <span className="mb-1 block font-medium text-surface-700">Status</span>
                <select className="field capitalize" value={status} onChange={(e) => setStatus(e.target.value)}>
                  {FEEDBACK_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="text-sm">
              <span className="mb-1 block font-medium text-surface-700">Resolution note</span>
              <textarea className="field" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional note…" />
            </label>
            <div className="mt-3 flex flex-wrap justify-end gap-2">
              <button className="btn-danger" disabled={busy !== null} onClick={reject}>
                {busy === 'reject' ? <Loader2 size={15} className="animate-spin" /> : <Ban size={15} />} Reject
              </button>
              <button className="btn-secondary" disabled={busy !== null} onClick={fix}>
                {busy === 'fix' ? <Loader2 size={15} className="animate-spin" /> : <Wrench size={15} />} Queue fix
              </button>
              <button
                className="btn-primary"
                disabled={busy !== null || (status === item.status && note === (item.resolutionLog ?? ''))}
                onClick={save}
              >
                {busy === 'save' ? <Loader2 size={15} className="animate-spin" /> : null} Save
              </button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

function Field({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-surface-500">{k}</dt>
      <dd className="truncate font-medium text-surface-800" title={v}>
        {v}
      </dd>
    </div>
  );
}
