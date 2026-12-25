import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { DatabaseBackup, PlugZap, RefreshCw } from 'lucide-react';
import { adminMe, api, BackupAction, BackupOverviewResponse, BackupUsageMetric, profileAllows } from '../api';
import { ErrorNote, Modal, PageHeader, Spinner } from '../ui';

const POLL_MS = 15_000;

const when = (iso: string | null | undefined): string => (iso ? new Date(iso).toLocaleString() : 'Never');
function bytes(n: number): string {
  if (n < 1e6) return `${Math.round(n / 1e3)} kB`;
  return n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(2)} GB`;
}
function duration(s: number | null | undefined): string {
  if (s === null || s === undefined) return 'Not measured';
  return s < 120 ? `${s} s` : `${Math.round(s / 60)} min`;
}

type Tone = 'ok' | 'warning' | 'critical' | 'off';
const DOT: Record<Tone, string> = { ok: 'bg-emerald-500', warning: 'bg-amber-500', critical: 'bg-red-500', off: 'bg-surface-300' };

function Tile({ label, value, tone, children }: { label: string; value: string; tone?: Tone; children?: ReactNode }) {
  return (
    <div className="card">
      <div className="flex items-center gap-2 text-sm text-surface-500">
        {tone && <span className={'h-2.5 w-2.5 rounded-full ' + DOT[tone]} />} {label}
      </div>
      <div className="mt-1 text-lg font-semibold text-surface-900">{value}</div>
      {children && <div className="mt-1 text-xs text-surface-500">{children}</div>}
    </div>
  );
}

function Meter({ label, metric, format, note }: { label: string; metric: BackupUsageMetric; format: (n: number) => string; note?: string }) {
  const tone: Tone = metric.percent >= 90 ? 'critical' : metric.percent >= 80 ? 'warning' : 'ok';
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-medium text-surface-800">{label}</span>
        <span className="text-surface-600">{format(metric.used)} of {format(metric.limit)}</span>
      </div>
      <div className="mt-1.5 h-2 rounded-full bg-surface-100" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(metric.percent, 100)}>
        <div className={'h-2 rounded-full ' + DOT[tone]} style={{ width: `${Math.min(metric.percent, 100)}%` }} />
      </div>
      <div className="mt-1 text-xs text-surface-500">Projected this month: {format(metric.projected)} ({metric.percent}%){note ? `. ${note}` : ''}</div>
    </div>
  );
}

const ACTION_LABEL: Record<BackupAction, string> = { 'test-connection': 'Connection test', backup: 'Backup', refresh: 'Refresh' };

export function BackupPage() {
  const [data, setData] = useState<BackupOverviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mayAct, setMayAct] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);

  const load = useCallback(() => {
    const id = ++latest.current;
    api
      .get<BackupOverviewResponse>('/admin/backup')
      .then((d) => { if (id === latest.current) { setData(d); setError(null); } })
      .catch((e) => { if (id === latest.current) setError(e.message); });
  }, []);

  useEffect(() => {
    load();
    adminMe().then((me) => setMayAct(profileAllows(me.capabilities, 'backups')), () => {});
    const t = setInterval(() => { if (!document.hidden) load(); }, POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  const ask = async (action: BackupAction) => {
    setBusy(true);
    try {
      await api.post('/admin/backup/actions', { action });
      setError(null);
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  const s = data?.status;
  const waiting = (action: BackupAction) => data?.pending.includes(action) ?? false;
  const has = (...codes: string[]): Tone => {
    const found = s?.alerts.filter((a) => codes.includes(a.code)) ?? [];
    return found.some((a) => a.level === 'critical') ? 'critical' : found.length ? 'warning' : 'ok';
  };

  return (
    <div>
      <PageHeader
        title="Backup & Recovery"
        subtitle="Encrypted off-site copy of every school, and the points in time it can be restored to."
        actions={
          mayAct && s?.enabled ? (
            <div className="flex flex-wrap gap-2">
              <button className="btn-secondary" disabled={busy || waiting('refresh')} onClick={() => void ask('refresh')}>
                <RefreshCw size={16} /> Refresh status
              </button>
              <button className="btn-secondary" disabled={busy || waiting('test-connection')} onClick={() => void ask('test-connection')}>
                <PlugZap size={16} /> Test connection
              </button>
              <button className="btn-primary" disabled={busy || waiting('backup')} onClick={() => setConfirming(true)}>
                <DatabaseBackup size={16} /> Back up now
              </button>
            </div>
          ) : undefined
        }
      />
      {error && <div className="mb-4"><ErrorNote message={error} /></div>}
      {!data ? (
        !error && <Spinner />
      ) : !s || !s.enabled ? (
        <div className="card">
          <p className="font-medium text-surface-900">Off-site backup is not enabled on this server.</p>
          <p className="mt-1 text-sm text-surface-600">Nothing is being copied off it. The setup steps are in deploy/backup/README.md and are done on the server.</p>
          {s?.alerts.map((a) => <p key={a.code} className="mt-3 text-sm text-red-700">{a.message}</p>)}
        </div>
      ) : (
        <div className="space-y-6">
          {data.pending.length > 0 && (
            <p className="text-sm text-surface-600">Requested: {data.pending.map((a) => ACTION_LABEL[a]).join(', ')}. The server picks it up within a minute, or when the running job ends.</p>
          )}
          {s.alerts.length > 0 && (
            <ul className="space-y-2">
              {s.alerts.map((a) => (
                <li key={a.code} className={'rounded-lg px-4 py-3 text-sm ' + (a.level === 'critical' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800')}>
                  <span className="font-semibold">{a.level === 'critical' ? 'Critical' : 'Warning'}:</span> {a.message}
                </li>
              ))}
            </ul>
          )}

          <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Tile label="WAL archiving" tone={has('archiving_off', 'archive_lag', 'postgres_unreachable', 'wal_gap')} value={s.archive ? `${duration(s.archive.lagSeconds)} behind` : 'Unknown'}>
              Last file sent {when(s.archive?.lastArchivedAt)}. {s.archive?.waitingFiles ?? 0} waiting.
            </Tile>
            <Tile label="R2 connection" tone={s.repository ? (s.repository.ok ? 'ok' : 'critical') : 'off'} value={s.repository ? (s.repository.ok ? 'Reachable' : 'Failing') : 'Not checked'}>
              Last reached {when(s.repository?.reachedAt)}.
              {s.connectionTest && ` Last test ${s.connectionTest.ok ? 'passed' : 'failed'} ${when(s.connectionTest.at)}.`}
            </Tile>
            <Tile label="Last backup" tone={has('backup_stale', 'full_stale', 'job_backup')} value={when(s.lastBackup?.finishedAt)}>
              {s.lastBackup ? `${s.lastBackup.type === 'full' ? 'Full' : 'Incremental'}, ${duration(s.lastBackup.durationSeconds)}. ` : ''}Last full {when(s.lastFull?.finishedAt)}.
            </Tile>
            <Tile label="Last restore test" tone={has('verify_failed', 'verify_stale', 'tenant_missing')} value={s.verify ? `${s.verify.ok ? 'Passed' : 'Failed'} ${when(s.verify.at)}` : 'Never'}>
              {s.verify?.ok && `${s.verify.databases ?? 0} database(s) restored; all rows of ${s.verify.tenants} schools read back.${s.verify.files ? ` ${s.verify.files.checked} of ${s.verify.files.total} files read back.` : ''}`}
            </Tile>
            <Tile label="Schools covered" tone={has('tenant_missing')} value={s.tenants ? `${s.tenants.covered} of ${s.tenants.total}` : 'Unknown'}>
              {s.tenants && `${s.tenants.proven} proven by the last restore test.`}
            </Tile>
            <Tile label="Recovery points" value={s.recovery.earliest ? 'Any moment between' : 'None yet'}>
              {s.recovery.earliest && `${when(s.recovery.earliest)} and ${when(s.recovery.latest)}`}
            </Tile>
            <Tile label="Data at risk (RPO)" tone={s.rpo.worst24hSeconds === null ? 'off' : s.rpo.worst24hSeconds <= s.rpo.targetSeconds ? 'ok' : 'warning'} value={duration(s.rpo.worst24hSeconds)}>
              Worst in 24 h. Target {duration(s.rpo.targetSeconds)}.
            </Tile>
            <Tile label="Restore time (RTO)" tone={s.rto.measuredSeconds === null ? 'off' : s.rto.measuredSeconds <= s.rto.targetSeconds ? 'ok' : 'warning'} value={duration(s.rto.measuredSeconds)}>
              Database restore in the last test, on this server. Target {duration(s.rto.targetSeconds)}.
            </Tile>
            <Tile label="WAL on disk" tone={has('wal_queue', 'disk', 'queue_exceeds_disk')} value={s.wal ? bytes(s.wal.bytes) : 'Unknown'}>
              {s.wal && `${bytes(s.wal.queueBytes)} waiting of ${bytes(s.wal.queueMaxBytes)} allowed. ${bytes(s.wal.diskFreeBytes)} free on the disk.`}
            </Tile>
            <Tile label="Stored files" tone={s.files.configured ? has('files_stale', 'files_shrunk', 'files_uncovered', 'files_unregistered', 'files_stray') : 'warning'} value={s.files.configured ? `${s.files.count.toLocaleString()} protected` : 'Not backed up'}>
              {s.files.configured && `${bytes(s.files.bytes)}, checked every ${s.files.intervalMinutes} min, last ${when(s.files.checkedAt)}. ${s.files.snapshots} recovery points.`} {s.files.error}
            </Tile>
            <Tile label="Documents in the database" tone={s.verify?.documents ? 'ok' : 'off'} value={s.verify?.documents ? `${s.verify.documents.count.toLocaleString()} protected` : 'Not counted yet'}>
              {s.verify?.documents ? `${bytes(s.verify.documents.bytes)} in the last restore test.` : 'Counted by the restore test.'} Templates, archives, photos and attachments, backed up with the database.
            </Tile>
          </section>

          {s.usage && (
            <section className="card space-y-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-semibold text-surface-900">R2 free tier</h2>
                <span className="text-sm text-surface-600">Estimated this month: ${s.usage.estimatedMonthlyCostUsd.toFixed(2)}</span>
              </div>
              <Meter label="Storage" metric={s.usage.storage} format={bytes} note={`Database ${bytes(s.storedBytes.database)}, files ${bytes(s.storedBytes.files)}${s.usage.storage.growthBytesPerDay === null ? '' : `. Growth ${bytes(Math.max(s.usage.storage.growthBytesPerDay, 0))} a day`}`} />
              <Meter label="Class A requests (writes and lists)" metric={s.usage.classA} format={(n) => n.toLocaleString()} />
              <Meter label="Class B requests (reads)" metric={s.usage.classB} format={(n) => n.toLocaleString()} />
              <p className="text-xs text-surface-500">
                {s.usage.source === 'cloudflare'
                  ? 'Measured by Cloudflare for the whole account.'
                  : 'Estimated from this server’s own backups. Anything else in the Cloudflare account also uses the free tier and is not counted here.'}
              </p>
            </section>
          )}

          <section className="card overflow-x-auto">
            <h2 className="mb-3 font-semibold text-surface-900">Backups</h2>
            {s.backups.length === 0 ? (
              <p className="text-sm text-surface-500">No backup yet.</p>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-surface-500">
                  <tr><th className="py-2 pr-4">Finished</th><th className="pr-4">Type</th><th className="pr-4">Duration</th><th className="pr-4">Database</th><th className="pr-4">Stored</th><th>Label</th></tr>
                </thead>
                <tbody className="divide-y divide-surface-100 text-surface-700">
                  {[...s.backups].reverse().map((b) => (
                    <tr key={b.label}>
                      <td className="whitespace-nowrap py-2 pr-4">{when(b.finishedAt)}</td>
                      <td className="pr-4">{b.type === 'full' ? 'Full' : 'Incremental'}</td>
                      <td className="pr-4">{duration(b.durationSeconds)}</td>
                      <td className="pr-4">{bytes(b.databaseBytes)}</td>
                      <td className="pr-4">{bytes(b.repositoryBytes)}</td>
                      <td className="font-mono text-xs">{b.label}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {s.errors.length > 0 && (
            <section className="card">
              <h2 className="mb-3 font-semibold text-surface-900">Recent errors</h2>
              <ul className="space-y-2 text-sm text-surface-700">
                {s.errors.map((e, i) => (
                  <li key={i}><span className="text-surface-500">{when(e.at)}, {e.source}:</span> {e.message}</li>
                ))}
              </ul>
            </section>
          )}
          <p className="text-xs text-surface-400">Status written {when(s.generatedAt)}. Restores are done on the server by an operator: deploy/backup/README.md.</p>
        </div>
      )}
      {confirming && (
        <Modal title="Back up now?" onClose={() => setConfirming(false)}>
          <p className="text-sm text-surface-600">This adds an incremental backup to R2. It runs in the background and the application stays available.</p>
          <div className="mt-5 flex justify-end gap-2">
            <button className="btn-secondary" onClick={() => setConfirming(false)}>Cancel</button>
            <button className="btn-primary" disabled={busy} onClick={() => void ask('backup')}>Back up now</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
