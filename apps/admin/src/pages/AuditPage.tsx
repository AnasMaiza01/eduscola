import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ListAuditResult } from '../api';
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

  const load = useCallback(() => {
    setData(null);
    setError(null);
    const id = ++latest.current;
    const q = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
    if (showTechnical) q.set('excludeTechnical', 'false');
    if (actorQ.trim()) q.set('actor', actorQ.trim());
    if (actionQ.trim()) q.set('action', actionQ.trim());
    if (targetQ.trim()) q.set('target', targetQ.trim());
    if (from) q.set('from', from);
    if (to) q.set('to', to);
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
        <label className="ml-auto flex cursor-pointer items-center gap-2 text-sm text-surface-500">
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
      {error && <ErrorNote message={error} />}
      {!data ? (
        <Spinner />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-surface-200 bg-white shadow-card">
          <table className="w-full text-sm">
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
                  <td className="px-4 py-3 font-mono text-xs text-surface-500">
                    {e.detail && Object.keys(e.detail).length ? JSON.stringify(e.detail) : '—'}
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
