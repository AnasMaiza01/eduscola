import { useCallback, useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { api, downloadAuditCsv, ListAuditResult } from '../api';
import { ErrorNote, PageHeader, Spinner, useDebounced } from '../ui';

const PAGE = 50;

export function AuditPage() {
  const [data, setData] = useState<ListAuditResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [showTechnical, setShowTechnical] = useState(false);
  const [actor, setActor] = useState('');
  const [action, setAction] = useState('');
  const [target, setTarget] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  // Typed filters wait for a pause before querying; the page resets in the same tick.
  const resetPage = () => setOffset(0);
  const actorQ = useDebounced(actor, resetPage);
  const actionQ = useDebounced(action, resetPage);
  const targetQ = useDebounced(target, resetPage);
  const latest = useRef(0);
  const filtered = Boolean(actor || action || target || from || to);
  const [exporting, setExporting] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);

  /** The filters currently applied (typed ones as settled), shared by the list and the export. */
  function filterParams(): URLSearchParams {
    const q = new URLSearchParams();
    if (showTechnical) q.set('excludeTechnical', 'false');
    if (actorQ.trim()) q.set('actor', actorQ.trim());
    if (actionQ.trim()) q.set('action', actionQ.trim());
    if (targetQ.trim()) q.set('target', targetQ.trim());
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    return q;
  }

  async function exportCsv() {
    setExporting(true);
    setExportNote(null);
    setError(null);
    try {
      const { rows, total } = await downloadAuditCsv(filterParams());
      setExportNote(
        rows < total
          ? `Exported the ${rows} most recent of ${total} matching entries — narrow the filters to get the rest.`
          : `Exported ${rows} ${rows === 1 ? 'entry' : 'entries'}.`,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setExporting(false);
    }
  }

  const load = useCallback(() => {
    setData(null);
    setError(null);
    const id = ++latest.current;
    const q = filterParams();
    q.set('limit', String(PAGE));
    q.set('offset', String(offset));
    api
      .get<ListAuditResult>(`/admin/audit?${q.toString()}`)
      .then((d) => { if (id === latest.current) setData(d); })
      .catch((e) => { if (id === latest.current) setError(e.message); });
  }, [offset, showTechnical, actorQ, actionQ, targetQ, from, to]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <PageHeader title="Audit Log" subtitle="Every super-admin action — who, what, when, and the target." />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <input className="field max-w-[13rem]" placeholder="Actor email…" value={actor} onChange={(e) => setActor(e.target.value)} />
        <input className="field max-w-[13rem]" placeholder="Action…" value={action} onChange={(e) => setAction(e.target.value)} />
        <input className="field max-w-[13rem]" placeholder="Target type or id…" value={target} onChange={(e) => setTarget(e.target.value)} />
        <label className="text-xs text-surface-500">
          From
          <input type="date" className="field mt-0.5 block" value={from} max={to || undefined} onChange={(e) => { setOffset(0); setFrom(e.target.value); }} />
        </label>
        <label className="text-xs text-surface-500">
          To
          <input type="date" className="field mt-0.5 block" value={to} min={from || undefined} onChange={(e) => { setOffset(0); setTo(e.target.value); }} />
        </label>
        {filtered && (
          <button
            className="btn-secondary"
            onClick={() => { setOffset(0); setActor(''); setAction(''); setTarget(''); setFrom(''); setTo(''); }}
          >
            Clear filters
          </button>
        )}
        <button className="btn-secondary ml-auto" onClick={exportCsv} disabled={exporting}>
          <Download size={16} /> {exporting ? 'Exporting…' : 'Export CSV'}
        </button>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-surface-500">
          <input
            type="checkbox"
            checked={showTechnical}
            onChange={(e) => {
              setOffset(0);
              setShowTechnical(e.target.checked);
            }}
            className="h-3.5 w-3.5 accent-brand-600"
          />
          Show technical logs
        </label>
      </div>
      {exportNote && <p className="mb-3 text-sm text-surface-500">{exportNote}</p>}
      {error && <ErrorNote message={error} />}
      {!data ? (
        <Spinner />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-surface-200 bg-white shadow-card">
          <table className="w-full min-w-[52rem] text-sm">
            <thead className="bg-surface-50 text-left text-xs uppercase tracking-wide text-surface-500">
              <tr>
                <th className="px-4 py-3">When</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Target</th>
                <th className="px-4 py-3">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100">
              {data.entries.map((e) => (
                <tr key={e.id} className="align-top hover:bg-surface-50">
                  <td className="whitespace-nowrap px-4 py-3 text-surface-500">{new Date(e.createdAt).toLocaleString()}</td>
                  <td className="px-4 py-3 text-surface-700">{e.actorEmail ?? e.actorUserId ?? '—'}</td>
                  <td className="px-4 py-3">
                    <span className="rounded bg-surface-100 px-2 py-0.5 font-mono text-xs text-surface-700">{e.action}</span>
                  </td>
                  <td className="px-4 py-3 text-surface-600">
                    {e.targetType ? `${e.targetType}: ${e.targetId ?? '—'}` : '—'}
                  </td>
                  <td className="px-4 py-3 text-xs text-surface-600">
                    <AuditDetail detail={e.detail} />
                  </td>
                </tr>
              ))}
              {data.entries.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-surface-500">
                    {filtered ? 'No audit entries match these filters.' : 'No audit entries yet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <div className="flex items-center justify-between border-t border-surface-200 px-4 py-3 text-sm text-surface-500">
            <span>{data.total} total</span>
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
    </div>
  );
}

/** "key: value" pairs instead of a JSON blob; nested values stay compact JSON. */
function AuditDetail({ detail }: { detail: Record<string, unknown> | null }) {
  const entries = detail ? Object.entries(detail).filter(([, v]) => v !== null && v !== undefined && v !== '') : [];
  if (entries.length === 0) return <span className="text-surface-400">—</span>;
  return (
    <dl className="space-y-0.5">
      {entries.map(([k, v]) => (
        <div key={k} className="flex gap-1.5">
          <dt className="shrink-0 text-surface-400">{k.replace(/_/g, ' ')}:</dt>
          <dd className="min-w-0 break-words text-surface-700">
            {typeof v === 'object' ? JSON.stringify(v) : String(v)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
