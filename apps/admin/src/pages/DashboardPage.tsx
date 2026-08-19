import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, Users, ShieldAlert, Activity } from 'lucide-react';
import { api, SystemStatsResponse, SystemHealthResponse, ListAuditResult } from '../api';
import { ErrorNote, PageHeader, Spinner, fmtDate } from '../ui';

export function DashboardPage() {
  const [stats, setStats] = useState<SystemStatsResponse | null>(null);
  const [health, setHealth] = useState<SystemHealthResponse | null>(null);
  const [audit, setAudit] = useState<ListAuditResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      api.get<{ stats: SystemStatsResponse }>('/admin/stats'),
      api.get<SystemHealthResponse>('/admin/health'),
      api.get<ListAuditResult>('/admin/audit?limit=8'),
    ])
      .then(([s, h, a]) => {
        setStats(s.stats);
        setHealth(h);
        setAudit(a);
      })
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <ErrorNote message={error} />;
  if (!stats || !health || !audit) return <Spinner />;

  const cards = [
    { label: 'Clients', value: stats.totalTenants, sub: `${stats.suspendedTenants} suspended`, icon: Building2 },
    { label: 'Users', value: stats.totalUsers, sub: `${stats.suspendedUsers} suspended`, icon: Users },
    { label: 'Super admins', value: stats.superAdmins, sub: 'platform owners', icon: ShieldAlert },
    {
      label: 'System',
      value: health.status.toUpperCase(),
      sub: `db ${health.services.database}`,
      icon: Activity,
    },
  ];

  return (
    <div>
      <PageHeader title="Overview" subtitle="Platform-wide status at a glance." />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="card">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-surface-500">{c.label}</span>
              <c.icon size={18} className="text-brand-500" />
            </div>
            <div className="mt-2 text-2xl font-bold text-surface-900">{c.value}</div>
            <div className="text-xs text-surface-500">{c.sub}</div>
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
          <div className="space-y-2">
            {Object.entries(stats.tenantsByTier).map(([tier, count]) => (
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
          <ul className="space-y-2 text-sm">
            {audit.entries.length === 0 && <li className="text-surface-500">No activity yet.</li>}
            {audit.entries.map((e) => (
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
