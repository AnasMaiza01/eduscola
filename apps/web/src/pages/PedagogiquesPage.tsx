import { useEffect, useMemo, useState, FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  CalendarCheck, GraduationCap, Users2, CalendarClock, CalendarRange, FileSpreadsheet, MessageSquareWarning,
  X, Loader2, CheckCircle2, AlertTriangle,
} from 'lucide-react';
import {
  apiListModules, apiListCourses, Course, Module,
  apiListClasses, ClassItem, apiListTeachers, Teacher,
  apiListCourseTeachers,
  apiListTeacherAttendance, apiMarkTeacherAttendance, TeacherAttendanceRecord, TeacherAttendanceStatus,
  apiListTimetable, apiCheckConflicts, TimetableSlot, ConflictCheck,
  apiListCalendarEvents, CalendarEvent,
  apiListComplaints, apiUpdateComplaint, Complaint, ComplaintStatus,
  CourseTeacherAssignment, apiAssignCourseTeacher,
} from '../api';
import { StaffExams } from './ExamsPage';
import { classStudyYear, programmeCoursesFor } from './ClassesPage';
import { useModuleLabel } from '../hooks/useModuleLabel';
import { useI18n } from '../i18n';
import { useToast } from '../toast';
import { TeachersTab } from '../components/TeachersTab';
import { useAcademicYear } from '../academic-year';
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
const TABS: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
  { key: 'absences', label: 'Teacher absences', icon: <CalendarCheck size={16} /> },
  { key: 'teachers', label: 'Enseignants', icon: <GraduationCap size={16} /> },
  { key: 'affectation', label: 'Affectation', icon: <Users2 size={16} /> },
  { key: 'planning', label: 'Planning des cours', icon: <CalendarClock size={16} /> },
  { key: 'calendar', label: 'Calendrier universitaire', icon: <CalendarRange size={16} /> },
  { key: 'exams', label: 'Examens/DS', icon: <FileSpreadsheet size={16} /> },
  { key: 'complaints', label: 'Réclamations', icon: <MessageSquareWarning size={16} /> },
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
        label="Pédagogiques"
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

function TeacherAbsences() {
  const { t } = useI18n();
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
          <option value="present">{t('Present')}</option>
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
                <tr><td colSpan={5} className="px-4 py-8 text-center text-surface-400"><Loader2 size={18} className="mx-auto animate-spin" /></td></tr>
              ) : records.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-surface-400">{t('No records yet.')}</td></tr>
              ) : records.slice(0, 20).map((r) => (
                <tr key={r.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-4 py-3 font-medium">{r.teacherName ?? r.teacherId}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{r.date}</td>
                  <td className="px-4 py-3 capitalize text-surface-600 dark:text-surface-300">{r.status}</td>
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
  return <TeacherAssignment />;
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
  const [courseId, setCourseId] = useState('');
  const [teacherId, setTeacherId] = useState('');
  /* The picked class's programme modules — null while unresolved (or no programme). */
  const [programModules, setProgramModules] = useState<Module[] | null>(null);
  /* The picked class's own (matière, enseignant) rows, for the subjects table. */
  const [classAssignments, setClassAssignments] = useState<CourseTeacherAssignment[] | null>(null);
  const [saving, setSaving] = useState(false);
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
  const programCourseIds = useMemo<Set<string> | null>(() => {
    const programId = klass?.program_id;
    if (!programId || !programModules) return null;
    return new Set(
      courses
        .filter((c) => (c.module_id && moduleById.has(String(c.module_id))) || String(c.program_id ?? '') === String(programId))
        .map((c) => String(c.id)),
    );
  }, [klass, programModules, moduleById, courses]);
  /* Feedback #396: the class's subject list, in study-plan order, derived
     exactly as the class page's Matières tab derives it. */
  const classSubjects = useMemo(
    () => (klass && programModules ? programmeCoursesFor(courses, moduleById, klass.program_id ?? null, classStudyYear(klass.level ?? null)) : []),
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
    const year = classStudyYear(klass.level ?? null);
    const norm = (x: string) => x.trim().toLowerCase().replace(/\s+/g, ' ');
    const byName = new Map<string, Course[]>();
    for (const c of allCourses) {
      const k = norm(c.name ?? '');
      if (k) byName.set(k, [...(byName.get(k) ?? []), c]);
    }
    const mods = programModules
      .filter((m) => year == null || m.studyYear === year)
      .sort((a, b) => a.studyYear - b.studyYear || a.semester - b.semester || a.code.localeCompare(b.code));
    const matched: Course[] = [];
    const seen = new Set<string>();
    const unmatched: UnmatchedModule[] = [];
    for (const m of mods) {
      const hits = byName.get(norm(m.name)) ?? [];
      if (hits.length === 1) {
        if (!seen.has(String(hits[0].id))) { seen.add(String(hits[0].id)); matched.push(hits[0]); }
      } else {
        unmatched.push({ key: String(m.id), name: m.name, code: m.code, ambiguous: hits.length > 1 });
      }
    }
    return matched.length || unmatched.length ? { matched, unmatched } : null;
  }, [klass, programModules, classSubjects, allCourses]);
  const tableSubjects = classSubjects.length > 0 ? classSubjects : planFallback?.matched ?? [];

  /*
   * The matières on offer are the class's filière's, same derivation as the
   * class page (a course under one of the programme's modules, or tied to the
   * programme directly). It FALLS BACK to the whole catalogue when that comes
   * out empty — on iteam_university not one of the 842 courses carries a
   * module or a programme yet, so narrowing strictly would offer nothing and
   * no affectation could be recorded at all.
   */
  const narrowed = !!programCourseIds && programCourseIds.size > 0;
  /* The picked class's programme subjects have finished loading (or it has no programme). */
  const subjectsResolved = !!klass && (programModules !== null || !klass.program_id);
  /* Nothing to list for the picked class: no programme subject and no recorded affectation. */
  const nothingToList =
    subjectsResolved && classAssignments !== null && tableSubjects.length === 0 && !planFallback && classAssignments.length === 0;
  const offeredCourses = narrowed ? courses.filter((c) => programCourseIds!.has(String(c.id))) : courses;

  const classOptions = useMemo(
    () => classes.map((c) => ({ id: String(c.id), label: c.name, hint: c.program_name ?? null })),
    [classes],
  );
  const courseOptions = useMemo(() => {
    // Sheets matched by the provisional fallback come FIRST, so the row's
    // "Assign" pre-fills a visible choice even when the sheet is from another year.
    const extra = (planFallback?.matched ?? []).filter((m) => !offeredCourses.some((c) => String(c.id) === String(m.id)));
    return [...extra, ...offeredCourses].map((c) => ({ id: String(c.id), label: c.name, hint: c.code || null }));
  }, [offeredCourses, planFallback]);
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

  async function onAssign() {
    if (!classId || !courseId || !teacherId) return;
    setSaving(true);
    try {
      // Upserts on (class_id, course_id): assigning a subject twice reassigns
      // its teacher instead of duplicating the row.
      await apiAssignCourseTeacher(classId, { courseId, teacherId });
      toast(t('Assigned'), 'success');
      // The class is KEPT — filling a class's subjects one after another is the
      // whole job here, and re-picking it each time would be the tedious part.
      setCourseId('');
      setTeacherId('');
      await refreshAll();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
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
      <div className="card space-y-4">
        <div>
          <h3 className="text-sm font-semibold">{t('New affectation')}</h3>
          <p className="mt-0.5 text-xs text-surface-500">{t('Pick the class, the subject and the teacher responsible for it.')}</p>
        </div>
        {/* Feedback #413: three equal columns cut every value off ("Cycle
            Préparatoire 1è…"). The class gets its own row — it is picked first
            and drives the rest — and subject + teacher share the second. */}
        <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
        <EntityPicker
          label={t('1. Class')}
          options={classOptions}
          value={classId}
          onChange={(id) => { setClassId(id); setCourseId(''); }}
          placeholder={t('Search classes…')}
          emptyText={t('No class matches that search.')}
        />
        </div>
        <EntityPicker
          label={t('2. Subject')}
          options={courseOptions}
          value={courseId}
          onChange={setCourseId}
          placeholder={classId ? t('Search subjects…') : t('Pick a class first')}
          emptyText={t('No subject matches that search.')}
          disabled={!classId}
        />
        <EntityPicker
          label={t('3. Teacher')}
          options={teacherOptions}
          value={teacherId}
          onChange={setTeacherId}
          placeholder={t('Search teachers…')}
          emptyText={t('No teacher matches that search.')}
        />
        </div>
        {klass && subjectsResolved && (
          narrowed ? (
            <p className="text-xs text-surface-500">{`${t('Subjects of')} ${klass.program_name ?? t('the class programme')}.`}</p>
          ) : (
            // ONE explanation, with the way out. It used to be this line plus a
            // second card below saying the opposite-sounding "add them under
            // Académique" — two messages for one fact.
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
              <span>{t('No subject is attached to this class’s programme yet, so the whole catalogue is offered.')}</span>
              <button type="button" className="font-semibold underline-offset-2 hover:underline" onClick={() => navigate('/dashboard/academics')}>
                {t('Attach subjects in Académique')} →
              </button>
            </div>
          )
        )}
        {/* The button says nothing when it is disabled; this line says what is missing. */}
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-surface-200 pt-4 dark:border-surface-800">
          <p className="mr-auto text-xs text-surface-500">
            {!classId
              ? t('Choose a class to start.')
              : !courseId && !teacherId
                ? t('Now choose the subject and the teacher.')
                : !courseId
                  ? t('Choose the subject.')
                  : !teacherId
                    ? t('Choose the teacher.')
                    : t('Ready — the teacher will be assigned to this subject for this class.')}
          </p>
          <button className="btn-primary" onClick={onAssign} disabled={!classId || !courseId || !teacherId || saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{t('Assign')}</button>
        </div>
      </div>

      {!klass && (
        <p className="card py-6 text-center text-sm text-surface-400">{t('Choose a class above: its subjects and their teachers will appear here.')}</p>
      )}
      {/* An empty "Matières de …" card only repeated the note in the form above. */}
      {klass && !nothingToList && (
        <ClassSubjectsTable
          klass={klass}
          subjects={tableSubjects}
          provisional={!!planFallback}
          unmatched={planFallback?.unmatched ?? []}
          resolved={programModules !== null || !klass.program_id}
          assignments={classAssignments}
          courses={courses}
          selectedCourseId={courseId}
          onPickSubject={(id) => { setCourseId(id); setTeacherId(''); }}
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
 * page); the teacher is the class-level affectation, else the matière's
 * default teacher(s) marked as such, else a flagged gap with an inline
 * "Assign" that pre-fills the form above.
 */
/** A study-plan module the provisional fallback could not tie to exactly one course sheet. */
type UnmatchedModule = { key: string; name: string; code: string; ambiguous: boolean };

function ClassSubjectsTable({ klass, subjects, provisional = false, unmatched = [], resolved, assignments, courses, selectedCourseId, onPickSubject }: {
  klass: ClassItem;
  subjects: Course[];
  /** Subjects come from the provisional study-plan fallback (feedback #415). */
  provisional?: boolean;
  unmatched?: UnmatchedModule[];
  /** false while the programme's modules are still loading. */
  resolved: boolean;
  assignments: CourseTeacherAssignment[] | null;
  courses: Course[];
  selectedCourseId: string;
  onPickSubject: (courseId: string) => void;
}) {
  const { t } = useI18n();
  const byCourse = useMemo(() => new Map((assignments ?? []).map((a) => [String(a.courseId), a])), [assignments]);
  const courseById = useMemo(() => new Map(courses.map((c) => [String(c.id), c])), [courses]);
  // A class-level row for a subject outside the programme list still counts
  // ("Hors filière"), so nothing recorded is hidden.
  const extra = useMemo(() => {
    const ids = new Set(subjects.map((c) => String(c.id)));
    return (assignments ?? []).filter((a) => !ids.has(String(a.courseId)));
  }, [assignments, subjects]);
  const loading = !resolved || assignments === null;
  const staffed = subjects.filter((c) => byCourse.has(String(c.id)) || (courseById.get(String(c.id))?.teachers?.length ?? 0) > 0).length;
  const missing = subjects.length - staffed;

  return (
    <div className="card">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">{t('Subjects of')} {klass.name}</h3>
          {klass.program_name && <p className="mt-0.5 text-xs text-surface-500">{klass.program_name}{klass.level ? ` · ${klass.level}` : ''}</p>}
        </div>
        {!loading && subjects.length > 0 && (
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${missing > 0 ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300' : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'}`}>
            {staffed}/{subjects.length} {t('subjects have a teacher')}
          </span>
        )}
      </div>
      {loading ? (
        <p className="py-6 text-center text-sm text-surface-400"><Loader2 size={18} className="mx-auto animate-spin" /></p>
      ) : subjects.length === 0 && extra.length === 0 && unmatched.length === 0 ? (
        <p className="py-6 text-center text-sm text-surface-400">
          {klass.program_id ? t('This programme has no subjects for this class yet — add them under Académique.') : t('This class has no programme, so its subjects cannot be listed.')}
        </p>
      ) : (
        <div className="overflow-x-auto">
          {provisional && (
            <p className="mb-3 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:bg-sky-500/10 dark:text-sky-200">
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
                const defaults = courseById.get(String(c.id))?.teachers ?? [];
                const selected = String(c.id) === selectedCourseId;
                return (
                  <tr key={c.id} className={`border-b border-surface-100 last:border-0 dark:border-surface-800/60 ${selected ? 'bg-brand-50/60 dark:bg-brand-500/10' : ''}`}>
                    <td className="px-3 py-2">
                      <span className="font-medium">{c.name}</span>
                      {/* Imported sheets often use the name as their code; don't print it twice. */}
                      {c.code && c.code !== c.name && <span className="ml-1.5 text-xs text-surface-400">{c.code}</span>}
                    </td>
                    <td className="px-3 py-2">
                      {a ? (
                        <span>{a.teacherName ?? a.teacherId}</span>
                      ) : defaults.length > 0 ? (
                        <span className="text-surface-600 dark:text-surface-300">
                          {defaults.map((x) => x.name ?? x.id).join(', ')}
                          <span className="ml-1.5 rounded-full bg-surface-100 px-2 py-0.5 text-xs text-surface-500 dark:bg-surface-800 dark:text-surface-400">{t('Default (all classes)')}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 dark:bg-red-500/10 dark:text-red-300">
                          <AlertTriangle size={12} /> {t('No teacher assigned')}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => onPickSubject(String(c.id))}
                        className={`rounded-md px-2 py-1 text-xs font-medium ${a ? 'text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800' : 'text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10'}`}
                      >
                        {a ? t('Change') : t('Assign')}
                      </button>
                    </td>
                  </tr>
                );
              })}
              {unmatched.map((u) => (
                <tr key={`u-${u.key}`} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-3 py-2">
                    <span className="font-medium text-surface-500">{u.name}</span>
                    <span className="ml-1.5 text-xs text-surface-400">{u.code}</span>
                  </td>
                  <td className="px-3 py-2 text-xs text-surface-500" colSpan={2}>
                    {u.ambiguous ? t('Several course sheets have this name — pick the right one in “2. Subject”.') : t('No course sheet with this name — create it in Académique.')}
                  </td>
                </tr>
              ))}
              {extra.map((a) => (
                <tr key={`x-${a.id}`} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-3 py-2">
                    <span className="font-medium">{a.courseName ?? a.courseId}</span>
                    <span className="ml-1.5 rounded-full bg-surface-100 px-2 py-0.5 text-xs text-surface-500 dark:bg-surface-800 dark:text-surface-400">{t('Outside the programme')}</span>
                  </td>
                  <td className="px-3 py-2">{a.teacherName ?? a.teacherId}</td>
                  <td className="px-3 py-2 text-right">
                    <button type="button" onClick={() => onPickSubject(String(a.courseId))} className="rounded-md px-2 py-1 text-xs font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Change')}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ======================== 3. Planning des cours ======================== */

function PlanningTab() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { academicYearId } = useAcademicYear();
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [classId, setClassId] = useState('');
  const [slots, setSlots] = useState<TimetableSlot[] | null>(null);
  const [conflictForm, setConflictForm] = useState({ teacherId: '', dayOfWeek: '1', startTime: '08:00', endTime: '09:30' });
  const [conflictResult, setConflictResult] = useState<ConflictCheck | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => { apiListClasses(academicYearId).then(setClasses).catch(() => undefined); apiListTeachers({ academicYearId }).then(setTeachers).catch(() => undefined); }, [academicYearId]);
  useEffect(() => { if (classId) apiListTimetable({ classId, academicYearId }).then((g) => setSlots(g.slots)).catch(() => setSlots([])); else setSlots(null); }, [classId, academicYearId]);

  async function onCheck() {
    setChecking(true);
    setConflictResult(null);
    try {
      setConflictResult(await apiCheckConflicts({
        teacherId: conflictForm.teacherId || undefined,
        classId: classId || undefined,
        dayOfWeek: Number(conflictForm.dayOfWeek),
        startTime: conflictForm.startTime,
        endTime: conflictForm.endTime,
      }));
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="card">
        <div className="mb-3 flex items-center justify-between">
          <p className="text-sm font-medium">{t('Scheduled slots')}</p>
          <button onClick={() => navigate('/dashboard/timetable')} className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-300">{t('Open the full Timetable builder')}</button>
        </div>
        <select className="field mb-3 w-full sm:w-64" value={classId} onChange={(e) => setClassId(e.target.value)}>
          <option value="">{t('Select a class')}</option>
          {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
        </select>
        {slots === null ? (
          <p className="py-4 text-center text-sm text-surface-400">{t('Pick a class to see its schedule.')}</p>
        ) : slots.length === 0 ? (
          <p className="py-4 text-center text-sm text-surface-400">{t('No slots scheduled.')}</p>
        ) : (
          <ul className="divide-y divide-surface-100 dark:divide-surface-800">
            {slots.map((s) => (
              <li key={s.id} className="flex items-center justify-between py-2 text-sm">
                <span>{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][s.dayOfWeek]} {s.startTime}–{s.endTime} · {s.courseName ?? '—'}</span>
                <span className="text-xs text-surface-400">{s.teacherName ?? '—'} · {s.roomName ?? '—'}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card">
        <p className="mb-3 text-sm font-medium">{t('Check for conflicts')}</p>
        <div className="flex flex-wrap items-end gap-2">
          <select className="field w-auto" value={conflictForm.teacherId} onChange={(e) => setConflictForm((f) => ({ ...f, teacherId: e.target.value }))}>
            <option value="">{t('Teacher')}</option>
            {teachers.map((tch) => (<option key={tch.id} value={tch.id}>{tch.name}</option>))}
          </select>
          <select className="field w-auto" value={conflictForm.dayOfWeek} onChange={(e) => setConflictForm((f) => ({ ...f, dayOfWeek: e.target.value }))}>
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => (<option key={d} value={i}>{d}</option>))}
          </select>
          <input type="time" className="field w-auto" value={conflictForm.startTime} onChange={(e) => setConflictForm((f) => ({ ...f, startTime: e.target.value }))} />
          <input type="time" className="field w-auto" value={conflictForm.endTime} onChange={(e) => setConflictForm((f) => ({ ...f, endTime: e.target.value }))} />
          <button className="btn-primary" onClick={onCheck} disabled={checking}>{checking ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{t('Check')}</button>
        </div>
        {conflictResult && (
          conflictResult.hasConflict ? (
            <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
              <AlertTriangle size={14} className="mr-1.5 inline" /> {conflictResult.conflicts.length} {t('conflict(s) found')}:
              <ul className="mt-1 list-inside list-disc">
                {conflictResult.conflicts.map((c) => (<li key={c.id}>{c.className} · {c.courseName} · {c.teacherName}</li>))}
              </ul>
            </div>
          ) : (
            <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"><CheckCircle2 size={14} className="mr-1.5 inline" /> {t('No conflicts.')}</p>
          )
        )}
      </div>
    </div>
  );
}

/* ======================== 4. Calendrier universitaire ======================== */

function CalendarTab() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);

  useEffect(() => {
    const today = new Date();
    const to = new Date(today); to.setDate(to.getDate() + 90);
    apiListCalendarEvents({ from: today.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) }).then(setEvents).catch(() => setEvents([]));
  }, []);

  const TYPE_TONE: Record<string, string> = {
    holiday: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
    exam: 'bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300',
    break: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
    event: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  };

  return (
    <div className="card">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm font-medium">{t('Upcoming (next 90 days)')}</p>
        <button onClick={() => navigate('/dashboard/calendar')} className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-300">{t('Open the full Calendar')}</button>
      </div>
      {events === null ? (
        <div className="flex justify-center py-8"><Loader2 size={18} className="animate-spin text-surface-400" /></div>
      ) : events.length === 0 ? (
        <p className="py-8 text-center text-sm text-surface-400">{t('Nothing upcoming.')}</p>
      ) : (
        <ul className="divide-y divide-surface-100 dark:divide-surface-800">
          {events.map((e) => (
            <li key={e.id} className="flex items-center justify-between py-2.5 text-sm">
              <span>{new Date(e.date).toLocaleDateString()} {e.startTime ? `· ${e.startTime}` : ''} — {e.title}</span>
              <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${TYPE_TONE[e.type] ?? TYPE_TONE.event}`}>{e.type}</span>
            </li>
          ))}
        </ul>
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

/** Rows per page — this table had no cap at all (feedback: "infinite scrolling"), unlike every other list on this page. */
const COMPLAINTS_PAGE_SIZE = 20;

function ComplaintsTab() {
  const { t } = useI18n();
  const [status, setStatus] = useState<ComplaintStatus | ''>('open');
  const [complaints, setComplaints] = useState<Complaint[] | null>(null);
  const [responding, setResponding] = useState<Complaint | null>(null);
  const [page, setPage] = useState(1);

  async function reload() {
    try { setComplaints(await apiListComplaints({ status: status || undefined })); } catch { setComplaints([]); }
  }
  useEffect(() => { reload(); }, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPage(1); }, [status]);

  const total = complaints?.length ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / COMPLAINTS_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = (complaints ?? []).slice((safePage - 1) * COMPLAINTS_PAGE_SIZE, safePage * COMPLAINTS_PAGE_SIZE);
  const rangeStart = total === 0 ? 0 : (safePage - 1) * COMPLAINTS_PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * COMPLAINTS_PAGE_SIZE, total);

  return (
    <div className="space-y-4">
      <select className="field w-auto" value={status} onChange={(e) => setStatus(e.target.value as ComplaintStatus | '')}>
        <option value="">{t('All statuses')}</option>
        <option value="open">{t('Open')}</option>
        <option value="in_progress">{t('In progress')}</option>
        <option value="resolved">{t('Resolved')}</option>
      </select>
      <div className="card overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                <th className="px-4 py-3 font-medium">{t('Student')}</th>
                <th className="px-4 py-3 font-medium">{t('Type')}</th>
                <th className="px-4 py-3 font-medium">{t('Subject')}</th>
                <th className="px-4 py-3 font-medium">{t('Status')}</th>
                <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {complaints === null ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-surface-400"><Loader2 size={18} className="mx-auto animate-spin" /></td></tr>
              ) : total === 0 ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-surface-400">{t('No complaints.')}</td></tr>
              ) : pageRows.map((c) => (
                <tr key={c.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-4 py-3 font-medium">{c.studentName ?? c.studentId}</td>
                  <td className="px-4 py-3 capitalize text-surface-600 dark:text-surface-300">{c.type}</td>
                  <td className="max-w-xs truncate px-4 py-3 text-surface-600 dark:text-surface-300">{c.subject}</td>
                  <td className="px-4 py-3"><span className="rounded-md bg-surface-100 px-2 py-0.5 text-xs font-medium capitalize dark:bg-surface-800">{c.status.replace('_', ' ')}</span></td>
                  <td className="px-4 py-3 text-right"><button onClick={() => setResponding(c)} className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10">{t('Respond')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {total > COMPLAINTS_PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-100 px-4 py-2.5 text-sm dark:border-surface-800">
            <span className="text-surface-500">{rangeStart}–{rangeEnd} {t('of')} {total}</span>
            <div className="flex items-center gap-2">
              <button
                className="rounded-lg border border-surface-200 px-3 py-1 disabled:opacity-40 dark:border-surface-700"
                onClick={() => setPage((pg) => Math.max(1, pg - 1))}
                disabled={safePage <= 1}
              >
                {t('Previous')}
              </button>
              <span className="text-surface-500">{t('Page')} {safePage} {t('of')} {totalPages}</span>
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
  const [saving, setSaving] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiUpdateComplaint(complaint.id, { status, response: response || undefined });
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
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label="Close"><X size={18} /></button>
        </div>
        <p className="rounded-lg bg-surface-50 p-3 text-sm text-surface-600 dark:bg-surface-800/50 dark:text-surface-300">{complaint.message}</p>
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
