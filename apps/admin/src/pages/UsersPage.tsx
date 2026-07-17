import { useCallback, useEffect, useState } from 'react';
import { api, ListUsersResult, ResetPasswordResponse, UserResponse } from '../api';
import { ErrorNote, Modal, PageHeader, Spinner, StatusBadge, fmtDate } from '../ui';

const PAGE = 20;

export function UsersPage() {
  const [data, setData] = useState<ListUsersResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [offset, setOffset] = useState(0);
  const [reset, setReset] = useState<{ user: UserResponse; result: ResetPasswordResponse } | null>(null);

  const load = useCallback(() => {
    setData(null);
    const q = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
    if (search.trim()) q.set('search', search.trim());
    if (status) q.set('status', status);
    api.get<ListUsersResult>(`/admin/users?${q.toString()}`).then(setData).catch((e) => setError(e.message));
  }, [search, status, offset]);

  useEffect(() => {
    load();
  }, [load]);

  async function toggleSuspend(u: UserResponse) {
    const path = u.isSuspended ? 'unsuspend' : 'suspend';
    await api.post(`/admin/users/${u.id}/${path}`, u.isSuspended ? undefined : { reason: 'Suspended from backoffice' });
    load();
  }
  async function resetPassword(u: UserResponse) {
    const result = await api.post<ResetPasswordResponse>(`/admin/users/${u.id}/reset-password`);
    setReset({ user: u, result });
  }

  return (
    <div>
      <PageHeader title="Users" subtitle="Every account across all tenants." />

      <div className="mb-4 flex flex-wrap gap-3">
        <input
          className="field max-w-xs"
          placeholder="Search email or name…"
          value={search}
          onChange={(e) => { setOffset(0); setSearch(e.target.value); }}
        />
        <select className="field max-w-[10rem]" value={status} onChange={(e) => { setOffset(0); setStatus(e.target.value); }}>
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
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
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Tenant</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100">
              {data.users.map((u) => (
                <tr key={u.id} className="hover:bg-surface-50">
                  <td className="px-4 py-3">
                    <span className="font-medium text-surface-800">{u.email}</span>
                    {u.isSuperAdmin && (
                      <span className="ml-2 rounded bg-brand-50 px-1.5 py-0.5 text-[10px] font-bold uppercase text-brand-700">
                        Owner
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-surface-600">{u.fullName ?? '—'}</td>
                  <td className="px-4 py-3 text-surface-600">{u.tenantName ?? u.tenantId ?? '—'}</td>
                  <td className="px-4 py-3 text-surface-600">{u.role ?? '—'}</td>
                  <td className="px-4 py-3"><StatusBadge suspended={u.isSuspended} /></td>
                  <td className="px-4 py-3 text-surface-500">{fmtDate(u.createdAt)}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-2">
                      <button className="btn-secondary" onClick={() => resetPassword(u)}>
                        Reset password
                      </button>
                      <button className={u.isSuspended ? 'btn-secondary' : 'btn-danger'} onClick={() => toggleSuspend(u)}>
                        {u.isSuspended ? 'Unsuspend' : 'Suspend'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {data.users.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-surface-500">
                    No users match these filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <div className="flex items-center justify-between border-t border-surface-200 px-4 py-3 text-sm text-surface-500">
            <span>
              {data.total} total · showing {data.offset + 1}–{Math.min(data.offset + PAGE, data.total)}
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

      {reset && (
        <Modal title="Temporary password" onClose={() => setReset(null)}>
          <p className="mb-3 text-sm text-surface-600">
            A new temporary password for <span className="font-medium">{reset.user.email}</span>. It is shown once — copy it now.
            {reset.result.emailed ? ' It was also emailed to the user.' : ' (Email delivery was unavailable.)'}
          </p>
          <div className="mb-4 select-all rounded-lg bg-surface-100 px-3 py-2 font-mono text-sm text-surface-900">
            {reset.result.temporaryPassword}
          </div>
          <div className="flex justify-end">
            <button className="btn-primary" onClick={() => setReset(null)}>
              Done
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
