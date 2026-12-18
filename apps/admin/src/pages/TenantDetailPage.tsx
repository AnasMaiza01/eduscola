import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft } from 'lucide-react';
import { api, TenantResponse, TenantUsageResponse } from '../api';
import { ErrorNote, Spinner, StatusBadge, TenantLogo, TierBadge, fmtBytes, fmtDate } from '../ui';
import { TenantUsersCard } from '../components/TenantUsersCard';
import { DeleteModal, RestoreModal, SuspendModal, TierModal } from '../components/TenantActionModals';

/** A usage figure at or above this share of its tier cap is flagged as near the limit. */
const NEAR_LIMIT = 0.8;

export function TenantDetailPage() {
  const { id = '' } = useParams();
  const [tenant, setTenant] = useState<TenantResponse | null>(null);
  const [usage, setUsage] = useState<TenantUsageResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [modal, setModal] = useState<'suspend' | 'tier' | 'delete' | 'restore' | null>(null);

  const load = useCallback(() => {
    Promise.all([
      api.get<{ tenant: TenantResponse }>(`/admin/tenants/${id}`),
      api.get<{ usage: TenantUsageResponse }>(`/admin/tenants/${id}/usage`),
    ])
      .then(([t, u]) => {
        setTenant(t.tenant);
        setUsage(u.usage);
        setError(null);
      })
      .catch((e) => setError(e.message));
  }, [id]);

  useEffect(load, [load]);

  async function unsuspend() {
    setActionError(null);
    try {
      await api.post(`/admin/tenants/${id}/unsuspend`);
      load();
    } catch (e) {
      setActionError((e as Error).message);
    }
  }

  if (error) return <ErrorNote message={error} />;
  if (!tenant || !usage) return <Spinner />;

  const info: [string, string][] = [
    ['Code', tenant.code],
    ['Type', tenant.type?.replace(/_/g, ' ') ?? '—'],
    ['Country', tenant.country ?? '—'],
    ['Timezone', tenant.timezone],
    ['Language', tenant.language ?? '—'],
    ['Created', fmtDate(tenant.createdAt)],
    ['Last change', fmtDate(tenant.updatedAt)],
  ];
  const meters: { label: string; used: number; max: number | null }[] = [
    { label: 'Students', used: usage.studentCount, max: usage.limits.maxStudents },
    { label: 'Teachers', used: usage.teacherCount, max: usage.limits.maxTeachers },
    { label: 'Classes', used: usage.classCount, max: usage.limits.maxClasses },
  ];
  const ratio = (m: { used: number; max: number | null }) => (m.max ? m.used / m.max : 0);
  const atLimit = meters.filter((m) => m.max !== null && m.used >= m.max);
  const nearLimit = meters.filter((m) => m.max !== null && m.used < m.max && ratio(m) >= NEAR_LIMIT);
  const lifecycle = tenant.status; // 'active' | 'suspended' | 'deleted_pending' | 'deleted_expired'

  return (
    <div>
      <Link to="/tenants" className="mb-4 inline-flex items-center gap-1 text-sm text-surface-500 hover:text-surface-800">
        <ArrowLeft size={16} /> Back to clients
      </Link>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-3">
          <TenantLogo logoUrl={tenant.logoUrl} name={tenant.name} size={12} />
          <h1 className="text-2xl font-bold text-surface-900">{tenant.name}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <TierBadge tier={tenant.subscriptionTier} />
          <StatusBadge suspended={tenant.isSuspended} status={tenant.status} daysRemaining={tenant.daysRemaining} />
        </div>
      </div>

      <div className="mb-6 flex flex-wrap items-center gap-2">
        {lifecycle === 'deleted_pending' ? (
          <button className="btn-secondary" onClick={() => setModal('restore')}>Restore</button>
        ) : lifecycle === 'deleted_expired' ? (
          <span className="text-sm italic text-surface-400">Deleted — purge pending</span>
        ) : (
          <>
            <button className="btn-secondary" onClick={() => setModal('tier')}>Change tier</button>
            {tenant.isSuspended ? (
              <button className="btn-secondary" onClick={unsuspend}>Unsuspend</button>
            ) : (
              <button className="btn-danger" onClick={() => setModal('suspend')}>Suspend</button>
            )}
            <button className="btn-danger" onClick={() => setModal('delete')}>Delete</button>
          </>
        )}
      </div>
      {actionError && <div className="mb-4"><ErrorNote message={actionError} /></div>}

      {(atLimit.length > 0 || nearLimit.length > 0) && (
        <div
          className={
            'mb-6 flex items-start gap-2 rounded-lg px-4 py-3 text-sm ' +
            (atLimit.length ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-800')
          }
        >
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span>
            {atLimit.length > 0 && (
              <>
                <strong>Limit reached:</strong> {atLimit.map((m) => m.label.toLowerCase()).join(', ')} — this client
                cannot add more until it moves to a higher tier.{' '}
              </>
            )}
            {nearLimit.length > 0 && (
              <>
                <strong>Close to the limit:</strong>{' '}
                {nearLimit.map((m) => `${m.label.toLowerCase()} (${Math.round(ratio(m) * 100)}%)`).join(', ')}.
              </>
            )}
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="card">
          <h2 className="mb-3 font-semibold text-surface-900">Details</h2>
          <dl className="space-y-2 text-sm">
            {info.map(([k, v]) => (
              <div key={k} className="flex justify-between">
                <dt className="text-surface-500">{k}</dt>
                <dd className="font-medium capitalize text-surface-800">{v}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="card">
          <h2 className="mb-3 font-semibold text-surface-900">Usage vs. limits</h2>
          <dl className="space-y-3 text-sm">
            <Row k="Users" v={String(usage.userCount)} />
            <Row k="Database" v={fmtBytes(tenant.dbSizeBytes)} />
            {meters.map((m) => (
              <Meter key={m.label} {...m} />
            ))}
          </dl>
        </div>
      </div>

      <div className="mt-6">
        <TenantUsersCard tenantId={tenant.id} />
      </div>

      {modal === 'suspend' && <SuspendModal tenant={tenant} onClose={() => setModal(null)} onDone={() => { setModal(null); load(); }} />}
      {modal === 'tier' && <TierModal tenant={tenant} onClose={() => setModal(null)} onDone={() => { setModal(null); load(); }} />}
      {modal === 'delete' && <DeleteModal tenant={tenant} onClose={() => setModal(null)} onDone={() => { setModal(null); load(); }} />}
      {modal === 'restore' && <RestoreModal tenant={tenant} onClose={() => setModal(null)} onDone={() => { setModal(null); load(); }} />}
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between">
      <dt className="text-surface-500">{k}</dt>
      <dd className="font-medium text-surface-800">{v}</dd>
    </div>
  );
}

function Meter({ label, used, max }: { label: string; used: number; max: number | null }) {
  const ratio = max ? used / max : 0;
  const tone = max === null ? '' : used >= max ? 'bg-red-500' : ratio >= NEAR_LIMIT ? 'bg-amber-500' : 'bg-brand-500';
  return (
    <div>
      <div className="flex justify-between">
        <dt className="text-surface-500">{label}</dt>
        <dd className="font-medium text-surface-800">
          {label === 'Students' && max === null ? `${used} · Unlimited students` : `${used} / ${max === null ? 'Unlimited' : max}`}
        </dd>
      </div>
      {max !== null && (
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-100" role="presentation">
          <div className={'h-full rounded-full ' + tone} style={{ width: `${Math.min(100, Math.round(ratio * 100))}%` }} />
        </div>
      )}
    </div>
  );
}
