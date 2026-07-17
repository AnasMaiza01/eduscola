import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { api, ServiceStatus, SystemHealthResponse } from '../api';
import { ErrorNote, PageHeader, Spinner } from '../ui';

const DOT: Record<ServiceStatus, string> = {
  up: 'bg-emerald-500',
  down: 'bg-red-500',
  not_configured: 'bg-surface-300',
};
const LABEL: Record<ServiceStatus, string> = {
  up: 'Operational',
  down: 'Down',
  not_configured: 'Not configured',
};

export function HealthPage() {
  const [data, setData] = useState<SystemHealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setData(null);
    setError(null);
    api.get<SystemHealthResponse>('/admin/health').then(setData).catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const overall: Record<string, string> = {
    ok: 'bg-emerald-50 text-emerald-700',
    degraded: 'bg-amber-50 text-amber-700',
    down: 'bg-red-50 text-red-700',
  };

  const services = data
    ? (Object.entries(data.services) as [string, ServiceStatus][]).filter(([, v]) => v !== undefined)
    : [];

  return (
    <div>
      <PageHeader
        title="System Health"
        subtitle="Live status of the platform services."
        actions={
          <button className="btn-secondary" onClick={load}>
            <RefreshCw size={16} /> Refresh
          </button>
        }
      />
      {error && <ErrorNote message={error} />}
      {!data ? (
        <Spinner />
      ) : (
        <>
          <div className={'mb-6 inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-semibold ' + (overall[data.status] ?? overall.down)}>
            Overall: {data.status.toUpperCase()}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {services.map(([name, st]) => (
              <div key={name} className="card flex items-center justify-between">
                <span className="font-medium capitalize text-surface-800">{name}</span>
                <span className="flex items-center gap-2 text-sm text-surface-600">
                  <span className={'h-2.5 w-2.5 rounded-full ' + DOT[st]} /> {LABEL[st]}
                </span>
              </div>
            ))}
          </div>
          <p className="mt-4 text-xs text-surface-400">Checked {new Date(data.checkedAt).toLocaleString()}</p>
        </>
      )}
    </div>
  );
}
