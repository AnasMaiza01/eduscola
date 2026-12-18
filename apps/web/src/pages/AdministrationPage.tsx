import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Database, Users as UsersIcon, Archive, FileArchive, HardDrive, FileSpreadsheet, Loader2,
  CheckCircle2, XCircle, RotateCcw, ServerCrash, ShieldAlert, HardDriveDownload, ShieldCheck,
  Package, Search, RefreshCw, ExternalLink,
} from 'lucide-react';
import { UsersPage } from './UsersPage';
import { RolesPage } from './RolesPage';
import { DataExportTab } from './DataExportTab';
import {
  apiGetTenantDatabaseStatus, TenantDatabaseStatus,
  apiGetBackupStatus, BackupStatus,
  apiListArchivedDocumentRequests, apiRestoreDocumentRequest, DocumentRequest,
  apiListStudents, apiUpdateStudent, Student,
  apiListMarketplacePlugins, apiMarketplacePluginAction, apiConfigureMarketplacePlugin, PluginMarketplacePlugin,
  apiListAcademicYears, apiCopyAcademicYear, AcademicYear, YearCopyResult,
} from '../api';
import { Link } from 'react-router-dom';
import { useSubscription } from '../subscription';
import { useToast } from '../toast';
import { PageTabs } from '../components/ui/Tabs';
import { ConfirmModal } from '../components/ui/Modal';
import { Pager, usePaged } from '../components/ui/Pager';
import { useI18n, msg, type TranslationKey } from '../i18n';
import { formatNumber } from '../i18n/runtime';

/**
 * Administration — deliberately narrow scope, see CLAUDE.md's "Administration"
 * phase notes: no SQL runner, no self-service backup/restore, no migration
 * run/rollback UI. The one export is the school's own data (DataExportTab). Every tab is either read-only introspection scoped to the
 * caller's own tenant schema, or a thin extension of something that already
 * exists (Users/Roles pages, the documents archive) — never a parallel system.
 * The Migration tab copies one academic year's rows into another year. It does
 * not embed the import wizard: that stays on Import de données.
 */

type Tab = 'database' | 'users' | 'archive' | 'backups' | 'export' | 'migration' | 'marketplace';

const TABS: Array<{ key: Tab; label: TranslationKey; icon: React.ReactNode }> = [
  { key: 'database', label: msg('Database'), icon: <Database size={16} /> },
  { key: 'users', label: msg('Users & Roles'), icon: <UsersIcon size={16} /> },
  { key: 'archive', label: msg('Archiving'), icon: <Archive size={16} /> },
  { key: 'backups', label: msg('Backups'), icon: <HardDrive size={16} /> },
  { key: 'export', label: msg('Export my data'), icon: <FileArchive size={16} /> },
  { key: 'migration', label: msg('Migration'), icon: <FileSpreadsheet size={16} /> },
  { key: 'marketplace', label: msg('Marketplace'), icon: <Package size={16} /> },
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
          {t('Database health, users & roles, document archiving, backup status, data migration and installed plugins — in one place.')}
        </p>
      </div>
      <PageTabs label={t('Administration')} value={tab} onChange={setTab} tabs={TABS.map((tb) => ({ ...tb, label: t(tb.label) }))}>
        {tab === 'database' && <DatabaseTab />}
        {tab === 'users' && <UsersRolesTab />}
        {tab === 'archive' && <ArchiveTab />}
        {tab === 'backups' && <BackupsTab />}
        {tab === 'export' && <DataExportTab formatBytes={formatBytes} />}
        {tab === 'migration' && <YearCopyPanel />}
        {tab === 'marketplace' && <MarketplaceTab />}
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

const YEAR_COPY_OPTIONS: Array<{ id: string; label: TranslationKey }> = [
  { id: 'teachers', label: msg('Teachers on file for the year') },
  { id: 'classes', label: msg('Classes and cohorts') },
  { id: 'classTeachers', label: msg('Who teaches each subject') },
  { id: 'students', label: msg('Students and enrolments') },
  { id: 'planning', label: msg('Weekly timetable') },
  { id: 'grades', label: msg('Grades and publication') },
  { id: 'attendance', label: msg('Attendance registers') },
  { id: 'exams', label: msg('Exams and seating') },
  { id: 'payments', label: msg('Tuition, payments and scholarships') },
  { id: 'teacherWork', label: msg('Teacher sessions and pay') },
  { id: 'documents', label: msg('Document requests for the year') },
  { id: 'internships', label: msg('Internships for the year') },
  { id: 'results', label: msg('Deliberation and transcripts') },
  { id: 'calendar', label: msg('Calendar and timetable slots') },
  { id: 'competencies', label: msg('Student competencies') },
  { id: 'complaints', label: msg('Student complaints') },
];

/**
 * Copy selected data from one academic year into another. The server refuses
 * to delete or overwrite rows that are already in the destination.
 */
function YearCopyPanel() {
  const { t } = useI18n();
  const toast = useToast();
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [loading, setLoading] = useState(true);
  const [sourceId, setSourceId] = useState('');
  const [mode, setMode] = useState<'existing' | 'new'>('existing');
  const [destId, setDestId] = useState('');
  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [picked, setPicked] = useState<string[]>(YEAR_COPY_OPTIONS.map((o) => o.id));
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<YearCopyResult | null>(null);

  useEffect(() => {
    void apiListAcademicYears()
      .then((list) => {
        setYears(list);
        const source = list.find((y) => y.isActive) ?? list[0];
        const other = list.find((y) => y.id !== source?.id);
        setSourceId(source?.id ?? '');
        setDestId(other?.id ?? '');
        setMode(other ? 'existing' : 'new');
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  const source = years.find((y) => y.id === sourceId);
  const destination = years.find((y) => y.id === destId);
  const field = 'mt-1 w-full rounded-lg border border-surface-200 bg-white px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-900';

  function toggle(id: string) {
    setPicked((cur) => cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
  }

  function problem(): string | null {
    if (!sourceId) return t('Create an academic year before copying data.');
    if (picked.length === 0) return t('Choose at least one kind of data.');
    if (mode === 'existing') {
      if (!destId) return t('Choose the academic year to copy into.');
      if (destId === sourceId) return t('The source and the destination are the same year.');
    } else if (!name.trim() || !startDate || !endDate || startDate >= endDate) {
      return t('Give the new year a name and dates, with the start before the end.');
    }
    return null;
  }

  async function run() {
    const invalid = problem();
    if (invalid) { setError(invalid); setConfirming(false); return; }
    setBusy(true);
    setError(null);
    try {
      const copied = await apiCopyAcademicYear({
        sourceYearId: sourceId,
        destinationYearId: mode === 'existing' ? destId : undefined,
        newYear: mode === 'new' ? { name: name.trim(), startDate, endDate } : undefined,
        groups: picked,
      });
      setResult(copied);
      setConfirming(false);
      toast(t('The academic year was copied.'), 'success');
      if (mode === 'new') {
        const list = await apiListAcademicYears();
        setYears(list);
        setDestId(copied.destinationYearId);
        setMode('existing');
      }
    } catch (e) {
      setError((e as Error).message);
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <div className="flex items-center justify-center gap-2 py-16 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>;
  }

  const totals = (result?.tables ?? []).reduce(
    (sum, row) => ({ copied: sum.copied + row.copied, kept: sum.kept + row.kept, skipped: sum.skipped + row.skipped }),
    { copied: 0, kept: 0, skipped: 0 },
  );
  const extra = (result?.groups ?? []).filter((id) => !picked.includes(id));
  const labelOf = (id: string) => {
    const option = YEAR_COPY_OPTIONS.find((o) => o.id === id);
    return option ? t(option.label) : id;
  };
  const destLabel = mode === 'existing' ? (destination?.name ?? '') : name.trim();

  return (
    <div className="space-y-4">
      <p className="text-sm text-surface-500">
        {t('Choose what to copy from one academic year into another. Rows already in the destination stay as they are: nothing there is deleted or replaced.')}
      </p>
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
      {years.length === 0 ? (
        <p className="text-sm text-surface-500">{t('Create an academic year before copying data.')}</p>
      ) : (
        <div className="card space-y-4">
          <label className="block text-sm">
            <span className="font-medium">{t('Source year')}</span>
            <select className={field} value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
              {years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
            </select>
          </label>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="inline-flex items-center gap-2">
              <input type="radio" name="year-copy-dest" checked={mode === 'existing'} onChange={() => setMode('existing')} />
              {t('Existing year')}
            </label>
            <label className="inline-flex items-center gap-2">
              <input type="radio" name="year-copy-dest" checked={mode === 'new'} onChange={() => setMode('new')} />
              {t('New year')}
            </label>
          </div>
          {mode === 'existing' ? (
            <label className="block text-sm">
              <span className="font-medium">{t('Existing year')}</span>
              <select className={field} value={destId} onChange={(e) => setDestId(e.target.value)}>
                <option value="" />
                {years.filter((y) => y.id !== sourceId).map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
              </select>
            </label>
          ) : (
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block text-sm sm:col-span-3">
                <span className="font-medium">{t('Name of the new year')}</span>
                <input className={field} value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label className="block text-sm">
                <span className="font-medium">{t('Start date')}</span>
                <input type="date" className={field} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </label>
              <label className="block text-sm">
                <span className="font-medium">{t('End date')}</span>
                <input type="date" className={field} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
              </label>
            </div>
          )}
          <div>
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-medium">{t('What to copy')}</p>
              <button type="button" className="text-sm text-brand-700 dark:text-brand-300" onClick={() => setPicked(picked.length === YEAR_COPY_OPTIONS.length ? [] : YEAR_COPY_OPTIONS.map((o) => o.id))}>
                {picked.length === YEAR_COPY_OPTIONS.length ? t('Select none') : t('Select all')}
              </button>
            </div>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {YEAR_COPY_OPTIONS.map((option) => (
                <label key={option.id} className="inline-flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={picked.includes(option.id)} onChange={() => toggle(option.id)} />
                  {t(option.label)}
                </label>
              ))}
            </div>
          </div>
          <button type="button" className="btn-primary" disabled={busy} onClick={() => { const invalid = problem(); if (invalid) setError(invalid); else { setError(null); setConfirming(true); } }}>
            {t('Copy the data')}
          </button>
        </div>
      )}
      {result && (
        <div className="card text-sm">
          <p>{t('Copied {copied}. Already in the destination: {kept}. Skipped: {skipped}.').replace('{copied}', String(totals.copied)).replace('{kept}', String(totals.kept)).replace('{skipped}', String(totals.skipped))}</p>
          {extra.length > 0 && <p className="mt-1 text-surface-500">{t('Also copied, because the data you chose is attached to it: {groups}.').replace('{groups}', extra.map(labelOf).join(', '))}</p>}
        </div>
      )}
      {confirming && (
        <ConfirmModal
          destructive={false}
          busy={busy}
          title={t('Copy an academic year')}
          description={t('Copy {source} into {destination}? Data already in the destination is kept.').replace('{source}', source?.name ?? '').replace('{destination}', destLabel)}
          confirmLabel={t('Copy the data')}
          onClose={() => { if (!busy) setConfirming(false); }}
          onConfirm={() => { void run(); }}
        />
      )}
    </div>
  );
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
  const pagedTables = usePaged(status?.tables ?? [], 20);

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
                {pagedTables.rows.map((tb) => (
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
        {status && <Pager paged={pagedTables} />}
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

  type MarketplaceView = 'discover' | 'installed' | 'updates';

  const PLUGIN_CATEGORIES: Record<string, TranslationKey> = {
    academic: msg('Academic Management'),
    healthcare: msg('Healthcare'),
    engineering: msg('Engineering'),
    business: msg('Business & Industry'),
    finance: msg('marketplace::Finance'),
    research: msg('Research'),
    integration: msg('Integrations'),
    communication: msg('Communication'),
    ai: msg('AI & Automation'),
    other: msg('Other'),
  };

  const PLUGIN_STATUSES: Record<string, TranslationKey> = {
    available: msg('Available'),
    installed: msg('Installed'),
    enabled: msg('Enabled'),
    disabled: msg('Disabled'),
    failed: msg('Failed'),
    uninstalled: msg('Uninstalled'),
  };
  const PLUGIN_SUCCESS_MESSAGES: Record<'install' | 'activate' | 'deactivate' | 'update' | 'uninstall', TranslationKey> = {
    install: msg('Plugin installed.'),
    activate: msg('Plugin activated.'),
    deactivate: msg('Plugin deactivated.'),
    update: msg('Plugin updated.'),
    uninstall: msg('Plugin uninstalled.'),
  };

  function MarketplaceTab() {
    const { t } = useI18n();
    const toast = useToast();
    const { refresh: refreshSubscription } = useSubscription();
    const [plugins, setPlugins] = useState<PluginMarketplacePlugin[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [search, setSearch] = useState('');
    const [category, setCategory] = useState('all');
    const [view, setView] = useState<MarketplaceView>('discover');
    const [busy, setBusy] = useState<string | null>(null);
    const [configuring, setConfiguring] = useState<string | null>(null);
    const [configurationText, setConfigurationText] = useState('{}');

    async function reload(silent = false) {
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        setPlugins(await apiListMarketplacePlugins());
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    }
    useEffect(() => { void reload(); }, []);

    async function runAction(plugin: PluginMarketplacePlugin, operation: 'install' | 'activate' | 'deactivate' | 'update' | 'uninstall') {
      if (busy) return;
      if (operation === 'deactivate' && !window.confirm(t('Deactivate {plugin}? Its data will be kept.', { plugin: plugin.displayName }))) return;
      if (operation === 'uninstall' && !window.confirm(t('Uninstall {plugin}? Its data will be kept.', { plugin: plugin.displayName }))) return;
      setBusy(plugin.id);
      try {
        await apiMarketplacePluginAction(plugin.id, operation);
        toast(t(PLUGIN_SUCCESS_MESSAGES[operation]), 'success');
        await refreshSubscription();
        await reload(true);
      } catch (e) {
        toast((e as Error).message, 'error');
      } finally {
        setBusy(null);
      }
    }

    async function saveConfiguration(plugin: PluginMarketplacePlugin) {
      if (busy) return;
      let configuration: unknown;
      try {
        configuration = JSON.parse(configurationText);
      } catch {
        toast(t('Configuration must be valid JSON.'), 'error');
        return;
      }
      if (!configuration || typeof configuration !== 'object' || Array.isArray(configuration)) {
        toast(t('Configuration must be a JSON object.'), 'error');
        return;
      }
      setBusy(plugin.id);
      try {
        await apiConfigureMarketplacePlugin(plugin.id, Object.fromEntries(Object.entries(configuration)));
        setConfiguring(null);
        toast(t('Plugin configuration saved.'), 'success');
        await reload(true);
      } catch (e) {
        toast((e as Error).message, 'error');
      } finally {
        setBusy(null);
      }
    }

    const installed = plugins.filter((plugin) => ['installed', 'enabled', 'disabled', 'failed'].includes(plugin.installationStatus));
    const updates = plugins.filter((plugin) => plugin.updateAvailable);
    const q = search.trim().toLowerCase();
    const visible = (view === 'installed' ? installed : view === 'updates' ? updates : plugins)
      .filter((plugin) => category === 'all' || plugin.category === category)
      .filter((plugin) => !q || [plugin.displayName, plugin.name, plugin.description, plugin.publisher, plugin.id]
        .some((value) => value.toLowerCase().includes(q)));
    const pagedPlugins = usePaged(visible, 8);
    const categories = [...new Set(plugins.map((plugin) => plugin.category))].sort();

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{t('Plugin Marketplace')}</h2>
            <p className="mt-1 text-sm text-surface-500">{t('Discover and manage the official plugins available to your institution.')}</p>
          </div>
          <button
            className="inline-flex items-center gap-2 rounded-lg border border-surface-200 px-3 py-2 text-sm font-medium hover:bg-surface-50 disabled:opacity-50 dark:border-surface-700 dark:hover:bg-surface-800"
            onClick={() => void reload(true)}
            disabled={refreshing || loading}
          >
            <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} /> {t('marketplace::Refresh')}
          </button>
        </div>

        <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('Marketplace views')}>
          {([
            ['discover', msg('Discover'), plugins.length],
            ['installed', msg('Installed plugins'), installed.length],
            ['updates', msg('marketplace::Updates'), updates.length],
          ] as const).map(([key, label, count]) => (
            <button
              key={key}
              role="tab"
              aria-selected={view === key}
              className={`rounded-lg px-3 py-2 text-sm font-medium ${view === key ? 'bg-brand-600 text-white' : 'bg-surface-100 text-surface-600 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-300'}`}
              onClick={() => { setView(key); pagedPlugins.setPage(1); }}
            >
              {t(label)} <span className="ms-1 opacity-75">{count}</span>
            </button>
          ))}
        </div>

        <div className="grid gap-3 sm:grid-cols-[minmax(12rem,1fr)_minmax(12rem,16rem)]">
          <label className="relative">
            <Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-surface-400" />
            <input className="field w-full ps-9" value={search} onChange={(event) => { setSearch(event.target.value); pagedPlugins.setPage(1); }} placeholder={t('Search plugins')} />
          </label>
          <select className="field w-full" value={category} onChange={(event) => { setCategory(event.target.value); pagedPlugins.setPage(1); }} aria-label={t('Filter by category')}>
            <option value="all">{t('All categories')}</option>
            {categories.map((value) => (
              <option key={value} value={value}>{PLUGIN_CATEGORIES[value] ? t(PLUGIN_CATEGORIES[value]) : value}</option>
            ))}
          </select>
        </div>

        {error && <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</div>}
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading plugins…')}</div>
        ) : visible.length === 0 ? (
          <div className="card flex flex-col items-center gap-2 py-12 text-center">
            <Package size={28} className="text-surface-400" />
            <p className="text-sm font-medium">{view === 'installed' ? t('No plugins are installed yet.') : view === 'updates' ? t('All installed plugins are up to date.') : t('No plugins match your search.')}</p>
          </div>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {pagedPlugins.rows.map((plugin) => {
              const statusLabel = PLUGIN_STATUSES[plugin.installationStatus];
              const isInstalled = installed.includes(plugin);
              const lifecycleBlocked = !plugin.entitled || !plugin.compatible || !plugin.dependenciesSatisfied;
              const canInstallOrActivate = !lifecycleBlocked && !plugin.required;
              return (
                <article key={plugin.id} className="card flex flex-col gap-4">
                  <div className="flex items-start gap-3">
                    <div className="rounded-xl bg-brand-50 p-3 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"><Package size={22} /></div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold">{plugin.displayName}</h3>
                        {plugin.official && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">{t('Official')}</span>}
                        {statusLabel && <span className="rounded-full bg-surface-100 px-2 py-0.5 text-xs text-surface-600 dark:bg-surface-800 dark:text-surface-300">{t(statusLabel)}</span>}
                        {plugin.updateAvailable && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">{t('Update available')}</span>}
                      </div>
                      <p className="mt-1 text-xs text-surface-500">{PLUGIN_CATEGORIES[plugin.category] ? t(PLUGIN_CATEGORIES[plugin.category]) : plugin.category} · {plugin.publisher} · {t('Version {version}', { version: plugin.version })}</p>
                    </div>
                  </div>
                  <p className="text-sm text-surface-600 dark:text-surface-300">{plugin.description}</p>

                  {isInstalled && plugin.installedVersion && (
                    <p className="text-xs text-surface-500">{t('Installed version {version}', { version: plugin.installedVersion })}</p>
                  )}
                  {plugin.lifecycleError && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-500/10 dark:text-red-300">{plugin.lifecycleError}</p>}
                  {!plugin.entitled && <p className="text-xs text-amber-700 dark:text-amber-300">{t('Requires a subscription plan that includes this plugin.')}</p>}
                  {!plugin.compatible && <p className="text-xs text-red-700 dark:text-red-300">{t('This plugin is incompatible with the current platform version.')}</p>}
                  {!plugin.dependenciesSatisfied && <p className="text-xs text-amber-700 dark:text-amber-300">{t('Install the required dependencies before installing this plugin.')}</p>}

                  <details className="border-t border-surface-100 pt-3 text-sm dark:border-surface-800">
                    <summary className="cursor-pointer font-medium text-brand-700 dark:text-brand-300">{t('Plugin details')}</summary>
                    <div className="mt-3 space-y-3 text-xs text-surface-600 dark:text-surface-300">
                      <p>{t('Compatibility')}: {plugin.compatibility.minPlatformVersion}{plugin.compatibility.maxPlatformVersion ? ` – ${plugin.compatibility.maxPlatformVersion}` : '+'}</p>
                      {plugin.dependencies.length > 0 && <p>{t('Dependencies')}: {plugin.dependencies.join(', ')}</p>}
                      {plugin.capabilities.length > 0 && <p>{t('Capabilities')}: {plugin.capabilities.join(', ')}</p>}
                      {plugin.permissions.length > 0 && <p>{t('Requested permissions')}: {plugin.permissions.join(', ')}</p>}
                      {plugin.documentationUrl && (
                        <a className="inline-flex items-center gap-1 text-brand-700 hover:underline dark:text-brand-300" href={plugin.documentationUrl} target="_blank" rel="noreferrer">
                          {t('Documentation')} <ExternalLink size={12} />
                        </a>
                      )}
                    </div>
                  </details>

                  <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-surface-100 pt-3 dark:border-surface-800">
                    {!isInstalled && (
                      <button className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50" disabled={busy !== null || !canInstallOrActivate} onClick={() => void runAction(plugin, 'install')}>
                        {busy === plugin.id ? <Loader2 size={14} className="inline animate-spin" /> : t('Install')}
                      </button>
                    )}
                    {isInstalled && plugin.installationStatus !== 'enabled' && !plugin.required && (
                      <button className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50" disabled={busy !== null || !canInstallOrActivate} onClick={() => void runAction(plugin, 'activate')}>
                        {busy === plugin.id ? <Loader2 size={14} className="inline animate-spin" /> : t('Activate')}
                      </button>
                    )}
                    {isInstalled && plugin.installationStatus === 'enabled' && !plugin.required && (
                      <button className="rounded-lg border border-surface-200 px-3 py-2 text-sm font-medium hover:bg-surface-50 disabled:opacity-50 dark:border-surface-700 dark:hover:bg-surface-800" disabled={busy !== null} onClick={() => void runAction(plugin, 'deactivate')}>
                        {busy === plugin.id ? <Loader2 size={14} className="inline animate-spin" /> : t('Deactivate')}
                      </button>
                    )}
                    {plugin.updateAvailable && (
                      <button className="rounded-lg border border-surface-200 px-3 py-2 text-sm font-medium hover:bg-surface-50 disabled:opacity-50 dark:border-surface-700 dark:hover:bg-surface-800" disabled={busy !== null || lifecycleBlocked} onClick={() => void runAction(plugin, 'update')}>
                        {busy === plugin.id ? <Loader2 size={14} className="inline animate-spin" /> : t('Update')}
                      </button>
                    )}
                    {isInstalled && plugin.configurationSchema && (
                      <button
                        className="rounded-lg border border-surface-200 px-3 py-2 text-sm font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800"
                        onClick={() => { setConfiguring(configuring === plugin.id ? null : plugin.id); setConfigurationText('{}'); }}
                      >
                        {t('Configure')}
                      </button>
                    )}
                    {isInstalled && !plugin.required && plugin.installationStatus !== 'enabled' && (
                      <button className="ms-auto rounded-lg px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 dark:text-red-300 dark:hover:bg-red-500/10" disabled={busy !== null} onClick={() => void runAction(plugin, 'uninstall')}>
                        {t('Uninstall')}
                      </button>
                    )}
                  </div>
                  {configuring === plugin.id && (
                    <div className="space-y-2 rounded-lg bg-surface-50 p-3 dark:bg-surface-900">
                      <label className="block text-xs font-medium" htmlFor={`plugin-config-${plugin.id}`}>{t('Configuration JSON')}</label>
                      <textarea id={`plugin-config-${plugin.id}`} className="field min-h-28 w-full font-mono text-xs" value={configurationText} onChange={(event) => setConfigurationText(event.target.value)} spellCheck={false} />
                      <p className="text-xs text-surface-500">{t('Saved configuration values are never displayed in this form.')}</p>
                      <div className="flex gap-2">
                        <button className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-50" disabled={busy !== null} onClick={() => void saveConfiguration(plugin)}>{t('Save configuration')}</button>
                        <button className="rounded-lg px-3 py-2 text-sm hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => setConfiguring(null)}>{t('Cancel')}</button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
        {!loading && <Pager paged={pagedPlugins} />}
      </div>
    );
  }
