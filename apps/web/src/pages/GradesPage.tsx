import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { ClipboardList, Loader2, Save, History, X, Download, Upload, FileUp, CheckCircle2, XCircle, Search, AlertTriangle, Users, ChevronRight } from 'lucide-react';
import {
  apiListClasses,
  apiListCourseTeachers,
  apiGetCourse,
  apiGetClassStudents,
  apiGradesByClass,
  apiGradesByStudent,
  apiBulkCreateGrades,
  apiUpdateGrade,
  apiDeleteGrade,
  apiListTeachers,
  apiStudentGrades,
  apiParentChildGrades,
  apiAuthMe,
  apiClassAverage,
  apiPublishResults,
  apiGetPublication,
  apiAnalyzeImport,
  apiExecuteImport,
  gradeReportPdfUrl,
  weightedAverage,
  ClassItem,
  CourseTeacherAssignment,
  RosterStudent,
  Grade,
  GradeCategory,
  ClassAverage,
  Publication,
  ImportAnalysis,
  ImportResult,
} from '../api';
import { useI18n } from '../i18n';
import { useSubscription } from '../subscription';
import { useModuleLabel } from '../hooks/useModuleLabel';
import { useAcademicYear } from '../academic-year';
import { downloadCsv } from '../utils/exportCsv';
import { useAuth } from '../auth';
import { useChild } from '../child-context';
import { Overlay, modalHost } from '../components/ui/Modal';
import { ClassAverages } from '../components/ClassAverages';

const fmt = (n: number | null) => (n === null ? '—' : n.toFixed(2));

/**
 * Grades workspace: pick a class → see its roster with each student's existing
 * grades + average → enter a value/coefficient per student and save them all at
 * once (bulk). A per-student history modal shows every grade + overall average.
 *
 * Teacher View: if the logged-in user's email matches a teacher, the class list
 * is filtered to that teacher's classes; otherwise all classes are shown.
 */
/**
 * One route, two views — same split as AttendancePage.
 *
 * The staff view is a bulk grade-ENTRY workspace: pick a class, then type a mark
 * for every student on the roster. A learner is asking the opposite question
 * ("what did I get?"), and the staff page cannot answer it: its class picker is
 * empty for them, and it calls apiListTeachers() on mount, which 403s for a
 * Student and paints a "your role has no access" banner over a page they were
 * just invited into by the sidebar.
 *
 * Branching here — before the staff effects run — is what stops those calls,
 * rather than hiding their fallout.
 */
export function GradesPage() {
  const { user } = useAuth();
  const moduleTitle = useModuleLabel('grades');
  const learner = user?.role === 'Student' || user?.role === 'Parent';
  return learner ? <MyGrades moduleTitle={moduleTitle} /> : <StaffGrades moduleTitle={moduleTitle} />;
}

/** Read-only marks for the signed-in student, or the selected child. */
function MyGrades({ moduleTitle }: { moduleTitle: string }) {
  const { t } = useI18n();
  const { isParent, selectedChildId, children } = useChild();
  const { academicYearId } = useAcademicYear();
  const [grades, setGrades] = useState<Grade[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setGrades(null);
    setError(null);
    // Self-scoped reads (portal endpoints, retained when the portal UI went).
    // Identity comes from the JWT, so a student never needs their own id —
    // they cannot read /students at all.
    const load = isParent
      ? (selectedChildId ? apiParentChildGrades(selectedChildId, academicYearId).then((r) => r.grades) : Promise.resolve([] as Grade[]))
      : apiStudentGrades(academicYearId).then((r) => r.grades);
    load
      .then((rows) => { if (live) setGrades(rows); })
      .catch((e) => { if (live) { setError((e as Error).message); setGrades([]); } });
    return () => { live = false; };
  }, [isParent, selectedChildId, academicYearId]);

  const average = useMemo(() => (grades && grades.length ? weightedAverage(grades) : null), [grades]);

  // Group by class so a learner reads "Maths: 14, 16" rather than a flat list.
  const byClass = useMemo(() => {
    const m = new Map<string, Grade[]>();
    for (const g of grades ?? []) {
      const key = g.class_name ?? g.course_name ?? `#${g.class_id}`;
      m.set(key, [...(m.get(key) ?? []), g]);
    }
    return [...m.entries()];
  }, [grades]);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{moduleTitle}</h1>
        <p className="mt-1 text-surface-500">
          {isParent ? "Your children's marks, by class." : 'Your marks, by class.'}
        </p>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      {isParent && children.length === 0 && (
        <div className="card py-10 text-center text-sm text-surface-500">
          No children are linked to your account yet. Contact the school to link them.
        </div>
      )}

      {average !== null && (
        <div className="card">
          <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Overall average')}</p>
          <p className="mt-1 text-2xl font-bold text-brand-700 dark:text-brand-300">{average.toFixed(2)}/20</p>
        </div>
      )}

      {grades === null ? (
        <div className="card flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
      ) : grades.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 py-12 text-center">
          <ClipboardList size={26} className="text-surface-400" />
          <p className="text-sm text-surface-500">{t('No grades yet.')}</p>
        </div>
      ) : (
        byClass.map(([className, rows]) => (
          <div key={className} className="card p-0 overflow-hidden">
            <div className="flex items-center justify-between border-b border-surface-200 px-4 py-3 dark:border-surface-800">
              <p className="font-semibold">{className}</p>
              <p className="text-sm text-surface-500">
                {t('Avg')} <span className="font-semibold text-surface-800 dark:text-surface-200">{weightedAverage(rows)?.toFixed(2) ?? '—'}</span>
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                    <th className="px-4 py-2.5 font-medium">{t('Type')}</th>
                    <th className="px-4 py-2.5 font-medium">{t('Value')}</th>
                    <th className="px-4 py-2.5 font-medium">{t('Coef')}</th>
                    <th className="px-4 py-2.5 font-medium">{t('Date')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((g) => (
                    <tr key={g.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                      <td className="px-4 py-2.5 text-surface-600 dark:text-surface-300">{g.type ?? g.category ?? '—'}</td>
                      <td className="px-4 py-2.5 font-semibold">{g.value}</td>
                      <td className="px-4 py-2.5 text-surface-500">{g.coefficient}</td>
                      <td className="px-4 py-2.5 text-surface-500">{g.date?.slice(0, 10) ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}
    </div>
  );
}

/**
 * The mark's CATEGORY (what deliberation weights it as) follows from its Type,
 * so the entry form asks one question instead of two that must agree. Quizzes
 * and homework are continuous assessment; anything else maps to itself.
 */
/**
 * Marks and coefficients are typed as TEXT with a decimal keypad, not number
 * inputs (feedback #459): a French teacher types "12,5", which Firefox keeps on
 * screen while reporting an EMPTY value (the grade silently vanished: "0 / 20
 * saisies") and Chrome turns into "125". Accept both separators.
 */
const decimalInput = (v: string): string => v.replace(/,/g, '.').replace(/[^0-9.]/g, '');

function categoryForType(type: string): GradeCategory {
  switch (type) {
    case 'exam': return 'exam';
    case 'tp': return 'tp';
    case 'ds': return 'ds';
    case 'project': return 'project';
    default: return 'cc';
  }
}

function StaffGrades({ moduleTitle }: { moduleTitle: string }) {
  // Students/parents never reach this component (see GradesPage above);
  // `canWrite` still gates a read-only staff role such as a restricted Manager.
  const canWriteFeature = useSubscription().canWrite('grades');
  const { t } = useI18n();
  // Bulk import hits the backend's generic ImportController, which is
  // Admin-only (@Roles('Admin')) — the button mirrors that instead of 403ing.
  const { user } = useAuth();
  const [showImport, setShowImport] = useState(false);
  // Grades are scoped to the header's selected year: the class list, the marks
  // shown per class, the bulk-save and the history modal all carry it.
  const { academicYearId } = useAcademicYear();
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [myTeacherId, setMyTeacherId] = useState<string | null>(null);
  const [selected, setSelected] = useState('');
  // The SUBJECT being graded (feedback #439): a class takes many matières, so
  // the class alone cannot say which one a mark is for. Options are the class's
  // (classe, matière, enseignant) affectations — for a teacher only their own.
  const [subjects, setSubjects] = useState<Array<{ id: string; name: string; coefficient: number | null }>>([]);
  const [selectedCourse, setSelectedCourse] = useState('');
  const [roster, setRoster] = useState<RosterStudent[]>([]);
  const [grades, setGrades] = useState<Grade[]>([]);
  // Exam marks are the pedagogical service's, not the teacher's (feedback #517): a teacher starts on CC and is not offered Exam.
  const isTeacher = user?.role === 'Teacher';
  const [batchType, setBatchType] = useState(user?.role === 'Teacher' ? 'cc' : 'exam');
  const [batchSemester, setBatchSemester] = useState('S1');
  // Weight of THIS test inside the subject's average (feedback #443) — one value
  // for the whole batch. The SUBJECT's coefficient (on the course) is a
  // different thing: it weighs the subject against the others at deliberation,
  // so it is shown for information only and never stamped onto a mark.
  const [testCoef, setTestCoef] = useState('1');
  const [inputs, setInputs] = useState<Record<string, { value: string }>>({});
  const [studentQuery, setStudentQuery] = useState('');
  // An existing mark being corrected (feedback #444 — value / coefficient / delete).
  const [editing, setEditing] = useState<{ grade: Grade; student: RosterStudent } | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<RosterStudent | null>(null);
  const [classAvg, setClassAvg] = useState<ClassAverage | null>(null);
  const [publication, setPublication] = useState<Publication | null>(null);
  const [averaging, setAveraging] = useState(false);
  const [classesLoaded, setClassesLoaded] = useState(false);

  /**
   * Per-CLASS export: one row per (student, grade) for the selected class, which
   * is the shape a teacher pastes into their own marks spreadsheet. Exporting
   * the on-screen entry GRID instead would give a matrix that is awkward to
   * filter or pivot once it is in Excel.
   */
  const exportClassCsv = () => {
    const cls = classes.find((c) => String(c.id) === String(selected));
    const nameOf = new Map(roster.map((r) => [String(r.id), r.name]));
    downloadCsv(`grades-${(cls?.name ?? 'class').replace(/[^\w-]+/g, '_')}`, shownGrades, [
      { header: 'Student', value: (g) => nameOf.get(String(g.student_id)) ?? g.student_name ?? g.student_id },
      { header: 'Class', value: (g) => g.class_name ?? cls?.name ?? '' },
      { header: 'Course', value: (g) => g.course_name },
      { header: 'Type', value: (g) => g.type },
      { header: 'Category', value: (g) => g.category },
      { header: 'Value', value: (g) => g.value },
      { header: 'Coefficient', value: (g) => g.coefficient },
      { header: 'Date', value: (g) => g.date },
    ]);
  };

  // Load classes + resolve "am I a teacher?" for the Teacher-View filter.
  useEffect(() => {
    setClassesLoaded(false);
    (async () => {
      try {
        const [cls, me, teachers] = await Promise.all([apiListClasses(academicYearId), apiAuthMe(), apiListTeachers({ academicYearId })]);
        setClasses(cls);
        const mine = teachers.find((t) => t.email === me.email);
        setMyTeacherId(mine ? mine.id : null);
        setClassesLoaded(true);
      } catch (e) {
        setError((e as Error).message);
      }
    })();
  }, [academicYearId]);

  // No client-side "my classes" filter: GET /classes is ALREADY scoped to the
  // classes a teacher teaches (ScopeService — incl. the per-subject
  // (classe, matière, enseignant) affectations). The old filter kept only rows
  // whose legacy `teacher_id` scalar named the teacher, which is always empty
  // on a cohort (iteam_university) — so every teacher saw an EMPTY class
  // picker and could not reach their grades at all (feedback #437).
  const visibleClasses = classes;

  // The class picker: with ~100 classes a flat grid is a scroll hunt, so it is
  // searchable (name / filière) and grouped by filière, each group headed by its
  // programme and class count (feedback #474).
  const [classQuery, setClassQuery] = useState('');
  const classGroups = useMemo(() => {
    const q = classQuery.trim().toLowerCase();
    const groups = new Map<string, ClassItem[]>();
    for (const c of visibleClasses) {
      if (q && !`${c.name} ${c.program_name ?? ''} ${c.level ?? ''}`.toLowerCase().includes(q)) continue;
      const key = c.program_name || '';
      groups.set(key, [...(groups.get(key) ?? []), c]);
    }
    return [...groups.entries()]
      .map(([program, list]) => ({ program, list: [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })) }))
      .sort((a, b) => (a.program === '' ? 1 : b.program === '' ? -1 : a.program.localeCompare(b.program)));
  }, [visibleClasses, classQuery]);

  // A teacher with ONE class for the year lands straight on its roster instead
  // of an empty page behind a one-option dropdown (#458). Runs after the
  // "am I a teacher" lookup so the subject list is filtered to theirs.
  useEffect(() => {
    if (classesLoaded && !selected && visibleClasses.length === 1) void loadClass(String(visibleClasses[0].id));
  }, [classesLoaded, visibleClasses]); // eslint-disable-line react-hooks/exhaustive-deps

  // Every teacher may enter grades for the classes they teach (product-owner
  // decision on feedback #438 — the old vacataire-only rule left 228 of 239
  // iteam teachers with greyed-out boxes). Class authority is still enforced
  // server-side by ScopeService.assertClass; this is only the feature gate.
  const mayWrite = canWriteFeature;

  /** Typed-but-unsaved marks are lost on a class/subject switch — ask first (#458). */
  function confirmDiscard(): boolean {
    const pending = Object.values(inputs).filter((v) => v.value.trim() !== '').length;
    return pending === 0 || window.confirm(t('You have unsaved grades. Switch anyway and discard them?'));
  }

  async function loadClass(classId: string) {
    setSelected(classId);
    setSubjects([]);
    setSelectedCourse('');
    setInputs({});
    setStudentQuery('');
    setError(null);
    setClassAvg(null);
    setPublication(null);
    if (!classId) {
      setRoster([]);
      setGrades([]);
      return;
    }
    setLoading(true);
    try {
      const [r, g, affectations] = await Promise.all([
        apiGetClassStudents(classId),
        apiGradesByClass(classId, academicYearId),
        apiListCourseTeachers(classId).catch(() => [] as CourseTeacherAssignment[]),
      ]);
      setRoster(r);
      setGrades(g);
      // A teacher sees the subjects THEY teach in this class; if none names them
      // (e.g. authority via a course-level assignment) every subject is offered.
      const mine = myTeacherId ? affectations.filter((a) => String(a.teacherId) === String(myTeacherId)) : [];
      const pool = mine.length ? mine : affectations;
      const unique = [...new Map(pool.map((a) => [String(a.courseId), { id: String(a.courseId), name: a.courseName ?? `#${a.courseId}` }])).values()]
        .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
      // The subject's coefficient is set ONCE on the course (fiche matière) and
      // applied to every mark entered for it — teachers no longer retype it per
      // student (feedback #440). Best-effort: unreadable → null → server default 1.
      const withCoef = await Promise.all(
        unique.map(async (c) => ({ ...c, coefficient: await apiGetCourse(c.id).then((co) => co.coefficient ?? null).catch(() => null) })),
      );
      setSubjects(withCoef);
      if (withCoef.length === 1) setSelectedCourse(withCoef[0].id);
      apiGetPublication(classId).then((ps) => setPublication(ps?.[0] ?? null)).catch(() => undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function computeClassAverage() {
    if (!selected) return;
    setAveraging(true);
    setError(null);
    try {
      setClassAvg(await apiClassAverage(selected, academicYearId));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAveraging(false);
    }
  }

  async function togglePublication() {
    if (!selected) return;
    setError(null);
    try {
      const next = await apiPublishResults(selected, !publication?.published);
      setPublication(next);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  // With a subject chosen, "existing grades" means that subject's marks only.
  const shownGrades = useMemo(
    () => (selectedCourse ? grades.filter((g) => String(g.course_id ?? '') === selectedCourse) : grades),
    [grades, selectedCourse],
  );
  const gradesByStudent = useMemo(() => {
    const m = new Map<string, Grade[]>();
    for (const g of shownGrades) {
      const arr = m.get(String(g.student_id)) ?? [];
      arr.push(g);
      m.set(String(g.student_id), arr);
    }
    return m;
  }, [shownGrades]);

  function setInput(studentId: string, v: string) {
    setInputs((prev) => ({ ...prev, [studentId]: { value: v } }));
  }
  const subjectCoefficient = subjects.find((c) => c.id === selectedCourse)?.coefficient ?? null;

  // Entry-grid helpers (feedback #442).
  const TYPE_LABELS: Record<string, string> = { exam: t('Exam'), cc: 'CC', tp: 'TP', ds: 'DS', quiz: t('Quiz'), homework: t('Homework'), project: t('Project') };
  const typeLabel = (type: string | null) => (type ? TYPE_LABELS[type.toLowerCase()] ?? type : t('Grade'));
  const invalidValue = (v: string) => v.trim() !== '' && (Number.isNaN(Number(v)) || Number(v) < 0 || Number(v) > 20);
  const entered = Object.values(inputs).filter((v) => v.value.trim() !== '').length;
  const invalidCount = Object.values(inputs).filter((v) => invalidValue(v.value)).length;
  const q = studentQuery.trim().toLowerCase();
  const shownRoster = q ? roster.filter((r) => `${r.name ?? ''} ${r.email ?? ''}`.toLowerCase().includes(q)) : roster;
  /** Enter in a mark field jumps to the next student's field, like a spreadsheet. */
  function focusNext(index: number) {
    const next = document.querySelector<HTMLInputElement>(`input[data-grade-row="${index + 1}"]`);
    next?.focus();
    next?.select();
  }

  async function saveAll() {
    if (!(Number(testCoef) > 0)) {
      setError(t('The test coefficient must be a number greater than 0.'));
      return;
    }
    if (invalidCount > 0) {
      setError(t('Some grades are outside 0–20. Correct the highlighted fields.'));
      return;
    }
    const items = Object.entries(inputs)
      .filter(([, v]) => v.value.trim() !== '' && !Number.isNaN(Number(v.value)))
      .map(([studentId, v]) => ({
        studentId,
        value: Number(v.value),
        coefficient: Number(testCoef) > 0 ? Number(testCoef) : undefined,
      }));
    if (items.length === 0) {
      setError(t('Enter at least one grade value.'));
      return;
    }
    if (subjects.length > 0 && !selectedCourse) {
      setError(t('Choose the subject these grades are for.'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiBulkCreateGrades({
        classId: selected,
        courseId: selectedCourse || undefined,
        type: batchType.trim() || undefined,
        category: categoryForType(batchType),
        semester: batchSemester,
        teacherId: myTeacherId ?? undefined,
        academicYearId,
        grades: items,
      });
      setInputs({});
      const g = await apiGradesByClass(selected, academicYearId);
      setGrades(g);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{moduleTitle}</h1>
        <p className="mt-1 text-surface-500">
          {t('Select a class, then enter a grade for each student and save them all at once.')}
        </p>
      </div>

      {/* Two rows (feedback #441): the four pickers on ONE aligned grid — a
          helper line under one of them used to push it out of line — then a
          footer with the subject's coefficient on the left and the actions on
          the right, instead of buttons wrapping into a ragged second row. */}
      <div className="card space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_9rem_6rem]">
        <div className="min-w-0">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Class')}</label>
          <select className="field" value={selected} onChange={(e) => { if (confirmDiscard()) void loadClass(e.target.value); }}>
            {/* An empty list used to show only "Select a class…", which read as a
                broken picker (#437) — say why there is nothing to pick. */}
            <option value="">{visibleClasses.length === 0 ? t('No class for this academic year') : t('Select a class…')}</option>
            {visibleClasses.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
          <div className="min-w-0">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Graded subject')}</label>
            <select
              className="field"
              value={selectedCourse}
              onChange={(e) => { if (confirmDiscard()) { setSelectedCourse(e.target.value); setInputs({}); } }}
              disabled={!selected || subjects.length === 0}
            >
              <option value="">{!selected ? t('Select a class first') : subjects.length === 0 ? t('No subject assigned to this class') : t('Select a subject…')}</option>
              {subjects.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Type')}</label>
          <select className="field" value={batchType} onChange={(e) => setBatchType(e.target.value)}>
            {!isTeacher && <option value="exam">{t('Exam')}</option>}
            <option value="cc">CC</option>
            <option value="ds">DS</option>
            <option value="tp">TP</option>
            <option value="quiz">{t('Quiz')}</option>
            <option value="homework">{t('Homework')}</option>
            <option value="project">{t('Project')}</option>
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Semester')}</label>
          <select className="field" value={batchSemester} onChange={(e) => setBatchSemester(e.target.value)}>
            <option value="S1">S1</option>
            <option value="S2">S2</option>
          </select>
        </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-100 pt-4 dark:border-surface-800">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-surface-500">
            <label className="inline-flex items-center gap-2">
              <span className="font-medium text-surface-700 dark:text-surface-300">{t('Test coefficient')}</span>
              <input
                className="field h-9 w-20 tabular-nums"
                type="text"
                inputMode="decimal"
                value={testCoef}
                onChange={(e) => setTestCoef(decimalInput(e.target.value))}
                disabled={!mayWrite}
                title={t('Weight of this test in the subject average (applied to every mark of this entry).')}
              />
            </label>
            {selectedCourse ? (
              <span title={t('Set on the subject; it weighs the subject against the others at deliberation.')}>
                {t('Subject coefficient')} :{' '}
                <span className="rounded-md bg-surface-100 px-2 py-0.5 font-semibold tabular-nums text-surface-700 dark:bg-surface-800 dark:text-surface-200">{subjectCoefficient ?? 1}</span>
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
          {/* Export is available to any staff caller, including a read-only
              Manager — reading marks out is not a write. */}
          <button
            className="inline-flex items-center rounded-lg border border-surface-200 px-3 py-2.5 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800"
            onClick={exportClassCsv}
            disabled={!selected || shownGrades.length === 0}
            title="Download this class's grades as a CSV (opens in Excel)"
          >
            <Download size={16} className="mr-1.5" /> {t('Export')}
          </button>
          {user?.role === 'Admin' && (
            <button
              className="inline-flex items-center rounded-lg border border-surface-200 px-3 py-2.5 text-sm font-semibold hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800"
              onClick={() => setShowImport(true)}
              title="Bulk-import grades from a CSV/Excel file"
            >
              <Upload size={16} className="mr-1.5" /> {t('Import Grades')}
            </button>
          )}
          {mayWrite && (
            <button className="btn-primary" onClick={saveAll} disabled={!selected || saving || (subjects.length > 0 && !selectedCourse)}>
              {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Save size={16} className="mr-1.5" />}
              {t('Save all grades')}
            </button>
          )}
        </div>
        </div>
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      {/* overflow-clip, not -hidden: hidden makes this a scroll container and
          the sticky save bar below would stick to the card, not the viewport. */}
      <div className="card p-0 overflow-clip">
        {!selected ? (
          visibleClasses.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-12 text-center">
              <ClipboardList size={26} className="text-surface-400" />
              <p className="text-sm text-surface-500">{classesLoaded ? t('No class for this academic year') : t('Loading…')}</p>
            </div>
          ) : (
            // One click per class instead of a dropdown-then-wait (#458).
            <div className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm font-medium text-surface-600 dark:text-surface-300">{t('Pick a class to enter grades.')}</p>
                <div className="relative w-full sm:w-72">
                  <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
                  <input
                    className="field h-9 w-full pl-9"
                    placeholder={t('Search a class or programme…')}
                    value={classQuery}
                    onChange={(e) => setClassQuery(e.target.value)}
                  />
                </div>
              </div>
              {classGroups.length === 0 && (
                <p className="py-8 text-center text-sm text-surface-500">{t('No class matches your search.')}</p>
              )}
              {classGroups.map((g) => (
                <section key={g.program || 'none'} className="space-y-2">
                  <h3 className="flex items-baseline gap-2 text-sm font-semibold text-surface-700 dark:text-surface-200">
                    <span data-no-translate>{g.program || t('Other classes')}</span>
                    <span className="rounded-full bg-surface-100 px-2 py-0.5 text-xs font-medium text-surface-500 dark:bg-surface-800">{g.list.length}</span>
                  </h3>
                  <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                    {g.list.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => void loadClass(String(c.id))}
                        className="group flex items-center gap-3 rounded-xl border border-surface-200 p-3 text-left transition hover:border-brand-300 hover:bg-brand-50/50 dark:border-surface-700 dark:hover:border-brand-500/40 dark:hover:bg-brand-500/5"
                      >
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
                          <Users size={16} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block font-semibold leading-snug" data-no-translate>{c.name}</span>
                          <span className="block text-xs text-surface-500">
                            {c.student_count ? `${c.student_count} ${t(c.student_count === 1 ? 'student' : 'students')}` : t('No students yet')}
                          </span>
                        </span>
                        <ChevronRight size={16} className="shrink-0 text-surface-300 transition group-hover:translate-x-0.5 group-hover:text-brand-500" />
                      </button>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )
        ) : loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500">
            <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
          </div>
        ) : roster.length === 0 ? (
          <div className="py-12 text-center text-sm text-surface-500">{t('No students enrolled in this class.')}</div>
        ) : (
          <>
            {/* Grid toolbar: find a student + how far the entry has got. */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-surface-200 px-4 py-3 dark:border-surface-800">
              <div className="relative min-w-[14rem] flex-1 sm:max-w-xs">
                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
                <input
                  className="field h-9 w-full pl-9"
                  placeholder={t('Find a student…')}
                  value={studentQuery}
                  onChange={(e) => setStudentQuery(e.target.value)}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full bg-surface-100 px-2.5 py-1 font-semibold tabular-nums text-surface-600 dark:bg-surface-800 dark:text-surface-300">
                  {entered} / {roster.length} {t('entered')}
                </span>
                {invalidCount > 0 && (
                  <span className="rounded-full bg-red-50 px-2.5 py-1 font-semibold text-red-700 dark:bg-red-500/10 dark:text-red-300">
                    {invalidCount} {t('out of range')}
                  </span>
                )}
                {entered > 0 && invalidCount === 0 && (
                  <span className="rounded-full bg-amber-50 px-2.5 py-1 font-semibold text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">{t('Not saved yet')}</span>
                )}
              </div>
            </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="w-10 px-4 py-3 font-medium">#</th>
                  <th className="px-4 py-3 font-medium">{t('Student')}</th>
                  <th className="px-4 py-3 font-medium">{t('Existing grades')}</th>
                  <th className="px-4 py-3 font-medium">{t('Avg')}</th>
                  <th className="px-4 py-3 font-medium">{t('New value')} <span className="font-normal text-surface-400">({typeLabel(batchType)} · {batchSemester})</span></th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {shownRoster.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-sm text-surface-500">{t('No student matches this search.')}</td>
                  </tr>
                )}
                {shownRoster.map((s, index) => {
                  const gs = gradesByStudent.get(String(s.id)) ?? [];
                  const value = inputs[s.id]?.value ?? '';
                  const bad = invalidValue(value);
                  // Same type + semester already graded for this subject: a new
                  // value ADDS a second mark rather than replacing the first.
                  const already = gs.some((g) => (g.type ?? '').toLowerCase() === batchType.toLowerCase() && (g.semester ?? '') === batchSemester);
                  return (
                    <tr key={s.id} className={`border-b border-surface-100 last:border-0 dark:border-surface-800/60 ${value.trim() ? 'bg-brand-50/40 dark:bg-brand-500/5' : ''}`}>
                      <td className="px-4 py-3 tabular-nums text-surface-400">{index + 1}</td>
                      <td className="px-4 py-3 font-medium">
                        {/* Staff open the student's full grade table (#464); the
                            record itself is Admin/Manager-only, so teachers get text. */}
                        {user?.role === 'Admin' || user?.role === 'Manager' ? (
                          <Link to={`/dashboard/students/${s.id}?tab=notes`} className="hover:text-brand-600 hover:underline" title={t('Open this student\'s grades')}>
                            {s.name ?? `#${s.id}`}
                          </Link>
                        ) : (
                          s.name ?? `#${s.id}`
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {gs.length === 0 ? (
                            <span className="text-surface-400">—</span>
                          ) : (
                            gs.map((g) => (
                              // A chip is a button for anyone who may write: a mark
                              // entered with the wrong value or coefficient could
                              // not be corrected anywhere in the app (#444).
                              <button
                                type="button"
                                key={g.id}
                                disabled={!mayWrite || (isTeacher && (g.category === 'exam' || g.category === 'rattrapage'))}
                                onClick={() => setEditing({ grade: g, student: s })}
                                className="inline-flex items-center gap-1 rounded-md bg-surface-100 px-1.5 py-0.5 text-xs text-surface-600 enabled:hover:bg-brand-50 enabled:hover:text-brand-700 enabled:hover:ring-1 enabled:hover:ring-brand-200 dark:bg-surface-800 dark:text-surface-300 dark:enabled:hover:bg-brand-500/10"
                                title={`${typeLabel(g.type)} · ${g.semester ?? ''} · coef ${g.coefficient}${mayWrite ? ` — ${t('click to edit')}` : ''}`}
                              >
                                <span className="text-surface-400">{typeLabel(g.type)}{g.semester ? ` ${g.semester}` : ''}</span>
                                <span className="font-semibold tabular-nums">{g.value}</span>
                                {g.coefficient !== 1 && <span className="text-surface-400">×{g.coefficient}</span>}
                              </button>
                            ))
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-semibold tabular-nums">{fmt(weightedAverage(gs))}</td>
                      {/* Only the Save button was gated before, so a read-only
                          caller could type grades into every row and lose the lot
                          on submit. `mayWrite` is canWrite('grades') — it excludes
                          Students/Parents, who do not hold write on `grades`. */}
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <div className="relative">
                            <input
                              data-grade-row={index}
                              className={`field h-9 w-24 pr-9 tabular-nums ${bad ? 'border-red-400 ring-1 ring-red-300 dark:border-red-500' : ''}`}
                              type="text"
                              inputMode="decimal"
                              autoComplete="off"
                              value={value}
                              onChange={(e) => setInput(s.id, decimalInput(e.target.value))}
                              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); focusNext(index); } }}
                              placeholder={mayWrite ? '—' : ''}
                              readOnly={!mayWrite}
                              disabled={!mayWrite}
                              aria-invalid={bad || undefined}
                            />
                            <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-surface-400">/20</span>
                          </div>
                          {already && mayWrite && (
                            <span className="inline-flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400" title={t('This student already has this type of grade for this semester; a new value adds a second one.')}>
                              <AlertTriangle size={13} /> {t('Already graded')}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                          title={t('Grade history')}
                          onClick={() => setHistory(s)}
                        >
                          <History size={15} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {/* Save where the typing happens (#458): on a 40-student roster the
              header's button is a long scroll away. Sticks to the bottom of the
              viewport only while there is something unsaved. */}
          {mayWrite && entered > 0 && (
            <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 border-t border-surface-200 bg-white/95 px-4 py-3 backdrop-blur dark:border-surface-800 dark:bg-surface-900/95">
              <span className="text-sm text-surface-600 dark:text-surface-300">
                <span className="font-semibold tabular-nums">{entered}</span> {t(entered === 1 ? 'grade not saved yet' : 'grades not saved yet')}
                {invalidCount > 0 && <span className="ml-2 font-semibold text-red-600 dark:text-red-400">· {invalidCount} {t('out of range')}</span>}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="rounded-lg px-3 py-2 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
                  onClick={() => setInputs({})}
                  disabled={saving}
                >
                  {t('Clear')}
                </button>
                <button className="btn-primary" onClick={saveAll} disabled={saving || (subjects.length > 0 && !selectedCourse)}>
                  {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Save size={16} className="mr-1.5" />}
                  {t('Save all grades')}
                </button>
              </div>
            </div>
          )}
          </>
        )}
      </div>

      {editing && (
        <EditGradeModal
          grade={editing.grade}
          studentName={editing.student.name ?? `#${editing.student.id}`}
          typeLabel={typeLabel(editing.grade.type)}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            setGrades(await apiGradesByClass(selected, academicYearId));
            setClassAvg(null);
          }}
        />
      )}
      {history && <StudentHistory student={history} onClose={() => setHistory(null)} academicYearId={academicYearId} />}
      {showImport && (
        <GradeImportModal
          onClose={() => setShowImport(false)}
          onImported={() => {
            if (selected) loadClass(selected);
          }}
        />
      )}

      {selected && (
        <div className="card space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">{t('Class average & publication')}</h3>
              <p className="text-xs text-surface-500">
                {t('Averages use the class or program grading formula (CC/TP/Exam). Publishing makes results visible to students.')}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                className="inline-flex items-center rounded-lg border border-surface-200 px-3 py-2 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800"
                onClick={computeClassAverage}
                disabled={averaging}
              >
                {averaging ? <Loader2 size={15} className="mr-1.5 animate-spin" /> : <History size={15} className="mr-1.5" />}
                {classAvg ? t('Recompute') : t('Compute')}
              </button>
              {mayWrite && publication && (
                <button
                  className={
                    'inline-flex items-center rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-40 ' +
                    (publication.published ? 'bg-surface-200 text-surface-700 hover:bg-surface-300 dark:bg-surface-800 dark:text-surface-200' : 'btn-primary')
                  }
                  onClick={togglePublication}
                >
                  {publication.published ? t('Unpublish') : t('Publish results')}
                </button>
              )}
            </div>
          </div>

          {publication?.published && (
            <p className="inline-flex items-center gap-1.5 rounded-full bg-green-100 px-3 py-1 text-xs font-medium text-green-700 dark:bg-green-500/10 dark:text-green-300">
              {t('Published')} {publication.publishedAt ? `· ${String(publication.publishedAt).slice(0, 10)}` : ''}
            </p>
          )}

          {/* Was `classAvg &&` alone: a class whose students have no marks
              yet rendered a header row plus a lone "Class average —" footer
              and nothing between them. */}
          {classAvg && classAvg.students.length === 0 && (
            <p className="rounded-lg bg-surface-50 px-3 py-3 text-sm text-surface-500 dark:bg-surface-800/50">
              {t('No student in this class has a mark yet, so there is no average to compute.')}
            </p>
          )}
          {classAvg && classAvg.students.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-surface-200 dark:border-surface-800">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-xs uppercase text-surface-400 dark:border-surface-800">
                    <th className="px-4 py-2">{t('Student')}</th>
                    <th className="px-4 py-2 text-right">{t('Final average')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                  {classAvg.students.map((s) => (
                    <tr key={s.studentId}>
                      <td className="px-4 py-2">{s.studentName ?? s.studentId}</td>
                      <td className="px-4 py-2 text-right font-semibold">{fmt(s.finalAverage)}</td>
                    </tr>
                  ))}
                  <tr className="bg-surface-50 dark:bg-surface-800/60">
                    <td className="px-4 py-2 font-semibold">{t('Class average')}</td>
                    <td className="px-4 py-2 text-right font-bold text-brand-700 dark:text-brand-300">{fmt(classAvg.classAverage)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Moyennes de la classe (feedback #516): the former Moyennes tab, for the class being graded. */}
      {selected && (
        <ClassAverages
          classId={selected}
          klass={classes.find((c) => String(c.id) === String(selected)) ?? null}
          courseId={selectedCourse || undefined}
        />
      )}
    </div>
  );
}

/**
 * Bulk grade import: upload a CSV/XLSX, review the auto-detected column
 * mapping + a row preview, then execute. Reuses the same generic
 * /import/analyze + /import/execute endpoints as the Data Import page
 * (`ImportPage.tsx`), locked to `entityType: 'grades'` so there is no entity
 * picker — a teacher's marks sheet does not need to know the import system
 * also handles students/teachers/courses.
 */
function GradeImportModal({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const { t } = useI18n();
  const [file, setFile] = useState<{ name: string; base64: string } | null>(null);
  const [analysis, setAnalysis] = useState<ImportAnalysis | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function onPickFile(f: File | null) {
    if (!f) return;
    setError(null);
    setAnalysis(null);
    setResult(null);
    if (f.size > 3 * 1024 * 1024) {
      setError('File too large (max 3MB)');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const base64 = String(reader.result).split(',')[1] ?? '';
      setFile({ name: f.name, base64 });
      setBusy(true);
      try {
        const a = await apiAnalyzeImport(f.name, base64, 'grades');
        setAnalysis(a);
        setMapping(a.suggestion?.mapping ?? {});
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
    };
    reader.readAsDataURL(f);
  }

  async function execute() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const r = await apiExecuteImport({ filename: file.name, contentBase64: file.base64, entityType: 'grades', mapping, mode: 'create' });
      setResult(r);
      if (r.created > 0) onImported();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const fields = analysis?.entities.grades ?? [];
  const input = 'field';

  return (
    <Overlay onClose={onClose}>
      <div className="w-full max-w-2xl space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold">{t('Import Grades')}</h2>
            <p className="text-sm text-surface-500">{t('Upload a CSV or Excel file — one row per grade (student, class, value).')}</p>
          </div>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label="Close">
            <X size={18} />
          </button>
        </div>

        {!analysis && (
          <div
            className="grid place-items-center rounded-xl border-2 border-dashed border-surface-300 bg-white p-8 dark:border-surface-700 dark:bg-surface-900"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              onPickFile(e.dataTransfer.files?.[0] ?? null);
            }}
          >
            <div className="flex flex-col items-center gap-2 text-center">
              <FileUp size={26} className="text-surface-400" />
              <p className="text-sm text-surface-500">{file ? file.name : t('Drop a CSV/XLSX file here, or')}</p>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
                <Upload size={15} /> {t('Choose a file')}
                <input type="file" accept=".csv,.xlsx,.xls" hidden onChange={(e) => onPickFile(e.target.files?.[0] ?? null)} />
              </label>
            </div>
          </div>
        )}

        {busy && (
          <div className="flex items-center gap-2 text-sm text-surface-400">
            <Loader2 size={16} className="animate-spin" /> {t('Working…')}
          </div>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}

        {analysis && !result && (
          <div className="flex flex-col gap-4">
            <p className="text-sm">
              <span className="font-semibold">{analysis.rowCount}</span> {t('rows')} · {t('columns')}: {analysis.headers.join(', ')}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {fields.map((f) => (
                <label key={f.field} className="text-sm font-medium">
                  {f.field} {f.required && <span className="text-red-500">*</span>}
                  <select
                    value={mapping[f.field] ?? ''}
                    onChange={(e) => setMapping({ ...mapping, [f.field]: e.target.value })}
                    className={`mt-1 block w-full ${input}`}
                  >
                    <option value="">— {t('not mapped')} —</option>
                    {analysis.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>

            {analysis.sample.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-surface-100 dark:border-surface-800">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-surface-100 text-left text-surface-400 dark:border-surface-800">
                      {analysis.headers.map((h) => (
                        <th key={h} className="px-3 py-2 font-medium">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-50 dark:divide-surface-800/50">
                    {analysis.sample.map((row, i) => (
                      <tr key={i}>
                        {analysis.headers.map((h) => (
                          <td key={h} className="px-3 py-1.5">
                            {String(row[h] ?? '')}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex justify-end">
              <button onClick={execute} disabled={busy} className="btn-primary">
                {busy ? <Loader2 size={15} className="mr-1.5 animate-spin" /> : <Upload size={15} className="mr-1.5" />}
                {t('Import')} {analysis.rowCount} {t('rows')}
              </button>
            </div>
          </div>
        )}

        {result && (
          <div className="rounded-xl border border-surface-200 p-4 dark:border-surface-800">
            <p className="flex items-center gap-2 text-sm font-semibold">
              {result.failed.length === 0 ? <CheckCircle2 size={16} className="text-emerald-600" /> : <XCircle size={16} className="text-amber-600" />}
              {t('Imported')} {result.created} {t('of')} {result.total} {t('grades')}
            </p>
            {result.failed.length > 0 && (
              <ul className="mt-2 max-h-48 list-inside list-disc overflow-y-auto text-xs text-red-600">
                {result.failed.map((f, i) => (
                  <li key={i}>
                    {t('Row')} {f.row}: {f.error}
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4 flex justify-end">
              <button onClick={onClose} className="btn-primary">
                {t('Close')}
              </button>
            </div>
          </div>
        )}
      </div>
    </Overlay>
  );
}


/** Student Detail: every grade for a student (across classes) + overall average. */
/** Correct one existing mark: its value, its coefficient, or remove it (#444). */
function EditGradeModal({
  grade,
  studentName,
  typeLabel,
  onClose,
  onSaved,
}: {
  grade: Grade;
  studentName: string;
  typeLabel: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState(String(grade.value));
  const [coef, setCoef] = useState(String(grade.coefficient));
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const v = Number(value);
    const c = Number(coef);
    if (value.trim() === '' || Number.isNaN(v) || v < 0 || v > 20) return setError(t('The grade must be between 0 and 20.'));
    if (!(c > 0)) return setError(t('The test coefficient must be a number greater than 0.'));
    setBusy(true);
    setError(null);
    try {
      await apiUpdateGrade(grade.id, { value: v, coefficient: c });
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await apiDeleteGrade(grade.id);
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={save} className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div>
          <h2 className="text-lg font-semibold">{t('Edit grade')}</h2>
          <p className="text-sm text-surface-500">
            {/* Names are data, not UI copy: keep the runtime translator off them. */}
            <span data-no-translate>{studentName}</span> · {typeLabel}{grade.semester ? ` ${grade.semester}` : ''}
            {grade.course_name ? <> · <span data-no-translate>{grade.course_name}</span></> : null}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Grade')} (/20)</span>
            <input className="field tabular-nums" type="text" inputMode="decimal" value={value} onChange={(e) => setValue(decimalInput(e.target.value))} />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Test coefficient')}</span>
            <input className="field tabular-nums" type="text" inputMode="decimal" value={coef} onChange={(e) => setCoef(decimalInput(e.target.value))} />
          </label>
        </div>
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
        <div className="flex items-center justify-between gap-2 pt-1">
          {confirmDelete ? (
            <span className="flex items-center gap-2 text-sm">
              <span className="text-red-600 dark:text-red-400">{t('Delete this grade?')}</span>
              <button type="button" className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-700" onClick={() => void remove()} disabled={busy}>{t('Delete')}</button>
              <button type="button" className="text-sm text-surface-500 hover:underline" onClick={() => setConfirmDelete(false)} disabled={busy}>{t('Cancel')}</button>
            </span>
          ) : (
            <button type="button" className="text-sm font-semibold text-red-600 hover:underline dark:text-red-400" onClick={() => setConfirmDelete(true)} disabled={busy}>
              {t('Delete')}
            </button>
          )}
          {!confirmDelete && (
            <div className="flex items-center gap-2">
              <button type="button" className="rounded-lg px-3 py-2 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose} disabled={busy}>{t('Cancel')}</button>
              <button type="submit" className="btn-primary" disabled={busy}>
                {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Save size={16} className="mr-1.5" />} {t('Save')}
              </button>
            </div>
          )}
        </div>
      </form>
    </Overlay>
  );
}

function StudentHistory({ student, onClose, academicYearId }: { student: RosterStudent; onClose: () => void; academicYearId?: string }) {
  const { t } = useI18n();
  const [grades, setGrades] = useState<Grade[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiGradesByStudent(student.id, academicYearId)
      .then(setGrades)
      .catch((e) => setError((e as Error).message));
  }, [student.id, academicYearId]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const avg = grades ? weightedAverage(grades) : null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold">{student.name ?? `#${student.id}`} — {t('grades')}</h2>
            <p className="text-sm text-surface-500">{t('Overall average')}: {fmt(avg)}</p>
          </div>
          <div className="flex items-center gap-1">
            <a
              href={gradeReportPdfUrl(student.id)}
              target="_blank"
              rel="noreferrer"
              className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
              title={t('Download grade report PDF')}
            >
              <Download size={15} />
            </a>
            <button onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label="Close">
              <X size={18} />
            </button>
          </div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="max-h-72 overflow-auto rounded-lg border border-surface-200 dark:border-surface-800">
          {grades === null ? (
            <div className="flex items-center justify-center gap-2 py-8 text-surface-500">
              <Loader2 size={16} className="animate-spin" /> {t('Loading…')}
            </div>
          ) : grades.length === 0 ? (
            <p className="py-8 text-center text-sm text-surface-500">{t('No grades yet.')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                    <th className="px-3 py-2 font-medium">{t('Class')}</th>
                    <th className="px-3 py-2 font-medium">{t('Type')}</th>
                    <th className="px-3 py-2 font-medium">{t('Value')}</th>
                    <th className="px-3 py-2 font-medium">{t('Coef')}</th>
                  </tr>
                </thead>
                <tbody>
                  {grades.map((g) => (
                    <tr key={g.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                      <td className="px-3 py-2">{g.class_name ?? g.course_name ?? '—'}</td>
                      <td className="px-3 py-2 text-surface-500">{g.type ?? '—'}</td>
                      <td className="px-3 py-2 font-medium">{g.value}</td>
                      <td className="px-3 py-2 text-surface-500">{g.coefficient}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>,
    modalHost(),
  );
}
