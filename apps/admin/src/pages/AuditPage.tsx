import { useCallback, useEffect, useState } from 'react';
import { api, ListAuditResult } from '../api';
import { ErrorNote, PageHeader, Spinner } from '../ui';

const PAGE = 50;

export function AuditPage() {
  const [data, setData] = useState<ListAuditResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [showTechnical, setShowTechnical] = useState(false);

  const load = useCallback(() => {
    setData(null);
    setError(null);
    api
      .get<ListAuditResult>(`/admin/audit?limit=${PAGE}&offset=${offset}${showTechnical ? '&excludeTechnical=false' : ''}`)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [offset, showTechnical]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <PageHeader title="Audit Log" subtitle="Every super-admin action — who, what, when, and the target." />
      <div className="mb-4 flex items-center justify-end">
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
                    No audit entries yet.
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
