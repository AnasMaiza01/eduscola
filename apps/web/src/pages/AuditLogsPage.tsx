import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { modalHost } from '../components/ui/Modal';
import { AlertTriangle, Loader2, ScrollText, Trash2 } from 'lucide-react';
import {
  apiAuditStats,
  apiCleanupErrors,
  apiErrorStats,
  apiListAuditLogs,
  apiListErrorLogs,
  AuditLog,
  ErrorLog,
  ErrorSeverity,
} from '../api';
import { PageTabs } from '../components/ui/Tabs';
import { Pager } from '../components/ui/Pager';
import { useI18n, msg, type TranslationKey } from '../i18n';

/**
 * Audit & errors (/dashboard/audit, Admin-only) — the audit trail written
 * automatically by the gateway on every mutating request, plus the error-log
 * inbox (client + server reports) with stats and age-based cleanup.
 */

/**
 * `details` is a JSONB blob whose shape varies by action, so it is `unknown`.
 * Read one string field defensively rather than casting the whole thing to
 * `any` — a wrong key yields '' instead of a runtime crash on undefined.
 */
function detailField(details: unknown, key: string): string {
  if (!details || typeof details !== 'object') return '';
  const v = (details as Record<string, unknown>)[key];
  return typeof v === 'string' ? v : '';
}

/** The action codes the gateway writes (and the filter offers); any other code shows as stored. */
const ACTION_LABEL: Record<string, TranslationKey> = {
  create: msg('audit::create'),
  update: msg('audit::update'),
  delete: msg('audit::delete'),
};
/** Error-log severities (ErrorSeverity); any other value shows as stored. */
const SEVERITY_LABEL: Record<string, TranslationKey> = {
  error: msg('severity::error'),
  warning: msg('severity::warning'),
  info: msg('severity::info'),
};

export function AuditLogsPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<'audit' | 'errors'>('audit');
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Audit & Errors')}</h1>
        <p className="text-sm text-surface-500">{t('Who changed what (recorded automatically) and reported application errors.')}</p>
      </div>
      <PageTabs
        label={t('Audit sections')}
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'audit' as const, label: t('Audit trail'), icon: <ScrollText size={16} /> },
          { key: 'errors' as const, label: t('Error logs'), icon: <AlertTriangle size={16} /> },
        ]}
      >
        {tab === 'audit' ? <AuditTab /> : <ErrorsTab />}
      </PageTabs>
    </div>
  );
}

const AUDIT_PAGE_SIZE = 50;

function AuditTab() {
  const { t, plural, formatDateTime } = useI18n();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<{ total: number; byAction: Record<string, number> } | null>(null);
  const [entityType, setEntityType] = useState('');
  const [action, setAction] = useState('');
  const [showTechnical, setShowTechnical] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Server-side pages (feedback #536): the trail runs to thousands of rows and only the latest
  // 100 used to be reachable. GET /audit already takes limit/offset and answers the filtered total.
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE));

  // A new filter starts again from the first page.
  useEffect(() => { setPage(1); }, [entityType, action, showTechnical]);

  useEffect(() => {
    apiAuditStats(!showTechnical).then(setStats).catch(() => undefined);
  }, [showTechnical]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    apiListAuditLogs({
      entityType: entityType || undefined,
      action: action || undefined,
      limit: AUDIT_PAGE_SIZE,
      offset: (page - 1) * AUDIT_PAGE_SIZE,
      excludeTechnical: !showTechnical,
    })
      .then((res) => { if (live) { setLogs(res.logs); setTotal(res.total); } })
      .catch((e) => { if (live) setError((e as Error).message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [entityType, action, showTechnical, page]);

  return (
    <div className="flex flex-col gap-3">
      {stats && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard label={t('Total actions')} value={stats.total} />
          <StatCard label={t('Creates')} value={stats.byAction.create ?? 0} />
          <StatCard label={t('Updates')} value={stats.byAction.update ?? 0} />
          <StatCard label={t('Deletes')} value={stats.byAction.delete ?? 0} />
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <input
          value={entityType}
          onChange={(e) => setEntityType(e.target.value)}
          placeholder={t('Filter by entity (e.g. students)')}
          className="rounded-lg border border-surface-200 px-3 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800"
        />
        <select value={action} onChange={(e) => setAction(e.target.value)} className="rounded-lg border border-surface-200 px-3 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800">
          <option value="">{t('All actions')}</option>
          <option value="create">{t(ACTION_LABEL.create)}</option>
          <option value="update">{t(ACTION_LABEL.update)}</option>
          <option value="delete">{t(ACTION_LABEL.delete)}</option>
        </select>
        <label className="flex cursor-pointer items-center gap-2 self-center text-xs text-surface-500 dark:text-surface-400">
          <input
            type="checkbox"
            checked={showTechnical}
            onChange={(e) => setShowTechnical(e.target.checked)}
            className="h-3.5 w-3.5 accent-brand-600"
          />
          {t('Show technical logs')}
        </label>
        <span className="self-center text-xs text-surface-400">{plural(total, { one: '{count} record', other: '{count} records' })}</span>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        {loading ? (
          <div className="grid h-32 place-items-center text-surface-400"><Loader2 size={20} className="animate-spin" /></div>
        ) : logs.length === 0 ? (
          <div className="grid h-32 place-items-center text-sm text-surface-400">
            <span className="flex items-center gap-2"><ScrollText size={16} /> {t('No audit records yet')}</span>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                <th className="px-4 py-3">{t('When')}</th>
                <th className="px-4 py-3">{t('User')}</th>
                <th className="px-4 py-3">{t('Action')}</th>
                <th className="px-4 py-3">{t('Entity')}</th>
                <th className="px-4 py-3">{t('Detail')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-2.5 text-xs text-surface-400">{formatDateTime(l.createdAt)}</td>
                  <td className="px-4 py-2.5">{l.userEmail ?? '—'}</td>
                  <td className="px-4 py-2.5">
                    <span className={
                      'rounded-full px-2 py-0.5 text-xs font-semibold ' +
                      (l.action === 'delete'
                        ? 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300'
                        : l.action === 'create'
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'
                          : 'bg-brand-100 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300')
                    }>{ACTION_LABEL[l.action] ? t(ACTION_LABEL[l.action]) : l.action}</span>
                  </td>
                  <td className="px-4 py-2.5 font-medium">{l.entityType}{l.entityId ? ` #${l.entityId}` : ''}</td>
                  <td className="px-4 py-2.5 text-xs text-surface-400">{detailField(l.details, 'method')} {detailField(l.details, 'path')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Pager paged={{ page: Math.min(page, pageCount), pageCount, total, pageSize: AUDIT_PAGE_SIZE, setPage }} />
      </div>
    </div>
  );
}

function ErrorsTab() {
  const { t, formatDateTime } = useI18n();
  const [errors, setErrors] = useState<ErrorLog[]>([]);
  const [stats, setStats] = useState<{ error: number; warning: number; info: number; last24h: number } | null>(null);
  const [severity, setSeverity] = useState<ErrorSeverity | ''>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<ErrorLog | null>(null);
  // Server-side pages, like the audit trail (feedback #537): only the latest 100 errors were reachable.
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE));

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const [res, s] = await Promise.all([
        apiListErrorLogs(severity || undefined, { limit: AUDIT_PAGE_SIZE, offset: (page - 1) * AUDIT_PAGE_SIZE }),
        apiErrorStats(),
      ]);
      setErrors(res.errors);
      setTotal(res.total);
      setStats(s);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  // A new severity filter starts again from the first page.
  useEffect(() => { setPage(1); }, [severity]);
  useEffect(() => {
    reload();
  }, [severity, page]); // eslint-disable-line react-hooks/exhaustive-deps

  async function cleanup() {
    if (!window.confirm(t('Delete error logs older than 30 days?'))) return;
    try {
      await apiCleanupErrors(30);
      // Back to page 1 (the effect reloads); the current page may no longer exist.
      if (page !== 1) setPage(1); else reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {stats && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard label={t('Errors')} value={stats.error} />
          <StatCard label={t('Warnings')} value={stats.warning} />
          <StatCard label={t('Info')} value={stats.info} />
          <StatCard label={t('Last 24h')} value={stats.last24h} />
        </div>
      )}
      <div className="flex items-center justify-between">
        <select value={severity} onChange={(e) => setSeverity(e.target.value as ErrorSeverity | '')} className="rounded-lg border border-surface-200 px-3 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800">
          <option value="">{t('All severities')}</option>
          <option value="error">{t(SEVERITY_LABEL.error)}</option>
          <option value="warning">{t(SEVERITY_LABEL.warning)}</option>
          <option value="info">{t(SEVERITY_LABEL.info)}</option>
        </select>
        <button onClick={cleanup} className="flex items-center gap-1.5 rounded-lg border border-surface-200 px-3 py-1.5 text-xs font-medium text-surface-600 hover:bg-surface-50 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800">
          <Trash2 size={13} /> {t('Clean up (> 30 days)')}
        </button>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        {loading ? (
          <div className="grid h-32 place-items-center text-surface-400"><Loader2 size={20} className="animate-spin" /></div>
        ) : errors.length === 0 ? (
          <div className="grid h-32 place-items-center text-sm text-surface-400">
            <span className="flex items-center gap-2"><AlertTriangle size={16} /> {t('No errors reported')}</span>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                <th className="px-4 py-3">{t('When')}</th>
                <th className="px-4 py-3">{t('Severity')}</th>
                <th className="px-4 py-3">{t('Message')}</th>
                <th className="px-4 py-3">{t('User')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {errors.map((e) => (
                <tr key={e.id} onClick={() => setOpen(e)} className="cursor-pointer hover:bg-surface-50 dark:hover:bg-surface-800/50">
                  <td className="px-4 py-2.5 text-xs text-surface-400">{formatDateTime(e.createdAt)}</td>
                  <td className="px-4 py-2.5">
                    <span className={
                      'rounded-full px-2 py-0.5 text-xs font-semibold ' +
                      (e.severity === 'error'
                        ? 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300'
                        : e.severity === 'warning'
                          ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300'
                          : 'bg-surface-100 text-surface-500 dark:bg-surface-800')
                    }>{SEVERITY_LABEL[e.severity] ? t(SEVERITY_LABEL[e.severity]) : e.severity}</span>
                  </td>
                  <td className="max-w-md truncate px-4 py-2.5">{e.message}</td>
                  <td className="px-4 py-2.5 text-xs">{e.userEmail ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Pager paged={{ page: Math.min(page, pageCount), pageCount, total, pageSize: AUDIT_PAGE_SIZE, setPage }} />
      </div>

      {open && createPortal(
        <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm" onClick={() => setOpen(null)}>
          <div onClick={(e) => e.stopPropagation()} className="max-h-[80vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
            <h2 className="mb-2 text-lg font-bold">{open.message}</h2>
            <p className="mb-3 text-xs text-surface-400">{open.url} — {formatDateTime(open.createdAt)}</p>
            <pre className="overflow-x-auto rounded-lg bg-surface-50 p-3 text-xs text-surface-600 dark:bg-surface-800 dark:text-surface-300">{open.stack ?? t('no stack trace')}</pre>
          </div>
        </div>,
        modalHost(),
      )}
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
      <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{label}</p>
      <p className="text-2xl font-bold">{value}</p>
    </div>
  );
}
