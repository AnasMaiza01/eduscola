import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, Users, ShieldAlert, Activity } from 'lucide-react';
import { api, SystemStatsResponse, SystemHealthResponse, ListAuditResult } from '../api';
import { ErrorNote, PageHeader, Spinner, fmtDate, usePendingCounts } from '../ui';

export function DashboardPage() {
  const [stats, setStats] = useState<SystemStatsResponse | null>(null);
  const [health, setHealth] = useState<SystemHealthResponse | null>(null);
  const [audit, setAudit] = useState<ListAuditResult | null>(null);
  // Each call fails on its own: one error (e.g. a 403 for a restricted admin
  // profile) must not blank the sections that did load.
  const [errors, setErrors] = useState<{ stats?: string; health?: string; audit?: string }>({});
  const [done, setDone] = useState(false);
  const pending = usePendingCounts();

  useEffect(() => {
    const fail = (key: 'stats' | 'health' | 'audit') => (e: Error) =>
      setErrors((prev) => ({ ...prev, [key]: e.message }));
    Promise.all([
      api.get<{ stats: SystemStatsResponse }>('/admin/stats').then((r) => setStats(r.stats), fail('stats')),
      api.get<SystemHealthResponse>('/admin/health').then(setHealth, fail('health')),
      api.get<ListAuditResult>('/admin/audit?limit=8').then(setAudit, fail('audit')),
    ]).then(() => setDone(true));
  }, []);

  if (!done) return <Spinner />;

  const cards = [
    {
      label: 'Clients',
      value: stats?.totalTenants,
      sub: stats ? `${stats.suspendedTenants} suspended` : '',
      icon: Building2,
      error: errors.stats,
    },
    {
      label: 'Users',
      value: stats?.totalUsers,
      sub: stats ? `${stats.suspendedUsers} suspended` : '',
      icon: Users,
      error: errors.stats,
    },
    {
      label: 'Super admins',
      value: stats?.superAdmins,
      sub: stats ? 'platform owners' : '',
      icon: ShieldAlert,
      error: errors.stats,
    },
    {
      label: 'System',
      value: health?.status.toUpperCase(),
      sub: health ? `db ${health.services.database}` : '',
      icon: Activity,
      error: errors.health,
    },
  ];

  return (
    <div>
      <PageHeader title="Overview" subtitle="Platform-wide status at a glance." />
      {errors.health && <div className="mb-4"><ErrorNote message={`System health: ${errors.health}`} /></div>}
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        {[
          { to: '/plan-requests', label: 'Plan requests to review', n: pending['/plan-requests'] },
          { to: '/leads', label: 'New leads', n: pending['/leads'] },
          { to: '/feedback', label: 'Open feedback', n: pending['/feedback'] },
        ]
          .filter((x) => x.n !== undefined)
          .map((x) => (
            <Link
              key={x.to}
              to={x.to}
              className={'card flex items-center justify-between transition hover:border-brand-300 ' + (x.n ? 'border-brand-200' : '')}
            >
              <span className="text-sm font-medium text-surface-600">{x.label}</span>
              <span className={'text-2xl font-bold ' + (x.n ? 'text-brand-700' : 'text-surface-300')}>{x.n}</span>
            </Link>
          ))}
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="card">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-surface-500">{c.label}</span>
              <c.icon size={18} className="text-brand-500" />
            </div>
            {c.error ? (
              <div className="mt-2 text-sm text-red-700" title={c.error}>Unavailable</div>
            ) : (
              <>
                <div className="mt-2 text-2xl font-bold text-surface-900">{c.value}</div>
                <div className="text-xs text-surface-500">{c.sub}</div>
              </>
            )}
          </div>
        ))}
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="card">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold text-surface-900">Clients by tier</h2>
            <Link to="/tenants" className="text-sm font-medium text-brand-600 hover:underline">
              View all
            </Link>
          </div>
          {errors.stats && <ErrorNote message={errors.stats} />}
          <div className="space-y-2">
            {Object.entries(stats?.tenantsByTier ?? {}).map(([tier, count]) => (
              <div key={tier} className="flex items-center justify-between text-sm">
                <span className="capitalize text-surface-600">{tier}</span>
                <span className="font-semibold text-surface-900">{count}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold text-surface-900">Recent activity</h2>
            <Link to="/audit" className="text-sm font-medium text-brand-600 hover:underline">
              View log
            </Link>
          </div>
          {errors.audit && <ErrorNote message={errors.audit} />}
          <ul className="space-y-2 text-sm">
            {audit && audit.entries.length === 0 && <li className="text-surface-500">No activity yet.</li>}
            {audit?.entries.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-3">
                <span className="truncate text-surface-700">
                  <span className="font-medium">{e.action}</span>
                  {e.targetId ? ` · ${e.targetId}` : ''}
                </span>
                <span className="shrink-0 text-xs text-surface-400">{fmtDate(e.createdAt)}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
