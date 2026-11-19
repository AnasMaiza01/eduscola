import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ListUsersResult, ResetPasswordResponse, UserResponse } from '../api';
import { ErrorNote, useDebounced, Modal, PageHeader, Spinner, StatusBadge, fmtDate } from '../ui';

const PAGE = 20;

export function UsersPage() {
  const [data, setData] = useState<ListUsersResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const query = useDebounced(search, () => setOffset(0));
  // Only the latest request may update the table (a slow earlier one must not overwrite it).
  const latest = useRef(0);
  const [status, setStatus] = useState('');
  const [offset, setOffset] = useState(0);
  const [reset, setReset] = useState<{ user: UserResponse; result: ResetPasswordResponse } | null>(null);
  // Which destructive action is awaiting confirmation (nothing fires on the first click).
  const [pending, setPending] = useState<{ kind: 'suspend' | 'reset'; user: UserResponse } | null>(null);

  const load = useCallback(() => {
    setData(null);
    setError(null);
    const id = ++latest.current;
    const q = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
    if (query.trim()) q.set('search', query.trim());
    if (status) q.set('status', status);
    api.get<ListUsersResult>(`/admin/users?${q.toString()}`).then((d) => { if (id === latest.current) setData(d); })
      .catch((e) => { if (id === latest.current) setError(e.message); });
  }, [query, status, offset]);

  useEffect(() => {
    load();
  }, [load]);

  async function unsuspend(u: UserResponse) {
    setError(null);
    try {
      await api.post(`/admin/users/${u.id}/unsuspend`);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div>
      <PageHeader title="Users" subtitle="Every account across all clients." />

      <div className="mb-4 flex flex-wrap gap-3">
        <input
          className="field max-w-xs"
          placeholder="Search email or name…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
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
        <div className="overflow-x-auto rounded-2xl border border-surface-200 bg-white shadow-card">
          <table className="w-full min-w-[52rem] text-sm">
            <thead className="bg-surface-50 text-left text-xs uppercase tracking-wide text-surface-500">
              <tr>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Client</th>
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
                    <Link to={`/users/${u.id}`} className="font-medium text-brand-700 hover:underline">{u.email}</Link>
                    {u.isSuperAdmin && (
                      <span className="ml-2 rounded bg-brand-50 px-1.5 py-0.5 text-[10px] font-bold uppercase text-brand-700">
                        Owner
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-surface-600">{u.fullName ?? '—'}</td>
                  <td className="px-4 py-3 text-surface-600">
                    {u.tenantName ?? u.tenantId ?? '—'}
                    {(u.schoolCount ?? 0) > 1 && (
                      <Link
                        to={`/users/${u.id}`}
                        className="ml-2 rounded-full bg-surface-100 px-2 py-0.5 text-[11px] font-semibold text-surface-600 hover:bg-surface-200"
                        title="Belongs to several schools"
                      >
                        +{(u.schoolCount ?? 1) - 1} more
                      </Link>
                    )}
                  </td>
                  <td className="px-4 py-3 text-surface-600">{u.role ?? '—'}</td>
                  <td className="px-4 py-3"><StatusBadge suspended={u.isSuspended} /></td>
                  <td className="px-4 py-3 text-surface-500">{fmtDate(u.createdAt)}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-2">
                      <button className="btn-secondary" onClick={() => setPending({ kind: 'reset', user: u })}>
                        Reset password
                      </button>
                      <button
                        className={u.isSuspended ? 'btn-secondary' : 'btn-danger'}
                        onClick={() => (u.isSuspended ? unsuspend(u) : setPending({ kind: 'suspend', user: u }))}
                      >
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

      {pending?.kind === 'suspend' && (
        <SuspendUserModal
          user={pending.user}
          onClose={() => setPending(null)}
          onDone={() => { setPending(null); load(); }}
        />
      )}
      {pending?.kind === 'reset' && (
        <ResetPasswordModal
          user={pending.user}
          onClose={() => setPending(null)}
          onDone={(result) => { setReset({ user: pending.user, result }); setPending(null); }}
        />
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

function SuspendUserModal({ user, onClose, onDone }: { user: UserResponse; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = reason.trim();
  return (
    <Modal title={`Suspend ${user.email}`} onClose={onClose}>
      <p className="mb-3 text-sm text-surface-600">
        The user is signed out everywhere and cannot sign in until you unsuspend the account. The reason is kept in the
        audit log.
      </p>
      <label className="mb-1 block text-sm font-medium text-surface-700">Reason</label>
      <textarea
        className="field mb-3"
        rows={3}
        maxLength={500}
        autoFocus
        placeholder="Why is this account being suspended?"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      {error && <div className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      <div className="flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button
          className="btn-danger"
          disabled={busy || !trimmed}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await api.post(`/admin/users/${user.id}/suspend`, { reason: trimmed });
              onDone();
            } catch (e) {
              setError((e as Error).message);
              setBusy(false);
            }
          }}
        >
          Suspend user
        </button>
      </div>
    </Modal>
  );
}

function ResetPasswordModal({
  user,
  onClose,
  onDone,
}: {
  user: UserResponse;
  onClose: () => void;
  onDone: (result: ResetPasswordResponse) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={`Reset password — ${user.email}`} onClose={onClose}>
      <p className="mb-3 text-sm text-surface-600">
        This replaces the user's current password with a temporary one and signs them out of every session. The new
        password is shown once and emailed to them.
      </p>
      {error && <div className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      <div className="flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button
          className="btn-danger"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              onDone(await api.post<ResetPasswordResponse>(`/admin/users/${user.id}/reset-password`));
            } catch (e) {
              setError((e as Error).message);
              setBusy(false);
            }
          }}
        >
          Reset password
        </button>
      </div>
    </Modal>
  );
}
