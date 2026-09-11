import { useEffect, useMemo, useState, FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Users, GraduationCap, UserPlus, ClipboardList, CalendarClock, CalendarDays, FileText, Inbox, Heart,
  Search, X, Loader2, CheckCircle2, XCircle, Download, Trash2, Printer,
  ChevronRight, ChevronLeft, RefreshCw, Briefcase, KeyRound, Pencil, AlertTriangle,
} from 'lucide-react';
import {
  apiListStudents, Student, StudentDetail, STUDENT_STATUSES, STUDENT_STATUS_LABELS, StudentStatus,
  apiRegisterStudent, apiBatchReEnroll, apiCreateStudent, apiExportStudents, apiDeleteStudent, apiAdminSetPassword,
  apiListPrograms, Program, apiListClasses, ClassItem, apiListCohorts, Cohort,
  apiListTeachers, apiCreateTeacher, apiUpdateTeacher, apiDeleteTeacher, apiExportTeachers,
  Teacher, TeacherDetail, TeacherListQuery, apiUpdateClass, apiUpdateCourse, apiListCourses, Course,
  apiTeacherHoursSummary,
  apiListStudentRequests, apiUpdateStudentRequest, StudentRequest, StudentRequestStatus,
  apiOpenDocumentPdf, apiDownloadDocumentPdf, DocumentPdfKind, AdditionalPdfKind,
  apiListExams, Exam, apiListPayments, Payment,
} from '../api';
import { downloadCsv } from '../utils/exportCsv';
import { useI18n } from '../i18n';
import { useToast } from '../toast';
import { useSubscription } from '../subscription';
import { useAcademicYear } from '../academic-year';
import { StudentAvatar } from '../components/StudentAvatar';
import { useStudentPhotos } from '../hooks/useStudentPhotos';
import { Skeleton } from '../components/Skeleton';
import { SetPasswordModal } from '../components/SetPasswordModal';
import { ParentsPage } from './ParentsPage';
import { Overlay } from '../components/ui/Modal';
import { PageTabs } from '../components/ui/Tabs';
import { ClassesPage } from './ClassesPage';

type Tab = 'overview' | 'students' | 'classes' | 'pre-enrollments' | 're-enrollments' | 'teachers' | 'parents' | 'documents' | 'requests';

const TABS: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
  { key: 'overview', label: 'Tableau de bord', icon: <ClipboardList size={16} /> },
  { key: 'students', label: 'Étudiants', icon: <Users size={16} /> },
  // The Classes module, as a tab: a class is a grouping of students, so it
  // belongs to the lifecycle this page manages. The standalone route stays
  // for Teacher/Student/Parent ("My Classes"), who cannot enter Scolarité —
  // see MergedIntoScolarite in App.tsx.
  { key: 'classes', label: 'Classes', icon: <CalendarDays size={16} /> },
  { key: 'pre-enrollments', label: 'Pré-inscriptions', icon: <UserPlus size={16} /> },
  { key: 're-enrollments', label: 'Réinscriptions', icon: <RefreshCw size={16} /> },
  { key: 'teachers', label: 'Enseignants', icon: <GraduationCap size={16} /> },
  { key: 'parents', label: 'Parents', icon: <Heart size={16} /> },
  { key: 'documents', label: 'Documents administratifs', icon: <FileText size={16} /> },
  { key: 'requests', label: 'Demandes', icon: <Inbox size={16} /> },
];

/** Backdrop-close overlay, matching the rest of the app's modal convention. */

function StatusBadge({ status }: { status?: StudentStatus | string | null }) {
  const s = (status ?? 'registered') as StudentStatus;
  const tone: Record<string, string> = {
    pre_enrolled: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
    registered: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
    graduated: 'bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300',
    dropped_out: 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300',
  };
  return <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${tone[s] ?? tone.registered}`}>{STUDENT_STATUS_LABELS[s] ?? s}</span>;
}

/** ============================== Page shell ============================== */

export function ScolaritePage() {
  const { t } = useI18n();
  const { hasFeature } = useSubscription();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get('tab');
  /*
   * `?tab=assignment` was the "Affectation aux classes" tab. Class membership
   * is now changed from the student's own record ("Changer de classe") or from
   * the class roster, so an old link lands on the student list — the place you
   * pick the student whose class you came here to change — rather than on a
   * generic overview that explains nothing.
   */
  const requestedTab = (rawTab === 'assignment' ? 'students' : rawTab) as Tab | null;
  const [tab, setTabState] = useState<Tab>(requestedTab && TABS.some((tb) => tb.key === requestedTab) ? requestedTab : 'overview');

  // Kept in the URL (?tab=teachers) so old bookmarks/links to the standalone
  // Teachers page (now redirected here) and in-app "Teachers" shortcuts can
  // deep-link straight to this tab, not just the overview. Same pattern for
  // ?tab=parents, redirected from the former /dashboard/parents.
  function setTab(next: Tab) {
    setTabState(next);
    setSearchParams(next === 'overview' ? {} : { tab: next }, { replace: true });
  }

  // Parents is the one tab with its own tier feature ('parent-portal', unlike
  // the rest of this page which only needs 'students') — hide it rather than
  // show a tab whose API calls would 403 for a tenant/role without it.
  // Classes mirrors the route's own ModuleGuard (feature 'classes'); writes
  // inside it stay gated by canWrite('classes') exactly as on the module.
  const visibleTabs = TABS.filter(
    (tb) => (tb.key !== 'parents' || hasFeature('parent-portal')) && (tb.key !== 'classes' || hasFeature('classes')),
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Scolarité')}</h1>
        <p className="mt-1 text-surface-500">{t('The whole student lifecycle — pre-enrollment to administrative printing — in one place.')}</p>
      </div>

      <PageTabs
        label="Scolarité"
        value={tab}
        onChange={setTab}
        tabs={visibleTabs.map((tb) => ({ key: tb.key, label: t(tb.label), icon: tb.icon }))}
      >
        {tab === 'overview' && <OverviewTab onNavigate={setTab} />}
        {tab === 'students' && <StudentsTab />}
        {tab === 'classes' && <ClassesPage embedded />}
        {tab === 'pre-enrollments' && <PreEnrollmentsTab />}
        {tab === 're-enrollments' && <ReEnrollmentTab />}
        {tab === 'teachers' && <TeachersTab />}
        {tab === 'parents' && <ParentsPage />}
        {tab === 'documents' && <DocumentsAdminTab />}
        {tab === 'requests' && <RequestsTab />}
      </PageTabs>
    </div>
  );
}

/** ============================== Overview ============================== */

function OverviewTab({ onNavigate }: { onNavigate: (t: Tab) => void }) {
  const { t } = useI18n();
  const [students, setStudents] = useState<Student[] | null>(null);
  const [teachers, setTeachers] = useState<Teacher[] | null>(null);
  const [classes, setClasses] = useState<ClassItem[] | null>(null);
  const [pendingRequests, setPendingRequests] = useState<StudentRequest[] | null>(null);

  useEffect(() => {
    apiListStudents().then(setStudents).catch(() => setStudents([]));
    apiListTeachers().then(setTeachers).catch(() => setTeachers([]));
    apiListClasses().then(setClasses).catch(() => setClasses([]));
    apiListStudentRequests({ status: 'pending' }).then(setPendingRequests).catch(() => setPendingRequests([]));
  }, []);

  const counts = useMemo(() => {
    const byStatus = new Map<string, number>();
    for (const s of students ?? []) {
      const status = s.status ?? 'registered';
      byStatus.set(status, (byStatus.get(status) ?? 0) + 1);
    }
    return byStatus;
  }, [students]);

  const cards: Array<{ label: string; value: number | string; icon: React.ReactNode; tone: string; onClick?: () => void }> = [
    { label: 'Total students', value: students?.length ?? '—', icon: <Users size={20} />, tone: 'bg-brand-50 text-brand-600 dark:bg-brand-500/10', onClick: () => onNavigate('students') },
    { label: 'Pre-enrolled', value: counts.get('pre_enrolled') ?? 0, icon: <UserPlus size={20} />, tone: 'bg-amber-50 text-amber-600 dark:bg-amber-500/10', onClick: () => onNavigate('pre-enrollments') },
    { label: 'Registered', value: counts.get('registered') ?? 0, icon: <CheckCircle2 size={20} />, tone: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10', onClick: () => onNavigate('students') },
    { label: 'Teachers', value: teachers?.length ?? '—', icon: <GraduationCap size={20} />, tone: 'bg-accent-50 text-accent-600 dark:bg-accent-500/10', onClick: () => onNavigate('teachers') },
    { label: 'Classes', value: classes?.length ?? '—', icon: <CalendarClock size={20} />, tone: 'bg-violet-50 text-violet-600 dark:bg-violet-500/10' },
    { label: 'Pending requests', value: pendingRequests?.length ?? '—', icon: <Inbox size={20} />, tone: 'bg-red-50 text-red-600 dark:bg-red-500/10', onClick: () => onNavigate('requests') },
  ];

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((c) => (
          <button key={c.label} onClick={c.onClick} disabled={!c.onClick} className="card flex items-center gap-4 text-left transition enabled:hover:-translate-y-0.5 enabled:hover:border-brand-300 disabled:cursor-default dark:enabled:hover:border-brand-500/40">
            <div className={`grid h-11 w-11 shrink-0 place-items-center rounded-lg ${c.tone}`}>{c.icon}</div>
            <div className="min-w-0">
              <p className="truncate text-sm text-surface-500">{t(c.label)}</p>
              {students === null && classes === null ? <Skeleton className="mt-1 h-7 w-12" /> : <p className="text-2xl font-bold tabular-nums">{c.value}</p>}
            </div>
          </button>
        ))}
      </div>
      <div className="card">
        <p className="mb-3 text-sm font-medium text-surface-700 dark:text-surface-300">{t('Quick actions')}</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {([
            ['Review pre-enrollments', 'pre-enrollments', <UserPlus size={18} key="a" />],
            ['Batch re-enroll', 're-enrollments', <RefreshCw size={18} key="b" />],
            ['Assign teachers', 'teachers', <GraduationCap size={18} key="c" />],
            ['Print documents', 'documents', <Printer size={18} key="d" />],
            ['Answer requests', 'requests', <Inbox size={18} key="e" />],
          ] as Array<[string, Tab, React.ReactNode]>).map(([label, tab, icon]) => (
            <button key={tab} onClick={() => onNavigate(tab)} className="flex items-center gap-2 rounded-lg border border-surface-200 px-3 py-2.5 text-sm font-medium text-surface-700 transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 dark:border-surface-700 dark:text-surface-300 dark:hover:border-brand-500/40 dark:hover:bg-brand-500/10 dark:hover:text-brand-300">
              <span className="text-brand-600 dark:text-brand-400">{icon}</span> <span className="truncate">{t(label)}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** ============================== Étudiants ============================== */

/**
 * Merged from the old standalone /dashboard/students page (StudentsPage.tsx,
 * still used but only for Teacher's own-roster "My Students" view now — see
 * AppShell.tsx). This tab is the Admin/Manager entry point: same pagination
 * (client-side; the plugin has no limit/offset, and rendering ~2k rows
 * unpaginated was the reason this needed merging in the first place),
 * Add/Export/Set password/Delete, plus the status/program/class/nationality
 * filters from both the old versions. Row click opens the full student
 * record at /dashboard/students/:id (StudentDetailPage — Info/Requests/
 * Payments/Documents/Notes), a strictly richer view than the old in-page
 * profile modal this replaces, so nothing here duplicates it inline anymore;
 * per-student re-enrollment stays on the dedicated "Réinscriptions" tab.
 */
const STUDENTS_PAGE_SIZE = 25;

function StudentsTab() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { canWrite } = useSubscription();
  const { academicYearId } = useAcademicYear();
  const mayWrite = canWrite('students');

  const [students, setStudents] = useState<Student[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [cohorts, setCohorts] = useState<Cohort[]>([]);

  const [status, setStatus] = useState<StudentStatus | ''>('');
  const [programId, setProgramId] = useState('');
  const [classId, setClassId] = useState('');
  const [nationalityFilter, setNationalityFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [newProgramId, setNewProgramId] = useState('');
  const [password, setPassword] = useState('');
  const [emailLogin, setEmailLogin] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [pwTarget, setPwTarget] = useState<Student | null>(null);
  const [deleting, setDeleting] = useState<Student | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  useEffect(() => {
    apiListPrograms(undefined, academicYearId).then(setPrograms).catch(() => setPrograms([]));
    apiListClasses(academicYearId).then(setClasses).catch(() => setClasses([]));
    apiListCohorts(academicYearId).then(setCohorts).catch(() => setCohorts([]));
  }, [academicYearId]);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setStudents(await apiListStudents({
        academicYearId,
        status: status || undefined,
        programId: programId || undefined,
        classId: classId || undefined,
        nationality: nationalityFilter || undefined,
      }));
    } catch (e) {
      setError((e as Error).message);
      setStudents([]);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, [academicYearId, status, programId, classId, nationalityFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  // Search stays client-side (instant, no round trip) over whatever the
  // server-side filters above already narrowed down to.
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = students ?? [];
    if (!q) return list;
    return list.filter((s) => (s.name ?? '').toLowerCase().includes(q) || (s.email ?? '').toLowerCase().includes(q));
  }, [students, search]);

  const nationalities = useMemo(() => {
    const set = new Set<string>();
    for (const s of students ?? []) if (s.nationality) set.add(s.nationality);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [students]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / STUDENTS_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice((safePage - 1) * STUDENTS_PAGE_SIZE, safePage * STUDENTS_PAGE_SIZE);
  // Faces for the visible page only; the list carries a has_photo flag, not bytes.
  const photos = useStudentPhotos(pageItems.filter((s) => s.has_photo).map((s) => String(s.id)));
  const rangeStart = filtered.length === 0 ? 0 : (safePage - 1) * STUDENTS_PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * STUDENTS_PAGE_SIZE, filtered.length);

  const programName = (id?: string | null) => programs.find((p) => p.id === id)?.name ?? '—';
  const cohortName = useMemo(() => {
    const m = new Map(cohorts.map((c) => [String(c.id), c.name]));
    return (id: unknown) => (id == null || id === '' ? '' : m.get(String(id)) ?? `#${id}`);
  }, [cohorts]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const fields = { name: name.trim(), email: email.trim(), ...(newProgramId ? { programId: newProgramId } : {}), ...(academicYearId ? { academicYearId } : {}) };
      if (emailLogin) {
        await apiCreateStudent(fields, { sendEmail: true });
      } else {
        await apiCreateStudent(fields);
        if (password.trim()) {
          try {
            await apiAdminSetPassword(fields.email, password.trim(), 'Student', fields.name);
          } catch (pwErr) {
            setError(`Student created, but the login could not be set: ${(pwErr as Error).message}`);
          }
        }
      }
      setName(''); setEmail(''); setNewProgramId(''); setPassword(''); setEmailLogin(false); setShowForm(false);
      await reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function exportCsv() {
    setExporting(true);
    setError(null);
    try {
      const rows: StudentDetail[] = await apiExportStudents();
      const cohortNameMap = new Map(cohorts.map((c) => [String(c.id), c.name]));
      const programNameMap = new Map(programs.map((p) => [String(p.id), `${p.code} — ${p.name}`]));
      downloadCsv('students', rows, [
        { header: 'ID', value: (r) => r.id },
        { header: 'First name', value: (r) => r.first_name },
        { header: 'Last name', value: (r) => r.last_name },
        { header: 'Name', value: (r) => r.name },
        { header: 'Email', value: (r) => r.email },
        { header: 'Gender', value: (r) => r.gender },
        { header: 'Nationality', value: (r) => r.nationality },
        { header: 'Date of birth', value: (r) => r.date_of_birth },
        { header: 'Class', value: (r) => (r.class_id ? cohortNameMap.get(String(r.class_id)) ?? `#${r.class_id}` : '') },
        { header: 'Program', value: (r) => (r.program_id ? programNameMap.get(String(r.program_id)) ?? `#${r.program_id}` : '') },
        { header: 'Academic year', value: (r) => r.year },
        { header: 'Phone', value: (r) => r.phone1 },
        { header: 'Address', value: (r) => r.address },
        { header: 'Total due', value: (r) => r.total_due },
        { header: 'Total paid', value: (r) => r.total_paid },
        { header: 'Scholarship', value: (r) => (r.is_scholarship ? 'yes' : 'no') },
        { header: 'Repeating', value: (r) => (r.is_redoublant ? 'yes' : 'no') },
      ]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setExporting(false);
    }
  }

  async function onDeleteConfirmed() {
    if (!deleting) return;
    try {
      await apiDeleteStudent(deleting.id);
      setDeleting(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
      setDeleting(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[12rem] flex-1">
            <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-surface-400" />
            <input className="field w-full py-1.5 pl-8" placeholder={t('Search name or email…')} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
          </div>
          <select className="field w-auto py-1.5" value={status} onChange={(e) => { setStatus(e.target.value as StudentStatus | ''); setPage(1); }}>
            <option value="">{t('All statuses')}</option>
            {STUDENT_STATUSES.map((s) => (<option key={s} value={s}>{t(STUDENT_STATUS_LABELS[s])}</option>))}
          </select>
          <select className="field w-auto py-1.5" value={programId} onChange={(e) => { setProgramId(e.target.value); setPage(1); }}>
            <option value="">{t('All programs')}</option>
            {programs.map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
          </select>
          <select className="field w-auto py-1.5" value={classId} onChange={(e) => { setClassId(e.target.value); setPage(1); }}>
            <option value="">{t('All classes')}</option>
            {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
          </select>
          <select className="field w-auto py-1.5" value={nationalityFilter} onChange={(e) => { setNationalityFilter(e.target.value); setPage(1); }}>
            <option value="">{t('All nationalities')}</option>
            {nationalities.map((n) => (<option key={n} value={n}>{n}</option>))}
          </select>
          {(status || programId || classId || nationalityFilter) && (
            <button
              className="rounded-lg px-3 py-2 text-xs font-semibold text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
              onClick={() => { setStatus(''); setProgramId(''); setClassId(''); setNationalityFilter(''); }}
            >
              {t('Clear filters')}
            </button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            className="inline-flex items-center rounded-lg border border-surface-200 px-3 py-2.5 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800"
            onClick={exportCsv}
            disabled={exporting}
            title={t('Download every student with all their details')}
          >
            {exporting ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Download size={16} className="mr-1.5" />} {t('Export')}
          </button>
          {mayWrite && (
            <button className="btn-primary" onClick={() => setShowForm((s) => !s)}>
              <UserPlus size={16} className="mr-1.5" /> {t('Add Student')}
            </button>
          )}
        </div>
      </div>

      {mayWrite && showForm && (
        <form onSubmit={onSubmit} className="card space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Name')}</label>
              <input className="field" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Email')}</label>
              <input className="field" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
                {t('Password')} <span className="text-surface-400">({t('optional')})</span>
              </label>
              <input className="field" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={8} placeholder={t('At least 8 characters, with letters and numbers')} />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
                {t('Program')} <span className="text-surface-400">({t('optional')})</span>
              </label>
              <select className="field" value={newProgramId} onChange={(e) => setNewProgramId(e.target.value)}>
                <option value="">{t('None')}</option>
                {programs.map((p) => (<option key={p.id} value={p.id}>{p.code} — {p.name}</option>))}
              </select>
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm text-surface-600 dark:text-surface-300">
            <input type="checkbox" className="h-4 w-4 rounded border-surface-300 accent-brand-600" checked={emailLogin} onChange={(e) => setEmailLogin(e.target.checked)} />
            {t('Email the student their login (a temporary password is generated if you leave the field above empty)')}
          </label>
          <div className="flex gap-2">
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null} {saving ? t('Saving…') : t('Save student')}
            </button>
            <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => setShowForm(false)}>
              {t('Cancel')}
            </button>
          </div>
        </form>
      )}

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      <div className="card overflow-hidden p-0">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <Users size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{search.trim() ? t('No students match your search.') : t('No students found.')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">{t('Name')}</th>
                  <th className="px-4 py-3 font-medium">{t('Email')}</th>
                  <th className="px-4 py-3 font-medium">{t('Program')}</th>
                  <th className="px-4 py-3 font-medium">{t('Class')}</th>
                  <th className="px-4 py-3 font-medium">{t('Status')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map((s) => (
                  <tr
                    key={s.id}
                    onClick={() => navigate(`/dashboard/students/${s.id}`)}
                    className="cursor-pointer border-b border-surface-100 last:border-0 hover:bg-surface-50 dark:border-surface-800/60 dark:hover:bg-surface-800/40"
                  >
                    <td className="px-4 py-3 font-medium">
                      <span className="inline-flex items-center gap-2">
                        <StudentAvatar name={s.name} photo={photos[String(s.id)]} size="sm" />
                        {s.name}
                        {s.is_redoublant && <span className="rounded bg-orange-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">{t('Redoublant')}</span>}
                        {s.is_scholarship && <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">{t('Scholarship')}</span>}
                        <ChevronRight size={13} className="text-surface-300 dark:text-surface-600" />
                      </span>
                    </td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{s.email}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{programName(s.program_id)}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{cohortName(s.class_id) || <span className="text-surface-300 dark:text-surface-600">—</span>}</td>
                    <td className="px-4 py-3"><StatusBadge status={s.status} /></td>
                    <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        {mayWrite ? (
                          <>
                            <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800" title={s.email ? t('Set or reset this student’s password') : t('No email on this record')} onClick={() => setPwTarget(s)} disabled={!s.email}>
                              <KeyRound size={15} />
                            </button>
                            <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" title={t('Edit')} onClick={() => navigate(`/dashboard/students/${s.id}`)}>
                              <Pencil size={15} />
                            </button>
                            <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" title={t('Delete')} onClick={() => setDeleting(s)}>
                              <Trash2 size={15} />
                            </button>
                          </>
                        ) : (
                          <span className="text-xs text-surface-400">—</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!loading && filtered.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-200 px-4 py-3 text-sm dark:border-surface-800">
            <span className="text-surface-500">
              {rangeStart}–{rangeEnd} {t('of')} {filtered.length}
              {search.trim() && ` (${t('filtered from')} ${students?.length ?? 0})`}
            </span>
            <div className="flex items-center gap-2">
              <button className="rounded-lg border border-surface-200 px-3 py-1.5 disabled:opacity-40 dark:border-surface-700" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={safePage <= 1}>
                {t('Previous')}
              </button>
              <span className="text-surface-500">{t('Page')} {safePage} {t('of')} {totalPages}</span>
              <button className="rounded-lg border border-surface-200 px-3 py-1.5 disabled:opacity-40 dark:border-surface-700" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={safePage >= totalPages}>
                {t('Next')}
              </button>
            </div>
          </div>
        )}
      </div>

      {pwTarget && <SetPasswordModal person={pwTarget} role="Student" onClose={() => setPwTarget(null)} />}

      {deleting && (
        <Overlay onClose={() => setDeleting(null)}>
          <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <AlertTriangle size={18} className="text-red-500" /> {t('Delete student?')}
            </h2>
            <p className="text-sm text-surface-600 dark:text-surface-300">
              {t('This permanently removes')} <span className="font-medium">{deleting.name}</span>
              {deleting.email ? <> ({deleting.email})</> : null} {t('and every record linked to them. This cannot be undone.')}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => setDeleting(null)} disabled={deletingBusy}>
                {t('Cancel')}
              </button>
              <button
                className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                onClick={async () => { setDeletingBusy(true); await onDeleteConfirmed(); setDeletingBusy(false); }}
                disabled={deletingBusy}
              >
                {deletingBusy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Trash2 size={16} className="mr-1.5" />} {deletingBusy ? t('Deleting…') : t('Delete')}
              </button>
            </div>
          </div>
        </Overlay>
      )}
    </div>
  );
}

/** ============================== Pré-inscriptions ============================== */

function PreEnrollmentsTab() {
  const { t } = useI18n();
  const [students, setStudents] = useState<Student[] | null>(null);
  const [registering, setRegistering] = useState<Student | null>(null);

  async function reload() {
    try { setStudents(await apiListStudents({ status: 'pre_enrolled' })); } catch { setStudents([]); }
  }
  useEffect(() => { reload(); }, []);

  return (
    <div className="space-y-4">
      <div className="card overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                <th className="px-4 py-3 font-medium">{t('Name')}</th>
                <th className="px-4 py-3 font-medium">{t('Email')}</th>
                <th className="px-4 py-3 font-medium">{t('Submitted')}</th>
                <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {students === null ? (
                <tr><td colSpan={4} className="px-4 py-8 text-center text-surface-400"><Loader2 size={18} className="mx-auto animate-spin" /></td></tr>
              ) : students.length === 0 ? (
                <tr><td colSpan={4} className="px-4 py-8 text-center text-surface-400">{t('No pending pre-enrollments.')}</td></tr>
              ) : students.map((s) => (
                <tr key={s.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-4 py-3 font-medium">{s.name}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{s.email}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{new Date(s.created_at).toLocaleDateString()}</td>
                  <td className="px-4 py-3 text-right">
                    <button onClick={() => setRegistering(s)} className="btn-primary py-1.5 text-xs"><CheckCircle2 size={14} className="mr-1" /> {t('Complete registration')}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {registering && <RegistrationModal student={registering} onClose={() => setRegistering(null)} onSaved={async () => { setRegistering(null); await reload(); }} />}
    </div>
  );
}

function RegistrationModal({ student, onClose, onSaved }: { student: Student; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [programs, setPrograms] = useState<Program[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [programId, setProgramId] = useState('');
  const [classId, setClassId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ emailed: boolean } | null>(null);

  useEffect(() => { apiListPrograms().then(setPrograms).catch(() => undefined); apiListClasses().then(setClasses).catch(() => undefined); }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!programId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiRegisterStudent(String(student.id), { programId, classId: classId || undefined });
      setResult({ emailed: Boolean(res.credentials?.emailed) });
      toast(t('Student registered'), 'success');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t('Register')} {student.name}</h2>
          <button onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label="Close"><X size={18} /></button>
        </div>
        {result ? (
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <CheckCircle2 size={40} className="text-emerald-500" />
            <p className="text-sm text-surface-600 dark:text-surface-300">
              {t('Registered.')} {result.emailed ? t('Login credentials were emailed to the student.') : t('The student row was updated, but the credentials email could not be sent.')}
            </p>
            <button onClick={onSaved} className="btn-primary mt-2 justify-center px-6">{t('Done')}</button>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-sm font-medium">{t('Program')}</label>
              <select className="field w-full" value={programId} onChange={(e) => setProgramId(e.target.value)} required>
                <option value="">{t('Select a program')}</option>
                {programs.map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium">{t('Class')} <span className="text-surface-400">({t('optional')})</span></label>
              <select className="field w-full" value={classId} onChange={(e) => setClassId(e.target.value)}>
                <option value="">—</option>
                {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
              </select>
            </div>
            {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={onClose} className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800">{t('Cancel')}</button>
              <button type="submit" className="btn-primary" disabled={saving || !programId}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{t('Register & create login')}</button>
            </div>
          </form>
        )}
      </div>
    </Overlay>
  );
}

/** ============================== Réinscriptions ============================== */

function ReEnrollmentTab() {
  const { t } = useI18n();
  const toast = useToast();
  const [sourceYearId, setSourceYearId] = useState('');
  const [classId, setClassId] = useState('');
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [targetYearId, setTargetYearId] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ succeeded: number; failed: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { apiListClasses().then(setClasses).catch(() => undefined); }, []);

  useEffect(() => {
    if (!sourceYearId) { setStudents([]); return; }
    setLoading(true);
    apiListStudents({ academicYearId: sourceYearId, classId: classId || undefined, status: 'registered' })
      .then(setStudents).catch(() => setStudents([])).finally(() => setLoading(false));
  }, [sourceYearId, classId]);

  function toggle(id: string) {
    setSelected((s) => { const next = new Set(s); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }
  function toggleAll() {
    setSelected((s) => (s.size === students.length ? new Set() : new Set(students.map((st) => String(st.id)))));
  }

  async function onReenroll() {
    if (!targetYearId || selected.size === 0) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await apiBatchReEnroll({ studentIds: [...selected], targetAcademicYearId: targetYearId });
      setResult({ succeeded: res.succeeded, failed: res.failed });
      if (res.succeeded > 0) toast(t('Re-enrolled {n} student(s)').replace('{n}', String(res.succeeded)), 'success');
      setSelected(new Set());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="card">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-sm font-medium">{t('From academic year')}</label>
            <input className="field w-full" value={sourceYearId} onChange={(e) => setSourceYearId(e.target.value)} placeholder={t('Academic year id')} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium">{t('Class')} <span className="text-surface-400">({t('optional filter')})</span></label>
            <select className="field w-full" value={classId} onChange={(e) => setClassId(e.target.value)}>
              <option value="">{t('All classes')}</option>
              {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium">{t('Re-enroll into')}</label>
            <input className="field w-full" value={targetYearId} onChange={(e) => setTargetYearId(e.target.value)} placeholder={t('Academic year id')} />
          </div>
        </div>
      </div>

      {result && (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
          {t('Done')}: {result.succeeded} {t('succeeded')}{result.failed > 0 ? `, ${result.failed} ${t('failed')}` : ''}.
        </p>
      )}
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      <div className="card overflow-hidden p-0">
        <div className="flex items-center justify-between border-b border-surface-200 px-4 py-2.5 dark:border-surface-800">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={students.length > 0 && selected.size === students.length} onChange={toggleAll} disabled={students.length === 0} />
            {selected.size} / {students.length} {t('selected')}
          </label>
          <button className="btn-primary py-1.5 text-xs" onClick={onReenroll} disabled={busy || selected.size === 0 || !targetYearId}>
            {busy ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : <RefreshCw size={14} className="mr-1.5" />} {t('Re-enroll selected')}
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <tbody>
              {loading ? (
                <tr><td className="px-4 py-8 text-center text-surface-400"><Loader2 size={18} className="mx-auto animate-spin" /></td></tr>
              ) : !sourceYearId ? (
                <tr><td className="px-4 py-8 text-center text-surface-400">{t('Pick a source academic year to list its students.')}</td></tr>
              ) : students.length === 0 ? (
                <tr><td className="px-4 py-8 text-center text-surface-400">{t('No students found.')}</td></tr>
              ) : students.map((s) => (
                <tr key={s.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="w-10 px-4 py-2.5"><input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={selected.has(String(s.id))} onChange={() => toggle(String(s.id))} /></td>
                  <td className="px-2 py-2.5 font-medium">{s.name}</td>
                  <td className="px-2 py-2.5 text-surface-500">{s.email}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/** ============================== Enseignants ============================== */

const TEACHERS_PAGE_SIZE = 5;
const TEACHER_TYPES = ['permanent', 'vacataire', 'contractuel'] as const;

/**
 * Merged from the old standalone /dashboard/teachers page (TeachersPage.tsx,
 * now removed — the route redirects here). Same feature set: search, server-
 * side type/specialization/active filters, pagination, CSV export, create
 * (with an optional login), edit, password set/reset, delete — plus this
 * tab's own Workload and Assign (class/course) actions, which the standalone
 * page never had. Row click opens the full record at /dashboard/teachers/:id
 * (TeacherDetailPage), unchanged.
 */
function TeachersTab() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const mayWrite = useSubscription().canWrite('teachers');

  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [exporting, setExporting] = useState(false);
  const [filters, setFilters] = useState<TeacherListQuery>({});

  const [editing, setEditing] = useState<{ teacher: Teacher | null } | null>(null);
  const [pwTarget, setPwTarget] = useState<Teacher | null>(null);
  const [deleting, setDeleting] = useState<Teacher | null>(null);
  const [assigning, setAssigning] = useState<Teacher | null>(null);
  const [workloadFor, setWorkloadFor] = useState<Teacher | null>(null);

  async function reload(f?: TeacherListQuery) {
    setLoading(true);
    setError(null);
    try {
      setTeachers(await apiListTeachers(f ?? filters));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    setPage(1);
    reload(filters);
  }, [filters.type, filters.specialization, filters.isActive]); // eslint-disable-line react-hooks/exhaustive-deps

  const hasFilters = !!(filters.type || filters.specialization || filters.isActive !== undefined);
  function clearFilters() {
    setFilters({});
    setQuery('');
    setPage(1);
  }

  async function exportCsv() {
    setExporting(true);
    setError(null);
    try {
      const rows: TeacherDetail[] = await apiExportTeachers();
      downloadCsv('teachers', rows, [
        { header: 'ID', value: (r) => r.id },
        { header: 'Name', value: (r) => r.name },
        { header: 'First name', value: (r) => r.first_name },
        { header: 'Last name', value: (r) => r.last_name },
        { header: 'Email', value: (r) => r.email },
        { header: 'Pro email', value: (r) => r.email_pro },
        { header: 'Phone', value: (r) => r.phone },
        { header: 'Subject', value: (r) => r.subject },
        { header: 'Specialization', value: (r) => r.specialization },
        { header: 'Qualification', value: (r) => r.qualification },
        { header: 'Title', value: (r) => r.title },
        { header: 'Type', value: (r) => r.type },
        { header: 'Program ID', value: (r) => r.program_id },
        { header: 'Active', value: (r) => (r.is_active === null ? '' : r.is_active ? 'yes' : 'no') },
      ]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setExporting(false);
    }
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return teachers;
    return teachers.filter(
      (tc) => (tc.name ?? '').toLowerCase().includes(q) || (tc.email ?? '').toLowerCase().includes(q) || (tc.subject ?? '').toLowerCase().includes(q),
    );
  }, [teachers, query]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / TEACHERS_PAGE_SIZE));
  const current = useMemo(() => filtered.slice((page - 1) * TEACHERS_PAGE_SIZE, page * TEACHERS_PAGE_SIZE), [filtered, page]);
  useEffect(() => { if (page > pageCount) setPage(pageCount); }, [page, pageCount]);

  async function onDeleteConfirmed() {
    if (!deleting) return;
    try {
      await apiDeleteTeacher(deleting.id);
      setDeleting(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
      setDeleting(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[12rem] flex-1">
            <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-surface-400" />
            <input className="field w-full py-1.5 pl-8" placeholder={t('Search teachers by name, email or subject…')} value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} />
          </div>
          <select className="field w-auto py-1.5" value={filters.type ?? ''} onChange={(e) => setFilters((p) => ({ ...p, type: (e.target.value || undefined) as TeacherListQuery['type'] }))}>
            <option value="">{t('All contract types')}</option>
            {TEACHER_TYPES.map((tp) => (<option key={tp} value={tp}>{tp}</option>))}
          </select>
          <input className="field w-auto py-1.5" value={filters.specialization ?? ''} onChange={(e) => setFilters((p) => ({ ...p, specialization: e.target.value || undefined }))} placeholder={t('Specialization…')} />
          <select className="field w-auto py-1.5" value={filters.isActive === undefined ? '' : String(filters.isActive)} onChange={(e) => setFilters((p) => ({ ...p, isActive: e.target.value === '' ? undefined : e.target.value === 'true' }))}>
            <option value="">{t('All statuses')}</option>
            <option value="true">{t('Active')}</option>
            <option value="false">{t('Inactive')}</option>
          </select>
          {hasFilters && (
            <button className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-500/10" onClick={clearFilters}>
              <X size={13} /> {t('Clear filters')}
            </button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button className="inline-flex items-center rounded-lg border border-surface-200 px-3 py-2 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800" onClick={exportCsv} disabled={exporting || loading}>
            {exporting ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Download size={16} className="mr-1.5" />} {t('Export')}
          </button>
          {mayWrite && (
            <button className="btn-primary" onClick={() => setEditing({ teacher: null })}>
              <UserPlus size={16} className="mr-1.5" /> {t('New teacher')}
            </button>
          )}
        </div>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      <div className="card overflow-hidden p-0">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : teachers.length === 0 && hasFilters ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <GraduationCap size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{t('No teachers match these filters.')}</p>
            <button className="text-sm font-medium text-brand-600 hover:underline" onClick={clearFilters}>{t('Clear filters')}</button>
          </div>
        ) : teachers.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <GraduationCap size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{t('No teachers yet.')}</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <GraduationCap size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{t('No teachers match “{q}”.').replace('{q}', query.trim())}</p>
            <button className="text-sm font-medium text-brand-600 hover:underline" onClick={() => setQuery('')}>{t('Clear search')}</button>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                    <th className="px-4 py-3 font-medium">{t('Name')}</th>
                    <th className="px-4 py-3 font-medium">{t('Email')}</th>
                    <th className="px-4 py-3 font-medium">{t('Subject')}</th>
                    <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {current.map((tch) => (
                    <tr
                      key={tch.id}
                      onClick={() => navigate(`/dashboard/teachers/${tch.id}`)}
                      className="cursor-pointer border-b border-surface-100 last:border-0 hover:bg-surface-50 dark:border-surface-800/60 dark:hover:bg-surface-800/40"
                    >
                      <td className="px-4 py-3 font-medium">
                        <span className="inline-flex items-center gap-1.5">{tch.name} <ChevronRight size={13} className="text-surface-300 dark:text-surface-600" /></span>
                      </td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{tch.email}</td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{tch.subject ?? '—'}</td>
                      <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1">
                          <button onClick={() => setWorkloadFor(tch)} className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" title={t('Workload')}>
                            <CalendarClock size={15} />
                          </button>
                          {mayWrite ? (
                            <>
                              <button onClick={() => setAssigning(tch)} className="grid h-8 w-8 place-items-center rounded-lg text-brand-600 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10" title={t('Assign')}>
                                <Briefcase size={15} />
                              </button>
                              <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800" title={tch.email ? t('Set or reset password') : t('No email on this record')} onClick={() => setPwTarget(tch)} disabled={!tch.email}>
                                <KeyRound size={15} />
                              </button>
                              <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" title={t('Edit')} onClick={() => setEditing({ teacher: tch })}>
                                <Pencil size={15} />
                              </button>
                              <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" title={t('Delete')} onClick={() => setDeleting(tch)}>
                                <Trash2 size={15} />
                              </button>
                            </>
                          ) : (
                            <span className="text-xs text-surface-400">—</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between border-t border-surface-200 px-4 py-3 text-sm text-surface-500 dark:border-surface-800">
              <span>
                {filtered.length} {filtered.length === 1 ? t('teacher') : t('teachers')}
                {query.trim() && ` (${t('filtered from')} ${teachers.length})`} · {t('page')} {page} {t('of')} {pageCount}
              </span>
              <div className="flex items-center gap-1">
                <button className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                  <ChevronLeft size={16} />
                </button>
                <button className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800" disabled={page >= pageCount} onClick={() => setPage((p) => Math.min(pageCount, p + 1))}>
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {pwTarget && <SetPasswordModal person={pwTarget} role="Teacher" onClose={() => setPwTarget(null)} />}

      {editing && (
        <TeacherModal
          teacher={editing.teacher}
          onClose={() => setEditing(null)}
          onSaved={async () => { setEditing(null); await reload(); }}
        />
      )}

      {deleting && (
        <Overlay onClose={() => setDeleting(null)}>
          <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
            <h2 className="flex items-center gap-2 text-lg font-semibold"><AlertTriangle size={18} className="text-red-500" /> {t('Delete teacher?')}</h2>
            <p className="text-sm text-surface-600 dark:text-surface-300">
              {t('This permanently removes')} <span className="font-medium">{deleting.name}</span> ({deleting.email}). {t('This cannot be undone.')}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => setDeleting(null)}>{t('Cancel')}</button>
              <button className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700" onClick={onDeleteConfirmed}>
                <Trash2 size={16} className="mr-1.5" /> {t('Delete')}
              </button>
            </div>
          </div>
        </Overlay>
      )}

      {assigning && <TeacherAssignmentModal teacher={assigning} onClose={() => setAssigning(null)} />}
      {workloadFor && <TeacherWorkloadModal teacher={workloadFor} onClose={() => setWorkloadFor(null)} />}
    </div>
  );
}

/** Create (teacher=null) or edit (teacher set) modal — full parity with the old standalone page. */
function TeacherModal({ teacher, onClose, onSaved }: { teacher: Teacher | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { t } = useI18n();
  const [name, setName] = useState(teacher?.name ?? '');
  const [email, setEmail] = useState(teacher?.email ?? '');
  const [subject, setSubject] = useState(teacher?.subject ?? '');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (teacher) {
        await apiUpdateTeacher(teacher.id, { name: name.trim(), email: email.trim(), subject: subject.trim() || null });
      } else {
        await apiCreateTeacher(name.trim(), email.trim(), subject.trim());
        try {
          await apiAdminSetPassword(email.trim(), password, 'Teacher', name.trim());
        } catch (pwErr) {
          setError(`${t('Teacher created, but the login could not be set:')} ${(pwErr as Error).message}`);
        }
      }
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{teacher ? t('Edit teacher') : t('Add teacher')}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label="Close"><X size={18} /></button>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Name')}</label>
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Email')}</label>
          <input className="field" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Subject')} <span className="text-surface-400">({t('optional')})</span></label>
          <input className="field" value={subject} onChange={(e) => setSubject(e.target.value)} />
        </div>
        {!teacher && (
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Password')}</label>
            <input className="field" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={8} required placeholder={t('At least 8 characters, with letters and numbers')} />
            <p className="mt-1 text-xs text-surface-400">{t("Creates the teacher's login and emails it to them.")}</p>
          </div>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {saving ? t('Saving…') : teacher ? t('Save changes') : t('Create teacher')}
          </button>
        </div>
      </form>
    </Overlay>
  );
}

function TeacherAssignmentModal({ teacher, onClose }: { teacher: Teacher; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  // Defaults to the matière: on a cohort-based tenant assigning a teacher to a
  // "class" cannot work at all — see canAssignToClass below (feedback #430).
  const [kind, setKind] = useState<'class' | 'course'>('course');
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  /*
   * `apiListClasses` falls back to COHORTS when classes__class is empty (0
   * classes / 104 cohorts on iteam_university), but `apiUpdateClass` only ever
   * targets classes__class and a cohort has no teacher column — so "assign
   * teacher → class" throws "class not found" for every group there. A cohort
   * returns an empty course_id (cohortToResponse), so a non-empty one marks a
   * real class. Same guard as Pédagogiques → Affectation.
   */
  const canAssignToClass = classes.some((c) => String(c.course_id ?? '') !== '');
  const [targetId, setTargetId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { apiListClasses().then(setClasses).catch(() => undefined); apiListCourses().then(setCourses).catch(() => undefined); }, []);

  async function onAssign() {
    if (!targetId) return;
    setSaving(true);
    setError(null);
    try {
      if (canAssignToClass && kind === 'class') await apiUpdateClass(targetId, { teacherId: teacher.id });
      else {
        // A course has a SET of teachers: ADD this one, never replace the rest.
        const target = courses.find((c) => String(c.id) === String(targetId));
        const already = (target?.teachers ?? []).map((x) => x.id);
        await apiUpdateCourse(targetId, { teacherIds: [...already, String(teacher.id)] });
      }
      toast(t('Assigned'), 'success');
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t('Assign')} {teacher.name}</h2>
          <button onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="space-y-4">
          {/* Only one possible target ⇒ no toggle at all (feedback #431). */}
          {canAssignToClass && (
            <div className="flex gap-2">
              <button type="button" onClick={() => { setKind('class'); setTargetId(''); }} className={'flex-1 rounded-lg border px-3 py-2 text-sm font-medium ' + (kind === 'class' ? 'border-brand-300 bg-brand-50 text-brand-700 dark:border-brand-500/40 dark:bg-brand-500/10 dark:text-brand-300' : 'border-surface-200 text-surface-600 dark:border-surface-700 dark:text-surface-300')}>{t('Class')}</button>
              <button type="button" onClick={() => { setKind('course'); setTargetId(''); }} className={'flex-1 rounded-lg border px-3 py-2 text-sm font-medium ' + (kind === 'course' ? 'border-brand-300 bg-brand-50 text-brand-700 dark:border-brand-500/40 dark:bg-brand-500/10 dark:text-brand-300' : 'border-surface-200 text-surface-600 dark:border-surface-700 dark:text-surface-300')}>{t('Course')}</button>
            </div>
          )}
          <select className="field w-full" value={targetId} onChange={(e) => setTargetId(e.target.value)}>
            <option value="">{t('Select')}</option>
            {(canAssignToClass && kind === 'class' ? classes : courses).map((x) => (<option key={x.id} value={x.id}>{x.name}</option>))}
          </select>
          {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <button onClick={onClose} className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800">{t('Cancel')}</button>
            <button onClick={onAssign} className="btn-primary" disabled={!targetId || saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{t('Assign')}</button>
          </div>
        </div>
      </div>
    </Overlay>
  );
}

function TeacherWorkloadModal({ teacher, onClose }: { teacher: Teacher; onClose: () => void }) {
  const { t } = useI18n();
  const today = new Date();
  const monthAgo = new Date(today); monthAgo.setDate(monthAgo.getDate() - 30);
  const [from, setFrom] = useState(monthAgo.toISOString().slice(0, 10));
  const [to, setTo] = useState(today.toISOString().slice(0, 10));
  const [summary, setSummary] = useState<{ totalHours: number; sessionCount: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function reload() {
    try { setSummary(await apiTeacherHoursSummary(teacher.id, from, to)); } catch (e) { setError((e as Error).message); }
  }
  useEffect(() => { reload(); }, [from, to]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Overlay onClose={onClose}>
      <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t('Workload')} — {teacher.name}</h2>
          <button onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div><label className="mb-1 block text-xs text-surface-500">{t('From')}</label><input type="date" className="field w-full" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><label className="mb-1 block text-xs text-surface-500">{t('To')}</label><input type="date" className="field w-full" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        </div>
        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        {summary && (
          <div className="grid grid-cols-2 gap-3 text-center">
            <div className="rounded-lg bg-surface-50 p-4 dark:bg-surface-800/50"><p className="text-2xl font-bold">{summary.totalHours}</p><p className="text-xs text-surface-500">{t('Hours')}</p></div>
            <div className="rounded-lg bg-surface-50 p-4 dark:bg-surface-800/50"><p className="text-2xl font-bold">{summary.sessionCount}</p><p className="text-xs text-surface-500">{t('Sessions')}</p></div>
          </div>
        )}
      </div>
    </Overlay>
  );
}

/** ============================== Documents administratifs ============================== */

const ADMIN_DOC_KINDS: Array<{ kind: DocumentPdfKind | AdditionalPdfKind; label: string }> = [
  { kind: 'enrollment-certificate', label: "Attestation d'inscription" },
  { kind: 'attendance-report', label: 'Attestation de présence' },
  { kind: 'payment-receipt', label: 'Attestation de paiement' },
  { kind: 'student-card', label: "Carte d'étudiant" },
  { kind: 'exam-convocation', label: "Convocation d'examen" },
];

function DocumentsAdminTab() {
  const { t } = useI18n();
  const toast = useToast();
  const [kind, setKind] = useState<(typeof ADMIN_DOC_KINDS)[number]['kind']>('enrollment-certificate');
  const [students, setStudents] = useState<Student[]>([]);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [payments, setPayments] = useState<Payment[]>([]);
  const [paymentId, setPaymentId] = useState('');
  const [exams, setExams] = useState<Exam[]>([]);
  const [examId, setExamId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const id = setTimeout(() => {
      apiListStudents({ search: search || undefined, status: 'registered' }).then(setStudents).catch(() => setStudents([]));
    }, 250);
    return () => clearTimeout(id);
  }, [search]);
  useEffect(() => { if (kind === 'exam-convocation') apiListExams().then(setExams).catch(() => undefined); }, [kind]);

  const singleStudentId = selected.size === 1 ? [...selected][0] : null;
  useEffect(() => {
    if (kind === 'payment-receipt' && singleStudentId) apiListPayments({ studentId: singleStudentId }).then(setPayments).catch(() => setPayments([]));
    else setPayments([]);
  }, [kind, singleStudentId]);

  function toggle(id: string) {
    setSelected((s) => { const next = new Set(s); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  function paramsFor(studentId: string): { studentId?: string; paymentId?: string; examId?: string } {
    if (kind === 'payment-receipt') return { paymentId: paymentId || undefined };
    if (kind === 'exam-convocation') return { studentId, examId: examId || undefined };
    return { studentId };
  }

  async function onPreview() {
    if (!singleStudentId) return;
    setError(null);
    try {
      await apiOpenDocumentPdf(kind, paramsFor(singleStudentId));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function onGenerate() {
    if (selected.size === 0) return;
    setBusy(true);
    setError(null);
    try {
      let ok = 0;
      for (const id of selected) {
        const s = students.find((st) => String(st.id) === id);
        try {
          await apiDownloadDocumentPdf(kind, paramsFor(id), `${kind}-${id}.pdf`);
          ok++;
        } catch {
          /* keep going — report the count, don't abort the whole batch on one failure */
        }
        // Small stagger so the browser doesn't treat a burst of forced downloads as spam.
        if (selected.size > 1) await new Promise((r) => setTimeout(r, 400));
        void s;
      }
      toast(t('Generated {n} document(s)').replace('{n}', String(ok)), ok === selected.size ? 'success' : 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="card space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-medium">{t('Document type')}</label>
          <select className="field w-full" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            {ADMIN_DOC_KINDS.map((k) => (<option key={k.kind} value={k.kind}>{t(k.label)}</option>))}
          </select>
        </div>
        {kind === 'payment-receipt' && (
          <div>
            <label className="mb-1.5 block text-sm font-medium">{t('Payment')} <span className="text-surface-400">({t('select exactly one student to list their payments')})</span></label>
            <select className="field w-full" value={paymentId} onChange={(e) => setPaymentId(e.target.value)} disabled={!singleStudentId}>
              <option value="">{t('Select a payment')}</option>
              {payments.map((p) => (<option key={p.id} value={p.id}>{p.description ?? p.feeType} — {p.amount} ({p.status})</option>))}
            </select>
            {!singleStudentId && <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">{t('A payment receipt needs exactly one selected student.')}</p>}
          </div>
        )}
        {kind === 'exam-convocation' && (
          <div>
            <label className="mb-1.5 block text-sm font-medium">{t('Exam')}</label>
            <select className="field w-full" value={examId} onChange={(e) => setExamId(e.target.value)}>
              <option value="">{t('Select an exam')}</option>
              {exams.map((e) => (<option key={e.id} value={e.id}>{e.name} — {e.date}</option>))}
            </select>
          </div>
        )}
        <div>
          <label className="mb-1.5 block text-sm font-medium">{t('Students')}</label>
          <div className="relative mb-2">
            <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-surface-400" />
            <input className="field w-full py-1.5 pl-8" placeholder={t('Search…')} value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div className="max-h-52 overflow-y-auto rounded-lg border border-surface-200 dark:border-surface-700">
            {students.length === 0 ? (
              <p className="p-4 text-center text-sm text-surface-400">{t('Type to search students.')}</p>
            ) : students.map((s) => (
              <label key={s.id} className="flex cursor-pointer items-center gap-2 border-b border-surface-100 px-3 py-2 text-sm last:border-0 hover:bg-surface-50 dark:border-surface-800 dark:hover:bg-surface-800/40">
                <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={selected.has(String(s.id))} onChange={() => toggle(String(s.id))} />
                {s.name} <span className="text-surface-400">— {s.email}</span>
              </label>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-surface-400">{selected.size} {t('selected')}</p>
        </div>
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={onPreview} disabled={!singleStudentId} className="rounded-lg border border-surface-200 px-4 py-2.5 text-sm font-medium text-surface-700 hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800">{t('Preview')}</button>
          <button onClick={onGenerate} disabled={selected.size === 0 || busy} className="btn-primary">
            {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Printer size={16} className="mr-1.5" />} {selected.size > 1 ? t('Generate all') : t('Generate')}
          </button>
        </div>
      </div>
    </div>
  );
}

/** ============================== Demandes ============================== */

function RequestsTab() {
  const { t } = useI18n();
  const toast = useToast();
  const [status, setStatus] = useState<StudentRequestStatus | ''>('pending');
  const [requests, setRequests] = useState<StudentRequest[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function reload() {
    try { setRequests(await apiListStudentRequests({ status: status || undefined })); } catch { setRequests([]); }
  }
  useEffect(() => { reload(); }, [status]); // eslint-disable-line react-hooks/exhaustive-deps

  async function act(id: string, next: StudentRequestStatus) {
    setBusyId(id);
    try {
      await apiUpdateStudentRequest(id, { status: next });
      toast(t(next === 'approved' ? 'Approved' : 'Rejected'), 'success');
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <select className="field w-auto" value={status} onChange={(e) => setStatus(e.target.value as StudentRequestStatus | '')}>
        <option value="">{t('All statuses')}</option>
        <option value="pending">{t('Pending')}</option>
        <option value="approved">{t('Approved')}</option>
        <option value="rejected">{t('Rejected')}</option>
      </select>
      <div className="card overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                <th className="px-4 py-3 font-medium">{t('Student')}</th>
                <th className="px-4 py-3 font-medium">{t('Type')}</th>
                <th className="px-4 py-3 font-medium">{t('Message')}</th>
                <th className="px-4 py-3 font-medium">{t('Status')}</th>
                <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {requests === null ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-surface-400"><Loader2 size={18} className="mx-auto animate-spin" /></td></tr>
              ) : requests.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-surface-400">{t('No requests.')}</td></tr>
              ) : requests.map((r) => (
                <tr key={r.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-4 py-3 font-medium">{r.studentName ?? r.studentId}</td>
                  <td className="px-4 py-3 capitalize text-surface-600 dark:text-surface-300">{r.type}</td>
                  <td className="max-w-xs truncate px-4 py-3 text-surface-600 dark:text-surface-300">{r.message ?? '—'}</td>
                  <td className="px-4 py-3"><span className="rounded-md bg-surface-100 px-2 py-0.5 text-xs font-medium capitalize dark:bg-surface-800">{r.status}</span></td>
                  <td className="px-4 py-3 text-right">
                    {r.status === 'pending' ? (
                      <div className="flex justify-end gap-1.5">
                        <button onClick={() => act(r.id, 'approved')} disabled={busyId === r.id} className="rounded-lg p-1.5 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-500/10" title={t('Approve')}><CheckCircle2 size={16} /></button>
                        <button onClick={() => act(r.id, 'rejected')} disabled={busyId === r.id} className="rounded-lg p-1.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10" title={t('Reject')}><XCircle size={16} /></button>
                      </div>
                    ) : (
                      <span className="text-xs text-surface-400">{r.approvedBy ?? '—'}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
