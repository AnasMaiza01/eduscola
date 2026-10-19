import { useEffect, useMemo, useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import {
  apiAuthMe, apiBulkCreateGrades, apiDeleteGrade, apiGetClassStudents, apiGradesByClass, apiListClasses, apiListCourseTeachers,
  apiListTeachers, apiSetSubjectCcFormula, apiUpdateGrade, ClassItem, CourseTeacherAssignment, Grade, RosterStudent,
} from '../api';
import { useAcademicYear } from '../academic-year';
import { useAuth } from '../auth';
import { useSubscription } from '../subscription';
import { useToast } from '../toast';

/**
 * Gestion notes CC (feedback #515). For one class and one subject: every continuous-control mark
 * of every student, side by side, and the CC note they make — the coefficient-weighted average,
 * the same one the filière formula uses. An admin sees every subject of every class; a teacher
 * sees (and edits) the subjects they teach in their own classes. A cell saves when it loses
 * focus: a new value updates the mark, a cleared cell deletes it, a value in an empty cell
 * creates one.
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
  const [extraCols, setExtraCols] = useState(0);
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
    setExtraCols(0);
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

  useEffect(() => { setDrafts({}); setExtraCols(0); setEditingFormula(false); }, [courseId]);

  // The k-th CC mark of a student (oldest first) lands in column k.
  const byStudent = useMemo(() => {
    const map = new Map<string, Grade[]>();
    for (const g of grades) {
      if (!isCc(g) || String(g.course_id ?? '') !== courseId) continue;
      map.set(String(g.student_id), [...(map.get(String(g.student_id)) ?? []), g]);
    }
    for (const list of map.values()) list.sort((a, b) => a.date.localeCompare(b.date) || Number(a.id) - Number(b.id));
    return map;
  }, [grades, courseId]);
  const columns = Math.max(0, ...[...byStudent.values()].map((l) => l.length)) + extraCols;

  const key = (studentId: string, k: number) => `${studentId}:${k}`;
  const cellGrade = (studentId: string, k: number) => byStudent.get(studentId)?.[k];
  const shownValue = (studentId: string, k: number) => {
    const d = drafts[key(studentId, k)];
    if (d !== undefined) return d;
    const g = cellGrade(studentId, k);
    return g ? String(g.value) : '';
  };
  /** The coefficient of a column: the one its existing marks carry (they were entered together), else 1. */
  const columnCoefficient = (k: number) => {
    const counts = new Map<number, number>();
    for (const list of byStudent.values()) if (list[k]) counts.set(list[k].coefficient, (counts.get(list[k].coefficient) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 1;
  };
  const ccNote = (studentId: string) => {
    const marks: Array<{ value: number; coefficient: number }> = [];
    for (let k = 0; k < columns; k++) {
      const g = cellGrade(studentId, k);
      const draft = drafts[key(studentId, k)];
      const v = draft !== undefined ? (draft.trim() === '' ? null : Number(draft)) : g ? g.value : null;
      if (v !== null && Number.isFinite(v) && v >= 0 && v <= 20) marks.push({ value: v, coefficient: g?.coefficient ?? columnCoefficient(k) });
    }
    return weightedAverage(marks);
  };
  const classAverage = useMemo(() => {
    const notes = roster.map((r) => ccNote(String(r.id))).filter((x): x is number => x !== null);
    return notes.length ? notes.reduce((s, x) => s + x, 0) / notes.length : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roster, byStudent, drafts, columns]);

  async function commit(studentId: string, k: number) {
    const k2 = key(studentId, k);
    const draft = drafts[k2];
    if (draft === undefined) return;
    const existing = cellGrade(studentId, k);
    const done = () => setDrafts((d) => { const { [k2]: _gone, ...rest } = d; return rest; });
    const raw = draft.trim();
    if (raw === '' && !existing) return done();
    const value = Number(raw);
    if (raw !== '' && (!Number.isFinite(value) || value < 0 || value > 20)) {
      toast('La note doit être comprise entre 0 et 20.', 'error');
      return done();
    }
    if (existing && raw !== '' && value === existing.value) return done();
    setSaving(k2);
    try {
      if (existing && raw === '') {
        await apiDeleteGrade(existing.id);
        setGrades((g) => g.filter((x) => x.id !== existing.id));
      } else if (existing) {
        const updated = await apiUpdateGrade(existing.id, { value });
        setGrades((g) => g.map((x) => (x.id === existing.id ? { ...x, ...updated } : x)));
      } else {
        const created = await apiBulkCreateGrades({
          classId, courseId, type: 'cc', category: 'cc', teacherId: myTeacherId ?? undefined, academicYearId,
          grades: [{ studentId, value, coefficient: columnCoefficient(k) }],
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

  const subjectName = subjects.find((s) => s.id === courseId)?.name;
  return (
    <div className="space-y-4">
      <div className="card space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">Gestion notes CC</h3>
          <p className="text-xs text-surface-500">
            La note CC d'un étudiant est la moyenne, pondérée par les coefficients, de toutes ses notes de contrôle continu dans la matière : c'est elle qui entre dans la formule de la filière.
            {mayWrite ? ' Modifiez une note dans le tableau : elle est enregistrée dès que vous quittez la case.' : ''}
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
              <p className="text-sm text-surface-500">
                Moyenne de la classe (note CC) <span className="font-bold text-brand-700 dark:text-brand-300">{fmt(classAverage)}</span>
              </p>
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
                    {Array.from({ length: columns }, (_, k) => (
                      <th key={k} className="px-2 py-2 text-center" title={`Coefficient ${columnCoefficient(k)}`}>
                        CC {k + 1}
                        <span className="block text-[10px] font-normal normal-case text-surface-400">coef. {columnCoefficient(k)}</span>
                      </th>
                    ))}
                    {mayWrite && (
                      <th className="px-2 py-2 text-center">
                        <button
                          type="button"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-dashed border-surface-300 text-brand-700 hover:border-brand-400 hover:bg-brand-50 dark:border-surface-700 dark:text-brand-300 dark:hover:bg-brand-500/10"
                          title="Ajouter une colonne de contrôle (CC)"
                          aria-label="Ajouter une colonne de contrôle (CC)"
                          onClick={() => setExtraCols((n) => n + 1)}
                        >
                          <Plus size={14} />
                        </button>
                      </th>
                    )}
                    <th className="px-3 py-2 text-right">Note CC</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                  {roster.map((r) => {
                    const sid = String(r.id);
                    return (
                      <tr key={sid}>
                        <td className="px-4 py-1.5">{r.name ?? sid}</td>
                        {Array.from({ length: columns }, (_, k) => (
                          <td key={k} className="px-2 py-1 text-center">
                            {mayWrite ? (
                              <input
                                className="field h-8 w-16 px-1 text-center tabular-nums"
                                inputMode="decimal"
                                value={shownValue(sid, k)}
                                disabled={saving === key(sid, k)}
                                aria-label={`${r.name ?? sid} — CC ${k + 1}`}
                                onChange={(e) => setDrafts((d) => ({ ...d, [key(sid, k)]: decimal(e.target.value) }))}
                                onBlur={() => void commit(sid, k)}
                                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                              />
                            ) : (
                              <span className="tabular-nums">{shownValue(sid, k) || '—'}</span>
                            )}
                          </td>
                        ))}
                        {mayWrite && <td />}
                        <td className="px-3 py-1.5 text-right font-bold tabular-nums">{fmt(ccNote(sid))}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {columns === 0 && <p className="px-4 pb-6 pt-2 text-center text-sm text-surface-500">Aucune note CC pour cette matière. {mayWrite ? 'Cliquez sur « + » dans l\'en-tête du tableau pour ajouter un contrôle.' : ''}</p>}
            </div>
          </div>
        )
      ) : null}
    </div>
  );
}
