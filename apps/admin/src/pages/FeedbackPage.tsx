import { useCallback, useEffect, useState } from 'react';
import { Bug, Image as ImageIcon, HelpCircle, Ban, Loader2, Search, Camera } from 'lucide-react';
import {
  AdminFeedbackItem,
  FEEDBACK_STATUSES,
  ListFeedbackResult,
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
    // Clear any previous failure, or a one-off network error stays pinned to the
    // top of the page for the rest of the session even once loading succeeds.
    setError(null);
    listFeedback({ search: search || undefined, status: status || undefined, type: type || undefined, limit: PAGE, offset })
      .then(setData)
      .catch((e) => setError(e.message));
  }, [search, status, type, offset]);

  useEffect(() => {
    load();
  }, [load]);

  // NOTE: there is deliberately NO "Fix" action on this page. Queueing an item
  // sent it to `analyzing` and asked the AI Fixer to write code from
  // user-submitted text; triage here is status-only. The backend
  // (POST /admin/feedback/:tenant/:id/fix → adminQueueFeedbackFix → the
  // feedback plugin's queueForFix op) is intentionally left in place for the
  // automation watcher — do not re-add a UI trigger for it.

  const counts = data?.statusCounts ?? {};
  const totalAll = Object.values(counts).reduce((a, b) => a + b, 0);
  const rows = data?.items ?? [];

  return (
    <div>
      <PageHeader title="Feedback" subtitle="Problem reports across every client — triage, fix, or reject." />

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
            placeholder="Search report, reporter, client, or page…"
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
          {/*
            The table must scroll, not clip. `overflow-hidden` above is what
            gives the card its rounded corners, but on its own it also CUT OFF
            every column past the container width — at 1440px the Manage buttons
            were sliced in half, and below ~1100px Reporter/Status/Created/
            Actions vanished entirely with no scrollbar to reach them (the app
            shell is `overflow-x-hidden`, so the page could not scroll either).
            A dedicated scroll container + an explicit min-width keeps the
            columns legible and always reachable.
          */}
          <div className="overflow-x-auto">
          {/*
            `table-fixed` + explicit widths, so the layout is decided by the
            COLUMNS and not by the longest cell text. With auto layout the table
            sized itself to its content (1137px inside a 1102px card), which
            pushed Actions out of sight on first paint; now Report simply absorbs
            whatever space is left and truncates. min-w keeps it readable on
            narrow screens, where the scroll container takes over.
          */}
          <table className="w-full min-w-[54rem] table-fixed text-sm">
            <thead className="bg-surface-50 text-left text-xs uppercase tracking-wide text-surface-500">
              <tr>
                <th className="px-4 py-3">Report</th>
                <th className="w-[11rem] px-4 py-3">Client</th>
                <th className="w-[13rem] px-4 py-3">Reporter</th>
                <th className="w-[7.5rem] px-4 py-3">Status</th>
                <th className="w-[7.5rem] px-4 py-3">Created</th>
                <th className="w-[7.5rem] px-4 py-3 text-right">Actions</th>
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
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-medium text-surface-800" title={f.description}>
                            {f.description}
                          </span>
                          {/* The API already returns `hasScreenshot` (the list
                              deliberately omits the ~70 KB data URI itself), but
                              nothing surfaced it — so the only way to find the
                              reports with a screenshot was to open every row.
                              The image is the most useful triage artifact there
                              is, so flag it here. */}
                          {f.hasScreenshot && (
                            <Camera size={14} className="shrink-0 text-surface-400" aria-label="Has a screenshot" />
                          )}
                        </div>
                        {f.pageUrl && <div className="truncate text-xs text-surface-400">{f.pageUrl}</div>}
                      </div>
                    </div>
                  </td>
                  {/* truncate, not wrap: "iTeam University" was breaking onto a
                      second line and making every row taller than it needed to
                      be. A longer tenant name now ellipsises with a tooltip. */}
                  <td className="truncate px-4 py-3 text-surface-600" title={f.tenantName ?? f.tenantId}>
                    {f.tenantName ?? f.tenantId}
                  </td>
                  <td className="px-4 py-3 text-surface-600">
                    {(f.reporterEmail ?? f.reporterUserId) ? (
                      <span className="block truncate" title={f.reporterEmail ?? f.reporterUserId ?? ''}>
                        {f.reporterEmail ?? f.reporterUserId}
                      </span>
                    ) : (
                      <span className="text-surface-400">anonymous</span>
                    )}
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
          </div>
          {/* Outside the scroll container: the pager stays put while the table
              scrolls sideways. */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-200 px-4 py-3 text-sm text-surface-500">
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
        />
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
}: {
  tenantId: string;
  id: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [item, setItem] = useState<AdminFeedbackItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [note, setNote] = useState('');
  const [zoom, setZoom] = useState(false);
  const [busy, setBusy] = useState<null | 'save' | 'reject'>(null);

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
              <div className="mb-1 flex items-center justify-between text-xs font-medium uppercase tracking-wide text-surface-400">
                <span>Screenshot</span>
                <button type="button" className="normal-case text-brand-600 hover:underline" onClick={() => setZoom((z) => !z)}>
                  {zoom ? 'Shrink' : 'Expand'}
                </button>
              </div>
              {/* Click to expand: at max-h-80 a full-page capture is scaled down
                  so far that the UI detail being reported is unreadable. A data:
                  URI cannot be opened in a new tab (browsers block top-level
                  data: navigation), so toggle the height in place instead. */}
              <img
                src={item.screenshotUrl}
                alt="Reporter screenshot"
                onClick={() => setZoom((z) => !z)}
                className={
                  'w-full rounded-xl border border-surface-200 object-contain ' +
                  (zoom ? 'cursor-zoom-out' : 'max-h-80 cursor-zoom-in')
                }
              />
            </div>
          )}

          <div className="rounded-xl border border-surface-200 p-4">
            {/* A single control never needed a 2-column grid — it just left a
                dead half-row next to the Status select. */}
            <label className="mb-3 block text-sm sm:max-w-xs">
              <span className="mb-1 block font-medium text-surface-700">Status</span>
              <select className="field capitalize" value={status} onChange={(e) => setStatus(e.target.value)}>
                {FEEDBACK_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block font-medium text-surface-700">Resolution note</span>
              {/* rows=2 cut existing notes off mid-word: the AI Fixer writes a
                  full sentence here, so show it without forcing a scroll. */}
              <textarea className="field" rows={4} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional note…" />
            </label>
            <div className="mt-3 flex flex-wrap justify-end gap-2">
              <button className="btn-danger" disabled={busy !== null} onClick={reject}>
                {busy === 'reject' ? <Loader2 size={15} className="animate-spin" /> : <Ban size={15} />} Reject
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
  // Label above value: `justify-between` pushed the two to opposite edges of the
  // column, leaving a gap wide enough that the pair stopped reading as one item.
  return (
    <div className="min-w-0">
      <dt className="text-xs uppercase tracking-wide text-surface-400">{k}</dt>
      <dd className="truncate font-medium text-surface-800" title={v}>
        {v}
      </dd>
    </div>
  );
}
