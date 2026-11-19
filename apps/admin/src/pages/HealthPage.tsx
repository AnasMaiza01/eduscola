import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { api, ServiceStatus, SystemHealthResponse } from '../api';
import { ErrorNote, PageHeader, Spinner } from '../ui';

const AUTO_REFRESH_MS = 30_000;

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

  const [auto, setAuto] = useState(true);
  const latest = useRef(0);

  /** `silent` keeps the current figures on screen while a background refresh runs. */
  const load = useCallback((silent = false) => {
    const id = ++latest.current;
    if (!silent) {
      setData(null);
      setError(null);
    }
    api
      .get<SystemHealthResponse>('/admin/health')
      .then((d) => { if (id === latest.current) { setData(d); setError(null); } })
      .catch((e) => { if (id === latest.current) setError(e.message); });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Refresh every 30 s while the tab is visible; coming back to the tab refreshes at once.
  useEffect(() => {
    if (!auto) return;
    const tick = () => { if (!document.hidden) load(true); };
    const t = setInterval(tick, AUTO_REFRESH_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [auto, load]);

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
          <div className="flex items-center gap-4">
            <label className="flex cursor-pointer items-center gap-2 text-sm text-surface-500">
              <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} className="h-3.5 w-3.5 accent-brand-600" />
              Auto-refresh (30 s)
            </label>
            <button className="btn-secondary" onClick={() => load()}>
              <RefreshCw size={16} /> Refresh
            </button>
          </div>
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
