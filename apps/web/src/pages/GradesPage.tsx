import { useEffect, useMemo, useState } from 'react';
import { ClipboardList, Loader2, Save, History, X } from 'lucide-react';
import {
  apiListClasses,
  apiGetClassStudents,
  apiGradesByClass,
  apiGradesByStudent,
  apiBulkCreateGrades,
  apiListTeachers,
  apiAuthMe,
  weightedAverage,
  ClassItem,
  RosterStudent,
  Grade,
  GradeCategory,
} from '../api';
import { useI18n } from '../i18n';

const fmt = (n: number | null) => (n === null ? '—' : n.toFixed(2));

/**
 * Grades workspace: pick a class → see its roster with each student's existing
 * grades + average → enter a value/coefficient per student and save them all at
 * once (bulk). A per-student history modal shows every grade + overall average.
 *
 * Teacher View: if the logged-in user's email matches a teacher, the class list
 * is filtered to that teacher's classes; otherwise all classes are shown.
 */
export function GradesPage() {
  const { t } = useI18n();
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [myTeacherId, setMyTeacherId] = useState<string | null>(null);
  const [selected, setSelected] = useState('');
  const [roster, setRoster] = useState<RosterStudent[]>([]);
  const [grades, setGrades] = useState<Grade[]>([]);
  const [batchType, setBatchType] = useState('exam');
  const [batchCategory, setBatchCategory] = useState<GradeCategory>('cc');
  const [inputs, setInputs] = useState<Record<string, { value: string; coef: string }>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<RosterStudent | null>(null);

  // Load classes + resolve "am I a teacher?" for the Teacher-View filter.
  useEffect(() => {
    (async () => {
      try {
        const [cls, me, teachers] = await Promise.all([apiListClasses(), apiAuthMe(), apiListTeachers()]);
        setClasses(cls);
        const mine = teachers.find((t) => t.email === me.email);
        setMyTeacherId(mine ? mine.id : null);
      } catch (e) {
        setError((e as Error).message);
      }
    })();
  }, []);

  const visibleClasses = useMemo(
    () => (myTeacherId ? classes.filter((c) => c.teacher_id === myTeacherId) : classes),
    [classes, myTeacherId],
  );

  async function loadClass(classId: string) {
    setSelected(classId);
    setInputs({});
    setError(null);
    if (!classId) {
      setRoster([]);
      setGrades([]);
      return;
    }
    setLoading(true);
    try {
      const [r, g] = await Promise.all([apiGetClassStudents(classId), apiGradesByClass(classId)]);
      setRoster(r);
      setGrades(g);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  const gradesByStudent = useMemo(() => {
    const m = new Map<string, Grade[]>();
    for (const g of grades) {
      const arr = m.get(String(g.student_id)) ?? [];
      arr.push(g);
      m.set(String(g.student_id), arr);
    }
    return m;
  }, [grades]);

  function setInput(studentId: string, field: 'value' | 'coef', v: string) {
    setInputs((prev) => {
      const curr = prev[studentId] ?? { value: '', coef: '' };
      return { ...prev, [studentId]: { ...curr, [field]: v } };
    });
  }

  async function saveAll() {
    const items = Object.entries(inputs)
      .filter(([, v]) => v.value.trim() !== '' && !Number.isNaN(Number(v.value)))
      .map(([studentId, v]) => ({
        studentId,
        value: Number(v.value),
        coefficient: v.coef.trim() ? Number(v.coef) : undefined,
      }));
    if (items.length === 0) {
      setError(t('Enter at least one grade value.'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiBulkCreateGrades({
        classId: selected,
        type: batchType.trim() || undefined,
        category: batchCategory,
        teacherId: myTeacherId ?? undefined,
        grades: items,
      });
      setInputs({});
      const g = await apiGradesByClass(selected);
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
        <h1 className="text-2xl font-bold tracking-tight">{t('Grades')}</h1>
        <p className="mt-1 text-surface-500">
          {t('Select a class, then enter a grade for each student and save them all at once.')}
        </p>
      </div>

      <div className="card flex flex-wrap items-end gap-4">
        <div className="min-w-[240px] flex-1">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Class')}</label>
          <select className="field" value={selected} onChange={(e) => loadClass(e.target.value)}>
            <option value="">{t('Select a class…')}</option>
            {visibleClasses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.course_name ? ` · ${c.course_name}` : ''}
              </option>
            ))}
          </select>
        </div>
        <div className="w-40">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Type')}</label>
          <input className="field" value={batchType} onChange={(e) => setBatchType(e.target.value)} placeholder={t('exam, CC…')} />
        </div>
        <div className="w-40">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Category')}</label>
          <select className="field" value={batchCategory} onChange={(e) => setBatchCategory(e.target.value as GradeCategory)}>
            <option value="cc">CC (contrôle continu)</option>
            <option value="exam">{t('Exam')}</option>
            <option value="rattrapage">{t('Rattrapage')}</option>
            <option value="project">{t('Project')}</option>
          </select>
        </div>
        <button className="btn-primary" onClick={saveAll} disabled={!selected || saving}>
          {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Save size={16} className="mr-1.5" />}
          {t('Save all grades')}
        </button>
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      <div className="card p-0 overflow-hidden">
        {!selected ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <ClipboardList size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{t('Pick a class to enter grades.')}</p>
          </div>
        ) : loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500">
            <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
          </div>
        ) : roster.length === 0 ? (
          <div className="py-12 text-center text-sm text-surface-500">{t('No students enrolled in this class.')}</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                <th className="px-4 py-3 font-medium">{t('Student')}</th>
                <th className="px-4 py-3 font-medium">{t('Existing grades')}</th>
                <th className="px-4 py-3 font-medium">{t('Avg')}</th>
                <th className="px-4 py-3 font-medium">{t('New value')}</th>
                <th className="px-4 py-3 font-medium">{t('Coef')}</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {roster.map((s) => {
                const gs = gradesByStudent.get(String(s.id)) ?? [];
                return (
                  <tr key={s.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                    <td className="px-4 py-3 font-medium">{s.name ?? `#${s.id}`}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {gs.length === 0 ? (
                          <span className="text-surface-400">—</span>
                        ) : (
                          gs.map((g) => (
                            <span
                              key={g.id}
                              className="rounded-md bg-surface-100 px-1.5 py-0.5 text-xs text-surface-600 dark:bg-surface-800 dark:text-surface-300"
                              title={`${g.type ?? 'grade'} · coef ${g.coefficient}`}
                            >
                              {g.value}
                            </span>
                          ))
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-semibold">{fmt(weightedAverage(gs))}</td>
                    <td className="px-4 py-3">
                      <input
                        className="field h-9 w-20"
                        type="number"
                        step="0.25"
                        value={inputs[s.id]?.value ?? ''}
                        onChange={(e) => setInput(s.id, 'value', e.target.value)}
                        placeholder="—"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <input
                        className="field h-9 w-16"
                        type="number"
                        step="0.5"
                        min="0"
                        value={inputs[s.id]?.coef ?? ''}
                        onChange={(e) => setInput(s.id, 'coef', e.target.value)}
                        placeholder="1"
                      />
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
        )}
      </div>

      {history && <StudentHistory student={history} onClose={() => setHistory(null)} />}
    </div>
  );
}

/** Student Detail: every grade for a student (across classes) + overall average. */
function StudentHistory({ student, onClose }: { student: RosterStudent; onClose: () => void }) {
  const { t } = useI18n();
  const [grades, setGrades] = useState<Grade[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiGradesByStudent(student.id)
      .then(setGrades)
      .catch((e) => setError((e as Error).message));
  }, [student.id]);

  const avg = grades ? weightedAverage(grades) : null;

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4"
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
          <button onClick={onClose} className="text-surface-400 hover:text-surface-600">
            <X size={18} />
          </button>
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
          )}
        </div>
      </div>
    </div>
  );
}
