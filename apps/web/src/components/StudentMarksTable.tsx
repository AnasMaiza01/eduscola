import { Fragment, useEffect, useMemo, useState } from 'react';
import { Check, Loader2, Pencil, Printer } from 'lucide-react';
import {
  apiAuthMe, apiBulkCreateGrades, apiDeleteGrade, apiGetClassStudents, apiGetSubjectSheet, apiGradesByClass, apiListClasses, apiListCourseTeachers,
  apiListTeachers, apiOpenDocumentPdf, apiSetSubjectCcFormula, apiUpdateGrade, ClassItem, CourseTeacherAssignment, Grade, GradeCategory, RosterStudent, SubjectSheet, SubjectSheetRow,
} from '../api';
import { useAcademicYear } from '../academic-year';
import { useAuth } from '../auth';
import { useSubscription } from '../subscription';
import { useToast } from '../toast';
import { useClassSubjects } from '../hooks/useClassSubjects';
import { useBranding } from '../branding';
import { compareStudentNames, studentDisplayName } from '../utils/studentNames';
import { EntityPicker } from './EntityPicker';
import { msg, useI18n, type TranslationKey } from '../i18n';

/**
 * "Saisie des notes", reset: pick a class, pick one of its subjects, and read the students' marks
 * in a table — one row per student, one column per kind of mark, every mark of that subject listed
 * in its cell. Marks are typed straight into the cells (feedback #482), and WHICH columns a person
 * may type in depends on who they are: a teacher enters the CC note only and reads every other
 * column; an admin enters every kind, the exam included (feedback #541). The gateway refuses a
 * teacher's exam or retake mark; that DS stays read-only for a teacher is this table's rule. The
 * table opens in view mode; "Modifier" turns the columns a person may type in into inputs
 * (feedback #522).
 *
 * CC is ONE note per student and subject (feedback #520). The former "Gestion notes CC" tab is
 * merged in here (feedback #541): the subject's teacher and CC formula sit above the table (the
 * formula edited by the teacher the subject is assigned to) and the last row is the class average.
 * A student with several legacy CC marks shows their weighted average; typing a new value
 * collapses them into one mark.
 *
 * The sheet is complete (feedback #526): after the marks come the Moyenne SP (session principale),
 * the retake mark and the Moyenne finale. The two averages are NOT computed here: they come from
 * GET /grades/subject-sheet — the same computeGradeAverages and filière weights the PV and the PDF
 * use — and are re-read after every saved mark. "Imprimer la fiche" opens that same sheet as the
 * landscape class-grade-sheet PDF, for the selected academic year.
 *
 * Students are listed alphabetically — by last name and written "Nom Prénom", or by first name,
 * as the school chose in Settings → Student names (feedback #551) — and in "Modifier" the arrow keys move between boxes like a
 * spreadsheet: ↑ / ↓ to the same box of the student above / below (feedback #544), ← / → to the
 * previous / next box of the same student, once the caret is at that edge of the value (or the
 * value is selected, as it is on arriving) so the arrows still move the caret while typing
 * (feedback #546). Leaving a box saves it.
 *
 * A Contrôle Continu subject (feedback #549) has two marks, CC and DS: no Examen, Rattrapage or
 * Moyenne SP column, one "Moyenne" — weighted by the subject's CC rule as the server reads it
 * (`regime` + `weights` on the subject sheet), shown above the table as "Calcul de la moyenne".
 * A Projet subject (projet semestriel / annuel, PFA, PFE, stage) has ONE mark, the project mark,
 * which is the average: no other column, no formula.
 *
 * A subject with a PV mark (category 'final' — the jury's average carried over from a PV that has
 * no CC/DS/exam breakdown) shows it in a first "Note PV" column; the server takes it as the
 * main-session average, and a retake mark beside it as the average after the retake.
 *
 * A mark is never hidden by the régime (feedback #719): marks are also recorded elsewhere
 * (Scolarité → Notes offers TP, an exam may predate a subject's switch to contrôle continu), so
 * a kind of mark the subject HOLDS gets its column even when the régime does not list it — a
 * retake or an exam on a Contrôle Continu subject, TP marks on any subject. Such a column is
 * marked « not counted » when the subject's calculation gives it no weight.
 *
 * Subjects come from the class (the filière's plan for its year plus the subjects it has a teacher
 * for). A teacher is offered only the subjects they teach in that class.
 */

/** `category` is what a NEW mark typed in that column is stored as; `categories` is what the column displays. */
const COLUMNS: Array<{ key: string; label: TranslationKey; category: GradeCategory; categories: string[]; teacher: boolean; single?: boolean }> = [
  { key: 'cc', label: msg('CC'), category: 'cc', categories: ['cc', 'project'], teacher: true, single: true },
  { key: 'ds', label: msg('DS'), category: 'ds', categories: ['ds'], teacher: false },
  { key: 'exam', label: msg('Exam'), category: 'exam', categories: ['exam'], teacher: false },
  { key: 'rattrapage', label: msg('Retake'), category: 'rattrapage', categories: ['rattrapage'], teacher: false },
];
/** TP has no column of its own unless the subject holds TP marks (Scolarité → Notes records them). */
const TP_COLUMN: Column = { key: 'tp', label: msg('TP'), category: 'tp', categories: ['tp'], teacher: false };
/** Every kind of mark, in the sheet's order: what a subject holds is shown whatever its régime. */
const ALL_COLUMNS: Column[] = [COLUMNS[0], COLUMNS[1], TP_COLUMN, COLUMNS[2], COLUMNS[3]];
/** Computed columns, from the subject sheet, shown after the mark column named in `after`. */
const AVERAGES: Array<{ after: string; key: 'principale' | 'final'; label: TranslationKey; title: TranslationKey }> = [
  { after: 'exam', key: 'principale', label: msg('SP average'), title: msg('Main session average (programme formula, before the retake)') },
  { after: 'rattrapage', key: 'final', label: msg('Final average'), title: msg('Average after the retake (the retake mark replaces the exam when it is higher)') },
];
/** A Contrôle Continu subject (feedback #549): CC and DS only — no exam, no retake — and one average. */
const CC_REGIME_COLUMNS = COLUMNS.filter((c) => c.key === 'cc' || c.key === 'ds');
const CC_REGIME_AVERAGES: typeof AVERAGES = [
  { after: 'ds', key: 'final', label: msg('Average'), title: msg('Continuous assessment average (CC and DS marks, by the subject’s formula)') },
];
/**
 * A subject with a PV mark (feedback #720): the PV mark is the main-session average and a retake
 * mark the average after the retake, so the retake column is always offered, whatever the régime,
 * and the one average is the final one, after it.
 */
const PV_AVERAGES: typeof AVERAGES = [
  { after: 'rattrapage', key: 'final', label: msg('Final average'), title: msg('Average after the retake (the retake mark replaces the PV mark when it is higher)') },
];
/** A Projet subject: the one mark, stored as 'project' (the CC slot the server averages it in). */
const PROJECT_REGIME_COLUMNS = [{ ...COLUMNS[0], label: msg('Project mark'), category: 'project' as GradeCategory }];
/** Shown only when the subject has a PV mark; an admin may correct it, a teacher never (gateway rule). */
const PV_COLUMN = { key: 'final', label: msg('PV mark'), category: 'final' as GradeCategory, categories: ['final'], teacher: false, single: true };
type Column = (typeof COLUMNS)[number];
const decimal = (v: string) => v.replace(/,/g, '.').replace(/[^0-9.]/g, '');
const average = (marks: Grade[]) => {
  const total = marks.reduce((s, g) => s + g.coefficient, 0);
  return total > 0 ? (marks.reduce((s, g) => s + g.value * g.coefficient, 0) / total).toFixed(2) : '—';
};

export function StudentMarksTable() {
  const { t, plural } = useI18n();
  const toast = useToast();
  const { user } = useAuth();
  const { academicYearId } = useAcademicYear();
  const isTeacher = user?.role === 'Teacher';
  const mayWrite = useSubscription().canWrite('grades');
  const [editMode, setEditMode] = useState(false);
  // Who may type in which column: a teacher CC only; an admin everything; any other role nothing.
  const roleEditsColumn = (col: Column) => mayWrite && (user?.role === 'Admin' || (isTeacher && col.teacher));
  const canEditColumn = (col: Column) => editMode && roleEditsColumn(col);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [myTeacherId, setMyTeacherId] = useState<string | null>(null);
  const [classId, setClassId] = useState('');
  const [courseId, setCourseId] = useState('');
  const [roster, setRoster] = useState<RosterStudent[]>([]);
  const [grades, setGrades] = useState<Grade[]>([]);
  const [assignments, setAssignments] = useState<CourseTeacherAssignment[]>([]);
  const [loading, setLoading] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [extra, setExtra] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [averages, setAverages] = useState<Map<string, SubjectSheetRow> | null>(null);
  // The subject's régime + the weights its averages use, from the same subject sheet.
  const [sheetMeta, setSheetMeta] = useState<Pick<SubjectSheet, 'regime' | 'weights'> | null>(null);
  const [printing, setPrinting] = useState(false);
  const [editingFormula, setEditingFormula] = useState(false);
  const [formulaDraft, setFormulaDraft] = useState('');
  const [savingFormula, setSavingFormula] = useState(false);

  // GET /classes is already scoped to a teacher's own classes (ScopeService).
  useEffect(() => {
    (async () => {
      try {
        const [cls, me, teachers] = await Promise.all([
          apiListClasses(academicYearId),
          isTeacher ? apiAuthMe() : Promise.resolve(null),
          isTeacher ? apiListTeachers({ academicYearId }) : Promise.resolve([]),
        ]);
        setClasses(cls);
        setMyTeacherId(me ? teachers.find((t) => t.email === me.email)?.id ?? null : null);
      } catch (e) {
        toast((e as Error).message, 'error');
      }
    })();
  }, [academicYearId, isTeacher]); // eslint-disable-line react-hooks/exhaustive-deps

  const klass = useMemo(() => classes.find((c) => String(c.id) === classId) ?? null, [classes, classId]);
  const classSubjects = useClassSubjects(klass);
  const classOptions = useMemo(() => classes.map((c) => ({ id: String(c.id), label: c.name, hint: c.program_name ?? null })), [classes]);

  useEffect(() => {
    setCourseId('');
    setRoster([]);
    setGrades([]);
    setAssignments([]);
    setDrafts({});
    setExtra({});
    if (!classId) return;
    let live = true;
    setLoading(true);
    Promise.all([
      apiGetClassStudents(classId),
      apiGradesByClass(classId, academicYearId),
      apiListCourseTeachers(classId).catch(() => [] as CourseTeacherAssignment[]),
    ])
      .then(([r, g, a]) => { if (live) { setRoster(r); setGrades(g); setAssignments(a); } })
      .catch((e) => { if (live) toast((e as Error).message, 'error'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [classId, academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  // A teacher: only the subjects named after them in this class (every subject when none is).
  const subjects = useMemo(() => {
    const all = classSubjects ?? [];
    if (!isTeacher || !myTeacherId) return all;
    const mine = new Set(assignments.filter((a) => String(a.teacherId) === String(myTeacherId)).map((a) => String(a.courseId)));
    return mine.size ? all.filter((s) => mine.has(s.id)) : all;
  }, [classSubjects, assignments, isTeacher, myTeacherId]);
  useEffect(() => { if (subjects.length === 1) setCourseId(subjects[0].id); }, [subjects]);
  useEffect(() => { setDrafts({}); setExtra({}); setEditMode(false); setEditingFormula(false); }, [courseId]);

  // The subject's affectation in this class: its teacher and CC formula (a teacher's own when several teach it).
  const assignment = useMemo(() => {
    const forSubject = assignments.filter((a) => String(a.courseId) === courseId);
    return forSubject.find((a) => myTeacherId && String(a.teacherId) === String(myTeacherId)) ?? forSubject[0] ?? null;
  }, [assignments, courseId, myTeacherId]);
  // Only the teacher the subject is assigned to edits its CC formula (the route refuses everyone else).
  const mayEditFormula = isTeacher && !!assignment && !!myTeacherId && String(assignment.teacherId) === String(myTeacherId);

  async function saveFormula() {
    setSavingFormula(true);
    try {
      const saved = await apiSetSubjectCcFormula(classId, courseId, formulaDraft.trim() || null);
      setAssignments((list) => list.map((a) => (a === assignment ? { ...a, ccFormula: saved.ccFormula } : a)));
      setEditingFormula(false);
      toast(t('Formula saved'), 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSavingFormula(false);
    }
  }

  const bySubject = useMemo(() => {
    const map = new Map<string, Grade[]>();
    for (const g of grades) {
      if (String(g.course_id ?? '') !== courseId) continue;
      map.set(String(g.student_id), [...(map.get(String(g.student_id)) ?? []), g]);
    }
    for (const list of map.values()) list.sort((a, b) => a.date.localeCompare(b.date) || Number(a.id) - Number(b.id));
    return map;
  }, [grades, courseId]);

  // Alphabetical in the school's name order, whatever the case a name was typed in.
  const nameOrder = useBranding().branding?.studentNameOrder ?? 'last';
  const students = useMemo(
    () => [...roster].sort((a, b) => compareStudentNames(a, b, nameOrder)),
    [roster, nameOrder],
  );
  /**
   * Arrow keys from a box. ↑ / ↓: the same column (same box, else its first) one student up or
   * down. ← / →: the previous / next box of the row in reading order, read-only columns skipped.
   */
  function moveWithArrows(e: React.KeyboardEvent<HTMLInputElement>, row: number, col: string, box: number) {
    const el = e.currentTarget;
    const table = el.closest('table');
    let next: HTMLInputElement | null | undefined = null;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const target = row + (e.key === 'ArrowDown' ? 1 : -1);
      const pick = (b: number) => table?.querySelector<HTMLInputElement>(`input[data-row="${target}"][data-col="${col}"][data-box="${b}"]`);
      next = pick(box) ?? pick(0);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const len = el.value.length;
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? len;
      const allSelected = start === 0 && end === len;
      const atEdge = e.key === 'ArrowLeft' ? start === 0 && end === 0 : start === len && end === len;
      if (!allSelected && !atEdge) return; // let the caret move inside the value
      const inRow = Array.from(table?.querySelectorAll<HTMLInputElement>(`input[data-row="${row}"]`) ?? []);
      next = inRow[inRow.indexOf(el) + (e.key === 'ArrowRight' ? 1 : -1)];
    } else return;
    e.preventDefault();
    if (next) { next.focus(); next.select(); }
  }
  const cellKey = (sid: string, col: string) => `${sid}:${col}`;
  const inputKey = (sid: string, col: string, i: number) => `${sid}:${col}:${i}`;
  const cellMarks = (sid: string, col: Column) => (bySubject.get(sid) ?? []).filter((g) => col.categories.includes(g.category));

  /** A cell saves when it loses focus: a new value updates the mark, a cleared one deletes it, a value in a new box creates one. */
  async function commit(sid: string, col: Column, i: number) {
    const k = inputKey(sid, col.key, i);
    const draft = drafts[k];
    if (draft === undefined) return;
    const done = () => setDrafts((d) => { const { [k]: _gone, ...rest } = d; return rest; });
    const [existing, ...extras] = col.single ? cellMarks(sid, col) : [cellMarks(sid, col)[i]];
    const current = extras.length ? Number(average(cellMarks(sid, col))) : existing?.value;
    const raw = draft.trim();
    if (raw === '' && !existing) return done();
    const value = Number(raw);
    if (raw !== '' && (!Number.isFinite(value) || value < 0 || value > 20)) {
      toast(t('The mark must be between 0 and 20.'), 'error');
      return done();
    }
    if (existing && raw !== '' && value === current) return done();
    setSaving(k);
    try {
      if (existing && raw === '') {
        const gone = new Set([existing, ...extras].map((x) => x.id));
        for (const id of gone) await apiDeleteGrade(id);
        setGrades((g) => g.filter((x) => !gone.has(x.id)));
      } else if (existing) {
        const updated = await apiUpdateGrade(existing.id, { value });
        for (const x of extras) await apiDeleteGrade(x.id);
        const gone = new Set(extras.map((x) => x.id));
        setGrades((g) => g.filter((x) => !gone.has(x.id)).map((x) => (x.id === existing.id ? { ...x, ...updated } : x)));
      } else {
        const created = await apiBulkCreateGrades({
          classId, courseId, type: col.key, category: col.category, teacherId: myTeacherId ?? undefined, academicYearId,
          grades: [{ studentId: sid, value, coefficient: 1 }],
        });
        setGrades((g) => [...g, ...created.grades]);
        // The new mark now exists, so the extra box that held it is no longer needed.
        setExtra((x) => ({ ...x, [cellKey(sid, col.key)]: Math.max(0, (x[cellKey(sid, col.key)] ?? 0) - 1) }));
      }
      done();
    } catch (e) {
      toast((e as Error).message, 'error');
      done();
    } finally {
      setSaving(null);
    }
  }

  // Re-read after every change to `grades` (a saved, cleared or new mark), so the averages follow.
  useEffect(() => {
    setAverages(null);
    if (!classId || !courseId) return;
    let live = true;
    apiGetSubjectSheet(classId, courseId, academicYearId)
      .then((sheet) => {
        if (!live) return;
        setAverages(new Map(sheet.students.map((r) => [String(r.studentId), r])));
        setSheetMeta({ regime: sheet.regime ?? null, weights: sheet.weights });
      })
      .catch(() => { if (live) setAverages(new Map()); });
    return () => { live = false; };
  }, [classId, courseId, academicYearId, grades]);
  useEffect(() => { setSheetMeta(null); }, [classId, courseId]);
  const ccRegime = sheetMeta?.regime === 'CC';
  const projectRegime = sheetMeta?.regime === 'P';
  const hasPvMark = useMemo(() => [...bySubject.values()].some((gs) => gs.some((g) => g.category === 'final')), [bySubject]);
  const regimeColumns: Column[] = projectRegime ? PROJECT_REGIME_COLUMNS : ccRegime ? CC_REGIME_COLUMNS : COLUMNS;
  // The régime's columns, plus a column for any other kind of mark the subject holds (feedback #719).
  const heldCategories = useMemo(() => new Set<string>([...bySubject.values()].flatMap((gs) => gs.map((g) => String(g.category)))), [bySubject]);
  const markColumns = ALL_COLUMNS
    .map((c) => regimeColumns.find((r) => r.key === c.key) ?? (c.categories.some((cat) => heldCategories.has(cat)) ? c : null))
    .filter((c): c is Column => c !== null);
  const pvRetake = hasPvMark && !projectRegime;
  const columns = hasPvMark
    ? [PV_COLUMN, ...markColumns, ...(pvRetake && !markColumns.some((c) => c.key === 'rattrapage') ? [COLUMNS[3]] : [])]
    : markColumns;
  const averageColumns = projectRegime ? [] : pvRetake ? PV_AVERAGES : ccRegime ? CC_REGIME_AVERAGES : AVERAGES;
  const w = sheetMeta?.weights;
  /** A column the subject's calculation gives no weight (a retake counts through the exam's weight). */
  const notCounted = (c: Column): boolean => {
    if (!w || c.key === 'final') return false;
    if (hasPvMark && c.key === 'rattrapage') return false; // beside a PV mark the retake is the average after the retake
    if (projectRegime) return c.key !== 'cc';
    const weight = c.key === 'rattrapage' ? w.exam : (w as Record<string, number>)[c.key];
    return typeof weight === 'number' && weight === 0;
  };
  const calculation = projectRegime
    ? t('project mark 100 %')
    : w
    ? [`CC ${w.cc} %`, w.tp ? `TP ${w.tp} %` : null, w.ds ? `DS ${w.ds} %` : null, w.exam ? t('Exam {weight} %', { weight: w.exam }) : null].filter(Boolean).join(' · ')
    : null;

  async function printSheet() {
    setPrinting(true);
    try {
      await apiOpenDocumentPdf('class-grade-sheet', { classId, courseId, academicYearId: academicYearId ?? undefined });
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setPrinting(false);
    }
  }
  const averageCell = (sid: string, a: (typeof AVERAGES)[number]) => {
    const v = averages?.get(sid)?.[a.key];
    return (
      <td key={a.key} className="bg-surface-50 px-3 py-2 font-semibold tabular-nums dark:bg-surface-800/40">
        {averages === null ? <Loader2 size={12} className="animate-spin text-surface-300" /> : v == null ? <span className="font-normal text-surface-300">—</span> : v.toFixed(2)}
      </td>
    );
  };

  /** Mean over the students who have one: the CC note (legacy marks averaged) or a computed average. */
  const classAverage = (pick: (sid: string) => number | null | undefined) => {
    const notes = roster.map((r) => pick(String(r.id))).filter((x): x is number => x != null && Number.isFinite(x));
    return notes.length ? (notes.reduce((s, x) => s + x, 0) / notes.length).toFixed(2) : '—';
  };
  const ccOf = (sid: string) => {
    const cc = cellMarks(sid, COLUMNS[0]);
    return cc.length ? Number(average(cc)) : null;
  };

  const subjectName = subjects.find((s) => s.id === courseId)?.name;
  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end gap-3">
        <div className="w-80">
          <EntityPicker
            label={t('Class')}
            options={classOptions}
            value={classId}
            onChange={setClassId}
            placeholder={t('Search a class…')}
            emptyText={t('No classes')}
          />
        </div>
        {/* Same label and field styling as the EntityPicker beside it (feedback #527): the two used
            to differ in label size and input height, so they sat out of line. */}
        <label className="w-80">
          <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Course')}</span>
          <select className="field w-full" value={courseId} disabled={!classId} onChange={(e) => setCourseId(e.target.value)}>
            <option value="">
              {!classId ? t('Select a class first') : classSubjects === null ? t('Loading…') : subjects.length === 0 ? t('No subject for this class') : t('Choose a subject…')}
            </option>
            {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
      </div>

      {loading ? (
        <div className="card flex items-center justify-center gap-2 py-10 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
      ) : classId && courseId ? (
        roster.length === 0 ? (
          <p className="card py-8 text-center text-sm text-surface-500">{t('No students in this class.')}</p>
        ) : (
          <div className="card p-0 overflow-hidden">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-surface-200 px-4 py-3 dark:border-surface-800">
              <div>
              <p className="font-semibold">{subjectName}</p>
              <p className="text-xs text-surface-500">
                {klass?.name} · {plural(roster.length, { one: '{count} student', other: '{count} students' })}
                {assignment?.teacherName ? ` · ${assignment.teacherName}` : ''}
                {mayWrite ? (isTeacher ? ` · ${projectRegime ? t('you enter the project mark') : t('you enter the CC mark; the other columns are read-only')}` : user?.role === 'Admin' ? ` · ${t('entry of every kind of mark')}` : '') : ` · ${t('read-only')}`}
              </p>
              {calculation && (
                <p className="mt-0.5 text-xs text-surface-500">
                  {projectRegime ? `${t('Project regime')} · ` : ccRegime ? `${t('Continuous assessment regime')} · ` : ''}{t('Average calculation:')} <span className="text-surface-700 dark:text-surface-300">{calculation}</span>
                </p>
              )}
              {projectRegime ? null : editingFormula ? (
                <span className="mt-1 flex flex-wrap items-center gap-1 text-xs">
                  <span className="text-surface-500">{t('CC formula:')}</span>
                  <input className="field h-8 w-56 font-mono text-xs" translate="no" value={formulaDraft} maxLength={500} autoFocus placeholder="=50 %Note1 + 50 %Note2" onChange={(e) => setFormulaDraft(e.target.value)} />
                  <button className="btn-primary h-8 px-2" disabled={savingFormula} onClick={() => void saveFormula()}>{savingFormula ? '…' : 'OK'}</button>
                  <button className="btn-secondary h-8 px-2" disabled={savingFormula} onClick={() => setEditingFormula(false)}>{t('Cancel')}</button>
                </span>
              ) : (
                <p className="mt-0.5 text-xs text-surface-500">
                  {t('CC formula:')} {assignment?.ccFormula ? <span className="font-mono text-surface-700 dark:text-surface-300">{assignment.ccFormula}</span> : <span className="text-surface-400">{t('formula::not set')}</span>}
                  {mayEditFormula && (
                    <button className="ml-1.5 font-medium text-brand-700 hover:underline dark:text-brand-300" onClick={() => { setFormulaDraft(assignment?.ccFormula ?? ''); setEditingFormula(true); }}>{t('Edit')}</button>
                  )}
                </p>
              )}
              </div>
              <div className="flex flex-wrap gap-2">
                <button className="btn-secondary h-9" disabled={printing} onClick={() => void printSheet()}>
                  {printing ? <Loader2 size={15} className="mr-1.5 animate-spin" /> : <Printer size={15} className="mr-1.5" />} {t('Print the sheet')}
                </button>
                {columns.some(roleEditsColumn) && (
                  <button className={editMode ? 'btn-primary h-9' : 'btn-secondary h-9'} aria-pressed={editMode} onClick={() => setEditMode((m) => !m)}>
                    {editMode ? <><Check size={15} className="mr-1.5" /> {t('Finish')}</> : <><Pencil size={15} className="mr-1.5" /> {t('Edit')}</>}
                  </button>
                )}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                    <th className="px-4 py-2">{t('Student')}</th>
                    {columns.map((c) => (
                      <Fragment key={c.key}>
                        <th className="px-3 py-2" title={notCounted(c) ? t('Not counted in this subject’s average') : roleEditsColumn(c) ? undefined : t('Read-only for your role')}>
                          {t(c.label)}
                          {notCounted(c) && <span className="block text-[10px] font-normal normal-case tracking-normal text-amber-700 dark:text-amber-300">{t('not counted')}</span>}
                        </th>
                        {averageColumns.filter((a) => a.after === c.key).map((a) => (
                          <th key={a.key} className="bg-surface-50 px-3 py-2 dark:bg-surface-800/40" title={t(a.title)}>{t(a.label)}</th>
                        ))}
                      </Fragment>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                  {students.map((r, row) => {
                    const marks = bySubject.get(String(r.id)) ?? [];
                    return (
                      <tr key={r.id}>
                        <td className="px-4 py-2 font-medium">{studentDisplayName(r, nameOrder) ?? `#${r.id}`}</td>
                        {columns.map((c) => (
                          <Fragment key={c.key}>
                            {markCell(r, c, marks, row)}
                            {averageColumns.filter((a) => a.after === c.key).map((a) => averageCell(String(r.id), a))}
                          </Fragment>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-surface-200 bg-surface-50 text-xs dark:border-surface-800 dark:bg-surface-800/40">
                    <td className="px-4 py-2 font-medium uppercase tracking-wide text-surface-500">{t('Class average')}</td>
                    {columns.map((c) => (
                      <Fragment key={c.key}>
                        <td className="px-3 py-2 font-bold tabular-nums text-brand-700 dark:text-brand-300">{c.key === 'cc' ? classAverage(ccOf) : ''}</td>
                        {averageColumns.filter((a) => a.after === c.key).map((a) => (
                          <td key={a.key} className="px-3 py-2 font-bold tabular-nums text-brand-700 dark:text-brand-300">
                            {averages === null ? '' : classAverage((sid) => averages.get(sid)?.[a.key])}
                          </td>
                        ))}
                      </Fragment>
                    ))}
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )
      ) : (
        <p className="card py-8 text-center text-sm text-surface-500">
          {!classId ? t('Select a class and a subject to see the marks.') : t('Select a subject to see the marks.')}
        </p>
      )}
    </div>
  );

  function markCell(r: RosterStudent, c: Column, marks: Grade[], row: number) {
    const sid = String(r.id);
    const cell = marks.filter((g) => c.categories.includes(g.category));
    const legacy = c.single && cell.length > 1;
    if (legacy && !canEditColumn(c)) {
      return (
        <td key={c.key} className="px-3 py-2 tabular-nums text-surface-500" title={t('Average of {count} CC marks entered before the “one CC mark” rule', { count: cell.length })}>{average(cell)}</td>
      );
    }
    if (!canEditColumn(c)) {
      return (
        <td key={c.key} className="px-3 py-2 tabular-nums text-surface-500">
          {cell.length === 0 ? <span className="text-surface-300">—</span> : (
            <span className="flex flex-wrap gap-x-2">
              {cell.map((g) => <span key={g.id} title={`${g.date}${g.coefficient !== 1 ? ` · ${t('coef. {value}', { value: g.coefficient })}` : ''}`}>{g.value}</span>)}
            </span>
          )}
        </td>
      );
    }
    const boxes = c.single ? 1 : cell.length + (extra[cellKey(sid, c.key)] ?? 0);
    const shown = (i: number) => drafts[inputKey(sid, c.key, i)] ?? (legacy ? String(Number(average(cell))) : cell[i] ? String(cell[i].value) : '');
    return (
      <td key={c.key} className="px-2 py-1">
        <div className="flex flex-wrap items-center gap-1">
          {Array.from({ length: Math.max(boxes, 1) }, (_, i) => (
            <input
              key={i}
              className="field h-8 w-14 px-1 text-center tabular-nums"
              inputMode="decimal"
              value={shown(i)}
              disabled={saving === inputKey(sid, c.key, i)}
              aria-label={`${r.name ?? sid} — ${t(c.label)}${boxes > 1 ? ` ${i + 1}` : ''}`}
              title={cell[i] ? `${cell[i].date}${cell[i].coefficient !== 1 ? ` · ${t('coef. {value}', { value: cell[i].coefficient })}` : ''}` : undefined}
              onChange={(e) => setDrafts((d) => ({ ...d, [inputKey(sid, c.key, i)]: decimal(e.target.value) }))}
              onBlur={() => void commit(sid, c, i)}
              data-row={row}
              data-col={c.key}
              data-box={i}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); else moveWithArrows(e, row, c.key, i); }}
            />
          ))}
          {!c.single && cell.length > 0 && (extra[cellKey(sid, c.key)] ?? 0) === 0 && (
            <button
              type="button"
              className="grid h-6 w-6 place-items-center rounded-md text-surface-400 hover:bg-surface-100 hover:text-surface-700 dark:hover:bg-surface-800"
              title={t('Add a {kind} mark', { kind: t(c.label) })}
              aria-label={t('Add a {kind} mark to {name}', { kind: t(c.label), name: r.name ?? sid })}
              onClick={() => setExtra((x) => ({ ...x, [cellKey(sid, c.key)]: 1 }))}
            >
              +
            </button>
          )}
        </div>
      </td>
    );
  }
}
