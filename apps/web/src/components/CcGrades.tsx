import { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, Pencil } from 'lucide-react';
import {
  apiAuthMe, apiBulkCreateGrades, apiDeleteGrade, apiGetClassStudents, apiGradesByClass, apiListClasses, apiListCourseTeachers,
  apiListTeachers, apiSetSubjectCcFormula, apiUpdateGrade, ClassItem, CourseTeacherAssignment, Grade, RosterStudent,
} from '../api';
import { useAcademicYear } from '../academic-year';
import { useAuth } from '../auth';
import { useSubscription } from '../subscription';
import { useToast } from '../toast';

/**
 * Gestion notes CC (feedback #515). For one class and one subject: ONE CC note per student
 * (feedback #520) — the note the filière formula uses. An admin sees every subject of every
 * class; a teacher sees (and edits) the subjects they teach in their own classes. The cell saves
 * when it loses focus: a new value updates the mark, a cleared cell deletes it, a value in an
 * empty cell creates it. A student who already carries several CC marks (entered before the
 * one-note rule) shows their coefficient-weighted average; typing a new value there collapses
 * them into that single mark (feedback #523 — it used to be locked).
 *
 * Each (class, subject) also carries a CC formula — the written rule for how its CC note is
 * calculated ("=50 %Note1 + 50 %Note2"). It is listed for every subject of the class, and edited
 * by the teacher the subject is assigned to (the route only lets them; an admin's lever is the
 * filière's formula, in Barèmes & Formules).
 */

const isCc = (g: Grade) => g.category === 'cc' || g.category === 'project';
const decimal = (v: string) => v.replace(/,/g, '.').replace(/[^0-9.]/g, '');
const fmt = (n: number | null) => (n === null ? '—' : n.toFixed(2));

/** Σ(note × coefficient) / Σ coefficients — null when nothing is graded. */
function weightedAverage(marks: Array<{ value: number; coefficient: number }>): number | null {
  const total = marks.reduce((s, m) => s + m.coefficient, 0);
  return marks.length && total > 0 ? marks.reduce((s, m) => s + m.value * m.coefficient, 0) / total : null;
}

export function CcGrades() {
  const toast = useToast();
  const { user } = useAuth();
  const { academicYearId } = useAcademicYear();
  const mayWrite = useSubscription().canWrite('grades');
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [myTeacherId, setMyTeacherId] = useState<string | null>(null);
  const [classId, setClassId] = useState('');
  const [courseId, setCourseId] = useState('');
  const [subjects, setSubjects] = useState<Array<{ id: string; name: string }>>([]);
  const [roster, setRoster] = useState<RosterStudent[]>([]);
  const [grades, setGrades] = useState<Grade[]>([]);
  const [loading, setLoading] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [assignments, setAssignments] = useState<CourseTeacherAssignment[]>([]);
  const [editingFormula, setEditingFormula] = useState(false);
  const [formulaDraft, setFormulaDraft] = useState('');
  const [savingFormula, setSavingFormula] = useState(false);

  // GET /classes is already scoped to a teacher's own classes (ScopeService); the signed-in teacher
  // is found by e-mail, the way the grade entry does.
  useEffect(() => {
    (async () => {
      try {
        const [cls, me, teachers] = await Promise.all([apiListClasses(academicYearId), apiAuthMe(), apiListTeachers({ academicYearId })]);
        setClasses(cls);
        setMyTeacherId(teachers.find((t) => t.email === me.email)?.id ?? null);
      } catch (e) {
        toast((e as Error).message, 'error');
      }
    })();
  }, [academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setCourseId('');
    setSubjects([]);
    setRoster([]);
    setGrades([]);
    setDrafts({});
    setAssignments([]);
    setEditingFormula(false);
    if (!classId) return;
    let live = true;
    setLoading(true);
    Promise.all([
      apiGetClassStudents(classId),
      apiGradesByClass(classId, academicYearId),
      apiListCourseTeachers(classId).catch(() => [] as CourseTeacherAssignment[]),
    ])
      .then(([r, g, affectations]) => {
        if (!live) return;
        setRoster(r);
        setGrades(g);
        // A teacher: the subjects named after them in this class (every subject when none is).
        const mine = myTeacherId ? affectations.filter((a) => String(a.teacherId) === String(myTeacherId)) : [];
        const pool = mine.length ? mine : affectations;
        setAssignments(pool);
        const unique = [...new Map(pool.map((a) => [String(a.courseId), { id: String(a.courseId), name: a.courseName ?? `#${a.courseId}` }])).values()];
        setSubjects(unique.sort((a, b) => a.name.localeCompare(b.name, 'fr')));
        if (unique.length === 1) setCourseId(unique[0].id);
      })
      .catch((e) => { if (live) toast((e as Error).message, 'error'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [classId, academicYearId, myTeacherId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setDrafts({}); setEditingFormula(false); setEditMode(false); }, [courseId]);

  // A student's CC marks, oldest first — normally one; several only for legacy data.
  const byStudent = useMemo(() => {
    const map = new Map<string, Grade[]>();
    for (const g of grades) {
      if (!isCc(g) || String(g.course_id ?? '') !== courseId) continue;
      map.set(String(g.student_id), [...(map.get(String(g.student_id)) ?? []), g]);
    }
    for (const list of map.values()) list.sort((a, b) => a.date.localeCompare(b.date) || Number(a.id) - Number(b.id));
    return map;
  }, [grades, courseId]);

  const marksOf = (studentId: string) => byStudent.get(studentId) ?? [];
  /** Several marks = legacy data: shown as their average until a new value collapses them into one. */
  const isLegacy = (studentId: string) => marksOf(studentId).length > 1;
  const storedNote = (studentId: string) => {
    const marks = marksOf(studentId);
    return marks.length > 1 ? weightedAverage(marks.map((g) => ({ value: g.value, coefficient: g.coefficient }))) : marks[0]?.value ?? null;
  };
  const shownValue = (studentId: string) => {
    const d = drafts[studentId];
    if (d !== undefined) return d;
    const v = storedNote(studentId);
    return v === null ? '' : String(Number(v.toFixed(2)));
  };
  const ccNote = (studentId: string) => {
    const draft = drafts[studentId];
    const v = draft !== undefined ? (draft.trim() === '' ? null : Number(draft)) : storedNote(studentId);
    return v !== null && Number.isFinite(v) && v >= 0 && v <= 20 ? v : null;
  };
  const classAverage = useMemo(() => {
    const notes = roster.map((r) => ccNote(String(r.id))).filter((x): x is number => x !== null);
    return notes.length ? notes.reduce((s, x) => s + x, 0) / notes.length : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roster, byStudent, drafts]);

  async function commit(studentId: string) {
    const draft = drafts[studentId];
    if (draft === undefined) return;
    const [existing, ...extras] = marksOf(studentId);
    const current = isLegacy(studentId) ? Number((storedNote(studentId) ?? 0).toFixed(2)) : existing?.value;
    const done = () => setDrafts((d) => { const { [studentId]: _gone, ...rest } = d; return rest; });
    const raw = draft.trim();
    if (raw === '' && !existing) return done();
    const value = Number(raw);
    if (raw !== '' && (!Number.isFinite(value) || value < 0 || value > 20)) {
      toast('La note doit être comprise entre 0 et 20.', 'error');
      return done();
    }
    if (existing && raw !== '' && value === current) return done();
    setSaving(studentId);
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
          classId, courseId, type: 'cc', category: 'cc', teacherId: myTeacherId ?? undefined, academicYearId,
          grades: [{ studentId, value, coefficient: 1 }],
        });
        setGrades((g) => [...g, ...created.grades]);
      }
      done();
    } catch (e) {
      toast((e as Error).message, 'error');
      done();
    } finally {
      setSaving(null);
    }
  }

  const assignment = assignments.find((a) => String(a.courseId) === courseId) ?? null;
  // Only the teacher the subject is assigned to edits its CC formula (the route refuses everyone else).
  const mayEditFormula = user?.role === 'Teacher' && !!assignment && !!myTeacherId && String(assignment.teacherId) === String(myTeacherId);
  const ccCount = (cid: string) => grades.filter((g) => isCc(g) && String(g.course_id ?? '') === String(cid)).length;

  async function saveFormula() {
    if (!classId || !courseId) return;
    setSavingFormula(true);
    try {
      const saved = await apiSetSubjectCcFormula(classId, courseId, formulaDraft.trim() || null);
      setAssignments((list) => list.map((a) => (String(a.courseId) === courseId ? { ...a, ccFormula: saved.ccFormula } : a)));
      setEditingFormula(false);
      toast('Formule enregistrée', 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSavingFormula(false);
    }
  }

  // View mode is the default: marks are read, never edited by a stray click. "Modifier" turns the cells into inputs.
  const canEdit = mayWrite && editMode;
  const subjectName = subjects.find((s) => s.id === courseId)?.name;
  return (
    <div className="space-y-4">
      <div className="card space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">Gestion notes CC</h3>
          <p className="text-xs text-surface-500">
            Chaque étudiant a une seule note CC par matière : c'est elle qui entre dans la formule de la filière.
            {mayWrite ? ' Cliquez sur « Modifier » pour la saisir : elle est enregistrée dès que vous quittez la case.' : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs text-surface-500">
            <span className="mb-1 block">Classe</span>
            <select className="field h-9 w-64" value={classId} onChange={(e) => setClassId(e.target.value)}>
              <option value="">Choisir une classe…</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="text-xs text-surface-500">
            <span className="mb-1 block">Matière</span>
            <select className="field h-9 w-72" value={courseId} disabled={!classId} onChange={(e) => setCourseId(e.target.value)}>
              <option value="">{!classId ? 'Choisissez d\'abord une classe' : subjects.length === 0 && !loading ? 'Aucune matière affectée à cette classe' : 'Choisir une matière…'}</option>
              {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        </div>
      </div>

      {classId && !loading && assignments.length > 0 && (
        <div className="card p-0 overflow-hidden">
          <div className="border-b border-surface-200 px-4 py-3 dark:border-surface-800">
            <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">Mode de calcul de la note CC, par matière</h3>
            <p className="text-xs text-surface-500">Chaque matière de la classe avec sa formule, rédigée par son enseignant. Cliquez sur une matière pour voir et gérer ses notes.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                  <th className="px-4 py-2">Matière</th><th className="px-4 py-2">Enseignant</th><th className="px-4 py-2">Formule de la note CC</th><th className="px-4 py-2 text-right">Notes CC</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {assignments.map((a) => (
                  <tr key={String(a.courseId)} className={String(a.courseId) === courseId ? 'bg-brand-50/60 dark:bg-brand-500/10' : ''}>
                    <td className="px-4 py-2">
                      <button type="button" className="text-left font-medium text-brand-700 hover:underline dark:text-brand-300" onClick={() => setCourseId(String(a.courseId))}>{a.courseName ?? `#${a.courseId}`}</button>
                    </td>
                    <td className="px-4 py-2 text-surface-500">{a.teacherName ?? '—'}</td>
                    <td className="px-4 py-2 font-mono text-xs">{a.ccFormula ?? <span className="font-sans text-surface-400">Non renseignée</span>}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{ccCount(String(a.courseId))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {loading ? (
        <div className="card flex items-center justify-center gap-2 py-10 text-surface-500"><Loader2 size={18} className="animate-spin" /> Chargement…</div>
      ) : classId && courseId ? (
        roster.length === 0 ? (
          <p className="card py-8 text-center text-sm text-surface-500">Aucun étudiant dans cette classe.</p>
        ) : (
          <div className="card p-0 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-200 px-4 py-3 dark:border-surface-800">
              <p className="font-semibold">{subjectName}</p>
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-sm text-surface-500">
                  Moyenne de la classe (note CC) <span className="font-bold text-brand-700 dark:text-brand-300">{fmt(classAverage)}</span>
                </p>
                {mayWrite && (
                  <button className={editMode ? 'btn-primary h-9' : 'btn-secondary h-9'} aria-pressed={editMode} onClick={() => setEditMode((m) => !m)}>
                    {editMode ? <><Check size={15} className="mr-1.5" /> Terminer</> : <><Pencil size={15} className="mr-1.5" /> Modifier</>}
                  </button>
                )}
              </div>
            </div>
            <div className="border-b border-surface-200 px-4 py-3 text-sm dark:border-surface-800">
              <p className="text-xs font-medium uppercase tracking-wide text-surface-400">Formule de la note CC</p>
              {editingFormula ? (
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <input className="field h-9 min-w-[18rem] flex-1 font-mono text-xs" value={formulaDraft} maxLength={500} autoFocus placeholder="=50 %Note1 + 50 %Note2" onChange={(e) => setFormulaDraft(e.target.value)} />
                  <button className="btn-primary h-9" disabled={savingFormula} onClick={() => void saveFormula()}>{savingFormula ? '…' : 'Enregistrer'}</button>
                  <button className="btn-secondary h-9" disabled={savingFormula} onClick={() => setEditingFormula(false)}>Annuler</button>
                </div>
              ) : (
                <p className="mt-0.5 flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs">{assignment?.ccFormula ?? <span className="font-sans text-surface-400">Non renseignée</span>}</span>
                  {mayEditFormula && (
                    <button className="text-xs font-medium text-brand-700 hover:underline dark:text-brand-300" onClick={() => { setFormulaDraft(assignment?.ccFormula ?? ''); setEditingFormula(true); }}>Modifier</button>
                  )}
                  {!mayEditFormula && assignment && <span className="text-xs text-surface-400">· rédigée par {assignment.teacherName ?? "l'enseignant de la matière"}</span>}
                </p>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                    <th className="px-4 py-2">Étudiant</th>
                    <th className="px-3 py-2 text-right">Note CC</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                  {roster.map((r) => {
                    const sid = String(r.id);
                    return (
                      <tr key={sid}>
                        <td className="px-4 py-1.5">{r.name ?? sid}</td>
                        <td className="px-3 py-1 text-right">
                          {canEdit ? (
                            <input
                              className="field h-8 w-20 px-1 text-center tabular-nums"
                              inputMode="decimal"
                              value={shownValue(sid)}
                              disabled={saving === sid}
                              aria-label={`${r.name ?? sid} — note CC`}
                              onChange={(e) => setDrafts((d) => ({ ...d, [sid]: decimal(e.target.value) }))}
                              onBlur={() => void commit(sid)}
                              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                            />
                          ) : (
                            <span className="font-bold tabular-nums" title={isLegacy(sid) ? `Moyenne de ${marksOf(sid).length} notes CC saisies avant la règle « une seule note CC »` : undefined}>{fmt(ccNote(sid))}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : null}
    </div>
  );
}
