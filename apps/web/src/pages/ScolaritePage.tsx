import { useEffect, useMemo, useState, FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Users, GraduationCap, UserPlus, ClipboardList, CalendarClock, CalendarDays, FileText, Inbox, Heart,
  Search, X, Loader2, CheckCircle2, Download, Trash2, Printer, Archive, ArchiveRestore,
  ChevronRight, Check, Copy, RefreshCw, KeyRound, Pencil, AlertTriangle, UsersRound, CalendarCheck, ClipboardCheck,
} from 'lucide-react';
import {
  apiListStudents, Student, StudentDetail, STUDENT_STATUSES, StudentStatus,
  apiRegisterStudent, apiBatchReEnroll, apiPreviewReEnroll, ReEnrollLevelMode, ReEnrollPlanItem, ReEnrollPlanStatus, apiExportStudents, apiDeleteStudent, apiUpdateStudent,
  apiListPrograms, Program, tenantPublicUrl, apiListClasses, ClassItem, apiListCohorts, Cohort,
  apiListTeachers, Teacher, apiListStudentRequests, StudentRequest,
  apiOpenDocumentPdf, apiDownloadDocumentPdf, DocumentPdfKind, AdditionalPdfKind,
  apiListExams, Exam, apiListPayments, Payment,
} from '../api';
import { downloadCsv } from '../utils/exportCsv';
import { msg, useI18n, type TranslationKey } from '../i18n';
import { nationalityWithFlag } from '../utils/nationalities';
import { useToast } from '../toast';
import { useSubscription } from '../subscription';
import { useAcademicYear } from '../academic-year';
import { StudentAvatar } from '../components/StudentAvatar';
import { useStudentPhotos } from '../hooks/useStudentPhotos';
import { usePersistedState } from '../hooks/usePersistedState';
import { Skeleton } from '../components/Skeleton';
import { SetPasswordModal } from '../components/SetPasswordModal';
import { ParentsPage } from './ParentsPage';
import { Overlay } from '../components/ui/Modal';
import { AddStudentModal } from '../components/AddStudentModal';
import { STUDENT_STATUS_LABEL, StudentStatusBadge } from '../components/StudentStatusBadge';
import { useAuth } from '../auth';
import { PageTabs } from '../components/ui/Tabs';
import { Pager, usePaged } from '../components/ui/Pager';
import { ClassesPage } from './ClassesPage';
import { StudentRequestsPage } from './StudentRequestsPage';
import { StudentClassAssignment } from '../components/StudentClassAssignment';
import { StudentAbsences } from '../components/StudentAbsences';
import { GradesPage } from './GradesPage';

type Tab = 'overview' | 'students' | 'classes' | 'class-assignment' | 'absences' | 'grades' | 'pre-enrollments' | 're-enrollments' | 'teachers' | 'parents' | 'documents' | 'requests';

const TABS: Array<{ key: Tab; label: TranslationKey; icon: React.ReactNode }> = [
  { key: 'overview', label: msg('Dashboard'), icon: <ClipboardList size={16} /> },
  { key: 'students', label: msg('Students'), icon: <Users size={16} /> },
  // The Classes module, as a tab: a class is a grouping of students, so it
  // belongs to the lifecycle this page manages. The standalone route stays
  // for Teacher/Student/Parent ("My Classes"), who cannot enter Scolarité —
  // see MergedIntoScolarite in App.tsx.
  { key: 'classes', label: msg('Classes'), icon: <CalendarDays size={16} /> },
  // Batch students → class. Enrolment work, so it lives here and not under
  // Pédagogiques (product-owner instruction, 2026-09-22).
  { key: 'class-assignment', label: msg('Class assignment'), icon: <UsersRound size={16} /> },
  // Student absences (feedback #400): a class session and who missed it is
  // student-lifecycle work; teacher absences stay under Pédagogiques.
  { key: 'absences', label: msg('Absences'), icon: <CalendarCheck size={16} /> },
  // Grade recording is student-assessment work (moved here at the product owner's request).
  { key: 'grades', label: msg('Grades'), icon: <ClipboardCheck size={16} /> },
  { key: 'pre-enrollments', label: msg('Pre-enrollments'), icon: <UserPlus size={16} /> },
  { key: 're-enrollments', label: msg('Re-enrollments'), icon: <RefreshCw size={16} /> },
  { key: 'parents', label: msg('Parents'), icon: <Heart size={16} /> },
  { key: 'documents', label: msg('Administrative documents'), icon: <FileText size={16} /> },
  { key: 'requests', label: msg('Requests'), icon: <Inbox size={16} /> },
];

/** Backdrop-close overlay, matching the rest of the app's modal convention. */


/** ============================== Page shell ============================== */

export function ScolaritePage() {
  const { t } = useI18n();
  const { hasFeature } = useSubscription();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get('tab');
  useEffect(() => { if (rawTab === 'teachers') navigate('/dashboard/pedagogiques?tab=teachers', { replace: true }); }, [rawTab, navigate]);
  // `?tab=assignment` was the original name of the "Affectation aux classes"
  // tab; old links land on it again.
  const requestedTab = (rawTab === 'assignment' ? 'class-assignment' : rawTab) as Tab | null;
  const [tab, setTabState] = useState<Tab>(requestedTab && TABS.some((tb) => tb.key === requestedTab) ? requestedTab : 'overview');

  // Kept in the URL (?tab=teachers) so old bookmarks/links to the standalone
  // Teachers page (now redirected here) and in-app "Teachers" shortcuts can
  // deep-link straight to this tab, not just the overview. Same pattern for
  // ?tab=parents, redirected from the former /dashboard/parents.
  // Teachers are managed under Pédagogiques → Enseignants now; the overview's
  // shortcuts and old ?tab=teachers links are forwarded there.
  function setTab(next: Tab) {
    if (next === 'teachers') { navigate('/dashboard/pedagogiques?tab=teachers'); return; }
    setTabState(next);
    setSearchParams(next === 'overview' ? {} : { tab: next }, { replace: true });
  }

  // Parents is the one tab with its own tier feature ('parent-portal', unlike
  // the rest of this page which only needs 'students') — hide it rather than
  // show a tab whose API calls would 403 for a tenant/role without it.
  // Classes mirrors the route's own ModuleGuard (feature 'classes'); writes
  // inside it stay gated by canWrite('classes') exactly as on the module.
  const visibleTabs = TABS.filter(
    (tb) => (tb.key !== 'parents' || hasFeature('parent-portal'))
      && ((tb.key !== 'classes' && tb.key !== 'class-assignment') || hasFeature('classes'))
      && (tb.key !== 'absences' || hasFeature('attendance'))
      && (tb.key !== 'grades' || hasFeature('grades')),
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Scolarité')}</h1>
        <p className="mt-1 text-surface-500">{t('The whole student lifecycle — pre-enrollment to administrative printing — in one place.')}</p>
      </div>

      <PageTabs
        label={t('Scolarité')}
        value={tab}
        onChange={setTab}
        tabs={visibleTabs.map((tb) => ({ key: tb.key, label: t(tb.label), icon: tb.icon }))}
      >
        {tab === 'overview' && <OverviewTab onNavigate={setTab} />}
        {tab === 'students' && <StudentsTab onNavigate={setTab} />}
        {tab === 'classes' && <ClassesPage embedded />}
        {tab === 'class-assignment' && <StudentClassAssignment />}
        {tab === 'absences' && <StudentAbsences />}
        {tab === 'grades' && <GradesPage />}
        {tab === 'pre-enrollments' && <PreEnrollmentsTab />}
        {tab === 're-enrollments' && <ReEnrollmentTab />}
        {tab === 'parents' && <ParentsPage />}
        {tab === 'documents' && <DocumentsAdminTab />}
        {/* The SAME component as the former /dashboard/students/requests page
            (now redirected here for staff): its type filter, written answers
            and pagination — the tab used to be a lighter re-implementation
            over the same two API calls, and lacked all three. */}
        {tab === 'requests' && <StudentRequestsPage embedded />}
      </PageTabs>
    </div>
  );
}

/** Where the Students tab remembers its filters, per school and per person. */
const studentListKey = (user: { tenantId?: string; userId?: string } | null | undefined) =>
  `eduscola.scolarite.students.${user?.tenantId ?? ''}.${user?.userId ?? ''}`;

/** ============================== Overview ============================== */

function OverviewTab({ onNavigate }: { onNavigate: (t: Tab) => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const { academicYearId } = useAcademicYear();
  const [students, setStudents] = useState<Student[] | null>(null);
  const [teachers, setTeachers] = useState<Teacher[] | null>(null);
  const [classes, setClasses] = useState<ClassItem[] | null>(null);
  const [pendingRequests, setPendingRequests] = useState<StudentRequest[] | null>(null);

  useEffect(() => {
    setStudents(null);
    setClasses(null);
    apiListStudents({ academicYearId }).then(setStudents).catch(() => setStudents([]));
    apiListTeachers({ academicYearId }).then(setTeachers).catch(() => setTeachers([]));
    apiListClasses(academicYearId).then(setClasses).catch(() => setClasses([]));
    apiListStudentRequests({ status: 'pending' }).then(setPendingRequests).catch(() => setPendingRequests([]));
  }, [academicYearId]);

  const counts = useMemo(() => {
    const byStatus = new Map<string, number>();
    for (const s of students ?? []) {
      const status = s.status ?? 'registered';
      byStatus.set(status, (byStatus.get(status) ?? 0) + 1);
    }
    return byStatus;
  }, [students]);

  // A student card opens the list it counts: the Students tab reads its view and status filter
  // from the session, and dropped-out students are only listed under "Archives".
  function openStudents(view: 'active' | 'archived', status: StudentStatus | '' = '') {
    const key = studentListKey(user);
    try {
      window.sessionStorage.setItem(`${key}.view`, JSON.stringify(view));
      window.sessionStorage.setItem(`${key}.status`, JSON.stringify(status));
      window.sessionStorage.removeItem(`${key}.page`);
    } catch { /* storage unavailable: the tab opens on its default list */ }
    onNavigate('students');
  }

  const cards: Array<{ label: TranslationKey; value: number | string; icon: React.ReactNode; tone: string; onClick?: () => void }> = [
    { label: msg('Total students'), value: students?.length ?? '—', icon: <Users size={20} />, tone: 'bg-brand-50 text-brand-600 dark:bg-brand-500/10', onClick: () => openStudents('active') },
    { label: msg('Pre-enrolled'), value: counts.get('pre_enrolled') ?? 0, icon: <UserPlus size={20} />, tone: 'bg-amber-50 text-amber-600 dark:bg-amber-500/10', onClick: () => onNavigate('pre-enrollments') },
    { label: msg('Registered'), value: counts.get('registered') ?? 0, icon: <CheckCircle2 size={20} />, tone: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10', onClick: () => openStudents('active') },
    { label: msg('Graduated'), value: counts.get('graduated') ?? 0, icon: <GraduationCap size={20} />, tone: 'bg-sky-50 text-sky-600 dark:bg-sky-500/10', onClick: () => openStudents('active', 'graduated') },
    { label: msg('Dropped out'), value: counts.get('dropped_out') ?? 0, icon: <Archive size={20} />, tone: 'bg-red-50 text-red-600 dark:bg-red-500/10', onClick: () => openStudents('archived') },
    { label: msg('Teachers'), value: teachers?.length ?? '—', icon: <GraduationCap size={20} />, tone: 'bg-accent-50 text-accent-600 dark:bg-accent-500/10', onClick: () => onNavigate('teachers') },
    { label: msg('Classes'), value: classes?.length ?? '—', icon: <CalendarClock size={20} />, tone: 'bg-violet-50 text-violet-600 dark:bg-violet-500/10', onClick: () => onNavigate('classes') },
    { label: msg('Pending requests'), value: pendingRequests?.length ?? '—', icon: <Inbox size={20} />, tone: 'bg-red-50 text-red-600 dark:bg-red-500/10', onClick: () => onNavigate('requests') },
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
            [msg('Review pre-enrollments'), 'pre-enrollments', <UserPlus size={18} key="a" />],
            [msg('Batch re-enroll'), 're-enrollments', <RefreshCw size={18} key="b" />],
            [msg('Assign teachers'), 'teachers', <GraduationCap size={18} key="c" />],
            [msg('Print documents'), 'documents', <Printer size={18} key="d" />],
            [msg('Answer requests'), 'requests', <Inbox size={18} key="e" />],
          ] as Array<[TranslationKey, Tab, React.ReactNode]>).map(([label, tab, icon]) => (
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

function StudentsTab({ onNavigate }: { onNavigate: (tab: Tab) => void }) {
  const { t, rich, plural } = useI18n();
  const { user } = useAuth();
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

  // The tab's filters, search, page and Active/Archives view outlive a visit to a student's record
  // (feedback #566, same as #564 on the standalone list): kept for the tab session, per school and account.
  const listKey = studentListKey(user);
  const [statusRaw, setStatus] = usePersistedState<string>(`${listKey}.status`, '');
  const status = statusRaw as StudentStatus | '';
  const [programId, setProgramId] = usePersistedState<string>(`${listKey}.program`, '');
  const [classId, setClassId] = usePersistedState<string>(`${listKey}.class`, '');
  const [nationalityFilter, setNationalityFilter] = usePersistedState<string>(`${listKey}.nationality`, '');
  const [search, setSearch] = usePersistedState<string>(`${listKey}.q`, '');
  const [page, setPage] = usePersistedState<number>(`${listKey}.page`, 1);

  const [showForm, setShowForm] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [pwTarget, setPwTarget] = useState<Student | null>(null);
  const [deleting, setDeleting] = useState<Student | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  // Feedback #452: a student who drops out is ARCHIVED (status dropped_out),
  // not deleted — the active list leaves them out, "Archives" lists them, and
  // permanent deletion only exists there.
  const [viewRaw, setView] = usePersistedState<string>(`${listKey}.view`, 'active');
  const view: 'active' | 'archived' = viewRaw === 'archived' ? 'archived' : 'active';
  const [archiving, setArchiving] = useState<Student | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [archivedCount, setArchivedCount] = useState<number | null>(null);

  useEffect(() => {
    // Unscoped on purpose: a filière is a standing curriculum track, not a per-year
    // snapshot (feedback #391 — most of iteam_university's filières predate year-scoping
    // and carry no academic_year_id at all, so filtering by the header year hid them).
    apiListPrograms().then(setPrograms).catch(() => setPrograms([]));
    apiListClasses(academicYearId).then(setClasses).catch(() => setClasses([]));
    apiListCohorts(academicYearId).then(setCohorts).catch(() => setCohorts([]));
  }, [academicYearId]);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setStudents(await apiListStudents({
        academicYearId,
        status: view === 'archived' ? 'dropped_out' : status || undefined,
        excludeStatus: view === 'active' && !status ? ['dropped_out'] : undefined,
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
  useEffect(() => { reload(); }, [academicYearId, status, programId, classId, nationalityFilter, view]); // eslint-disable-line react-hooks/exhaustive-deps

  async function reloadArchivedCount() {
    try { setArchivedCount((await apiListStudents({ academicYearId, status: 'dropped_out' })).length); } catch { setArchivedCount(null); }
  }
  useEffect(() => { void reloadArchivedCount(); }, [academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function setArchived(s: Student, archived: boolean) {
    setError(null);
    try {
      await apiUpdateStudent(String(s.id), { status: archived ? 'dropped_out' : 'registered' });
      await Promise.all([reload(), reloadArchivedCount()]);
    } catch (e) {
      setError((e as Error).message);
    }
  }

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
  // A student's class is a real class (classes plugin) or, on a cohort tenant, a
  // cohort: look in both, real classes first — a real class shown as "#1" because
  // only cohorts were searched was feedback #488's second symptom.
  const classById = useMemo(() => new Map(classes.map((c) => [String(c.id), c])), [classes]);
  const cohortName = useMemo(() => {
    const m = new Map(cohorts.map((c) => [String(c.id), c.name]));
    return (id: unknown) => (id == null || id === '' ? '' : classById.get(String(id))?.name ?? m.get(String(id)) ?? `#${id}`);
  }, [cohorts, classById]);
  /** The filière of a student: that of the class they are in (feedback #488), else the one on their record. */
  const filiereOf = (s: { class_id?: string | null; program_id?: string | null }) => {
    const c = s.class_id ? classById.get(String(s.class_id)) : undefined;
    return c?.program_name ?? (c?.program_id ? programName(String(c.program_id)) : null) ?? programName(s.program_id);
  };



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
      await Promise.all([reload(), reloadArchivedCount()]);
    } catch (e) {
      setError((e as Error).message);
      setDeleting(null);
    }
  }

  return (
    <div className="space-y-4">
      {/* Feedback #458: one header row (view switch left, actions right), then
          ONE filter panel — search on top, the four filters in an even grid —
          instead of controls wrapping onto three uneven rows. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-surface-200 p-0.5 dark:border-surface-700" role="group" aria-label={t('Students')}>
          {(['active', 'archived'] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => { setView(v); setStatus(''); setPage(1); }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold transition-colors ${
                view === v ? 'bg-brand-600 text-white' : 'text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800'
              }`}
            >
              {v === 'active' ? <Users size={15} /> : <Archive size={15} />}
              {v === 'active' ? t('Active students') : t('Archives')}
              {v === 'archived' && archivedCount != null && (
                <span className={`rounded-full px-1.5 text-xs ${view === v ? 'bg-white/20' : 'bg-surface-100 dark:bg-surface-800'}`}>{archivedCount}</span>
              )}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <button
            className="inline-flex items-center rounded-lg border border-surface-200 px-3 py-2 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800"
            onClick={exportCsv}
            disabled={exporting}
            title={t('Download every student with all their details')}
          >
            {exporting ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Download size={16} className="mr-1.5" />} {t('Export')}
          </button>
          {/* Feedback #571: bringing a student over from another year is the Réinscriptions tab (target =
              the header year), which nothing on this tab pointed to. */}
          {mayWrite && view === 'active' && (
            <button
              className="inline-flex items-center rounded-lg border border-surface-200 px-3 py-2 text-sm font-semibold hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800"
              onClick={() => onNavigate('re-enrollments')}
            >
              <RefreshCw size={16} className="mr-1.5" /> {t('Re-enroll from another year')}
            </button>
          )}
          {mayWrite && view === 'active' && (
            <button className="btn-primary" onClick={() => setShowForm(true)}>
              <UserPlus size={16} className="mr-1.5" /> {t('Add Student')}
            </button>
          )}
        </div>
      </div>
      {view === 'archived' && (
        <p className="rounded-lg bg-surface-50 px-3 py-2 text-sm text-surface-600 dark:bg-surface-800/50 dark:text-surface-300">
          {t('Students who dropped out. Nothing is deleted: restore a student to put them back in the active list.')}
        </p>
      )}

      <div className="card space-y-3 p-4">
        <div className="relative">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
          <input className="field w-full pl-9" placeholder={t('Search name or email…')} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        </div>
        <div className={`grid gap-3 sm:grid-cols-2 ${view === 'active' ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
          {view === 'active' && (
            <select className="field w-full" value={status} onChange={(e) => { setStatus(e.target.value as StudentStatus | ''); setPage(1); }} aria-label={t('Status')}>
              <option value="">{t('All statuses')}</option>
              {STUDENT_STATUSES.filter((s) => s !== 'dropped_out').map((s) => (<option key={s} value={s}>{t(STUDENT_STATUS_LABEL[s])}</option>))}
            </select>
          )}
          <select className="field w-full truncate" value={programId} onChange={(e) => { setProgramId(e.target.value); setPage(1); }} aria-label={t('Program')}>
            <option value="">{t('All programs')}</option>
            {programs.map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
          </select>
          <select className="field w-full" value={classId} onChange={(e) => { setClassId(e.target.value); setPage(1); }} aria-label={t('Class')}>
            <option value="">{t('All classes')}</option>
            {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
          </select>
          <select className="field w-full" value={nationalityFilter} onChange={(e) => { setNationalityFilter(e.target.value); setPage(1); }} aria-label={t('Nationality')}>
            <option value="">{t('All nationalities')}</option>
            {nationalities.map((n) => (<option key={n} value={n}>{nationalityWithFlag(n)}</option>))}
          </select>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-surface-100 pt-3 text-sm dark:border-surface-800">
          <span className="text-surface-500">
            {loading ? t('Loading…') : plural(filtered.length, { one: '{count} student', other: '{count} students' })}
          </span>
          {(status || programId || classId || nationalityFilter || search) && (
            <button
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
              onClick={() => { setStatus(''); setProgramId(''); setClassId(''); setNationalityFilter(''); setSearch(''); setPage(1); }}
            >
              <X size={13} /> {t('Clear filters')}
            </button>
          )}
        </div>
      </div>
      {mayWrite && showForm && (
        <AddStudentModal
          programs={programs}
          academicYearId={academicYearId}
          canCreateLogin={user?.role === 'Admin'}
          onClose={() => setShowForm(false)}
          onCreated={() => { void reload(); }}
        />
      )}

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      <div className="card overflow-hidden p-0">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <Users size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{search.trim() ? t('No students match your search.') : view === 'archived' ? t('No archived student.') : t('No students found.')}</p>
            {mayWrite && view === 'active' && !search.trim() && (
              <button className="text-sm font-semibold text-brand-600 hover:underline dark:text-brand-300" onClick={() => onNavigate('re-enrollments')}>
                {t('Bring students over from another academic year')}
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">{t('Name')}</th>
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
                        {/* The email sits under the name (feedback #458) — its own
                            column pushed Actions off the edge of the table. */}
                        <span className="flex min-w-0 flex-col">
                          <span>{s.name}</span>
                          {s.email && <span className="truncate text-xs font-normal text-surface-500">{s.email}</span>}
                        </span>
                        {s.is_redoublant && <span className="rounded bg-orange-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">{t('Repeating')}</span>}
                        {s.is_scholarship && <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">{t('Scholarship')}</span>}
                        <ChevronRight size={13} className="text-surface-300 dark:text-surface-600" />
                      </span>
                    </td>
                    <td className="max-w-[16rem] px-4 py-3 text-surface-600 dark:text-surface-300">
                      <span className="line-clamp-2" title={filiereOf(s)}>{filiereOf(s)}</span>
                    </td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{cohortName(s.class_id) || <span className="text-surface-300 dark:text-surface-600">—</span>}</td>
                    <td className="px-4 py-3"><StudentStatusBadge status={s.status} /></td>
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
                            {view === 'active' ? (
                              <button className="grid h-8 w-8 place-items-center rounded-lg text-amber-600 hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-500/10" title={t('Archive (dropped out)')} onClick={() => setArchiving(s)}>
                                <Archive size={15} />
                              </button>
                            ) : (
                              <>
                                <button className="grid h-8 w-8 place-items-center rounded-lg text-emerald-600 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-500/10" title={t('Restore to the active list')} onClick={() => void setArchived(s, false)}>
                                  <ArchiveRestore size={15} />
                                </button>
                                <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" title={t('Delete permanently')} onClick={() => setDeleting(s)}>
                                  <Trash2 size={15} />
                                </button>
                              </>
                            )}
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
              {search.trim()
                ? t('{start}–{end} of {total} (filtered from {all})', { start: rangeStart, end: rangeEnd, total: filtered.length, all: students?.length ?? 0 })
                : t('{start}–{end} of {total}', { start: rangeStart, end: rangeEnd, total: filtered.length })}
            </span>
            <div className="flex items-center gap-2">
              <button className="rounded-lg border border-surface-200 px-3 py-1.5 disabled:opacity-40 dark:border-surface-700" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={safePage <= 1}>
                {t('Previous')}
              </button>
              <span className="text-surface-500">{t('Page {page} of {pages}', { page: safePage, pages: totalPages })}</span>
              <button className="rounded-lg border border-surface-200 px-3 py-1.5 disabled:opacity-40 dark:border-surface-700" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={safePage >= totalPages}>
                {t('Next')}
              </button>
            </div>
          </div>
        )}
      </div>

      {pwTarget && <SetPasswordModal person={pwTarget} role="Student" onClose={() => setPwTarget(null)} />}

      {archiving && (
        <Overlay onClose={() => setArchiving(null)}>
          <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <Archive size={18} className="text-amber-500" /> {t('Archive this student?')}
            </h2>
            <p className="text-sm text-surface-600 dark:text-surface-300">
              {rich('{name} moves to the Archives with the status “Dropped out”. Their record, grades and payments are kept, and they can be restored at any time.', {
                name: <span className="font-medium">{archiving.name}</span>,
              })}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => setArchiving(null)} disabled={archiveBusy}>
                {t('Cancel')}
              </button>
              <button
                className="inline-flex items-center rounded-lg bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
                onClick={async () => { setArchiveBusy(true); await setArchived(archiving, true); setArchiveBusy(false); setArchiving(null); }}
                disabled={archiveBusy}
              >
                {archiveBusy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Archive size={16} className="mr-1.5" />} {t('Archive')}
              </button>
            </div>
          </div>
        </Overlay>
      )}

      {deleting && (
        <Overlay onClose={() => setDeleting(null)}>
          <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <AlertTriangle size={18} className="text-red-500" /> {t('Delete student?')}
            </h2>
            <p className="text-sm text-surface-600 dark:text-surface-300">
              {rich('This permanently removes {name} and every record linked to them. This cannot be undone.', {
                name: (
                  <>
                    <span className="font-medium">{deleting.name}</span>
                    {deleting.email ? <> ({deleting.email})</> : null}
                  </>
                ),
              })}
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
  const { t, formatDate } = useI18n();
  const { user } = useAuth();
  const { canWrite } = useSubscription();
  const { academicYearId } = useAcademicYear();
  const [students, setStudents] = useState<Student[] | null>(null);
  const [registering, setRegistering] = useState<Student | null>(null);
  // Feedback #411: a pre-registration can be ADDED here (taken at the counter),
  // and the public form applicants fill in themselves is linked for sharing.
  const [adding, setAdding] = useState(false);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [copied, setCopied] = useState(false);
  const mayWrite = canWrite('students');
  const publicFormUrl = user?.tenantId ? tenantPublicUrl(user.tenantId, '/pre-enroll') : null;

  useEffect(() => {
    if (adding && programs.length === 0) apiListPrograms().then(setPrograms).catch(() => setPrograms([]));
  }, [adding]); // eslint-disable-line react-hooks/exhaustive-deps

  async function copyLink() {
    if (!publicFormUrl) return;
    try {
      await navigator.clipboard.writeText(publicFormUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  async function reload() {
    try { setStudents(await apiListStudents({ status: 'pre_enrolled', academicYearId })); } catch { setStudents([]); }
  }
  useEffect(() => { reload(); }, [academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {publicFormUrl ? (
          <div className="flex min-w-0 items-center gap-2 text-sm text-surface-500">
            <span className="shrink-0">{t('Public form for applicants:')}</span>
            <a href={publicFormUrl} target="_blank" rel="noreferrer" className="truncate font-medium text-brand-600 hover:underline dark:text-brand-300" translate="no">
              {publicFormUrl}
            </a>
            <button type="button" className="btn-icon shrink-0" onClick={copyLink} title={t('Copy the link')} aria-label={t('Copy the link')}>
              {copied ? <Check size={15} /> : <Copy size={15} />}
            </button>
          </div>
        ) : (
          <span />
        )}
        {mayWrite && (
          <button className="btn-primary" onClick={() => setAdding(true)}>
            <UserPlus size={16} className="mr-1.5" /> {t('Add a pre-registration')}
          </button>
        )}
      </div>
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
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{formatDate(s.created_at)}</td>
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
      {adding && (
        <AddStudentModal
          preEnrollment
          programs={programs}
          academicYearId={academicYearId}
          canCreateLogin={false}
          onClose={() => setAdding(false)}
          onCreated={() => { void reload(); }}
        />
      )}
    </div>
  );
}

function RegistrationModal({ student, onClose, onSaved }: { student: Student; onClose: () => void; onSaved: () => void }) {
  const { t, rich } = useI18n();
  const toast = useToast();
  const { academicYearId } = useAcademicYear();
  const [programs, setPrograms] = useState<Program[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [programId, setProgramId] = useState('');
  const [classId, setClassId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ emailed: boolean } | null>(null);

  useEffect(() => { apiListPrograms().then(setPrograms).catch(() => undefined); apiListClasses(academicYearId).then(setClasses).catch(() => undefined); }, [academicYearId]);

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
          <h2 className="text-lg font-semibold">{t('Register {name}', { name: student.name })}</h2>
          <button onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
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
              <label className="mb-1.5 block text-sm font-medium">{rich('Class <hint>(optional)</hint>', { hint: (c) => <span className="text-surface-400">{c}</span> })}</label>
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

const PLAN_STATUS_LABEL: Record<Exclude<ReEnrollPlanStatus, 'ready'>, TranslationKey> = {
  final_year: msg('Final year: not re-enrolled'),
  unknown_level: msg('Programme or level unknown: not re-enrolled'),
  missing_rule: msg('No progression rule for this level'),
  invalid_rule: msg('The configured next level no longer exists'),
  program_conflict: msg('No class at the configured level in this programme: choose a target programme that has it'),
  already_enrolled: msg('Already enrolled in this year'),
  not_found: msg('Student not found'),
};

/**
 * A re-enrolled student moves to the level the school CONFIGURED for their
 * current one (Level progression settings), and every move is shown before it
 * runs. The rules are resolved server-side in the students plugin; this tab
 * only picks the options and shows the plan.
 */
function ReEnrollmentTab() {
  const { t, rich } = useI18n();
  const toast = useToast();
  // Years are PICKED, never typed (feedback #449: "from where should I get the
  // id?"). Target defaults to the header year, source to the year before it.
  const { years, academicYearId } = useAcademicYear();
  const [sourceYearId, setSourceYearId] = useState('');
  const [classId, setClassId] = useState('');
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [targetYearId, setTargetYearId] = useState('');
  const [targetProgramId, setTargetProgramId] = useState('');
  const [repeating, setRepeating] = useState(false);
  const [plan, setPlan] = useState<Map<string, ReEnrollPlanItem>>(new Map());
  const [planning, setPlanning] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ succeeded: number; skipped: number; failed: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!years.length) return;
    const target = years.find((y) => String(y.id) === academicYearId) ?? null;
    setTargetYearId((cur) => cur || (target ? String(target.id) : ''));
    setSourceYearId((cur) => {
      if (cur) return cur;
      const earlier = years
        .filter((y) => !target || y.startDate < target.startDate)
        .sort((a, b) => b.startDate.localeCompare(a.startDate));
      return earlier[0] ? String(earlier[0].id) : '';
    });
  }, [years, academicYearId]);

  useEffect(() => { apiListPrograms().then(setPrograms).catch(() => setPrograms([])); }, []);
  useEffect(() => { apiListClasses(sourceYearId || undefined).then(setClasses).catch(() => undefined); }, [sourceYearId]);

  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    if (!sourceYearId) { setStudents([]); return; }
    setLoading(true);
    apiListStudents({ academicYearId: sourceYearId, classId: classId || undefined, status: 'registered' })
      .then(setStudents).catch(() => setStudents([])).finally(() => setLoading(false));
  }, [sourceYearId, classId, reloadKey]);

  // Repeating keeps the level AND the programme, so the target programme does not apply to it.
  const options = useMemo(() => ({
    targetAcademicYearId: targetYearId,
    programId: repeating ? undefined : targetProgramId || undefined,
    levelMode: (repeating ? 'same' : 'next') as ReEnrollLevelMode,
  }), [targetYearId, targetProgramId, repeating]);
  const optionsReady = !!targetYearId;

  // The plan covers every listed student, so the table shows where each one
  // would go before anything is selected or run.
  useEffect(() => {
    setPlan(new Map());
    if (!optionsReady || students.length === 0) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setPlanning(true);
      apiPreviewReEnroll({ studentIds: students.map((st) => String(st.id)), ...options })
        .then((res) => { if (!cancelled) setPlan(new Map(res.items.map((i) => [i.studentId, i]))); })
        .catch((err) => { if (!cancelled) setError((err as Error).message); })
        .finally(() => { if (!cancelled) setPlanning(false); });
    }, 300);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [students, options, optionsReady]);

  // Feedback #752: search, filters and pages. The plan and the selection still cover the whole list;
  // these only decide what is on screen (and what the header checkbox ticks).
  const [query, setQuery] = useState('');
  const [programFilter, setProgramFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | 'ready' | 'skipped'>('');
  const shown = useMemo(() => {
    const fold = (v: string) => v.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
    const words = fold(query).split(/\s+/).filter(Boolean);
    return students.filter((st) => {
      const hay = fold(`${st.name} ${st.email}`);
      if (!words.every((w) => hay.includes(w))) return false;
      if (programFilter && String(st.program_id ?? '') !== programFilter) return false;
      const status = plan.get(String(st.id))?.status;
      return !statusFilter || (!!status && (status === 'ready') === (statusFilter === 'ready'));
    });
  }, [students, query, programFilter, statusFilter, plan]);
  const paged = usePaged(shown, 20);
  const { setPage } = paged;
  useEffect(() => { setPage(1); }, [query, programFilter, statusFilter, sourceYearId, classId, setPage]);
  const allShownSelected = shown.length > 0 && shown.every((st) => selected.has(String(st.id)));
  const hiddenSelected = selected.size - shown.filter((st) => selected.has(String(st.id))).length;

  const missingRules = [...plan.values()].filter((i) => i.status === 'missing_rule' || i.status === 'invalid_rule').length;
  const readyCount = [...selected].filter((id) => plan.get(id)?.status === 'ready').length;

  function toggle(id: string) {
    setSelected((s) => { const next = new Set(s); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }
  function toggleAll() {
    setSelected((s) => {
      const next = new Set(s);
      for (const st of shown) { if (allShownSelected) next.delete(String(st.id)); else next.add(String(st.id)); }
      return next;
    });
  }

  async function onReenroll() {
    if (!optionsReady || selected.size === 0) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await apiBatchReEnroll({ studentIds: [...selected], ...options });
      setResult({ succeeded: res.succeeded, skipped: res.skipped, failed: res.failed });
      if (res.succeeded > 0) toast(t('Re-enrolled {n} student(s)', { n: res.succeeded }), 'success');
      setSelected(new Set());
      setReloadKey((k) => k + 1);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const level = (name: string | null, lvl: string | null) => [name, lvl].filter(Boolean).join(' · ') || '—';

  return (
    <div className="space-y-4">
      <div className="card space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-sm font-medium">{t('From academic year')}</label>
            <select className="field w-full" value={sourceYearId} onChange={(e) => { setSourceYearId(e.target.value); setClassId(''); setSelected(new Set()); }}>
              <option value="">{t('Select a source year')}</option>
              {years.map((y) => (<option key={y.id} value={String(y.id)}>{y.name}{y.isActive ? ' ●' : ''}</option>))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium">{rich('Class <hint>(optional filter)</hint>', { hint: (c) => <span className="text-surface-400">{c}</span> })}</label>
            <select className="field w-full" value={classId} onChange={(e) => { setClassId(e.target.value); setSelected(new Set()); }}>
              <option value="">{t('All classes')}</option>
              {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium">{t('Re-enroll into')}</label>
            <select className="field w-full" value={targetYearId} onChange={(e) => setTargetYearId(e.target.value)}>
              <option value="">{t('Select a target year')}</option>
              {years.filter((y) => String(y.id) !== sourceYearId).map((y) => (<option key={y.id} value={String(y.id)}>{y.name}{y.isActive ? ' ●' : ''}</option>))}
            </select>
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-sm font-medium">{t('Target programme')}</label>
            <select className="field w-full" value={repeating ? '' : targetProgramId} disabled={repeating} onChange={(e) => setTargetProgramId(e.target.value)}>
              <option value="">{t('As configured')}</option>
              {programs.map((p) => (<option key={p.id} value={String(p.id)}>{p.name}</option>))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <span className="mb-1.5 block text-sm font-medium">{t('Level')}</span>
            <div className="flex min-h-[2.75rem] flex-wrap items-center gap-x-6 gap-y-2">
              <Link to="/dashboard/scolarite/level-progression" className="text-sm font-medium text-brand-600 hover:underline dark:text-brand-400">{t('Configure level progression')}</Link>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={repeating} onChange={(e) => setRepeating(e.target.checked)} />
                {t('Repeating the year (same level)')}
              </label>
            </div>
          </div>
        </div>
        <p className="text-xs text-surface-500">
          {t('Each student moves to the level configured for their current one, into the class of the new year at that programme and level when there is exactly one. To send students of a common core to a specialisation, pick the target programme: it is accepted only when that programme has the configured level. Tick Repeating for students who stay at their level.')}
        </p>
        {missingRules > 0 && (
          <p className="flex flex-wrap items-center gap-x-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
            <AlertTriangle size={15} /> {t('{n} student(s) are at a level with no usable progression rule and will not be re-enrolled.', { n: missingRules })}
            <Link to="/dashboard/scolarite/level-progression" className="font-medium underline">{t('Configure level progression')}</Link>
          </p>
        )}
      </div>

      {result && (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
          {t('Done: {succeeded} re-enrolled, {skipped} skipped, {failed} failed.', { succeeded: result.succeeded, skipped: result.skipped, failed: result.failed })}
        </p>
      )}
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      <div className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <input type="search" className="field w-full" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Search by name or email')} aria-label={t('Search by name or email')} />
        <select className="field" value={programFilter} onChange={(e) => setProgramFilter(e.target.value)} aria-label={t('All programs')}>
          <option value="">{t('All programs')}</option>
          {programs.filter((p) => students.some((st) => String(st.program_id ?? '') === String(p.id))).map((p) => (<option key={p.id} value={String(p.id)}>{p.name}</option>))}
        </select>
        <select className="field" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as '' | 'ready' | 'skipped')} aria-label={t('All students')}>
          <option value="">{t('All students')}</option>
          <option value="ready">{t('Can be re-enrolled')}</option>
          <option value="skipped">{t('Will be skipped')}</option>
        </select>
      </div>

      <div className="card overflow-hidden p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-200 px-4 py-2.5 dark:border-surface-800">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={allShownSelected} onChange={toggleAll} disabled={shown.length === 0} />
            {t('{selected} / {total} selected', { selected: selected.size, total: students.length })}
            {selected.size > 0 && readyCount < selected.size && (
              <span className="font-normal text-amber-700 dark:text-amber-300">{t('{n} will be skipped', { n: selected.size - readyCount })}</span>
            )}
            {hiddenSelected > 0 && <span className="font-normal text-surface-500">{t('{n} selected not shown', { n: hiddenSelected })}</span>}
          </label>
          <button className="btn-primary py-1.5 text-xs" onClick={onReenroll} disabled={busy || planning || readyCount === 0 || !optionsReady}>
            {busy ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : <RefreshCw size={14} className="mr-1.5" />} {t('Re-enroll selected')}
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-sm">
            <thead className="bg-surface-50 text-left text-xs uppercase tracking-wide text-surface-500 dark:bg-surface-800/50">
              <tr>
                <th className="w-10 px-4 py-2" />
                <th className="px-2 py-2">{t('Student')}</th>
                <th className="px-2 py-2">{t('Now')}</th>
                <th className="px-2 py-2">{t('After re-enrollment')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={4} className="px-4 py-8 text-center text-surface-400"><Loader2 size={18} className="mx-auto animate-spin" /></td></tr>
              ) : !sourceYearId ? (
                <tr><td colSpan={4} className="px-4 py-8 text-center text-surface-400">{t('Pick a source academic year to list its students.')}</td></tr>
              ) : students.length === 0 ? (
                <tr><td colSpan={4} className="px-4 py-8 text-center text-surface-400">{t('No students found.')}</td></tr>
              ) : shown.length === 0 ? (
                <tr><td colSpan={4} className="px-4 py-8 text-center text-surface-400">{t('No student matches this search.')}</td></tr>
              ) : paged.rows.map((s) => {
                const item = plan.get(String(s.id));
                return (
                  <tr key={s.id} className="border-b border-surface-100 align-top last:border-0 dark:border-surface-800/60">
                    <td className="w-10 px-4 py-2.5"><input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={selected.has(String(s.id))} onChange={() => toggle(String(s.id))} /></td>
                    <td className="px-2 py-2.5">
                      <div className="font-medium">{s.name}</div>
                      <div className="text-xs text-surface-500">{s.email}</div>
                    </td>
                    <td className="px-2 py-2.5 text-surface-600 dark:text-surface-300">
                      {item ? (
                        <>
                          <div>{level(item.from.programName, item.from.level)}</div>
                          <div className="text-xs text-surface-400">{item.from.className ?? t('No class')}</div>
                        </>
                      ) : planning ? <Loader2 size={14} className="animate-spin text-surface-400" /> : '—'}
                    </td>
                    <td className="px-2 py-2.5">
                      {!item ? (planning ? <Loader2 size={14} className="animate-spin text-surface-400" /> : '—') : item.to ? (
                        <>
                          <div className="font-medium text-surface-800 dark:text-surface-100">
                            {level(item.to.programName, item.to.level)}
                            {item.to.isRedoublant && <span className="ml-2 rounded bg-orange-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">{t('Repeating')}</span>}
                          </div>
                          <div className="text-xs text-surface-500">
                            {item.to.className
                              ? item.to.className
                              : item.to.matchingClasses > 1
                                ? t('{n} classes match: assign in Class assignment', { n: item.to.matchingClasses })
                                : t('No matching class yet: assign in Class assignment')}
                          </div>
                        </>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-300">
                          <AlertTriangle size={13} /> {t(PLAN_STATUS_LABEL[item.status as Exclude<ReEnrollPlanStatus, 'ready'>])}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <Pager paged={paged} />
      </div>
    </div>
  );
}

/** ============================== Documents administratifs ============================== */

const ADMIN_DOC_KINDS: Array<{ kind: DocumentPdfKind | AdditionalPdfKind; label: TranslationKey }> = [
  { kind: 'enrollment-certificate', label: msg('doc::Enrollment certificate') },
  { kind: 'attendance-report', label: msg('Attendance certificate') },
  { kind: 'payment-receipt', label: msg('Payment certificate') },
  { kind: 'student-card', label: msg('Student card') },
  { kind: 'exam-convocation', label: msg('Exam convocation') },
];

function DocumentsAdminTab() {
  const { t, rich } = useI18n();
  const toast = useToast();
  const { academicYearId } = useAcademicYear();
  const [kind, setKind] = useState<(typeof ADMIN_DOC_KINDS)[number]['kind']>('enrollment-certificate');
  const [students, setStudents] = useState<Student[]>([]);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [payments, setPayments] = useState<Payment[]>([]);
  const [paymentId, setPaymentId] = useState('');
  const [exams, setExams] = useState<Exam[]>([]);
  const [examId, setExamId] = useState('');
  const [busy, setBusy] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const id = setTimeout(() => {
      apiListStudents({ search: search || undefined, status: 'registered', academicYearId }).then(setStudents).catch(() => setStudents([]));
    }, 250);
    return () => clearTimeout(id);
  }, [search, academicYearId]);
  useEffect(() => { if (kind === 'exam-convocation') apiListExams(undefined, academicYearId).then(setExams).catch(() => undefined); }, [kind, academicYearId]);

  const singleStudentId = selected.size === 1 ? [...selected][0] : null;
  useEffect(() => {
    setPaymentId('');
    if (kind === 'payment-receipt' && singleStudentId) apiListPayments({ studentId: singleStudentId }).then(setPayments).catch(() => setPayments([]));
    else setPayments([]);
  }, [kind, singleStudentId]);

  // An exam convocation is only valid for the exam's own class — the server refuses it
  // otherwise. Narrow the Exam dropdown to the selected students' class(es) so a
  // guaranteed-to-fail combination can't be picked in the first place (feedback #390).
  const selectedStudentClassIds = useMemo(() => {
    const ids = new Set<string>();
    for (const id of selected) {
      const s = students.find((st) => String(st.id) === id);
      if (s?.class_id) ids.add(s.class_id);
    }
    return ids;
  }, [selected, students]);
  const visibleExams = selectedStudentClassIds.size > 0 ? exams.filter((e) => selectedStudentClassIds.has(e.classId)) : exams;
  useEffect(() => {
    if (examId && !visibleExams.some((e) => e.id === examId)) setExamId('');
  }, [visibleExams]); // eslint-disable-line react-hooks/exhaustive-deps

  function toggle(id: string) {
    if (kind === 'payment-receipt') {
      // A receipt is for one payment of one student — picking a different student replaces the selection.
      setSelected((s) => (s.has(id) ? new Set() : new Set([id])));
      return;
    }
    setSelected((s) => { const next = new Set(s); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  function paramsFor(studentId: string): { studentId?: string; paymentId?: string; examId?: string } {
    if (kind === 'payment-receipt') return { paymentId: paymentId || undefined };
    if (kind === 'exam-convocation') return { studentId, examId: examId || undefined };
    return { studentId };
  }

  // payment-receipt needs a chosen payment, exam-convocation a chosen exam — the server 400s
  // without one, but that per-item failure was previously swallowed into a bare "0 generated".
  const missingRequiredField =
    (kind === 'payment-receipt' && !paymentId) || (kind === 'exam-convocation' && !examId);

  async function onPreview() {
    if (!singleStudentId || missingRequiredField || previewing) return;
    setError(null);
    // The PDF can be slow: without this, every impatient click opens one more preview (feedback #763).
    setPreviewing(true);
    try {
      await apiOpenDocumentPdf(kind, paramsFor(singleStudentId));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPreviewing(false);
    }
  }

  async function onGenerate() {
    if (selected.size === 0 || missingRequiredField) return;
    setBusy(true);
    setError(null);
    try {
      let ok = 0;
      let lastError: string | null = null;
      for (const id of selected) {
        try {
          await apiDownloadDocumentPdf(kind, paramsFor(id), `${kind}-${id}.pdf`);
          ok++;
        } catch (e) {
          // keep going — report the count, don't abort the whole batch on one failure —
          // but keep the last failure's message so the user isn't left guessing why.
          lastError = (e as Error).message;
        }
        // Small stagger so the browser doesn't treat a burst of forced downloads as spam.
        if (selected.size > 1) await new Promise((r) => setTimeout(r, 400));
      }
      toast(t('Generated {n} document(s)', { n: ok }), ok === selected.size ? 'success' : 'error');
      if (ok < selected.size && lastError) setError(lastError);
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
            <label className="mb-1.5 block text-sm font-medium">{rich('Payment <hint>(select exactly one student to list their payments)</hint>', { hint: (c) => <span className="text-surface-400">{c}</span> })}</label>
            <select className="field w-full" value={paymentId} onChange={(e) => setPaymentId(e.target.value)} disabled={!singleStudentId}>
              <option value="">{t('Select a payment')}</option>
              {payments.map((p) => (<option key={p.id} value={p.id}>{p.description ?? p.feeType} — {p.amount} ({p.status})</option>))}
            </select>
            {!singleStudentId && <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">{t('A payment receipt needs exactly one selected student.')}</p>}
          </div>
        )}
        {kind === 'exam-convocation' && (
          <div>
            <label className="mb-1.5 block text-sm font-medium">{rich("Exam <hint>(only exams open to the selected student's class are listed)</hint>", { hint: (c) => <span className="text-surface-400">{c}</span> })}</label>
            <select className="field w-full" value={examId} onChange={(e) => setExamId(e.target.value)} disabled={selectedStudentClassIds.size === 0}>
              <option value="">{t('Select an exam')}</option>
              {visibleExams.map((e) => (<option key={e.id} value={e.id}>{e.name} — {e.date}</option>))}
            </select>
            {selectedStudentClassIds.size === 0 && <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">{t('Select a student first to list their class exams.')}</p>}
            {selectedStudentClassIds.size > 0 && visibleExams.length === 0 && <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">{t("No exam found for the selected student's class.")}</p>}
            {selectedStudentClassIds.size > 0 && visibleExams.length > 0 && !examId && <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">{t('An exam convocation needs an exam selected.')}</p>}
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
            ) : students.map((s) => {
              const id = String(s.id);
              const checked = selected.has(id);
              const disabled = kind === 'payment-receipt' && selected.size > 0 && !checked;
              return (
                <label key={s.id} className={`flex items-center gap-2 border-b border-surface-100 px-3 py-2 text-sm last:border-0 dark:border-surface-800 ${disabled ? 'cursor-not-allowed opacity-40' : 'cursor-pointer hover:bg-surface-50 dark:hover:bg-surface-800/40'}`}>
                  <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={checked} disabled={disabled} onChange={() => toggle(id)} />
                  {s.name} <span className="text-surface-400">— {s.email}</span>
                </label>
              );
            })}
          </div>
          <p className="mt-1.5 text-xs text-surface-400">{t('{n} selected', { n: selected.size })}</p>
        </div>
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={onPreview} disabled={!singleStudentId || missingRequiredField || previewing} aria-busy={previewing} className="inline-flex items-center rounded-lg border border-surface-200 px-4 py-2.5 text-sm font-medium text-surface-700 hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800">
            {previewing && <Loader2 size={16} className="mr-1.5 animate-spin" />}{t('Preview')}
          </button>
          <button onClick={onGenerate} disabled={selected.size === 0 || missingRequiredField || busy} className="btn-primary">
            {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Printer size={16} className="mr-1.5" />} {selected.size > 1 ? t('Generate all') : t('Generate')}
          </button>
        </div>
      </div>
    </div>
  );
}

/** ============================== Demandes ============================== */

