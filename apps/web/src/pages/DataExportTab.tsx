import { useEffect, useState } from 'react';
import { Download, FileArchive, Loader2, ShieldAlert } from 'lucide-react';
import { apiDownloadDataExport, apiGetDataExport, apiStartDataExport, DataExport } from '../api';
import { useI18n } from '../i18n';
import { useToast } from '../toast';

const POLL_MS = 2000;

/**
 * Administration › Export my data (iteam-sante #55): the school's whole database in
 * one ZIP. Prepared in the background: leaving the page does not stop it.
 */
export function DataExportTab({ formatBytes }: { formatBytes: (bytes: number) => string }) {
  const { t, formatNumber, formatDateTime } = useI18n();
  const toast = useToast();
  const [current, setCurrent] = useState<DataExport | null>(null);
  const [loading, setLoading] = useState(true);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = current?.status === 'queued' || current?.status === 'running';

  useEffect(() => {
    apiGetDataExport().then(setCurrent).catch((e) => setError((e as Error).message)).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!active) return;
    // A missed poll (the server restarting) is retried by the next one.
    const timer = setInterval(() => { apiGetDataExport().then(setCurrent).catch(() => undefined); }, POLL_MS);
    return () => clearInterval(timer);
  }, [active]);

  async function start(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setCurrent(await apiStartDataExport(password));
      setPassword('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    if (!current) return;
    setBusy(true);
    setError(null);
    try {
      await apiDownloadDataExport(current);
      toast(t('Export downloaded'), 'success');
    } catch (e) {
      setError((e as Error).message);
      setCurrent(await apiGetDataExport().catch(() => current));
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <div className="flex items-center justify-center gap-2 py-16 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>;

  return (
    <div className="space-y-4">
      <div className="card space-y-4">
        <div className="flex items-start gap-3">
          <FileArchive size={22} className="mt-0.5 shrink-0 text-brand-600" />
          <div className="space-y-1">
            <h2 className="font-semibold">{t('Export the whole database')}</h2>
            <p className="text-sm text-surface-500">
              {t('One ZIP file with all the data of your school, every academic year and every installed plugin included: one table per file, readable in Excel, plus the stored documents. Passwords are never included.')}
            </p>
          </div>
        </div>

        {active && current && (
          <div role="status" className="space-y-2">
            <p className="flex items-center gap-2 text-sm font-medium">
              <Loader2 size={16} className="animate-spin" />
              {current.status === 'queued' || current.tablesTotal === 0
                ? t('Preparing the export…')
                : t('Exporting: {done} of {total} tables', { done: formatNumber(current.tablesDone), total: formatNumber(current.tablesTotal) })}
            </p>
            <progress className="h-2 w-full" max={Math.max(1, current.tablesTotal)} value={current.tablesDone} aria-label={t('Export the whole database')} />
            <p className="text-xs text-surface-500">{t('You can leave this page and come back: the export continues.')}</p>
          </div>
        )}

        {current?.status === 'ready' && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-emerald-50 px-3 py-3 dark:bg-emerald-500/10">
            <div className="text-sm">
              <p className="font-medium">{t('Your export is ready')} · {formatBytes(current.sizeBytes ?? 0)}</p>
              <p className="text-surface-500">
                {t('{tables} tables, {rows} rows, {files} documents', { tables: formatNumber(current.tablesTotal), rows: formatNumber(current.rows), files: formatNumber(current.files) })}
                {current.expiresAt && <> · {t('available until {date}', { date: formatDateTime(current.expiresAt) })}</>}
              </p>
            </div>
            <button type="button" className="btn-primary" disabled={busy} onClick={() => void download()}>
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} {t('Download')}
            </button>
          </div>
        )}

        {current?.status === 'failed' && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{t('The export could not be completed. Try again, or contact support if it keeps failing.')}</p>
        )}

        {!active && (
          <form onSubmit={(event) => void start(event)} className="flex flex-wrap items-end gap-3">
            <div className="min-w-56 flex-1 sm:max-w-sm">
              <label className="label" htmlFor="data-export-password">{t('Your password, to confirm')}</label>
              <input id="data-export-password" type="password" autoComplete="current-password" className="field" required value={password} onChange={(event) => setPassword(event.target.value)} />
            </div>
            <button type="submit" className={current?.status === 'ready' ? 'btn-secondary' : 'btn-primary'} disabled={busy || !password}>
              {current?.status === 'ready' ? t('Prepare a new export') : t('Prepare the export')}
            </button>
          </form>
        )}
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
      </div>
      <div className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2.5 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
        <ShieldAlert size={15} className="mt-0.5 shrink-0" />
        <span>{t('This file holds personal and health data in clear. Keep it in a safe place and delete it after use. Each export and download is recorded in the audit log with your name.')}</span>
      </div>
    </div>
  );
}
