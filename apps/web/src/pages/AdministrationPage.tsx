import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Database, Users as UsersIcon, Archive, HardDrive, FileSpreadsheet, Loader2,
  CheckCircle2, XCircle, RotateCcw, ServerCrash, ShieldAlert, HardDriveDownload, ShieldCheck,
} from 'lucide-react';
import { UsersPage } from './UsersPage';
import { RolesPage } from './RolesPage';
import { ImportPage } from './ImportPage';
import {
  apiGetTenantDatabaseStatus, TenantDatabaseStatus,
  apiGetBackupStatus, BackupStatus,
  apiListArchivedDocumentRequests, apiRestoreDocumentRequest, DocumentRequest,
  apiListStudents, apiUpdateStudent, Student,
} from '../api';
import { Link } from 'react-router-dom';
import { useSubscription } from '../subscription';
import { useToast } from '../toast';
import { PageTabs } from '../components/ui/Tabs';
import { useI18n, msg, type TranslationKey } from '../i18n';
import { formatNumber } from '../i18n/runtime';

/**
 * Administration — deliberately narrow scope, see CLAUDE.md's "Administration"
 * phase notes: no SQL runner, no self-service backup/restore, no migration
 * run/rollback UI. Every tab is either read-only introspection scoped to the
 * caller's own tenant schema, or a thin extension of something that already
 * exists (Users/Roles pages, the documents archive, the import wizard) — never
 * a parallel system. Reused pages are embedded directly rather than re-built.
 */

type Tab = 'database' | 'users' | 'archive' | 'backups' | 'migration';

const TABS: Array<{ key: Tab; label: TranslationKey; icon: React.ReactNode }> = [
  { key: 'database', label: msg('Database'), icon: <Database size={16} /> },
  { key: 'users', label: msg('Users & Roles'), icon: <UsersIcon size={16} /> },
  { key: 'archive', label: msg('Archiving'), icon: <Archive size={16} /> },
  { key: 'backups', label: msg('Backups'), icon: <HardDrive size={16} /> },
  { key: 'migration', label: msg('Migration'), icon: <FileSpreadsheet size={16} /> },
];

export function AdministrationPage() {
  const { t } = useI18n();
  // In the URL (?tab=users) so the retired /dashboard/users and /dashboard/roles
  // routes can redirect straight to the right tab, and refresh keeps it.
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get('tab') as Tab | null;
  const tab: Tab = requested && TABS.some((tb) => tb.key === requested) ? requested : 'database';
  const setTab = (next: Tab) => setSearchParams(next === 'database' ? {} : { tab: next }, { replace: true });
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Administration')}</h1>
        <p className="mt-1 text-surface-500">
          {t('Database health, users & roles, document archiving, backup status and data migration — in one place.')}
        </p>
      </div>
      <PageTabs label={t('Administration')} value={tab} onChange={setTab} tabs={TABS.map((tb) => ({ ...tb, label: t(tb.label) }))}>
        {tab === 'database' && <DatabaseTab />}
        {tab === 'users' && <UsersRolesTab />}
        {tab === 'archive' && <ArchiveTab />}
        {tab === 'backups' && <BackupsTab />}
        {tab === 'migration' && <ImportPage />}
      </PageTabs>
    </div>
  );
}

/** A size in the interface language's units (GB / Go…), same precision as before. */
function formatBytes(n: number): string {
  const unit = (value: number, u: string, digits: number) =>
    formatNumber(value, { style: 'unit', unit: u, unitDisplay: 'short', minimumFractionDigits: digits, maximumFractionDigits: digits });
  if (n >= 1024 * 1024 * 1024) return unit(n / (1024 * 1024 * 1024), 'gigabyte', 2);
  if (n >= 1024 * 1024) return unit(n / (1024 * 1024), 'megabyte', 1);
  if (n >= 1024) return unit(Math.round(n / 1024), 'kilobyte', 0);
  return unit(n, 'byte', 0);
}

/* ============================ 1. Base de données ============================ */

/**
 * Read-only, tenant-scoped only — GET /administration/database/status. No SQL
 * input anywhere: the backend query is fixed and filtered to the caller's own
 * schema server-side (see ControlPlaneRepo.getTenantDatabaseStatus).
 */
function DatabaseTab() {
  const { t, plural, formatNumber: fmtNumber } = useI18n();
  const [status, setStatus] = useState<TenantDatabaseStatus | null>(null);
  const [connected, setConnected] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const r = await apiGetTenantDatabaseStatus();
      setConnected(r.connected);
      setStatus(r.status);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void reload(); }, []);

  if (loading) {
    return <div className="flex items-center justify-center gap-2 py-16 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>;
  }
  if (error) return <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="card flex items-center gap-3">
          {connected ? <CheckCircle2 size={22} className="text-emerald-500" /> : <ServerCrash size={22} className="text-red-500" />}
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Connection')}</p>
            <p className="font-semibold">{connected ? t('Connected') : t('Unreachable')}</p>
          </div>
        </div>
        <div className="card">
          <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Schema')}</p>
          <p className="font-mono text-sm font-semibold">{status?.schema ?? '—'}</p>
        </div>
        <div className="card">
          <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Total size')}</p>
          <p className="font-semibold">{status ? formatBytes(status.totalSizeBytes) : '—'} <span className="font-normal text-surface-400">· {plural(status?.tableCount ?? 0, { one: '{count} table', other: '{count} tables' })}</span></p>
        </div>
      </div>

      <div className="card p-0 overflow-hidden">
        {!status || status.tables.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <Database size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{t('No tables yet — enable a module to see its data here.')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">{t('Table')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('Rows')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('Size')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('Indexes')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('Index size')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('Seq scans')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('Index scans')}</th>
                </tr>
              </thead>
              <tbody>
                {status.tables.map((tb) => (
                  <tr key={tb.name} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                    <td className="px-4 py-3 font-mono text-xs" translate="no">{tb.name}</td>
                    <td className="px-4 py-3 text-right">{fmtNumber(tb.rowCount)}</td>
                    <td className="px-4 py-3 text-right text-surface-500">{formatBytes(tb.totalSizeBytes)}</td>
                    <td className="px-4 py-3 text-right text-surface-500">{tb.indexCount}</td>
                    <td className="px-4 py-3 text-right text-surface-500">{formatBytes(tb.indexSizeBytes)}</td>
                    <td className="px-4 py-3 text-right text-surface-500">{fmtNumber(tb.seqScans)}</td>
                    <td className="px-4 py-3 text-right text-surface-500">{fmtNumber(tb.idxScans)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/* ============================ 2. Utilisateurs & Rôles ============================ */

const USER_VIEWS: Array<{ key: 'users' | 'roles'; label: TranslationKey; icon: React.ReactNode }> = [
  { key: 'users', label: msg('Users'), icon: <UsersIcon size={16} /> },
  { key: 'roles', label: msg('Roles'), icon: <ShieldCheck size={16} /> },
];

/**
 * Users and Roles are one Administration concern, not a module of their own:
 * there is no separate page or sidebar entry for them. A nested PageTabs (it
 * falls back to a horizontal row inside the Administration rail) whose choice
 * lives in ?view=roles, so /dashboard/roles can redirect straight here. Both
 * pages render `embedded`: this page already carries the h1 and the width.
 */
function UsersRolesTab() {
  const { t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const view = searchParams.get('view') === 'roles' ? 'roles' : 'users';
  const setView = (next: 'users' | 'roles') =>
    setSearchParams(next === 'roles' ? { tab: 'users', view: 'roles' } : { tab: 'users' }, { replace: true });
  return (
    <PageTabs label={t('Users & Roles')} value={view} onChange={setView} tabs={USER_VIEWS.map((v) => ({ ...v, label: t(v.label) }))}>
      {view === 'users' ? <UsersPage embedded /> : <RolesPage embedded />}
    </PageTabs>
  );
}

/* ============================ 3. Archivage ============================ */

/**
 * Archived STUDENTS (status dropped_out, feedback #452/#466): Scolarité's
 * Archives view only reaches them through the student list, so an Admin looking
 * for them under Administration → Archivage found nothing but document requests.
 * Same mechanism as Scolarité — restoring is a status change, nothing is deleted —
 * and deliberately NOT scoped to the header academic year: an archive spans years.
 */
function ArchivedStudentsSection() {
  const [items, setItems] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [restoring, setRestoring] = useState<string | null>(null);
  const toast = useToast();
  const { t } = useI18n();
  const { canWrite } = useSubscription();
  const mayWrite = canWrite('students');

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setItems(await apiListStudents({ status: 'dropped_out' }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void reload(); }, []);

  async function onRestore(s: Student) {
    setRestoring(String(s.id));
    try {
      await apiUpdateStudent(String(s.id), { status: 'registered' });
      toast(t('Student restored.'), 'success');
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setRestoring(null);
    }
  }

  const q = search.trim().toLowerCase();
  const shown = q
    ? items.filter((s) => (s.name ?? '').toLowerCase().includes(q) || (s.email ?? '').toLowerCase().includes(q))
    : items;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{loading ? t('Archived students') : t('Archived students ({count})', { count: items.length })}</h2>
        <input
          className="field w-full sm:w-72"
          placeholder={t('Search archived students')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : shown.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <Archive size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{t('No archived students.')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">{t('Student')}</th>
                  <th className="px-4 py-3 font-medium">{t('Email')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((s) => (
                  <tr key={s.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                    <td className="px-4 py-3 font-medium">
                      <Link to={`/dashboard/students/${s.id}`} className="hover:underline">{s.name ?? '—'}</Link>
                    </td>
                    <td className="px-4 py-3 text-surface-500">{s.email ?? '—'}</td>
                    <td className="px-4 py-3 text-right">
                      {mayWrite && (
                        <button
                          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand-600 hover:bg-brand-50 disabled:opacity-50 dark:text-brand-300 dark:hover:bg-brand-500/10"
                          onClick={() => onRestore(s)}
                          disabled={restoring === String(s.id)}
                        >
                          {restoring === String(s.id) ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />}
                          {t('Restore')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

type ArchiveSection = 'students' | 'documents';

const ARCHIVE_SECTIONS: Array<{ key: ArchiveSection; label: TranslationKey; icon: React.ReactNode }> = [
  { key: 'students', label: msg('Students'), icon: <UsersIcon size={16} /> },
  { key: 'documents', label: msg('Documents'), icon: <Archive size={16} /> },
];

/** Document-request statuses (the documents plugin's enum); an unknown one shows as stored. */
const DOC_STATUS_LABEL: Record<string, TranslationKey> = {
  requested: msg('request::Requested'),
  ready: msg('request::Ready'),
  delivered: msg('request::Delivered'),
  rejected: msg('request::Rejected'),
};

/** One sub-tab per kind of archived record; a new kind is one more entry above. */
function ArchiveTab() {
  const { t } = useI18n();
  const [section, setSection] = useState<ArchiveSection>('students');
  return (
    <PageTabs label={t('Archiving')} value={section} onChange={setSection} tabs={ARCHIVE_SECTIONS.map((sc) => ({ ...sc, label: t(sc.label) }))}>
      {section === 'students' && <ArchivedStudentsSection />}
      {section === 'documents' && <ArchivedDocumentsSection />}
    </PageTabs>
  );
}

/** Reuses the documents plugin's existing archive/restore mechanism — no parallel system. */
function ArchivedDocumentsSection() {
  const [items, setItems] = useState<DocumentRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<string | null>(null);
  const toast = useToast();
  const { t, formatDate } = useI18n();

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setItems(await apiListArchivedDocumentRequests());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void reload(); }, []);

  async function onRestore(id: string) {
    setRestoring(id);
    try {
      await apiRestoreDocumentRequest(id);
      toast(t('Document request restored.'), 'success');
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setRestoring(null);
    }
  }

  return (
    <div className="space-y-4">
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <Archive size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{t('No archived document requests.')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">{t('Student')}</th>
                  <th className="px-4 py-3 font-medium">{t('Document type')}</th>
                  <th className="px-4 py-3 font-medium">{t('Status')}</th>
                  <th className="px-4 py-3 font-medium">{t('Archived')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it) => (
                  <tr key={it.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                    <td className="px-4 py-3 font-medium">{it.studentName ?? '—'}</td>
                    <td className="px-4 py-3">{it.typeName}</td>
                    <td className="px-4 py-3 text-surface-500">{DOC_STATUS_LABEL[it.status] ? t(DOC_STATUS_LABEL[it.status]) : it.status}</td>
                    <td className="px-4 py-3 text-surface-500">{it.archivedAt ? formatDate(it.archivedAt) : '—'}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand-600 hover:bg-brand-50 disabled:opacity-50 dark:text-brand-300 dark:hover:bg-brand-500/10"
                        onClick={() => onRestore(it.id)}
                        disabled={restoring === it.id}
                      >
                        {restoring === it.id ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />}
                        {t('Restore')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/* ============================ 4. Sauvegardes ============================ */

/** Read-only status of the ops-run cron backup. No trigger, no restore button — see module header comment. */
function BackupsTab() {
  const { t, rich, formatDateTime } = useI18n();
  const [data, setData] = useState<{ configured: boolean; backup: BackupStatus | null } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      setLoading(true);
      setError(null);
      try {
        setData(await apiGetBackupStatus());
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  if (loading) return <div className="flex items-center justify-center gap-2 py-16 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>;
  if (error) return <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>;

  if (!data?.configured || !data.backup) {
    return (
      <div className="card flex flex-col items-center gap-2 py-12 text-center">
        <HardDriveDownload size={26} className="text-surface-400" />
        <p className="text-sm font-medium">{t('No backup has run yet on this environment.')}</p>
        <p className="max-w-md text-xs text-surface-500">
          {rich('Backups run on a schedule outside the app (a whole-cluster <code>pg_dump</code>) — once the first one runs, its status will appear here.', {
            code: (c) => <code translate="no">{c}</code>,
          })}
        </p>
      </div>
    );
  }

  const b = data.backup;
  const ok = b.status === 'success';
  return (
    <div className="space-y-4">
      <div className="card flex items-center gap-3">
        {ok ? <CheckCircle2 size={22} className="text-emerald-500" /> : <XCircle size={22} className="text-red-500" />}
        <div>
          <p className="font-semibold">{ok ? t('Last backup succeeded') : t('Last backup failed')}</p>
          <p className="text-xs text-surface-500">{formatDateTime(b.timestamp)} · {b.file}{ok ? ` · ${formatBytes(b.sizeBytes)}` : ''}</p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        {([
          [msg('Daily retention'), b.retention.dailyKept, b.retention.dailyMax],
          [msg('Weekly retention'), b.retention.weeklyKept, b.retention.weeklyMax],
          [msg('Monthly retention'), b.retention.monthlyKept, b.retention.monthlyMax],
        ] as const).map(([label, kept, max]) => (
          <div key={label} className="card">
            <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{t(label)}</p>
            <p className="font-semibold">
              {rich('{kept} <muted>/ {max} kept</muted>', { kept, max, muted: (c) => <span className="font-normal text-surface-400">{c}</span> })}
            </p>
          </div>
        ))}
      </div>

      <div className="flex items-start gap-2 rounded-lg bg-surface-100 px-3 py-2.5 text-xs text-surface-600 dark:bg-surface-800 dark:text-surface-300">
        <ShieldAlert size={15} className="mt-0.5 shrink-0" />
        <span>
          {t("This is a status view only. Backups cover the whole platform (every school together), so creating or restoring one from here is not offered — restoring would roll back every school's data at once.")}{' '}
          {t('Contact an operator for a restore.')}
        </span>
      </div>
    </div>
  );
}
