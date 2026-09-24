import { useEffect, useMemo, useState, FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  CalendarCheck, GraduationCap, Users2, CalendarClock, CalendarRange, FileSpreadsheet, MessageSquareWarning,
  X, Loader2, CheckCircle2, AlertTriangle,
  Pencil, Trash2, ListFilter,
} from 'lucide-react';
import {
  apiListModules, apiListCourses, Course, Module,
  apiListClasses, ClassItem, apiListTeachers, Teacher,
  apiListCourseTeachers,
  apiUpdateCourse,
  apiListTeacherAttendance, apiMarkTeacherAttendance, TeacherAttendanceRecord, TeacherAttendanceStatus,
  apiListTimetable, apiCheckConflicts, TimetableSlot, ConflictCheck,
  apiListCalendarEvents, CalendarEvent,
  apiListComplaints, apiUpdateComplaint, Complaint, ComplaintStatus,
  apiListAllCourseTeachers, CourseTeacherAssignment, apiAssignCourseTeacher, apiRemoveCourseTeacher,
} from '../api';
import { StaffExams } from './ExamsPage';
import { classStudyYear, programmeCoursesFor } from './ClassesPage';
import { useModuleLabel } from '../hooks/useModuleLabel';
import { useI18n } from '../i18n';
import { useToast } from '../toast';
import { TeachersTab } from '../components/TeachersTab';
import { useAcademicYear } from '../academic-year';
import { useSubscription } from '../subscription';
import { Overlay, Modal, ConfirmModal } from '../components/ui/Modal';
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

      <CurrentAffectations courses={courses} classes={classes} teachers={teachers} reloadKey={reloadKey} onChanged={refreshAll} />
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

/**
 * Every affectation currently in force (feedback #433, "I want to see all the
 * current affectations").
 *
 * What was there before was a bare <ul> of `courses` carrying a teacher,
 * hard-capped at `.slice(0, 10)` with no count, no search and no empty state.
 * On iteam_university it rendered NOTHING AT ALL and said nothing about why:
 * that list reads `courses__course_teacher`, which is empty in that tenant
 * (0 of 842 courses carry a teacher), while the school's 112 real affectations
 * live in `classes__class_course_teacher` — the class+matière+professeur triple
 * written from the Classes page. So the one screen labelled "Affectation"
 * showed a blank space beneath the heading.
 *
 * Both sources are therefore listed, and the Class column is what tells them
 * apart: a class-level row names the class it applies to, a course-level one
 * says "All classes" because that is exactly what it means — the default
 * teacher for the matière, which is what the Assign control above writes.
 * Showing only one of the two would misreport the school's state either way.
 *
 * Each row is also EDITABLE (feedback #435, "what if I want to remove an
 * affectation ... I don't have the ability to do it"): the table listed the
 * school's 112 affectations with no way to act on any of them, while the
 * endpoints to change or drop one already existed and were reachable only from
 * other pages. No new server capability — the row just carries enough identity
 * to call the right one.
 */
/** Class-filter value standing for the course-level rows (the "All classes" ones). */
const COURSE_LEVEL = '__course_level__';

type AffectationRow = {
  key: string;
  courseName: string;
  teacherName: string;
  className: string | null;
  /* The two sources need DIFFERENT writes, so the row remembers which it is. */
  kind: 'class' | 'course';
  courseId: string;
  teacherId: string;
  classId: string | null;
};

function CurrentAffectations({ courses, classes, teachers, reloadKey, onChanged }: {
  courses: Course[];
  /** The selected year's classes — the affectation table is scoped through them. */
  classes: ClassItem[];
  teachers: Teacher[];
  reloadKey: number;
  onChanged: () => Promise<void>;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const { canWrite } = useSubscription();
  const [assignments, setAssignments] = useState<CourseTeacherAssignment[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  /* Feedback #444 added class/subject/teacher filters + a free-text search;
     feedback #398 ("I don't want to make search by enseignant or by matiere")
     removed all but the class filter — with the table grouped by class, the
     class is the only navigation a coordinator needs here. */
  const [classFilter, setClassFilter] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<AffectationRow | null>(null);
  const [removing, setRemoving] = useState<AffectationRow | null>(null);
  const [busy, setBusy] = useState(false);

  /*
   * Gated per ROW KIND, not once for the table: the two writes hit different
   * modules, so a role that may edit courses but not classes would otherwise be
   * shown a button guaranteed to 403.
   */
  const canWriteCourse = canWrite('courses');
  const canWriteClass = canWrite('classes');
  const mayEdit = (r: AffectationRow) => (r.kind === 'class' ? canWriteClass : canWriteCourse);
  const anyEditable = canWriteCourse || canWriteClass;

  useEffect(() => {
    let live = true;
    setLoadError(false);
    apiListAllCourseTeachers()
      .then((a) => { if (live) setAssignments(a); })
      .catch(() => { if (live) { setAssignments([]); setLoadError(true); } });
    return () => { live = false; };
  }, [reloadKey]);

  /*
   * One row per (matière, professeur) pair, because that is the unit a reader
   * is looking for — a course taught by three teachers is three affectations,
   * not one row listing three names that the search box then can't match.
   */
  const rows = useMemo<AffectationRow[]>(() => {
    const out: AffectationRow[] = [];
    /*
     * classes__class_course_teacher has no year column: an affectation belongs
     * to a year THROUGH its class. `classes` is already the header year's list
     * (the server's own per-year rule, so nothing is re-derived here), and a
     * row whose class is not in it belongs to another year. Course-level rows
     * need no such test — `courses` is year-scoped too, so they follow it.
     */
    const inYear = new Set(classes.map((c) => String(c.id)));
    for (const a of assignments ?? []) {
      if (!inYear.has(String(a.classId))) continue;
      out.push({
        key: `cct-${a.id}`,
        courseName: a.courseName ?? a.courseId,
        teacherName: a.teacherName ?? a.teacherId,
        className: a.className ?? a.classId,
        kind: 'class',
        courseId: String(a.courseId),
        teacherId: String(a.teacherId),
        classId: String(a.classId),
      });
    }
    for (const c of courses) {
      for (const tch of c.teachers ?? []) {
        out.push({
          key: `crs-${c.id}-${tch.id}`,
          courseName: c.name,
          teacherName: tch.name ?? tch.id,
          className: null,
          kind: 'course',
          courseId: String(c.id),
          teacherId: String(tch.id),
          classId: null,
        });
      }
    }
    return out.sort((a, b) => a.courseName.localeCompare(b.courseName) || a.teacherName.localeCompare(b.teacherName));
  }, [assignments, courses, classes]);

  /* The teacher set a course currently has — course-level writes must PRESERVE
     the co-teachers, since apiUpdateCourse REPLACES the whole set. */
  const teacherIdsOf = (courseId: string) =>
    (courses.find((c) => String(c.id) === courseId)?.teachers ?? []).map((x) => String(x.id));

  async function applyChange(row: AffectationRow, newTeacherId: string) {
    if (row.kind === 'class') {
      // Upserts on (class_id, course_id), so assigning again IS the reassign.
      await apiAssignCourseTeacher(row.classId!, { courseId: row.courseId, teacherId: newTeacherId });
    } else {
      const next = teacherIdsOf(row.courseId).map((id) => (id === row.teacherId ? newTeacherId : id));
      await apiUpdateCourse(row.courseId, { teacherIds: [...new Set(next)] });
    }
  }

  async function applyRemove(row: AffectationRow) {
    if (row.kind === 'class') {
      await apiRemoveCourseTeacher(row.classId!, row.courseId);
    } else {
      await apiUpdateCourse(row.courseId, { teacherIds: teacherIdsOf(row.courseId).filter((id) => id !== row.teacherId) });
    }
  }

  async function run(fn: () => Promise<void>, okMessage: string) {
    setBusy(true);
    try {
      await fn();
      toast(okMessage, 'success');
      setEditing(null);
      setRemoving(null);
      await onChanged();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  /*
   * The filter lists are built from the ROWS, not from the tenant's catalogues:
   * an option that matches nothing is worse than no option, and this tenant has
   * 240 teachers / 842 matières against 112 affectations. Same reason the
   * pickers are EntityPickers — the lists are short but not guaranteed short.
   */
  const classOptions = useMemo(() => {
    const cls = new Map<string, { label: string; count: number }>();
    let courseLevel = 0;
    for (const r of rows) {
      if (r.classId) {
        const cur = cls.get(r.classId);
        cls.set(r.classId, { label: r.className ?? r.classId, count: (cur?.count ?? 0) + 1 });
      } else courseLevel += 1;
    }
    const opts = [...cls].map(([id, v]) => ({ id, label: v.label, count: v.count })).sort((a, b) => a.label.localeCompare(b.label));
    // Course-level rows apply to every class, so they get their own entry
    // rather than being silently unreachable from the Class filter.
    if (courseLevel > 0) opts.push({ id: COURSE_LEVEL, label: t('All classes'), count: courseLevel });
    return opts;
  }, [rows, t]);
  /* Feedback #399 ("select the class with a better way"): one chip per class
     with its count, a click away — a type-ahead picker is the right control
     for 188 cohorts, not for the dozen that carry affectations. The picker
     stays as the fallback past that size. */
  const CHIP_LIMIT = 40;

  const filtered = classFilter !== '';
  const matching = rows.filter((r) =>
    classFilter === '' || (classFilter === COURSE_LEVEL ? r.classId === null : r.classId === classFilter),
  );
  /*
   * Feedback #397 ("improve this page"): grouped BY CLASS. The flat list was
   * sorted by matière, so "Administration des systèmes" appeared four times in
   * a row for four classes and a reader had to scan the third column to tell
   * them apart — while the question is always "what does THIS class have?".
   * Course-level defaults ("All classes") form the last group. Pagination is
   * by class, so a group is never cut in two across pages.
   */
  const groups = useMemo(() => {
    const byClass = new Map<string, { id: string; name: string | null; rows: AffectationRow[] }>();
    for (const r of matching) {
      const id = r.classId ?? COURSE_LEVEL;
      const g = byClass.get(id) ?? { id, name: r.className, rows: [] };
      g.rows.push(r);
      byClass.set(id, g);
    }
    const out = [...byClass.values()];
    for (const g of out) g.rows.sort((a, b) => a.courseName.localeCompare(b.courseName) || a.teacherName.localeCompare(b.teacherName));
    return out.sort((a, b) => {
      if (a.id === COURSE_LEVEL) return 1;
      if (b.id === COURSE_LEVEL) return -1;
      return (a.name ?? '').localeCompare(b.name ?? '');
    });
  }, [matching]);
  const PAGE_SIZE = 10;
  const GROUPS_PER_PAGE = 5;
  const totalPages = Math.max(1, Math.ceil(groups.length / GROUPS_PER_PAGE));
  const safePage = Math.min(page, totalPages);
  const pageGroups = groups.slice((safePage - 1) * GROUPS_PER_PAGE, safePage * GROUPS_PER_PAGE);
  const rangeStart = groups.length === 0 ? 0 : (safePage - 1) * GROUPS_PER_PAGE + 1;
  const rangeEnd = Math.min(safePage * GROUPS_PER_PAGE, groups.length);
  useEffect(() => { setPage(1); }, [classFilter]);

  return (
    <div className="card">
      <div className="mb-3 flex flex-wrap items-baseline gap-2">
        <h3 className="text-sm font-semibold">{t('Current affectations')}</h3>
        {assignments !== null && <span className="text-sm text-surface-500">({rows.length})</span>}
      </div>

      {/*
        One toolbar on its own tinted bar, explicitly labelled "Filtrer par …"
        (feedback #446) so it cannot be mistaken for a second copy of the
        Assign form above. Only the class filter remains (feedback #398).
      */}
      {rows.length > PAGE_SIZE && (
        <div className="mb-3 rounded-lg bg-surface-50 p-3 dark:bg-surface-800/40">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-surface-400">
              <ListFilter size={13} /> {t('Filter')}
            </p>
            {filtered && (
              <button
                type="button"
                onClick={() => setClassFilter('')}
                className="rounded px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10"
              >
                {t('Reset filters')}
              </button>
            )}
          </div>
          {classOptions.length <= CHIP_LIMIT ? (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('Filter by class')}>
              {[{ id: '', label: t('Every class'), count: rows.length }, ...classOptions].map((o) => {
                const active = classFilter === o.id;
                return (
                  <button
                    key={o.id || '__all__'}
                    type="button"
                    onClick={() => setClassFilter(o.id)}
                    aria-pressed={active}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                      active
                        ? 'border-brand-600 bg-brand-600 text-white dark:border-brand-500 dark:bg-brand-500'
                        : 'border-surface-200 bg-white text-surface-700 hover:border-brand-300 hover:bg-brand-50 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-200 dark:hover:border-brand-500/40 dark:hover:bg-brand-500/10'
                    }`}
                  >
                    {o.label}
                    <span className={`rounded-full px-1.5 text-[11px] tabular-nums ${active ? 'bg-white/20' : 'bg-surface-100 text-surface-500 dark:bg-surface-800 dark:text-surface-400'}`}>{o.count}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="sm:max-w-sm">
              <EntityPicker
                label={t('Filter by class')}
                options={classOptions}
                value={classFilter}
                onChange={setClassFilter}
                placeholder={t('All classes')}
                emptyText={t('No class matches that search.')}
              />
            </div>
          )}
        </div>
      )}

      {assignments === null ? (
        <p className="py-6 text-center text-sm text-surface-400"><Loader2 size={14} className="mr-1.5 inline animate-spin" />{t('Loading…')}</p>
      ) : matching.length === 0 ? (
        <p className="py-6 text-center text-sm text-surface-400">
          {loadError ? t('Failed to load affectations.') : filtered ? t('No affectation matches that search.') : t('No affectation recorded yet.')}
        </p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                  <th className="py-1.5 pr-3 font-medium">{t('Course')}</th>
                  <th className="py-1.5 pr-3 font-medium">{t('Teacher')}</th>
                  {anyEditable && <th className="w-20 py-1.5 text-right font-medium">{t('Actions')}</th>}
                </tr>
              </thead>
              {pageGroups.map((g) => (
                <tbody key={g.id}>
                  <tr className="bg-surface-50 dark:bg-surface-800/40">
                    <th colSpan={anyEditable ? 3 : 2} scope="colgroup" className="px-2 py-1.5 text-left text-sm font-semibold text-surface-800 dark:text-surface-100">
                      {g.id === COURSE_LEVEL ? <span className="text-surface-500">{t('All classes')}</span> : g.name ?? g.id}
                      <span className="ml-2 text-xs font-normal text-surface-500">{t('{n} affectation(s)').replace('{n}', String(g.rows.length))}</span>
                    </th>
                  </tr>
                  {g.rows.map((r) => (
                    <tr key={r.key} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                      <td className="py-1.5 pl-2 pr-3">{r.courseName}</td>
                      <td className="py-1.5 pr-3 text-surface-500">{r.teacherName}</td>
                      {anyEditable && (
                        <td className="py-1.5 text-right">
                          {mayEdit(r) && (
                            <div className="flex justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => setEditing(r)}
                                className="rounded p-1 text-surface-400 hover:bg-surface-100 hover:text-surface-700 dark:hover:bg-surface-800 dark:hover:text-surface-200"
                                title={t('Change teacher')}
                                aria-label={t('Change teacher')}
                              >
                                <Pencil size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={() => setRemoving(r)}
                                className="rounded p-1 text-surface-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10"
                                title={t('Remove affectation')}
                                aria-label={t('Remove affectation')}
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
          {groups.length > GROUPS_PER_PAGE && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-3 text-sm">
              <span className="text-surface-500">
                {t('Classes {a}–{b} of {n}').replace('{a}', String(rangeStart)).replace('{b}', String(rangeEnd)).replace('{n}', String(groups.length))}
                {' · '}{matching.length} {t('affectations')}
                {filtered && ` (${t('filtered from')} ${rows.length})`}
              </span>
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
        </>
      )}

      {editing && (
        <ChangeTeacherModal
          row={editing}
          teachers={teachers}
          busy={busy}
          onClose={() => setEditing(null)}
          onSave={(id) => void run(() => applyChange(editing, id), t('Affectation updated'))}
        />
      )}

      {removing && (
        <ConfirmModal
          title={t('Remove this affectation?')}
          description={`${removing.courseName} · ${removing.teacherName}${removing.className ? ` · ${removing.className}` : ` · ${t('All classes')}`}`}
          confirmLabel={t('Remove')}
          busy={busy}
          onConfirm={() => void run(() => applyRemove(removing), t('Affectation removed'))}
          onClose={() => setRemoving(null)}
        />
      )}
    </div>
  );
}

/**
 * Reassign one affectation. A picker rather than a <select>: this tenant has
 * 240 teachers, the same reason StudentPicker/EntityPicker exist at all.
 *
 * It changes only the TEACHER — the matière and the class are the row's
 * identity, and editing those would be creating a different affectation, which
 * is what the Assign control above already does.
 */
function ChangeTeacherModal({ row, teachers, busy, onClose, onSave }: {
  row: AffectationRow;
  teachers: Teacher[];
  busy: boolean;
  onClose: () => void;
  onSave: (teacherId: string) => void;
}) {
  const { t } = useI18n();
  const [teacherId, setTeacherId] = useState(row.teacherId);
  const options = useMemo(
    () => teachers.map((x) => ({ id: String(x.id), label: x.name, hint: x.email ?? null })),
    [teachers],
  );
  return (
    <Modal
      title={t('Change teacher')}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>{t('Cancel')}</button>
          <button
            type="button"
            className="btn-primary"
            disabled={busy || !teacherId || teacherId === row.teacherId}
            onClick={() => onSave(teacherId)}
          >
            {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{t('Save')}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-surface-400">{t('Course')}</dt><dd>{row.courseName}</dd>
          <dt className="text-surface-400">{t('Class')}</dt><dd>{row.className ?? t('All classes')}</dd>
        </dl>
        <EntityPicker
          label={t('Teacher')}
          options={options}
          value={teacherId}
          onChange={setTeacherId}
          placeholder={t('Search teachers…')}
          emptyText={t('No teacher matches that search.')}
        />
      </div>
    </Modal>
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
