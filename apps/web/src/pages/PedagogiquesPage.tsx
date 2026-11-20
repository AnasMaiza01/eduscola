import { Fragment, useEffect, useMemo, useState, FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  CalendarCheck, CalendarDays, GraduationCap, Users2, CalendarClock, CalendarRange, FileSpreadsheet, MessageSquareWarning,
  X, Loader2, CheckCircle2, AlertTriangle,
} from 'lucide-react';
import {
  apiListModules, apiListCourses, Course, Module,
  apiListClasses, ClassItem, apiListTeachers, Teacher,
  apiListCourseTeachers,
  apiListTeacherAttendance, apiMarkTeacherAttendance, TeacherAttendanceRecord, TeacherAttendanceStatus,
  apiListSeances, apiCheckSeanceConflicts, Seance, SeanceConflict, SeanceConflictKind,
  apiListCalendarEvents, CalendarEvent,
  apiListComplaints, apiUpdateComplaint, Complaint, ComplaintStatus, ComplaintRecipient,
  CourseTeacherAssignment, apiAssignCourseTeacher,
} from '../api';
import { StaffExams } from './ExamsPage';
import { classStudyYear, linkedCoursesFor } from './ClassesPage';
import { matchPlanToCourses, UnmatchedModule } from '../utils/planMatch';
import { useModuleLabel } from '../hooks/useModuleLabel';
import { msg, useI18n, type TranslationKey } from '../i18n';
import { useToast } from '../toast';
import { TeachersTab } from '../components/TeachersTab';
import { useAcademicYear } from '../academic-year';
import { useAuth } from '../auth';
import { EventModal } from './CalendarPage';
import { GroupAssignments } from '../components/GroupAssignments';
import { Overlay } from '../components/ui/Modal';
import { EntityPicker } from '../components/EntityPicker';
import { PageTabs } from '../components/ui/Tabs';

type Tab = 'absences' | 'teachers' | 'affectation' | 'planning' | 'calendar' | 'exams' | 'complaints';

// "Structure académique" (Program → Modules → Courses, with a level-filtered
// accordion) was removed outright — not redesigned — at the user's explicit
// direction (feedback #418, and a later direct instruction confirming
// "remove completely... not redesign it"). It duplicated /dashboard/academics
// (AcademicsPage.tsx: the SAME Program → Semesters → Units → Modules →
// Courses hierarchy, same ProgramModal/ModuleModal/CourseModal, full CRUD),
// which is unaffected and remains the place to manage the curriculum
// structure. "Modules & Matières" (course-level detail: teacher, hours,
// régime, fiche matière) was likewise removed from THIS page at the user's
// direction (2026-09-18). Its FicheMatiereModal went with it, so the course
// fields it alone edited — objectives, acquis d'apprentissage, méthodes,
// bibliographie, ECTS/coefficient/heures — and the `course-sheet` PDF button
// now have no editor in the SPA; `GET /documents/pdf/course-sheet` is
// untouched server-side. Re-adding that editor means giving it a home of its
// own (CourseDetailPage is the obvious one), not restoring this tab.
const TABS: Array<{ key: Tab; label: TranslationKey; icon: React.ReactNode }> = [
  { key: 'absences', label: msg('Teacher absences'), icon: <CalendarCheck size={16} /> },
  { key: 'teachers', label: msg('Teachers'), icon: <GraduationCap size={16} /> },
  { key: 'affectation', label: msg('Group assignments'), icon: <Users2 size={16} /> },
  { key: 'planning', label: msg('Course planning'), icon: <CalendarClock size={16} /> },
  { key: 'calendar', label: msg('Academic calendar'), icon: <CalendarRange size={16} /> },
  { key: 'exams', label: msg('Exams / tests'), icon: <FileSpreadsheet size={16} /> },
  { key: 'complaints', label: msg('Complaints'), icon: <MessageSquareWarning size={16} /> },
];


export function PedagogiquesPage() {
  const { t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab') as Tab | null;
  const [tab, setTabState] = useState<Tab>(requestedTab && TABS.some((tb) => tb.key === requestedTab) ? requestedTab : 'absences');

  // ?tab=exams — deep link from the old standalone /dashboard/exams page,
  // redirected here for Admin (see ExamsRoute in App.tsx).
  function setTab(next: Tab) {
    setTabState(next);
    setSearchParams(next === 'absences' ? {} : { tab: next }, { replace: true });
  }
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Pédagogiques')}</h1>
        <p className="mt-1 text-surface-500">{t('Absences, assignments, planning and exams — in one place.')}</p>
      </div>
      {/*
        Eight tabs used to wrap onto two ragged rows on anything narrower than
        ~1400px (feedback #413 on this exact view: "messy tab navigation") and
        then became a scrollable row. They are now the shared left rail, which
        removes the problem outright on desktop and keeps the scrollable row on
        phones — see components/ui/Tabs.tsx.
      */}
      <PageTabs
        label={t('Pédagogiques')}
        value={tab}
        onChange={setTab}
        tabs={TABS.map((tb) => ({ key: tb.key, label: t(tb.label), icon: tb.icon }))}
      >
        {tab === 'absences' && <AbsencesTab />}
        {tab === 'teachers' && <TeachersTab />}
        {tab === 'affectation' && <AffectationTab />}
        {tab === 'planning' && <PlanningTab />}
        {tab === 'calendar' && <CalendarTab />}
        {tab === 'exams' && <ExamsTabContent />}
        {tab === 'complaints' && <ComplaintsTab />}
      </PageTabs>
    </div>
  );
}

/* ======================== 1. Absences ======================== */

/*
 * Teacher absences only. "Absences des étudiants" moved to Scolarité → Absences
 * (`components/StudentAbsences.tsx`, feedback #400): recording a class session
 * and marking who was absent is student-lifecycle work.
 */
function AbsencesTab() {
  return <TeacherAbsences />;
}

/** Teacher attendance statuses (TeacherAttendanceStatus); an unknown value shows as stored. */
const ATTENDANCE_STATUS_LABEL: Record<string, TranslationKey> = {
  present: msg('Present'),
  absent: msg('Absent'),
  late: msg('Late'),
  justified: msg('Justified'),
};

function TeacherAbsences() {
  const { t, formatDate } = useI18n();
  const { academicYearId } = useAcademicYear();
  const toast = useToast();
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [records, setRecords] = useState<TeacherAttendanceRecord[] | null>(null);
  const [form, setForm] = useState({ teacherId: '', date: new Date().toISOString().slice(0, 10), status: 'absent' as TeacherAttendanceStatus, justification: '', classId: '', replacementTeacherId: '' });

  async function reload() {
    try { setRecords(await apiListTeacherAttendance()); } catch { setRecords([]); }
  }
  // Teachers are not per-year (no year column, by design); classes are.
  useEffect(() => { apiListTeachers({ academicYearId }).then(setTeachers).catch(() => undefined); apiListClasses(academicYearId).then(setClasses).catch(() => undefined); reload(); }, [academicYearId]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!form.teacherId) return;
    try {
      await apiMarkTeacherAttendance({
        teacherId: form.teacherId, date: form.date, status: form.status,
        justification: form.justification || undefined, classId: form.classId || undefined, replacementTeacherId: form.replacementTeacherId || undefined,
      });
      toast(t('Recorded'), 'success');
      setForm((f) => ({ ...f, justification: '' }));
      await reload();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={onSubmit} className="card grid gap-3 sm:grid-cols-3">
        <select className="field" value={form.teacherId} onChange={(e) => setForm((f) => ({ ...f, teacherId: e.target.value }))} required>
          <option value="">{t('Teacher')}</option>
          {teachers.map((t2) => (<option key={t2.id} value={t2.id}>{t2.name}</option>))}
        </select>
        <input type="date" className="field" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} required />
        <select className="field" value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as TeacherAttendanceStatus }))}>
          <option value="absent">{t('Absent')}</option>
          <option value="late">{t('Late')}</option>
          <option value="justified">{t('Justified')}</option>
        </select>
        <select className="field" value={form.classId} onChange={(e) => setForm((f) => ({ ...f, classId: e.target.value }))}>
          <option value="">{t('Affected class (optional)')}</option>
          {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
        </select>
        <select className="field" value={form.replacementTeacherId} onChange={(e) => setForm((f) => ({ ...f, replacementTeacherId: e.target.value }))}>
          <option value="">{t('Replacement teacher (optional)')}</option>
          {teachers.filter((t2) => t2.id !== form.teacherId).map((t2) => (<option key={t2.id} value={t2.id}>{t2.name}</option>))}
        </select>
        <input className="field" placeholder={t('Reason (optional)')} value={form.justification} onChange={(e) => setForm((f) => ({ ...f, justification: e.target.value }))} />
        <button type="submit" className="btn-primary sm:col-span-3 justify-center">{t('Record')}</button>
      </form>

      <div className="card overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                <th className="px-4 py-3 font-medium">{t('Teacher')}</th>
                <th className="px-4 py-3 font-medium">{t('Date')}</th>
                <th className="px-4 py-3 font-medium">{t('Status')}</th>
                <th className="px-4 py-3 font-medium">{t('Class')}</th>
                <th className="px-4 py-3 font-medium">{t('Replacement')}</th>
              </tr>
            </thead>
            <tbody>
              {records === null ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-surface-400"><Loader2 size={18} className="mx-auto animate-spin" /></td></tr>
              ) : records.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-surface-400">{t('No records yet.')}</td></tr>
              ) : records.slice(0, 20).map((r) => (
                <tr key={r.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-4 py-3 font-medium">{r.teacherName ?? r.teacherId}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{formatDate(r.date)}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{ATTENDANCE_STATUS_LABEL[r.status] ? t(ATTENDANCE_STATUS_LABEL[r.status]) : r.status}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{r.className ?? '—'}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{r.replacementTeacherName ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ======================== 2. Affectation ======================== */

/*
 * ONE affectation lives here: the (classe, matière, enseignant) triple.
 * "Élèves → Classes" moved to Scolarité → "Affectation aux classes"
 * (`components/StudentClassAssignment.tsx`) at the product owner's direction
 * (2026-09-22): putting a student in a class is enrolment work.
 */
function AffectationTab() {
  const { t } = useI18n();
  // Group assignments for evaluations first (feedback #505); the teacher ↔ class ↔ subject
  // affectations stay below, as their own section.
  return (
    <div className="space-y-8">
      <GroupAssignments />
      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">{t('Teachers by subject')}</h2>
          <p className="text-sm text-surface-500">{t('Assign a teacher to each subject of a class.')}</p>
        </div>
        <TeacherAssignment />
      </section>
    </div>
  );
}

/**
 * An affectation is a (classe, matière, enseignant) TRIPLE — feedback #444,
 * "the ensignant and the subject should be related to classe".
 *
 * What this control wrote before was the other two things entirely: a teacher
 * on the COURSE (`apiUpdateCourse` — the default teacher of that matière for
 * every class at once, the table's "All classes" rows) or, on a tenant with
 * real classes, the legacy single `teacher_id` SCALAR of the class
 * (`apiUpdateClass`). Neither can express "Mme X teaches Algorithmique to ING
 * TC 1ère année G1", which is what the school actually records and what all
 * 112 of this tenant's affectations already are. It now writes
 * `classes__class_course_teacher` through the same upsert the class page uses,
 * so the Assign control and the table below describe the same relationship.
 * Course-level rows are still LISTED and editable — they exist in data and
 * other screens still create them (CourseDetailPage, the fiche matière,
 * CourseModal) — they are simply not what this control makes.
 */
function TeacherAssignment() {
  const { t } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();
  const { academicYearId } = useAcademicYear();
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  /* Every course sheet, all years — only for the provisional name match below. */
  const [allCourses, setAllCourses] = useState<Course[]>([]);
  const [classId, setClassId] = useState('');
  /* The picked class's programme modules — null while unresolved (or no programme). */
  const [programModules, setProgramModules] = useState<Module[] | null>(null);
  /* The picked class's own (matière, enseignant) rows, for the subjects table. */
  const [classAssignments, setClassAssignments] = useState<CourseTeacherAssignment[] | null>(null);
  // Bumped after a successful assign so the affectations table below refetches.
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => { apiListTeachers({ academicYearId }).then(setTeachers).catch(() => undefined); apiListClasses(academicYearId).then(setClasses).catch(() => undefined); apiListCourses({ academicYearId }).then(setCourses).catch(() => undefined); }, [academicYearId]);

  const klass = useMemo(() => classes.find((c) => String(c.id) === classId) ?? null, [classes, classId]);
  useEffect(() => { apiListCourses().then(setAllCourses).catch(() => setAllCourses([])); }, []);

  useEffect(() => {
    let live = true;
    setProgramModules(null);
    const programId = klass?.program_id;
    if (!programId) return;
    apiListModules({ programId, academicYearId })
      .then((mods) => { if (live) setProgramModules(mods); })
      .catch(() => { if (live) setProgramModules(null); });
    return () => { live = false; };
  }, [klass, academicYearId]);

  useEffect(() => {
    let live = true;
    setClassAssignments(null);
    if (!classId) return;
    apiListCourseTeachers(classId)
      .then((a) => { if (live) setClassAssignments(a); })
      .catch(() => { if (live) setClassAssignments([]); });
    return () => { live = false; };
  }, [classId, reloadKey]);

  const moduleById = useMemo(() => new Map((programModules ?? []).map((m) => [String(m.id), m])), [programModules]);
  /* Feedback #396: the class's subject list, in study-plan order, derived
     exactly as the class page's Matières tab derives it. */
  const classSubjects = useMemo(
    () => (klass && programModules ? linkedCoursesFor(courses, moduleById, klass.program_id ?? null, classStudyYear(klass.level ?? null)) : []),
    [klass, programModules, moduleById, courses],
  );

  /*
   * TEMPORARY fallback (feedback #415, "whenever I select a class, I get no
   * subjects"). The subject list above is built from course sheets LINKED to
   * the filière's modules (module_id / program_id). On iteam_university the
   * study plans were imported as MODULES, but almost no course sheet carries
   * that link, so every class listed nothing. Until the sheets are linked, the
   * filière's modules for the class's year stand in as its subjects, each
   * matched to a course sheet by EXACT name (case/space-insensitive) — and only
   * when exactly one sheet carries that name. A module with no sheet or with
   * several same-name sheets is shown as unmatched; nothing is guessed, and the
   * table says the matching is provisional. Remove once the links exist.
   *
   * The match runs over the WHOLE catalogue, not the header year's courses:
   * the same-name sheets are the 2024/2025 Audexy import, invisible under
   * 2025/2026. An affectation keys on (class, course), so a sheet from another
   * year is a valid target.
   */
  const planFallback = useMemo(() => {
    if (!klass || !programModules || programModules.length === 0 || classSubjects.length > 0) return null;
    const { matched, unmatched } = matchPlanToCourses(programModules, allCourses, classStudyYear(klass.level ?? null));
    return matched.length || unmatched.length ? { matched, unmatched } : null;
  }, [klass, programModules, classSubjects, allCourses]);
  const tableSubjects = classSubjects.length > 0 ? classSubjects : planFallback?.matched ?? [];


  const classOptions = useMemo(
    () => classes.map((c) => ({ id: String(c.id), label: c.name, hint: c.program_name ?? null })),
    [classes],
  );
  const teacherOptions = useMemo(
    () => teachers.map((x) => ({ id: String(x.id), label: x.name, hint: x.email ?? null })),
    [teachers],
  );

  // Re-read everything the tab shows. Both the Assign control and the row
  // actions below go through here, so the table can never disagree with the
  // pickers about what is currently assigned.
  async function refreshAll() {
    const [c, k] = await Promise.all([apiListClasses(academicYearId), apiListCourses({ academicYearId })]);
    setClasses(c);
    setCourses(k);
    setReloadKey((n) => n + 1);
  }

  /**
   * Assign (or change) the teacher of ONE subject of the picked class — called
   * from that subject's row (feedback #416: the only choice at the top is the
   * class). Upserts on (class_id, course_id), so re-assigning replaces.
   */
  async function assignTeacher(courseId: string, teacherId: string): Promise<boolean> {
    if (!classId) return false;
    try {
      await apiAssignCourseTeacher(classId, { courseId, teacherId });
      toast(t('Assigned'), 'success');
      await refreshAll();
      return true;
    } catch (err) {
      toast((err as Error).message, 'error');
      return false;
    }
  }

  return (
    <div className="space-y-4">
      {/*
        Feedback #446 ("improve the UI/UX"), filed two minutes after #444 shipped:
        the Assign control and the table's new filters were three EntityPickers
        labelled Classe / Matière / Enseignant, stacked inside ONE card with a
        hairline between them — visually the same control twice, and nothing
        said which one wrote and which one searched. They are now two separate
        cards, each with its own heading, and the filters carry "Filtrer par …"
        labels on a tinted bar. Keep them distinguishable.
      */}
      {/* Feedback #416: the ONLY choice here is the class. Its subjects are
          listed below, and each subject's teacher is set from its own row. */}
      <div className="card space-y-3">
        <div>
          <h3 className="text-sm font-semibold">{t('Teacher assignments by class')}</h3>
          <p className="mt-0.5 text-xs text-surface-500">{t('Choose a class: its subjects and their teachers are listed below.')}</p>
        </div>
        <EntityPicker
          label={t('Class')}
          options={classOptions}
          value={classId}
          onChange={setClassId}
          placeholder={t('Search classes…')}
          emptyText={t('No class matches that search.')}
        />
      </div>

      {!klass && (
        <p className="card py-6 text-center text-sm text-surface-400">{t('Choose a class above: its subjects and their teachers will appear here.')}</p>
      )}
      {klass && (
        <ClassSubjectsTable
          klass={klass}
          subjects={tableSubjects}
          provisional={!!planFallback}
          unmatched={planFallback?.unmatched ?? []}
          resolved={programModules !== null || !klass.program_id}
          assignments={classAssignments}
          courses={courses}
          teacherOptions={teacherOptions}
          onAssign={assignTeacher}
          onOpenAcademics={() => navigate('/dashboard/academics')}
        />
      )}

    </div>
  );
}

/**
 * Every subject of the picked class, with who teaches it (feedback #396: "a
 * table for all subjects according to the selected class ... if there is a
 * subject without an enseignant, you should see this"). The affectations table
 * below only lists rows that EXIST, so a subject nobody has been assigned to
 * was simply absent — the one thing a coordinator filling a class needs to
 * see. Subjects come from the class's programme (same derivation as the class
 * page); the teacher is the class-level affectation the admin made, else a
 * flagged gap with an inline "Assign". A matière's course-level default
 * teachers are deliberately NOT shown here (feedback #477).
 */
/** A study-plan module the provisional fallback could not tie to exactly one course sheet. */
function ClassSubjectsTable({ klass, subjects, provisional = false, unmatched = [], resolved, assignments, courses, teacherOptions, onAssign, onOpenAcademics }: {
  klass: ClassItem;
  subjects: Course[];
  /** Subjects come from the provisional study-plan fallback (feedback #415). */
  provisional?: boolean;
  unmatched?: UnmatchedModule[];
  /** false while the programme's modules are still loading. */
  resolved: boolean;
  assignments: CourseTeacherAssignment[] | null;
  courses: Course[];
  teacherOptions: Array<{ id: string; label: string; hint: string | null }>;
  /** Save the teacher of one subject for this class; resolves true on success. */
  onAssign: (courseId: string, teacherId: string) => Promise<boolean>;
  onOpenAcademics: () => void;
}) {
  const { t } = useI18n();
  /* The subject whose teacher is being chosen (its row opens an editor below it). */
  const [editing, setEditing] = useState<string | null>(null);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  function openEditor(courseId: string, currentTeacherId: string | null) {
    setEditing(courseId);
    setPick(currentTeacherId ?? '');
  }
  async function save() {
    if (!editing || !pick) return;
    setBusy(true);
    const ok = await onAssign(editing, pick);
    setBusy(false);
    if (ok) setEditing(null);
  }
  /** The inline editor row, shared by programme subjects and "outside the programme" rows. */
  const editorRow = (courseId: string) =>
    editing === courseId ? (
      <tr className="bg-brand-50/50 dark:bg-brand-500/5">
        <td colSpan={3} className="px-3 py-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[16rem] flex-1">
              <EntityPicker
                label={t('Teacher')}
                options={teacherOptions}
                value={pick}
                onChange={setPick}
                placeholder={t('Search teachers…')}
                emptyText={t('No teacher matches that search.')}
                autoFocus
              />
            </div>
            <button type="button" className="rounded-lg px-3 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => setEditing(null)} disabled={busy}>
              {t('Cancel')}
            </button>
            <button type="button" className="btn-primary" onClick={save} disabled={!pick || busy}>
              {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{t('Save')}
            </button>
          </div>
        </td>
      </tr>
    ) : null;
  const byCourse = useMemo(() => new Map((assignments ?? []).map((a) => [String(a.courseId), a])), [assignments]);
  // A class-level row for a subject outside the programme list still counts
  // ("Hors filière"), so nothing recorded is hidden.
  const extra = useMemo(() => {
    const ids = new Set(subjects.map((c) => String(c.id)));
    return (assignments ?? []).filter((a) => !ids.has(String(a.courseId)));
  }, [assignments, subjects]);
  const loading = !resolved || assignments === null;
  // Only a teacher the admin assigned TO THIS CLASS counts (feedback #477): a
  // subject's course-level "default" teachers are no longer shown as its teacher.
  const staffed = subjects.filter((c) => byCourse.has(String(c.id))).length;
  const missing = subjects.length - staffed;

  return (
    <div className="card">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">{t('Subjects of {class}', { class: klass.name })}</h3>
          {klass.program_name && <p className="mt-0.5 text-xs text-surface-500">{klass.program_name}{klass.level ? ` · ${klass.level}` : ''}</p>}
        </div>
        {!loading && subjects.length > 0 && (
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${missing > 0 ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300' : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'}`}>
            {t('{staffed}/{total} subjects have a teacher', { staffed, total: subjects.length })}
          </span>
        )}
      </div>
      {loading ? (
        <p className="py-6 text-center text-sm text-surface-400"><Loader2 size={18} className="mx-auto animate-spin" /></p>
      ) : subjects.length === 0 && extra.length === 0 && unmatched.length === 0 ? (
        <p className="py-6 text-center text-sm text-surface-400">
          {klass.program_id ? t('This programme has no subjects for this class yet — add them under Académique.') : t('This class has no programme, so its subjects cannot be listed.')}
          <button type="button" className="mt-2 block w-full text-xs font-semibold text-brand-600 hover:underline dark:text-brand-300" onClick={onOpenAcademics}>
            {t('Attach subjects in Académique')} →
          </button>
        </p>
      ) : (
        <div className="overflow-x-auto">
          {provisional && (
            <p className="mb-3 rounded-lg bg-navy-50 px-3 py-2 text-xs text-navy-800 dark:bg-navy-400/10 dark:text-navy-200">
              {t('Provisional list: the subjects come from the filière’s study plan, matched to their course sheets by name, because the sheets are not linked to the study plan yet.')}
            </p>
          )}
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                <th className="px-3 py-2 font-medium">{t('Course')}</th>
                <th className="px-3 py-2 font-medium">{t('Teacher')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {subjects.map((c) => {
                const a = byCourse.get(String(c.id));
                const selected = String(c.id) === editing;
                return (
                  <Fragment key={c.id}>
                  <tr className={`border-b border-surface-100 last:border-0 dark:border-surface-800/60 ${selected ? 'bg-brand-50/60 dark:bg-brand-500/10' : ''}`}>
                    <td className="px-3 py-2">
                      <span className="font-medium">{c.name}</span>
                      {/* Imported sheets often use the name as their code; don't print it twice. */}
                      {c.code && c.code !== c.name && <span className="ml-1.5 text-xs text-surface-400">{c.code}</span>}
                    </td>
                    <td className="px-3 py-2">
                      {a ? (
                        <span>{a.teacherName ?? a.teacherId}</span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 dark:bg-red-500/10 dark:text-red-300">
                          <AlertTriangle size={12} /> {t('No teacher assigned')}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => openEditor(String(c.id), a ? String(a.teacherId) : null)}
                        className={`rounded-md px-2 py-1 text-xs font-medium ${a ? 'text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800' : 'text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10'}`}
                      >
                        {a ? t('Change') : t('Assign')}
                      </button>
                    </td>
                  </tr>
                  {editorRow(String(c.id))}
                  </Fragment>
                );
              })}
              {unmatched.map((u) => (
                <tr key={`u-${u.key}`} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-3 py-2">
                    <span className="font-medium text-surface-500">{u.name}</span>
                    <span className="ml-1.5 text-xs text-surface-400">{u.code}</span>
                  </td>
                  <td className="px-3 py-2 text-xs text-surface-500" colSpan={2}>
                    {u.ambiguous ? t('Several course sheets have this name — link the right one in Académique.') : t('No course sheet with this name — create it in Académique.')}
                  </td>
                </tr>
              ))}
              {extra.map((a) => (
                <Fragment key={`x-${a.id}`}>
                <tr className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-3 py-2">
                    <span className="font-medium">{a.courseName ?? a.courseId}</span>
                    <span className="ml-1.5 rounded-full bg-surface-100 px-2 py-0.5 text-xs text-surface-500 dark:bg-surface-800 dark:text-surface-400">{t('Outside the programme')}</span>
                  </td>
                  <td className="px-3 py-2">{a.teacherName ?? a.teacherId}</td>
                  <td className="px-3 py-2 text-right">
                    <button type="button" onClick={() => openEditor(String(a.courseId), String(a.teacherId))} className="rounded-md px-2 py-1 text-xs font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Change')}</button>
                  </td>
                </tr>
                {editorRow(String(a.courseId))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ======================== 3. Planning des cours ======================== */

// Feedback #465: this tab used to read `scheduling__timetable_slot`, the
// table the retired drag-and-drop builder wrote. Nothing writes it any more —
// the schedule is the Planning module's SÉANCES (Phase 37) — so every class
// showed "Aucun créneau planifié" while its week was full, and the conflict
// check compared against the same dead table. Both now read séances, with the
// same 1 = Monday … 7 = Sunday numbering the planning plugin uses.
const SEANCE_DAYS: TranslationKey[] = [msg('Monday'), msg('Tuesday'), msg('Wednesday'), msg('Thursday'), msg('Friday'), msg('Saturday'), msg('Sunday')];
const CONFLICT_KIND_LABEL: Record<SeanceConflictKind, TranslationKey> = {
  professeur: msg('Teacher'),
  classe: msg('Class'),
  salle: msg('Room'),
};

function PlanningTab() {
  const { t, plural, formatNumber } = useI18n();
  const navigate = useNavigate();
  const { academicYearId } = useAcademicYear();
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [classId, setClassId] = useState('');
  const [seances, setSeances] = useState<Seance[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [conflictForm, setConflictForm] = useState({ teacherId: '', dayOfWeek: '1', startTime: '08:00', endTime: '09:30' });
  const [conflictResult, setConflictResult] = useState<{ hasConflict: boolean; conflicts: SeanceConflict[] } | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);

  useEffect(() => {
    apiListClasses(academicYearId).then(setClasses).catch(() => undefined);
    apiListTeachers({ academicYearId }).then(setTeachers).catch(() => undefined);
  }, [academicYearId]);

  useEffect(() => {
    if (!classId || !academicYearId) { setSeances(null); return; }
    let cancelled = false;
    setLoading(true);
    apiListSeances({ classeId: classId, academicYearId })
      .then((rows) => { if (!cancelled) setSeances(rows); })
      .catch(() => { if (!cancelled) setSeances([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [classId, academicYearId]);

  // A result describes the inputs it was computed from; editing any of them
  // makes it stale, so drop it rather than leave a misleading verdict up.
  useEffect(() => { setConflictResult(null); setCheckError(null); }, [conflictForm, classId, academicYearId]);

  const classOptions = useMemo(
    () => classes.map((c) => ({ id: String(c.id), label: c.name, hint: c.program_name ?? null })),
    [classes],
  );
  const teacherOptions = useMemo(
    () => teachers.map((x) => ({ id: String(x.id), label: x.name, hint: x.email ?? null })),
    [teachers],
  );

  const byDay = useMemo(() => {
    const groups = new Map<number, Seance[]>();
    for (const s of seances ?? []) {
      const list = groups.get(s.dayOfWeek) ?? [];
      list.push(s);
      groups.set(s.dayOfWeek, list);
    }
    for (const list of groups.values()) list.sort((a, b) => a.startTime.localeCompare(b.startTime));
    return [...groups.entries()].sort((a, b) => a[0] - b[0]);
  }, [seances]);

  const weeklyHours = useMemo(() => (seances ?? []).reduce((sum, s) => {
    const [sh, sm] = s.startTime.split(':').map(Number);
    const [eh, em] = s.endTime.split(':').map(Number);
    const minutes = (eh * 60 + em) - (sh * 60 + sm);
    // An odd/even séance happens one week in two.
    return sum + (minutes > 0 ? minutes : 0) * (s.weekParity === 'all' ? 1 : 0.5);
  }, 0) / 60, [seances]);

  const canCheck = !!academicYearId && (!!conflictForm.teacherId || !!classId)
    && conflictForm.startTime < conflictForm.endTime;

  async function onCheck() {
    if (!academicYearId) return;
    setChecking(true);
    setConflictResult(null);
    setCheckError(null);
    try {
      setConflictResult(await apiCheckSeanceConflicts({
        academicYearId,
        professeurId: conflictForm.teacherId || undefined,
        classeId: classId || undefined,
        dayOfWeek: Number(conflictForm.dayOfWeek),
        startTime: conflictForm.startTime,
        endTime: conflictForm.endTime,
      }));
    } catch (err) {
      setCheckError(err instanceof Error ? err.message : t('Conflict check failed.'));
    } finally {
      setChecking(false);
    }
  }

  const fmt = (time: string) => time.slice(0, 5);
  const selectedClass = classes.find((c) => String(c.id) === classId);

  return (
    <div className="space-y-6">
      <section className="card">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">{t('Class schedule')}</h2>
            <p className="mt-0.5 text-sm text-surface-500">{t('The weekly sessions planned for a class in the selected academic year.')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => navigate('/dashboard/timetable')} className="btn-secondary inline-flex items-center gap-1.5 text-sm">
              <CalendarDays size={15} /> {t('Weekly timetable')}
            </button>
            <button onClick={() => navigate('/dashboard/planning')} className="btn-primary inline-flex items-center gap-1.5 text-sm">
              <CalendarClock size={15} /> {t('Edit sessions in Planning')}
            </button>
          </div>
        </div>

        <div className="max-w-md">
          <EntityPicker
            label={t('Class')}
            options={classOptions}
            value={classId}
            onChange={setClassId}
            placeholder={t('Search classes…')}
            emptyText={t('No class matches that search.')}
            allowClear
          />
        </div>

        {!academicYearId ? (
          <p className="mt-4 rounded-lg bg-surface-50 px-4 py-6 text-center text-sm text-surface-500 dark:bg-surface-800/40">{t('Select an academic year in the header to see its schedule.')}</p>
        ) : !classId ? (
          <p className="mt-4 rounded-lg bg-surface-50 px-4 py-6 text-center text-sm text-surface-500 dark:bg-surface-800/40">{t('Pick a class to see its schedule.')}</p>
        ) : loading && seances === null ? (
          <p className="mt-4 flex items-center justify-center gap-2 py-6 text-sm text-surface-400"><Loader2 size={16} className="animate-spin" /> {t('Loading…')}</p>
        ) : !seances || seances.length === 0 ? (
          <div className="mt-4 rounded-lg bg-surface-50 px-4 py-6 text-center text-sm text-surface-500 dark:bg-surface-800/40">
            <p>{t('No session is planned for this class yet.')}</p>
            <button onClick={() => navigate('/dashboard/planning')} className="mt-2 text-sm font-medium text-brand-600 hover:underline dark:text-brand-300">{t('Plan sessions in Planning')}</button>
          </div>
        ) : (
          <>
            <div className="mt-4 flex flex-wrap gap-2 text-xs">
              {selectedClass?.program_name && (
                <span className="rounded-full bg-surface-100 px-2.5 py-1 text-surface-600 dark:bg-surface-800 dark:text-surface-300">{selectedClass.program_name}</span>
              )}
              <span className="rounded-full bg-brand-50 px-2.5 py-1 font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">{plural(seances.length, { one: '{count} session per week', other: '{count} sessions per week' })}</span>
              <span className="rounded-full bg-brand-50 px-2.5 py-1 font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">{t('{hours} h / week', { hours: formatNumber(weeklyHours, { maximumFractionDigits: 1 }) })}</span>
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {byDay.map(([day, list]) => (
                <div key={day} className="rounded-xl border border-surface-200 dark:border-surface-700">
                  <p className="border-b border-surface-100 px-3 py-2 text-sm font-semibold dark:border-surface-800">{SEANCE_DAYS[day - 1] ? t(SEANCE_DAYS[day - 1]) : ''}</p>
                  <ul className="divide-y divide-surface-100 dark:divide-surface-800">
                    {list.map((s) => (
                      <li key={s.id} className="px-3 py-2.5 text-sm">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-medium text-surface-600 dark:text-surface-300">{fmt(s.startTime)}–{fmt(s.endTime)}</span>
                          {s.weekParity !== 'all' && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                              {s.weekParity === 'even' ? t('Even weeks') : t('Odd weeks')}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 font-medium">{s.matiereName ?? '—'}</p>
                        <p className="text-xs text-surface-500">{s.professeurName ?? t('No teacher')}{s.salleName ? ` · ${s.salleName}` : ''}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      <section className="card">
        <h2 className="text-base font-semibold">{t('Check for conflicts')}</h2>
        <p className="mt-0.5 mb-4 text-sm text-surface-500">{t('Before planning a session, check whether the teacher (or the class selected above) is already busy at that time.')}</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end">
          <EntityPicker
            label={t('Teacher')}
            options={teacherOptions}
            value={conflictForm.teacherId}
            onChange={(id) => setConflictForm((f) => ({ ...f, teacherId: id }))}
            placeholder={t('Search teachers…')}
            emptyText={t('No teacher matches that search.')}
            allowClear
          />
          <label className="block">
            <span className="mb-1 block text-sm font-medium">{t('Day')}</span>
            <select className="field w-full" value={conflictForm.dayOfWeek} onChange={(e) => setConflictForm((f) => ({ ...f, dayOfWeek: e.target.value }))}>
              {SEANCE_DAYS.map((d, i) => (<option key={d} value={i + 1}>{t(d)}</option>))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">{t('Start')}</span>
            <input type="time" className="field w-full" value={conflictForm.startTime} onChange={(e) => setConflictForm((f) => ({ ...f, startTime: e.target.value }))} />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">{t('End')}</span>
            <input type="time" className="field w-full" value={conflictForm.endTime} onChange={(e) => setConflictForm((f) => ({ ...f, endTime: e.target.value }))} />
          </label>
          <button className="btn-primary inline-flex items-center justify-center" onClick={onCheck} disabled={checking || !canCheck}>
            {checking ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{t('Check')}
          </button>
        </div>
        {!canCheck && academicYearId && (
          <p className="mt-2 text-xs text-surface-400">
            {conflictForm.startTime >= conflictForm.endTime ? t('The end time must be after the start time.') : t('Pick a teacher, or a class above.')}
          </p>
        )}
        {checkError && (
          <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{checkError}</p>
        )}
        {conflictResult && (
          conflictResult.hasConflict ? (
            <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
              <p className="font-medium"><AlertTriangle size={14} className="mr-1.5 inline" /> {plural(conflictResult.conflicts.length, { one: '{count} conflict found', other: '{count} conflicts found' })}</p>
              <ul className="mt-1 space-y-0.5">
                {conflictResult.conflicts.map((c) => (
                  <li key={`${c.kind}-${c.seance.id}`}>
                    <span className="font-medium">{t(CONFLICT_KIND_LABEL[c.kind])}</span> — {fmt(c.seance.startTime)}–{fmt(c.seance.endTime)} · {c.seance.classeName ?? '—'} · {c.seance.matiereName ?? '—'} · {c.seance.professeurName ?? '—'}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"><CheckCircle2 size={14} className="mr-1.5 inline" /> {t('No conflicts.')}</p>
          )
        )}
      </section>
    </div>
  );
}

/* ======================== 4. Calendrier universitaire ======================== */

/** Calendar event types (CalendarEventType); an unknown value shows as stored. */
const EVENT_TYPE_LABEL: Record<string, TranslationKey> = {
  holiday: msg('Public holiday'),
  exam: msg('Exam / DS period'),
  break: msg('Break / vacation'),
  event: msg('Event'),
};

const TYPE_TONE: Record<string, string> = {
  holiday: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
  exam: 'bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300',
  break: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  event: 'bg-navy-100 text-navy-700 dark:bg-navy-400/15 dark:text-navy-300',
};

function CalendarTab() {
  const { t, formatDate } = useI18n();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { academicYearId, selected } = useAcademicYear();
  // Writes are Admin/Manager-gated server-side too; others only read the agenda.
  const canEdit = user?.role === 'Admin' || user?.role === 'Manager';
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);
  const [editing, setEditing] = useState<{ event: CalendarEvent | null } | null>(null);

  async function reload() {
    try { setEvents(await apiListCalendarEvents({}, academicYearId)); } catch { setEvents([]); }
  }
  useEffect(() => { setEvents(null); reload(); }, [academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  const sorted = useMemo(
    () => [...(events ?? [])].sort((a, b) => a.date.localeCompare(b.date) || (a.startTime ?? '').localeCompare(b.startTime ?? '')),
    [events],
  );
  const byMonth = useMemo(() => {
    const groups: Array<{ key: string; label: string; items: CalendarEvent[] }> = [];
    for (const e of sorted) {
      const key = e.date.slice(0, 7);
      let g = groups[groups.length - 1];
      if (!g || g.key !== key) {
        g = { key, label: formatDate(`${key}-01`, { month: 'long', year: 'numeric' }), items: [] };
        groups.push(g);
      }
      g.items.push(e);
    }
    return groups;
  }, [sorted, formatDate]);
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="card">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">
          {selected ? t('Agenda — {year}', { year: selected.name }) : t('Agenda')}
        </p>
        <div className="flex items-center gap-3">
          {canEdit && (
            <button onClick={() => setEditing({ event: null })} className="btn-primary" disabled={!academicYearId}>{t('Add event')}</button>
          )}
          <button onClick={() => navigate('/dashboard/calendar')} className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-300">{t('Open the full Calendar')}</button>
        </div>
      </div>
      {events === null ? (
        <div className="flex justify-center py-8"><Loader2 size={18} className="animate-spin text-surface-400" /></div>
      ) : byMonth.length === 0 ? (
        <p className="py-8 text-center text-sm text-surface-400">{t('Nothing planned for this academic year.')}</p>
      ) : (
        <div className="space-y-5">
          {byMonth.map((g) => (
            <section key={g.key}>
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-surface-500 first-letter:uppercase">{g.label}</h3>
              <ul className="divide-y divide-surface-100 dark:divide-surface-800">
                {g.items.map((e) => (
                  <li key={e.id} className={`flex items-center justify-between gap-3 py-2.5 text-sm ${(e.endDate ?? e.date) < today ? 'opacity-60' : ''}`}>
                    {/* A period (DS/exam weeks, a break, a multi-day holiday) shows "from → to" (feedback #504). */}
                    <span>
                      {formatDate(e.date.slice(0, 10))}
                      {e.endDate && e.endDate > e.date ? ` → ${formatDate(e.endDate.slice(0, 10))}` : ''}
                      {e.startTime ? ` · ${e.startTime}` : ''} — {e.title}
                    </span>
                    <span className="flex items-center gap-2">
                      <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${TYPE_TONE[e.type] ?? TYPE_TONE.event}`}>{EVENT_TYPE_LABEL[e.type] ? t(EVENT_TYPE_LABEL[e.type]) : e.type}</span>
                      {canEdit && (
                        <button onClick={() => setEditing({ event: e })} className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-300">{t('Edit')}</button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      {editing && (
        <EventModal
          event={editing.event}
          defaultDate={selected && selected.startDate > today ? selected.startDate.slice(0, 10) : today}
          academicYearId={academicYearId}
          onClose={() => setEditing(null)}
          onSaved={async () => { setEditing(null); await reload(); }}
        />
      )}
    </div>
  );
}

/* ======================== 5. Examens/DS ======================== */

// Reuses the full standalone Exams page's staff view (filters, pagination,
// CSV export, edit, seating plan + convocations, absence ledger, room-
// conflict advisory) — same component the /dashboard/exams route rendered
// for Admin before that route redirected here (see ExamsRoute in App.tsx).
function ExamsTabContent() {
  const moduleTitle = useModuleLabel('exams');
  return <StaffExams moduleTitle={moduleTitle} />;
}


/* ======================== 6. Réclamations ======================== */

/** Feedback #474: who a complaint is addressed to, as the office is named at school. */
const RECIPIENT_LABELS: Record<ComplaintRecipient, TranslationKey> = {
  administration: msg('Administration / Student affairs'),
  pedagogique: msg('Academic affairs office'),
};
/** Complaint types (ComplaintType) and statuses (ComplaintStatus); an unknown value shows as stored. */
const COMPLAINT_TYPE_LABEL: Record<string, TranslationKey> = {
  course: msg('Course'),
  teacher: msg('Teacher'),
  facility: msg('Facilities'),
  other: msg('Other'),
};
const COMPLAINT_STATUS_LABEL: Record<string, TranslationKey> = {
  open: msg('Open'),
  in_progress: msg('In progress'),
  resolved: msg('Resolved'),
};

/** Rows per page — this table had no cap at all (feedback: "infinite scrolling"), unlike every other list on this page. */
const COMPLAINTS_PAGE_SIZE = 20;

function ComplaintsTab() {
  const { t } = useI18n();
  const [status, setStatus] = useState<ComplaintStatus | ''>('open');
  const [recipient, setRecipient] = useState<ComplaintRecipient | ''>('');
  const [complaints, setComplaints] = useState<Complaint[] | null>(null);
  const [responding, setResponding] = useState<Complaint | null>(null);
  const [page, setPage] = useState(1);

  async function reload() {
    try { setComplaints(await apiListComplaints({ status: status || undefined, recipient: recipient || undefined })); } catch { setComplaints([]); }
  }
  useEffect(() => { reload(); }, [status, recipient]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPage(1); }, [status, recipient]);

  const total = complaints?.length ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / COMPLAINTS_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = (complaints ?? []).slice((safePage - 1) * COMPLAINTS_PAGE_SIZE, safePage * COMPLAINTS_PAGE_SIZE);
  const rangeStart = total === 0 ? 0 : (safePage - 1) * COMPLAINTS_PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * COMPLAINTS_PAGE_SIZE, total);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <select className="field w-auto" value={status} onChange={(e) => setStatus(e.target.value as ComplaintStatus | '')}>
          <option value="">{t('All statuses')}</option>
          <option value="open">{t('Open')}</option>
          <option value="in_progress">{t('In progress')}</option>
          <option value="resolved">{t('Resolved')}</option>
        </select>
        <select className="field w-auto" value={recipient} onChange={(e) => setRecipient(e.target.value as ComplaintRecipient | '')} aria-label={t('Recipient')}>
          <option value="">{t('All recipients')}</option>
          <option value="administration">{t(RECIPIENT_LABELS.administration)}</option>
          <option value="pedagogique">{t(RECIPIENT_LABELS.pedagogique)}</option>
        </select>
      </div>
      <div className="card overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                <th className="px-4 py-3 font-medium">{t('Student')}</th>
                <th className="px-4 py-3 font-medium">{t('Type')}</th>
                <th className="px-4 py-3 font-medium">{t('Subject')}</th>
                <th className="px-4 py-3 font-medium">{t('Recipient')}</th>
                <th className="px-4 py-3 font-medium">{t('Status')}</th>
                <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {complaints === null ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-surface-400"><Loader2 size={18} className="mx-auto animate-spin" /></td></tr>
              ) : total === 0 ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-surface-400">{t('No complaints.')}</td></tr>
              ) : pageRows.map((c) => (
                <tr key={c.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-4 py-3 font-medium">{c.studentName ?? c.studentId}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{COMPLAINT_TYPE_LABEL[c.type] ? t(COMPLAINT_TYPE_LABEL[c.type]) : c.type}</td>
                  <td className="max-w-xs truncate px-4 py-3 text-surface-600 dark:text-surface-300">{c.subject}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{t(RECIPIENT_LABELS[c.recipient] ?? RECIPIENT_LABELS.pedagogique)}</td>
                  <td className="px-4 py-3"><span className="rounded-md bg-surface-100 px-2 py-0.5 text-xs font-medium dark:bg-surface-800">{COMPLAINT_STATUS_LABEL[c.status] ? t(COMPLAINT_STATUS_LABEL[c.status]) : c.status.replace('_', ' ')}</span></td>
                  <td className="px-4 py-3 text-right"><button onClick={() => setResponding(c)} className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10">{t('Respond')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {total > COMPLAINTS_PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-100 px-4 py-2.5 text-sm dark:border-surface-800">
            <span className="text-surface-500">{t('{start}–{end} of {total}', { start: rangeStart, end: rangeEnd, total })}</span>
            <div className="flex items-center gap-2">
              <button
                className="rounded-lg border border-surface-200 px-3 py-1 disabled:opacity-40 dark:border-surface-700"
                onClick={() => setPage((pg) => Math.max(1, pg - 1))}
                disabled={safePage <= 1}
              >
                {t('Previous')}
              </button>
              <span className="text-surface-500">{t('Page {page} of {pages}', { page: safePage, pages: totalPages })}</span>
              <button
                className="rounded-lg border border-surface-200 px-3 py-1 disabled:opacity-40 dark:border-surface-700"
                onClick={() => setPage((pg) => Math.min(totalPages, pg + 1))}
                disabled={safePage >= totalPages}
              >
                {t('Next')}
              </button>
            </div>
          </div>
        )}
      </div>
      {responding && <RespondComplaintModal complaint={responding} onClose={() => setResponding(null)} onSaved={async () => { setResponding(null); await reload(); }} />}
    </div>
  );
}

function RespondComplaintModal({ complaint, onClose, onSaved }: { complaint: Complaint; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [response, setResponse] = useState(complaint.response ?? '');
  const [status, setStatus] = useState<ComplaintStatus>(complaint.status === 'open' ? 'in_progress' : complaint.status);
  const [recipient, setRecipient] = useState<ComplaintRecipient>(complaint.recipient ?? 'pedagogique');
  const [saving, setSaving] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiUpdateComplaint(complaint.id, { status, response: response || undefined, ...(recipient !== complaint.recipient ? { recipient } : {}) });
      toast(t('Saved'), 'success');
      onSaved();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{complaint.subject}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <p className="rounded-lg bg-surface-50 p-3 text-sm text-surface-600 dark:bg-surface-800/50 dark:text-surface-300">{complaint.message}</p>
        <div>
          <label className="mb-1.5 block text-sm font-medium">{t('Recipient')}</label>
          <select className="field w-full" value={recipient} onChange={(e) => setRecipient(e.target.value as ComplaintRecipient)}>
            <option value="administration">{t(RECIPIENT_LABELS.administration)}</option>
            <option value="pedagogique">{t(RECIPIENT_LABELS.pedagogique)}</option>
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium">{t('Status')}</label>
          <select className="field w-full" value={status} onChange={(e) => setStatus(e.target.value as ComplaintStatus)}>
            <option value="open">{t('Open')}</option>
            <option value="in_progress">{t('In progress')}</option>
            <option value="resolved">{t('Resolved')}</option>
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium">{t('Response')}</label>
          <textarea className="field w-full" rows={4} value={response} onChange={(e) => setResponse(e.target.value)} />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{t('Save')}</button>
        </div>
      </form>
    </Overlay>
  );
}
