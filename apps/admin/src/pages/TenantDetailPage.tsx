import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { api, TenantResponse, TenantUsageResponse } from '../api';
import { ErrorNote, Spinner, StatusBadge, TenantLogo, TierBadge, fmtDate } from '../ui';
import { TenantUsersCard } from '../components/TenantUsersCard';

export function TenantDetailPage() {
  const { id = '' } = useParams();
  const [tenant, setTenant] = useState<TenantResponse | null>(null);
  const [usage, setUsage] = useState<TenantUsageResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      api.get<{ tenant: TenantResponse }>(`/admin/tenants/${id}`),
      api.get<{ usage: TenantUsageResponse }>(`/admin/tenants/${id}/usage`),
    ])
      .then(([t, u]) => {
        setTenant(t.tenant);
        setUsage(u.usage);
      })
      .catch((e) => setError(e.message));
  }, [id]);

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
  const cap = (v: number | null) => (v === null ? 'Unlimited' : String(v));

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
        <div className="flex items-center gap-2">
          <TierBadge tier={tenant.subscriptionTier} />
          <StatusBadge suspended={tenant.isSuspended} status={tenant.status} daysRemaining={tenant.daysRemaining} />
        </div>
      </div>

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
          <dl className="space-y-2 text-sm">
            <Row k="Users" v={String(usage.userCount)} />
            <Row k="Students" v={`${usage.studentCount} / ${cap(usage.limits.maxStudents)}`} />
            <Row k="Teachers" v={`${usage.teacherCount} / ${cap(usage.limits.maxTeachers)}`} />
            <Row k="Classes" v={`${usage.classCount} / ${cap(usage.limits.maxClasses)}`} />
          </dl>
          <Link to="/tenants" className="mt-4 inline-block text-sm font-medium text-brand-600 hover:underline">
            Manage suspension &amp; tier on the clients list →
          </Link>
        </div>
      </div>

      <div className="mt-6">
        <TenantUsersCard tenantId={tenant.id} />
      </div>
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
