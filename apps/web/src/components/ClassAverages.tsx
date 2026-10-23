import { useEffect, useMemo, useState } from 'react';
import { Loader2, Printer } from 'lucide-react';
import {
  apiClassAverage, apiGetSubjectSheet, apiOpenDocumentPdf, apiStudentAverages,
  ClassAverage, ClassItem, StudentAverages, SubjectSheet,
} from '../api';
import { useAcademicYear } from '../academic-year';
import { useI18n } from '../i18n';
import { useClassSubjects } from '../hooks/useClassSubjects';
import { describeFormula } from '../utils/gradeFormula';

/**
 * Moyennes de la classe — what used to be the Moyennes tab of Évaluations, now under the grade
 * entry (feedback #516) and bound to the class being graded: the complete grade sheet (Note CC,
 * DS, examens, moyenne principale, rattrapage, moyenne finale — per subject, printable), the class
 * ranking by final average, and a student's breakdown across classes.
 */
const fmt = (n: number | null) => (n === null ? '—' : n.toFixed(2));

export function ClassAverages({ classId, klass, courseId: preferredCourseId }: { classId: string; klass: ClassItem | null; courseId?: string }) {
  const { t } = useI18n();
  const { academicYearId } = useAcademicYear();
  const [avg, setAvg] = useState<ClassAverage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [studentId, setStudentId] = useState('');
  const [studentAvg, setStudentAvg] = useState<StudentAverages | null>(null);

  // The complete grade sheet (feedback #511): one class, one subject.
  const subjects = useClassSubjects(klass);
  const [courseId, setCourseId] = useState('');
  const [sheet, setSheet] = useState<SubjectSheet | null>(null);
  const [sheetLoading, setSheetLoading] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  // Starts on the subject being graded above, when there is one.
  useEffect(() => { setCourseId(preferredCourseId ?? ''); }, [classId, preferredCourseId]);
  useEffect(() => {
    setSheet(null);
    setSheetError(null);
    if (!classId) return;
    let live = true;
    setSheetLoading(true);
    apiGetSubjectSheet(classId, courseId || undefined, academicYearId)
      .then((r) => { if (live) setSheet(r); })
      .catch((e) => { if (live) setSheetError((e as Error).message); })
      .finally(() => { if (live) setSheetLoading(false); });
    return () => { live = false; };
  }, [classId, courseId, academicYearId]);

  useEffect(() => {
    setAvg(null);
    setStudentId('');
    setStudentAvg(null);
    setError(null);
    if (!classId) return;
    let live = true;
    setLoading(true);
    apiClassAverage(classId, academicYearId)
      .then((r) => { if (live) setAvg(r); })
      .catch((e) => { if (live) setError((e as Error).message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [classId, academicYearId]);

  // Rank by final average, descending, with ties sharing a rank (1,1,3…);
  // ungraded students are listed but never ranked.
  const ranked = useMemo(() => {
    if (!avg) return [];
    const graded = avg.students.filter((s) => s.finalAverage !== null).sort((a, b) => (b.finalAverage as number) - (a.finalAverage as number));
    const ungraded = avg.students.filter((s) => s.finalAverage === null);
    let rank = 0;
    let prev: number | null = null;
    const rows = graded.map((s, i) => {
      if (s.finalAverage !== prev) { rank = i + 1; prev = s.finalAverage; }
      return { ...s, rank };
    });
    return [...rows, ...ungraded.map((s) => ({ ...s, rank: null as number | null }))];
  }, [avg]);

  async function loadStudent(id: string) {
    setStudentId(id);
    if (!id) { setStudentAvg(null); return; }
    try {
      setStudentAvg(await apiStudentAverages({ studentId: id, academicYearId }));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">{t('Class averages')}</h2>
        <p className="text-sm text-surface-500">{t('The full grade sheet, the ranking and the per-student breakdown, for the class selected above.')}</p>
      </div>
      {classId && (
        <div className="card space-y-3 p-0 overflow-hidden">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-surface-200 px-4 py-3 dark:border-surface-800">
            <div>
              <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">{t('Full grade sheet')}</h3>
              {sheet && (
                <p className="text-xs text-surface-500">
                  {t('Programme formula: {formula} · The retake mark replaces the exam mark when it is higher', { formula: describeFormula(sheet.weights) })}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-xs text-surface-500">
                <span className="mb-1 block">{t('Course')}</span>
                <select className="field h-9 w-64" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
                  <option value="">{t('All subjects')}</option>
                  {(subjects ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
              <button
                className="btn-secondary h-9"
                disabled={!sheet || sheet.students.length === 0}
                onClick={() => apiOpenDocumentPdf('class-grade-sheet', { classId, courseId: courseId || undefined }).catch((e) => setSheetError((e as Error).message))}
              >
                <Printer size={15} className="mr-1.5" /> {t('Print')}
              </button>
            </div>
          </div>
          {sheetError && <p className="mx-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{sheetError}</p>}
          {sheetLoading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
          ) : sheet && sheet.students.length === 0 ? (
            <p className="px-4 pb-6 text-center text-sm text-surface-500">{t('No students in this class.')}</p>
          ) : sheet && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                    <th className="px-4 py-2">{t('Student')}</th>
                    <th className="px-3 py-2 text-right">{t('CC mark')}</th>
                    <th className="px-3 py-2 text-right">{t('DS mark')}</th>
                    <th className="px-3 py-2 text-right">{t('Exam marks')}</th>
                    <th className="px-3 py-2 text-right">{t('Main average')}</th>
                    <th className="px-3 py-2 text-right">{t('Retake mark')}</th>
                    <th className="px-3 py-2 text-right">{t('Final average')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                  {sheet.students.map((r) => (
                    <tr key={r.studentId}>
                      <td className="px-4 py-2">{r.studentName ?? r.studentId}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmt(r.cc)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmt(r.ds)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmt(r.exam)}</td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">{fmt(r.principale)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmt(r.rattrapage)}</td>
                      <td className={'px-3 py-2 text-right font-bold tabular-nums ' + (r.final !== null && r.final < 10 ? 'text-red-600 dark:text-red-400' : '')}>{fmt(r.final)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-surface-200 text-xs dark:border-surface-800">
                    <td className="px-4 py-2 font-medium text-surface-500" colSpan={6}>{t('Class average (final average)')}</td>
                    <td className="px-3 py-2 text-right font-bold tabular-nums">{fmt(sheet.classAverage)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      )}

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      {loading ? (
        <div className="card flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
      ) : avg && (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="card p-0 overflow-hidden lg:col-span-2">
            <div className="flex items-center justify-between border-b border-surface-200 px-4 py-3 dark:border-surface-800">
              <p className="font-semibold">{avg.className ?? t('Class')}</p>
              <p className="text-sm text-surface-500">
                {t('Class average')} <span className="font-bold text-brand-700 dark:text-brand-300">{fmt(avg.classAverage)}</span>
              </p>
            </div>
            {ranked.length === 0 ? (
              // Guarded only by `avg &&` before, so a class with no graded
              // students showed a Rank/Student/Average header over nothing.
              <p className="px-4 py-8 text-center text-sm text-surface-500">
                {t('No student in this class has a final average yet.')}
              </p>
            ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                    <th className="px-4 py-2">{t('Rank')}</th>
                    <th className="px-4 py-2">{t('Student')}</th>
                    <th className="px-4 py-2 text-right">{t('Final average')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                  {ranked.map((s) => (
                    <tr
                      key={s.studentId}
                      onClick={() => loadStudent(s.studentId)}
                      className={'cursor-pointer hover:bg-surface-50 dark:hover:bg-surface-800/60' + (studentId === s.studentId ? ' bg-brand-50 dark:bg-brand-500/10' : '')}
                    >
                      <td className="px-4 py-2 font-semibold text-surface-500">{s.rank ?? '—'}</td>
                      <td className="px-4 py-2">{s.studentName ?? s.studentId}</td>
                      <td className="px-4 py-2 text-right font-semibold">{fmt(s.finalAverage)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            )}
          </div>

          <div className="card space-y-3">
            <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">{t('Student breakdown')}</h3>
            {!studentAvg ? (
              <p className="text-sm text-surface-400">{t('Click a student to see their per-class breakdown.')}</p>
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-surface-500">
                  {t('Overall average')} <span className="font-bold text-surface-800 dark:text-surface-200">{fmt(studentAvg.overallAverage)}</span>
                </p>
                {studentAvg.perClass.map((c, i) => (
                  <div key={i}>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="font-medium text-surface-600 dark:text-surface-300">{c.className ?? c.courseName ?? '—'}</span>
                      <span className="font-semibold">{fmt(c.finalAverage)}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-surface-100 dark:bg-surface-800">
                      <div
                        className="h-full rounded-full bg-brand-500"
                        style={{ width: `${Math.max(0, Math.min(100, ((c.finalAverage ?? 0) / 20) * 100))}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

