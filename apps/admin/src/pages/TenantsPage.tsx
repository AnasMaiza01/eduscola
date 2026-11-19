import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { api, ListTenantsResult, SUBSCRIPTION_TIERS, TenantResponse } from '../api';
import { ErrorNote, useDebounced, Modal, PageHeader, Spinner, StatusBadge, TenantLogo, TierBadge, fmtDate, schoolCode } from '../ui';
import { CreateTenantModal } from '../components/CreateTenantModal';

const PAGE = 20;

export function TenantsPage() {
  const [data, setData] = useState<ListTenantsResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const query = useDebounced(search, () => setOffset(0));
  // Only the latest request may update the table (a slow earlier one must not overwrite it).
  const latest = useRef(0);
  const [status, setStatus] = useState('');
  const [tier, setTier] = useState('');
  const [offset, setOffset] = useState(0);
  const [modal, setModal] = useState<
    { kind: 'suspend' | 'tier' | 'delete' | 'restore'; tenant: TenantResponse } | null
  >(null);
  const [createOpen, setCreateOpen] = useState(false);

  const load = useCallback(() => {
    setData(null);
    setError(null);
    const id = ++latest.current;
    const q = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
    if (query.trim()) q.set('search', query.trim());
    if (status) q.set('status', status);
    if (tier) q.set('tier', tier);
    api
      .get<ListTenantsResult>(`/admin/tenants?${q.toString()}`)
      .then((d) => { if (id === latest.current) setData(d); })
      .catch((e) => { if (id === latest.current) setError(e.message); });
  }, [query, status, tier, offset]);

  useEffect(() => {
    load();
  }, [load]);

  async function unsuspend(t: TenantResponse) {
    setError(null);
    try {
      await api.post(`/admin/tenants/${t.id}/unsuspend`);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div>
      <PageHeader
        title="Clients"
        subtitle="Every organization on the platform."
        actions={
          <button className="btn-primary" onClick={() => setCreateOpen(true)}>
            <Plus size={16} /> Create client
          </button>
        }
      />

      <div className="mb-4 flex flex-wrap gap-3">
        <input
          className="field max-w-xs"
          placeholder="Search code or name…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select className="field max-w-[10rem]" value={status} onChange={(e) => { setOffset(0); setStatus(e.target.value); }}>
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
        </select>
        <select className="field max-w-[10rem]" value={tier} onChange={(e) => { setOffset(0); setTier(e.target.value); }}>
          <option value="">All tiers</option>
          {SUBSCRIPTION_TIERS.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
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
                <th className="px-4 py-3">Code</th>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Tier</th>
                <th className="px-4 py-3">Users</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100">
              {data.tenants.map((t) => (
                <tr key={t.id} className="hover:bg-surface-50">
                  <td className="px-4 py-3 font-mono text-xs text-surface-700">{schoolCode(t.code)}</td>
                  <td className="px-4 py-3">
                    <Link to={`/tenants/${t.id}`} className="flex items-center gap-2.5 font-medium text-brand-700 hover:underline">
                      <TenantLogo logoUrl={t.logoUrl} name={t.name} />
                      {t.name}
                    </Link>
                  </td>
                  <td className="px-4 py-3 capitalize text-surface-600">{t.type?.replace(/_/g, ' ') ?? '—'}</td>
                  <td className="px-4 py-3"><TierBadge tier={t.subscriptionTier} /></td>
                  <td className="px-4 py-3 text-surface-700">{t.userCount}</td>
                  <td className="px-4 py-3"><StatusBadge suspended={t.isSuspended} status={t.status} daysRemaining={t.daysRemaining} /></td>
                  <td className="px-4 py-3 text-surface-500">{fmtDate(t.createdAt)}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-2">
                      {t.status === 'deleted_pending' ? (
                        <button className="btn-secondary" onClick={() => setModal({ kind: 'restore', tenant: t })}>
                          Restore
                        </button>
                      ) : t.status === 'deleted_expired' ? (
                        <span className="text-xs italic text-surface-400">purge pending</span>
                      ) : (
                        <>
                          <button className="btn-secondary" onClick={() => setModal({ kind: 'tier', tenant: t })}>
                            Tier
                          </button>
                          {t.isSuspended ? (
                            <button className="btn-secondary" onClick={() => unsuspend(t)}>
                              Unsuspend
                            </button>
                          ) : (
                            <button className="btn-danger" onClick={() => setModal({ kind: 'suspend', tenant: t })}>
                              Suspend
                            </button>
                          )}
                          <button className="btn-danger" onClick={() => setModal({ kind: 'delete', tenant: t })}>
                            Delete
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {data.tenants.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-surface-500">
                    No clients match these filters.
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

      {modal?.kind === 'suspend' && (
        <SuspendModal tenant={modal.tenant} onClose={() => setModal(null)} onDone={() => { setModal(null); load(); }} />
      )}
      {modal?.kind === 'tier' && (
        <TierModal tenant={modal.tenant} onClose={() => setModal(null)} onDone={() => { setModal(null); load(); }} />
      )}
      {modal?.kind === 'delete' && (
        <DeleteModal tenant={modal.tenant} onClose={() => setModal(null)} onDone={() => { setModal(null); load(); }} />
      )}
      {modal?.kind === 'restore' && (
        <RestoreModal tenant={modal.tenant} onClose={() => setModal(null)} onDone={() => { setModal(null); load(); }} />
      )}
      {createOpen && (
        <CreateTenantModal
          onClose={() => { setCreateOpen(false); load(); }}
        />
      )}
    </div>
  );
}

function SuspendModal({ tenant, onClose, onDone }: { tenant: TenantResponse; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={`Suspend ${tenant.name}`} onClose={onClose}>
      <p className="mb-3 text-sm text-surface-600">
        Members will be unable to sign in until you reactivate the organization. Platform owners are unaffected.
      </p>
      <textarea className="field mb-3" rows={3} placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
      {error && <div className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      <div className="flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button
          className="btn-danger"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api.post(`/admin/tenants/${tenant.id}/suspend`, { reason: reason.trim() || undefined });
              onDone();
            } catch (e) {
              setError((e as Error).message);
              setBusy(false);
            }
          }}
        >
          Suspend client
        </button>
      </div>
    </Modal>
  );
}

function TierModal({ tenant, onClose, onDone }: { tenant: TenantResponse; onClose: () => void; onDone: () => void }) {
  const [tier, setTier] = useState(tenant.subscriptionTier);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={`Change subscription — ${tenant.name}`} onClose={onClose}>
      <label className="mb-1 block text-sm font-medium text-surface-700">Subscription tier</label>
      <select className="field mb-4 capitalize" value={tier} onChange={(e) => setTier(e.target.value)}>
        {SUBSCRIPTION_TIERS.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </select>
      {error && <div className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      <div className="flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button
          className="btn-primary"
          disabled={busy || tier === tenant.subscriptionTier}
          onClick={async () => {
            setBusy(true);
            try {
              await api.put(`/admin/tenants/${tenant.id}/subscription`, { tier });
              onDone();
            } catch (e) {
              setError((e as Error).message);
              setBusy(false);
            }
          }}
        >
          Save
        </button>
      </div>
    </Modal>
  );
}

function DeleteModal({ tenant, onClose, onDone }: { tenant: TenantResponse; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={`Delete ${tenant.name}`} onClose={onClose}>
      <p className="mb-3 text-sm text-surface-600">
        Are you sure you want to delete {tenant.name}? This action can be undone within 15 days. Members are locked
        out immediately.
      </p>
      {error && <div className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      <div className="flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button
          className="btn-danger"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api.del(`/admin/tenants/${tenant.id}`);
              onDone();
            } catch (e) {
              setError((e as Error).message);
              setBusy(false);
            }
          }}
        >
          Delete client
        </button>
      </div>
    </Modal>
  );
}

function RestoreModal({ tenant, onClose, onDone }: { tenant: TenantResponse; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={`Restore ${tenant.name}`} onClose={onClose}>
      <p className="mb-3 text-sm text-surface-600">
        Are you sure you want to restore {tenant.name}? All data will be accessible again.
      </p>
      {error && <div className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      <div className="flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button
          className="btn-primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api.post(`/admin/tenants/${tenant.id}/restore`);
              onDone();
            } catch (e) {
              setError((e as Error).message);
              setBusy(false);
            }
          }}
        >
          Restore client
        </button>
      </div>
    </Modal>
  );
}
