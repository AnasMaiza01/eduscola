import { useCallback, useEffect, useState } from 'react';
import { api, ListUsersResult, ResetPasswordResponse, UserResponse } from '../api';
import { ErrorNote, Modal, Spinner, StatusBadge, fmtDate } from '../ui';

const PAGE = 10;

/**
 * The accounts attached to one client, on its detail page. Filtering is done by
 * core on MEMBERSHIP (user_tenants, 0036), so a person enrolled here from another
 * home school is listed too — hence the "Added account" badge, which compares the
 * row's HOME tenant to the one being viewed.
 */
export function TenantUsersCard({ tenantId }: { tenantId: string }) {
  const [data, setData] = useState<ListUsersResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [reset, setReset] = useState<{ user: UserResponse; result: ResetPasswordResponse } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    setData(null);
    setError(null);
    const q = new URLSearchParams({ tenantId, limit: String(PAGE), offset: String(offset) });
    if (search.trim()) q.set('search', search.trim());
    api
      .get<ListUsersResult>(`/admin/users?${q.toString()}`)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [tenantId, search, offset]);

  useEffect(() => {
    load();
  }, [load]);

  async function toggleSuspend(u: UserResponse) {
    setBusy(u.id);
    try {
      const path = u.isSuspended ? 'unsuspend' : 'suspend';
      await api.post(`/admin/users/${u.id}/${path}`, u.isSuspended ? undefined : { reason: 'Suspended from backoffice' });
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function resetPassword(u: UserResponse) {
    setBusy(u.id);
    try {
      const result = await api.post<ResetPasswordResponse>(`/admin/users/${u.id}/reset-password`);
      setReset({ user: u, result });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const page = Math.floor(offset / PAGE) + 1;
  const totalPages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1;

  return (
    <div className="card">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold text-surface-900">
          Users{data ? <span className="ml-2 text-sm font-normal text-surface-500">{data.total} total</span> : null}
        </h2>
        <input
          className="field max-w-xs"
          placeholder="Search email or name…"
          value={search}
          onChange={(e) => {
            setOffset(0);
            setSearch(e.target.value);
          }}
        />
      </div>

      {error && <ErrorNote message={error} />}

      {!data ? (
        <Spinner />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-surface-500">
              <tr>
                <th className="py-2 pr-4">Email</th>
                <th className="py-2 pr-4">Name</th>
                <th className="py-2 pr-4">Role</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4">Created</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100">
              {data.users.map((u) => (
                <tr key={u.id} className="hover:bg-surface-50">
                  <td className="py-2 pr-4">
                    <span className="font-medium text-surface-800">{u.email}</span>
                    {u.isSuperAdmin && (
                      <span className="ml-2 rounded bg-brand-50 px-1.5 py-0.5 text-[10px] font-bold uppercase text-brand-700">
                        Owner
                      </span>
                    )}
                    {u.tenantId && u.tenantId !== tenantId && (
                      <span className="ml-2 rounded bg-surface-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-surface-600">
                        Added account
                      </span>
                    )}
                  </td>
                  <td className="py-2 pr-4 text-surface-600">{u.fullName ?? '—'}</td>
                  <td className="py-2 pr-4 text-surface-600">{u.role ?? '—'}</td>
                  <td className="py-2 pr-4">
                    <StatusBadge suspended={u.isSuspended} />
                  </td>
                  <td className="py-2 pr-4 text-surface-500">{fmtDate(u.createdAt)}</td>
                  <td className="py-2">
                    <div className="flex justify-end gap-2">
                      <button className="btn-secondary" disabled={busy === u.id} onClick={() => resetPassword(u)}>
                        Reset password
                      </button>
                      <button
                        className={u.isSuspended ? 'btn-secondary' : 'btn-danger'}
                        disabled={busy === u.id}
                        onClick={() => toggleSuspend(u)}
                      >
                        {u.isSuspended ? 'Unsuspend' : 'Suspend'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {data.users.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-surface-500">
                    {search.trim() ? 'No users match this search.' : 'This client has no user accounts yet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-surface-100 pt-3 text-sm text-surface-500">
            <span>
              {data.total === 0
                ? 'No users'
                : `Showing ${data.offset + 1}–${Math.min(data.offset + data.users.length, data.total)} of ${data.total}`}
              {totalPages > 1 && ` · page ${page} of ${totalPages}`}
            </span>
            <div className="flex gap-2">
              <button className="btn-secondary" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
                Previous
              </button>
              <button
                className="btn-secondary"
                disabled={offset + PAGE >= data.total}
                onClick={() => setOffset(offset + PAGE)}
              >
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
