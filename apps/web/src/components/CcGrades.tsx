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
 * Gestion notes CC (feedback #515). For one class: ONE table, a row per student and a column per
 * subject (feedback #535 — the subject list and the marks used to be two tables), each column
 * header carrying the subject's teacher and CC formula; the subject picker narrows it to one
 * column. ONE CC note per student per subject (feedback #520) — the note the filière formula uses. An admin sees every subject of every
 * class; a teacher sees (and edits) the subjects they teach in their own classes. The cell saves
 * when it loses focus: a new value updates the mark, a cleared cell deletes it, a value in an
 * empty cell creates it. A student who already carries several CC marks (entered before the
 * one-note rule) shows their coefficient-weighted average; typing a new value there collapses
 * them into that single mark (feedback #523 — it used to be locked).
 *
 * Each (class, subject) also carries a CC formula — the written rule for how its CC note is
 * calculated ("=50 %Note1 + 50 %Note2"). It is listed for every subject of the class, and edited
 * by the teacher the subject is assigned to (the route only lets them).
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
  const [editingFormula, setEditingFormula] = useState<string | null>(null);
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
    setEditingFormula(null);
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
      })
      .catch((e) => { if (live) toast((e as Error).message, 'error'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [classId, academicYearId, myTeacherId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setDrafts({}); setEditingFormula(null); setEditMode(false); }, [courseId]);

  const KEY = (studentId: string, cid: string) => `${studentId}:${cid}`;
  // A student's CC marks in one subject, oldest first — normally one; several only for legacy data.
  const byStudent = useMemo(() => {
    const map = new Map<string, Grade[]>();
    for (const g of grades) {
      if (!isCc(g) || g.course_id == null) continue;
      const k = KEY(String(g.student_id), String(g.course_id));
      map.set(k, [...(map.get(k) ?? []), g]);
    }
    for (const list of map.values()) list.sort((a, b) => a.date.localeCompare(b.date) || Number(a.id) - Number(b.id));
    return map;
  }, [grades]);

  const marksOf = (sid: string, cid: string) => byStudent.get(KEY(sid, cid)) ?? [];
  /** Several marks = legacy data: shown as their average until a new value collapses them into one. */
  const isLegacy = (sid: string, cid: string) => marksOf(sid, cid).length > 1;
  const storedNote = (sid: string, cid: string) => {
    const marks = marksOf(sid, cid);
    return marks.length > 1 ? weightedAverage(marks.map((g) => ({ value: g.value, coefficient: g.coefficient }))) : marks[0]?.value ?? null;
  };
  const shownValue = (sid: string, cid: string) => {
    const d = drafts[KEY(sid, cid)];
    if (d !== undefined) return d;
    const v = storedNote(sid, cid);
    return v === null ? '' : String(Number(v.toFixed(2)));
  };
  const ccNote = (sid: string, cid: string) => {
    const draft = drafts[KEY(sid, cid)];
    const v = draft !== undefined ? (draft.trim() === '' ? null : Number(draft)) : storedNote(sid, cid);
    return v !== null && Number.isFinite(v) && v >= 0 && v <= 20 ? v : null;
  };
  /** The columns: every subject of the class, or the one picked in the filter. */
  const columns = useMemo(() => (courseId ? subjects.filter((x) => x.id === courseId) : subjects), [subjects, courseId]);
  const columnAverage = (cid: string) => {
    const notes = roster.map((r) => ccNote(String(r.id), cid)).filter((x): x is number => x !== null);
    return notes.length ? notes.reduce((sum, x) => sum + x, 0) / notes.length : null;
  };

  async function commit(studentId: string, cid: string) {
    const key = KEY(studentId, cid);
    const draft = drafts[key];
    if (draft === undefined) return;
    const [existing, ...extras] = marksOf(studentId, cid);
    const current = isLegacy(studentId, cid) ? Number((storedNote(studentId, cid) ?? 0).toFixed(2)) : existing?.value;
    const done = () => setDrafts((d) => { const { [key]: _gone, ...rest } = d; return rest; });
    const raw = draft.trim();
    if (raw === '' && !existing) return done();
    const value = Number(raw);
    if (raw !== '' && (!Number.isFinite(value) || value < 0 || value > 20)) {
      toast('La note doit être comprise entre 0 et 20.', 'error');
      return done();
    }
    if (existing && raw !== '' && value === current) return done();
    setSaving(key);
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
          classId, courseId: cid, type: 'cc', category: 'cc', teacherId: myTeacherId ?? undefined, academicYearId,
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

  const assignmentOf = (cid: string) => assignments.find((a) => String(a.courseId) === cid) ?? null;
  // Only the teacher the subject is assigned to edits its CC formula (the route refuses everyone else).
  const mayEditFormula = (cid: string) => {
    const a = assignmentOf(cid);
    return user?.role === 'Teacher' && !!a && !!myTeacherId && String(a.teacherId) === String(myTeacherId);
  };

  async function saveFormula(cid: string) {
    if (!classId) return;
    setSavingFormula(true);
    try {
      const saved = await apiSetSubjectCcFormula(classId, cid, formulaDraft.trim() || null);
      setAssignments((list) => list.map((a) => (String(a.courseId) === cid ? { ...a, ccFormula: saved.ccFormula } : a)));
      setEditingFormula(null);
      toast('Formule enregistrée', 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSavingFormula(false);
    }
  }

  // View mode is the default: marks are read, never edited by a stray click. "Modifier" turns the cells into inputs.
  const canEdit = mayWrite && editMode;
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
              <option value="">{!classId ? 'Choisissez d\'abord une classe' : subjects.length === 0 && !loading ? 'Aucune matière affectée à cette classe' : 'Toutes les matières'}</option>
              {subjects.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
        </div>
      </div>

      {loading ? (
        <div className="card flex items-center justify-center gap-2 py-10 text-surface-500"><Loader2 size={18} className="animate-spin" /> Chargement…</div>
      ) : classId && columns.length > 0 ? (
        roster.length === 0 ? (
          <p className="card py-8 text-center text-sm text-surface-500">Aucun étudiant dans cette classe.</p>
        ) : (
          <div className="card p-0 overflow-hidden">
            {mayWrite && (
              <div className="flex justify-end border-b border-surface-200 px-4 py-3 dark:border-surface-800">
                <button className={editMode ? 'btn-primary h-9' : 'btn-secondary h-9'} aria-pressed={editMode} onClick={() => setEditMode((m) => !m)}>
                  {editMode ? <><Check size={15} className="mr-1.5" /> Terminer</> : <><Pencil size={15} className="mr-1.5" /> Modifier</>}
                </button>
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left align-top text-xs dark:border-surface-800">
                    <th className="sticky left-0 z-10 bg-white px-4 py-2 uppercase tracking-wide text-surface-400 dark:bg-surface-900">Étudiant</th>
                    {columns.map((c) => {
                      const a = assignmentOf(c.id);
                      return (
                        <th key={c.id} className="min-w-[11rem] px-3 py-2 text-right font-normal">
                          <p className="font-semibold text-surface-800 dark:text-surface-200">{c.name}</p>
                          <p className="text-surface-500">{a?.teacherName ?? '—'}</p>
                          {editingFormula === c.id ? (
                            <span className="mt-1 flex flex-wrap items-center justify-end gap-1">
                              <input className="field h-8 w-40 font-mono text-xs" value={formulaDraft} maxLength={500} autoFocus placeholder="=50 %Note1 + 50 %Note2" onChange={(e) => setFormulaDraft(e.target.value)} />
                              <button className="btn-primary h-8 px-2" disabled={savingFormula} onClick={() => void saveFormula(c.id)}>{savingFormula ? '…' : 'OK'}</button>
                              <button className="btn-secondary h-8 px-2" disabled={savingFormula} onClick={() => setEditingFormula(null)}>Annuler</button>
                            </span>
                          ) : (
                            <p className="font-mono">
                              {a?.ccFormula ?? <span className="font-sans text-surface-400">Non renseignée</span>}
                              {mayEditFormula(c.id) && (
                                <button className="ml-1.5 font-sans font-medium text-brand-700 hover:underline dark:text-brand-300" onClick={() => { setFormulaDraft(a?.ccFormula ?? ''); setEditingFormula(c.id); }}>Modifier</button>
                              )}
                            </p>
                          )}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                  {roster.map((r) => {
                    const sid = String(r.id);
                    return (
                      <tr key={sid}>
                        <td className="sticky left-0 z-10 bg-white px-4 py-1.5 dark:bg-surface-900">{r.name ?? sid}</td>
                        {columns.map((c) => (
                          <td key={c.id} className="px-3 py-1 text-right">
                            {canEdit ? (
                              <input
                                className="field h-8 w-20 px-1 text-center tabular-nums"
                                inputMode="decimal"
                                value={shownValue(sid, c.id)}
                                disabled={saving === KEY(sid, c.id)}
                                aria-label={`${r.name ?? sid} — ${c.name} — note CC`}
                                onChange={(e) => setDrafts((d) => ({ ...d, [KEY(sid, c.id)]: decimal(e.target.value) }))}
                                onBlur={() => void commit(sid, c.id)}
                                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                              />
                            ) : (
                              <span className="font-bold tabular-nums" title={isLegacy(sid, c.id) ? `Moyenne de ${marksOf(sid, c.id).length} notes CC saisies avant la règle « une seule note CC »` : undefined}>{fmt(ccNote(sid, c.id))}</span>
                            )}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-surface-200 bg-surface-50 text-xs dark:border-surface-800 dark:bg-surface-800/40">
                    <td className="sticky left-0 z-10 bg-surface-50 px-4 py-2 font-medium uppercase tracking-wide text-surface-500 dark:bg-surface-800">Moyenne de la classe</td>
                    {columns.map((c) => (
                      <td key={c.id} className="px-3 py-2 text-right font-bold tabular-nums text-brand-700 dark:text-brand-300">{fmt(columnAverage(c.id))}</td>
                    ))}
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )
      ) : null}
    </div>
  );
}
