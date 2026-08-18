import { useEffect, useMemo, useState } from 'react';
import {
  ClipboardList,
  SlidersHorizontal,
  TrendingUp,
  Gavel,
  RefreshCw,
  Megaphone,
  FileText,
  Loader2,
  Save,
  Award,
  Plus,
} from 'lucide-react';
import {
  apiListClasses,
  apiGetGradingFormula,
  apiSetGradingFormula,
  apiListPrograms,
  apiUpdateProgram,
  apiClassAverage,
  apiStudentAverages,
  apiListDeliberations,
  apiModuleDebts,
  apiCreateExam,
  apiGetPublication,
  apiPublishResults,
  apiListStudents,
  apiOpenDocumentPdf,
  ClassItem,
  GradingFormula,
  Program,
  ClassAverage,
  StudentAverages,
  Deliberation,
  ModuleDebt,
  Publication,
  Student,
  DocumentPdfKind,
} from '../api';
import { useAcademicYear } from '../academic-year';
import { useI18n } from '../i18n';
import { useToast } from '../toast';
import { useAuth } from '../auth';
import { GradesPage } from './GradesPage';
import { DeliberationPage } from './DeliberationPage';
import { TranscriptsPage } from './TranscriptsPage';

/**
 * Evaluations — a staff-only umbrella page over the grading lifecycle. Grade
 * entry (GradesPage), jury PV (DeliberationPage, now with a full workflow —
 * see its own file) and transcripts (TranscriptsPage) are already complete,
 * standalone surfaces and are embedded here as-is rather than re-implemented.
 * The four remaining tabs are genuinely new: a formula workspace spanning both
 * class overrides and program defaults, a ranked averages view, a retakes
 * workspace built on the deliberation/module-debts data that already exists,
 * and a bulk publication overview (GradesPage only ever shows one class at a
 * time). None of this required backend changes — the one real gap (a single
 * pv_validated boolean instead of a workflow) was closed in the deliberation
 * plugin/DeliberationPage themselves, not duplicated here.
 *
 * A Teacher (permanent or vacataire) can also reach this page, but only its
 * "Saisie des notes" (already teacher-scoped by GradesPage/ScopeService) and
 * "Moyennes" (classId-scoped, and the class picker itself only ever lists
 * classes ScopeService already restricts them to) tabs — "evaluate their own
 * students in their own classes", not administer the grading lifecycle.
 * Formulas/PV/Retakes/Publication/Documents stay Admin+Manager-only: formulas
 * change how every student in a class or program is graded, PV and retakes
 * are the DeliberationController's Admin/Manager-only surface (a teacher
 * hitting it would just 403), and Documents reaches any student's transcript,
 * not only a teacher's own.
 */

type Tab = 'entry' | 'formulas' | 'averages' | 'pv' | 'retakes' | 'publication' | 'documents';

const TABS: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
  { key: 'entry', label: 'Saisie des notes', icon: <ClipboardList size={16} /> },
  { key: 'formulas', label: 'Barèmes & Formules', icon: <SlidersHorizontal size={16} /> },
  { key: 'averages', label: 'Moyennes', icon: <TrendingUp size={16} /> },
  { key: 'pv', label: 'PV annuels', icon: <Gavel size={16} /> },
  { key: 'retakes', label: 'Rattrapages', icon: <RefreshCw size={16} /> },
  { key: 'publication', label: 'Publication', icon: <Megaphone size={16} /> },
  { key: 'documents', label: 'Relevés & attestations', icon: <FileText size={16} /> },
];

const TEACHER_TABS: Tab[] = ['entry', 'averages'];

export function EvaluationsPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const isTeacher = user?.role === 'Teacher';
  const tabs = isTeacher ? TABS.filter((tb) => TEACHER_TABS.includes(tb.key)) : TABS;
  const [tab, setTab] = useState<Tab>('entry');
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Evaluations')}</h1>
        <p className="mt-1 text-surface-500">
          {isTeacher
            ? t('Grade entry and class averages for the classes you teach.')
            : t('Grade entry, formulas, averages, PVs, retakes, publication and transcripts — in one place.')}
        </p>
      </div>
      <div className="flex flex-wrap gap-1 border-b border-surface-200 dark:border-surface-800">
        {tabs.map((tb) => (
          <button
            key={tb.key}
            onClick={() => setTab(tb.key)}
            className={'flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition ' + (tab === tb.key ? 'border-brand-600 text-brand-700 dark:text-brand-300' : 'border-transparent text-surface-500 hover:text-surface-800 dark:hover:text-surface-200')}
          >
            {tb.icon} {t(tb.label)}
          </button>
        ))}
      </div>
      {tab === 'entry' && <GradesPage />}
      {tab === 'averages' && <AveragesTab />}
      {!isTeacher && tab === 'formulas' && <FormulasTab />}
      {!isTeacher && tab === 'pv' && <DeliberationPage />}
      {!isTeacher && tab === 'retakes' && <RetakesTab />}
      {!isTeacher && tab === 'publication' && <PublicationTab />}
      {!isTeacher && tab === 'documents' && (
        <div className="space-y-6">
          <CertificatesPanel />
          <TranscriptsPage />
        </div>
      )}
    </div>
  );
}

/* ======================= 2. Barèmes & Formules ======================= */

const PROGRAM_FORMULAS = ['CC_40_EX_60', 'CC_50_EX_50', 'CC_30_EX_70', 'CC_60_EX_40', 'CC_20_EX_80'];

function FormulasTab() {
  const { t } = useI18n();
  const toast = useToast();
  const { selected: year } = useAcademicYear();
  const academicYearId = year ? String(year.id) : undefined;
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [classId, setClassId] = useState('');
  const [ccW, setCcW] = useState('');
  const [exW, setExW] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [programSaving, setProgramSaving] = useState<string | null>(null);

  useEffect(() => { apiListClasses(academicYearId).then(setClasses).catch(() => setClasses([])); }, [academicYearId]);
  useEffect(() => { apiListPrograms().then(setPrograms).catch(() => setPrograms([])); }, []);

  function loadClass(id: string) {
    setClassId(id);
    setMsg(null);
    setCcW('');
    setExW('');
    if (!id) return;
    apiGetGradingFormula(id).then((f: GradingFormula) => {
      setCcW(f.ccWeight === null ? '' : String(f.ccWeight));
      setExW(f.examWeight === null ? '' : String(f.examWeight));
    }).catch(() => undefined);
  }

  /** Typing one weight fills the other, because they must total 100. */
  function setCc(v: string) {
    setCcW(v);
    setMsg(null);
    const n = Number(v);
    setExW(v === '' ? '' : Number.isFinite(n) ? String(Math.max(0, Math.min(100, 100 - n))) : exW);
  }
  function setEx(v: string) {
    setExW(v);
    setMsg(null);
    const n = Number(v);
    setCcW(v === '' ? '' : Number.isFinite(n) ? String(Math.max(0, Math.min(100, 100 - n))) : ccW);
  }

  async function saveClassFormula(clear = false) {
    if (!classId) return;
    setSaving(true);
    setMsg(null);
    try {
      const f = clear ? await apiSetGradingFormula(classId, null, null) : await apiSetGradingFormula(classId, Number(ccW), Number(exW));
      setCcW(f.ccWeight === null ? '' : String(f.ccWeight));
      setExW(f.examWeight === null ? '' : String(f.examWeight));
      setMsg(clear ? t('Using the program formula.') : t('Grading formula saved.'));
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function saveProgramFormula(p: Program, formula: string) {
    setProgramSaving(p.id);
    try {
      const updated = await apiUpdateProgram(p.id, { gradeFormula: formula });
      setPrograms((prev) => prev.map((x) => (x.id === p.id ? updated : x)));
      toast(t('Program formula updated'), 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setProgramSaving(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="card space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">{t('Class override')}</h3>
          <p className="text-xs text-surface-500">{t('CC/Exam weighting for one class. Leave empty to use the program formula below.')}</p>
        </div>
        <select className="field max-w-sm" value={classId} onChange={(e) => loadClass(e.target.value)}>
          <option value="">{t('Select a class…')}</option>
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name}{c.course_name ? ` · ${c.course_name}` : ''}</option>)}
        </select>
        {classId && (
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-28">
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('CC %')}</label>
              <input className="field" type="number" min="0" max="100" value={ccW} onChange={(e) => setCc(e.target.value)} />
            </div>
            <div className="w-28">
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Exam %')}</label>
              <input className="field" type="number" min="0" max="100" value={exW} onChange={(e) => setEx(e.target.value)} />
            </div>
            <button className="btn-primary" disabled={saving || ccW === '' || exW === ''} onClick={() => saveClassFormula(false)}>
              {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Save size={16} className="mr-1.5" />} {t('Save')}
            </button>
            <button
              className="rounded-lg border border-surface-200 px-3 py-2.5 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800"
              disabled={saving}
              onClick={() => saveClassFormula(true)}
            >
              {t('Clear override')}
            </button>
          </div>
        )}
        {msg && <p className="text-sm text-surface-500">{msg}</p>}
      </div>

      <div className="card space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">{t('Program defaults')}</h3>
          <p className="text-xs text-surface-500">{t('The CC/Exam formula every module in a program falls back to when its class has no override.')}</p>
        </div>
        <div className="overflow-x-auto rounded-lg border border-surface-200 dark:border-surface-800">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                <th className="px-4 py-2">{t('Program')}</th>
                <th className="px-4 py-2">{t('Formula')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {programs.length === 0 ? (
                <tr><td colSpan={2} className="px-4 py-6 text-center text-surface-400">{t('No programs yet.')}</td></tr>
              ) : programs.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-2 font-medium">{p.name}</td>
                  <td className="px-4 py-2">
                    <select
                      className="field h-9 w-48"
                      value={p.gradeFormula}
                      disabled={programSaving === p.id}
                      onChange={(e) => saveProgramFormula(p, e.target.value)}
                    >
                      {PROGRAM_FORMULAS.map((f) => <option key={f} value={f}>{f.replace(/_/g, ' ')}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ============================ 3. Moyennes ============================ */

const fmt = (n: number | null) => (n === null ? '—' : n.toFixed(2));

function AveragesTab() {
  const { t } = useI18n();
  const { selected: year } = useAcademicYear();
  const academicYearId = year ? String(year.id) : undefined;
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [classId, setClassId] = useState('');
  const [avg, setAvg] = useState<ClassAverage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [studentId, setStudentId] = useState('');
  const [studentAvg, setStudentAvg] = useState<StudentAverages | null>(null);

  useEffect(() => { apiListClasses(academicYearId).then(setClasses).catch(() => setClasses([])); }, [academicYearId]);

  async function loadClassAvg(id: string) {
    setClassId(id);
    setAvg(null);
    setStudentId('');
    setStudentAvg(null);
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      setAvg(await apiClassAverage(id, academicYearId));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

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
      <select className="field max-w-sm" value={classId} onChange={(e) => loadClassAvg(e.target.value)}>
        <option value="">{t('Select a class…')}</option>
        {classes.map((c) => <option key={c.id} value={c.id}>{c.name}{c.course_name ? ` · ${c.course_name}` : ''}</option>)}
      </select>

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

/* ============================ 5. Rattrapages ============================ */

function RetakesTab() {
  const { t } = useI18n();
  const toast = useToast();
  const { selected: year } = useAcademicYear();
  const academicYearId = year ? String(year.id) : undefined;
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [classId, setClassId] = useState('');
  const [latest, setLatest] = useState<Deliberation | null>(null);
  const [debts, setDebts] = useState<ModuleDebt[] | null>(null);
  const [scheduling, setScheduling] = useState(false);
  const [form, setForm] = useState({ date: '', startTime: '', endTime: '', room: '' });

  useEffect(() => { apiListClasses(academicYearId).then(setClasses).catch(() => setClasses([])); }, [academicYearId]);
  useEffect(() => { apiModuleDebts().then(setDebts).catch(() => setDebts([])); }, []);

  async function loadClass(id: string) {
    setClassId(id);
    setLatest(null);
    if (!id) return;
    try {
      const rows = await apiListDeliberations(id); // ordered newest first
      setLatest(rows[0] ?? null);
    } catch {
      setLatest(null);
    }
  }

  const eligible = latest ? latest.data.results.filter((r) => r.decision === 'rattrapage') : [];
  const selectedClass = classes.find((c) => c.id === classId);

  async function scheduleSession(e: React.FormEvent) {
    e.preventDefault();
    if (!classId || !form.date || !form.startTime || !form.endTime) return;
    setScheduling(true);
    try {
      await apiCreateExam({
        classId,
        name: `Rattrapage — ${selectedClass?.name ?? classId}`,
        date: form.date,
        startTime: form.startTime,
        endTime: form.endTime,
        room: form.room.trim() || undefined,
        session: 'rattrapage',
      });
      toast(t('Retake session created'), 'success');
      setForm({ date: '', startTime: '', endTime: '', room: '' });
    } catch (e2) {
      toast((e2 as Error).message, 'error');
    } finally {
      setScheduling(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="card space-y-3">
        <select className="field max-w-sm" value={classId} onChange={(e) => loadClass(e.target.value)}>
          <option value="">{t('Select a class…')}</option>
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name}{c.course_name ? ` · ${c.course_name}` : ''}</option>)}
        </select>

        {classId && !latest && (
          <p className="text-sm text-surface-500">
            {t('No saved PV yet for this class — compute and save one in "PV annuels" first, then come back here.')}
          </p>
        )}

        {latest && (
          <>
            <p className="text-xs text-surface-500">
              {t('Eligible students, from PV')} #{latest.id} ({new Date(latest.createdAt).toLocaleDateString()})
            </p>
            <div className="overflow-x-auto rounded-lg border border-surface-200 dark:border-surface-800">
              {eligible.length === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-surface-400">{t('No students eligible for a retake in this class.')}</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                      <th className="px-4 py-2">{t('Student')}</th>
                      <th className="px-4 py-2 text-right">{t('Final average')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                    {eligible.map((r) => (
                      <tr key={r.studentId}>
                        <td className="px-4 py-2">{r.studentName ?? r.studentId}</td>
                        <td className="px-4 py-2 text-right font-semibold text-amber-600">{fmt(r.finalAverage)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <p className="text-xs text-surface-400">
              {t('Enter retake marks from "Saisie des notes" using the Rattrapage category — the best of the exam and the retake mark is kept automatically.')}
            </p>
          </>
        )}

        {classId && (
          <form onSubmit={scheduleSession} className="flex flex-wrap items-end gap-3 border-t border-surface-200 pt-3 dark:border-surface-800">
            <div className="w-40">
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Date')}</label>
              <input className="field" type="date" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} required />
            </div>
            <div className="w-28">
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Start')}</label>
              <input className="field" type="time" value={form.startTime} onChange={(e) => setForm((f) => ({ ...f, startTime: e.target.value }))} required />
            </div>
            <div className="w-28">
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('End')}</label>
              <input className="field" type="time" value={form.endTime} onChange={(e) => setForm((f) => ({ ...f, endTime: e.target.value }))} required />
            </div>
            <div className="w-40">
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Room')}</label>
              <input className="field" value={form.room} onChange={(e) => setForm((f) => ({ ...f, room: e.target.value }))} />
            </div>
            <button className="btn-primary" disabled={scheduling}>
              {scheduling ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Plus size={16} className="mr-1.5" />} {t('Schedule retake session')}
            </button>
          </form>
        )}
      </div>

      <div className="card space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">{t('Module debts')}</h3>
          <p className="text-xs text-surface-500">{t('Every student, across all classes, whose per-module average is below 10.')}</p>
        </div>
        <div className="overflow-x-auto rounded-lg border border-surface-200 dark:border-surface-800">
          {debts === null ? (
            <div className="flex items-center justify-center gap-2 py-8 text-surface-500"><Loader2 size={16} className="animate-spin" /></div>
          ) : debts.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-surface-400">{t('No module debts.')}</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                  <th className="px-4 py-2">{t('Student')}</th>
                  <th className="px-4 py-2">{t('Module')}</th>
                  <th className="px-4 py-2 text-right">{t('Average')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {debts.map((d, i) => (
                  <tr key={i}>
                    <td className="px-4 py-2">{d.studentName ?? d.studentId}</td>
                    <td className="px-4 py-2">{d.moduleName ?? d.moduleId}</td>
                    <td className="px-4 py-2 text-right font-bold text-red-600">{d.average}/20</td>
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

/* ============================ 6. Publication ============================ */

function PublicationTab() {
  const { t } = useI18n();
  const toast = useToast();
  const { selected: year } = useAcademicYear();
  const academicYearId = year ? String(year.id) : undefined;
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [pubs, setPubs] = useState<Map<string, Publication>>(new Map());
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setLoading(true);
    Promise.all([apiListClasses(academicYearId), apiGetPublication()])
      .then(([cls, allPubs]) => {
        if (!live) return;
        setClasses(cls);
        setPubs(new Map(allPubs.map((p) => [p.classId, p])));
      })
      .catch(() => { if (live) { setClasses([]); setPubs(new Map()); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [academicYearId]);

  async function toggle(c: ClassItem) {
    setBusyId(c.id);
    try {
      const current = pubs.get(c.id);
      const next = await apiPublishResults(c.id, !current?.published);
      setPubs((prev) => new Map(prev).set(c.id, next));
      toast(next.published ? t('Published results — students were notified.') : t('Unpublished results.'), 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="card p-0 overflow-hidden">
      <div className="border-b border-surface-200 p-4 dark:border-surface-800">
        <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">{t('Results publication')}</h3>
        <p className="text-xs text-surface-500">{t('Publishing a class makes its grades visible to students and parents, and sends them a notification.')}</p>
      </div>
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
      ) : classes.length === 0 ? (
        <p className="py-12 text-center text-sm text-surface-400">{t('No classes yet.')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                <th className="px-4 py-2">{t('Class')}</th>
                <th className="px-4 py-2">{t('Status')}</th>
                <th className="px-4 py-2 text-right">{t('Action')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {classes.map((c) => {
                const p = pubs.get(c.id);
                return (
                  <tr key={c.id}>
                    <td className="px-4 py-2 font-medium">{c.name}{c.course_name ? <span className="block text-xs font-normal text-surface-400">{c.course_name}</span> : null}</td>
                    <td className="px-4 py-2">
                      {p?.published ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700 dark:bg-green-500/10 dark:text-green-300">
                          {t('Published')} {p.publishedAt ? `· ${String(p.publishedAt).slice(0, 10)}` : ''}
                        </span>
                      ) : (
                        <span className="text-xs text-surface-400">{t('Not published')}</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <button
                        onClick={() => toggle(c)}
                        disabled={busyId === c.id}
                        className={
                          'inline-flex items-center rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-40 ' +
                          (p?.published ? 'bg-surface-200 text-surface-700 hover:bg-surface-300 dark:bg-surface-800 dark:text-surface-200' : 'bg-brand-600 text-white hover:bg-brand-700')
                        }
                      >
                        {busyId === c.id ? <Loader2 size={13} className="mr-1 animate-spin" /> : null}
                        {p?.published ? t('Unpublish') : t('Publish')}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ==================== 7. Certificates (Relevés & attestations) ==================== */

const CERT_KINDS: Array<{ kind: DocumentPdfKind; label: string }> = [
  { kind: 'success-attestation', label: 'Attestation de réussite' },
  { kind: 'enrollment-certificate', label: "Certificat de scolarité" },
];

function CertificatesPanel() {
  const { t } = useI18n();
  const toast = useToast();
  const [students, setStudents] = useState<Student[]>([]);
  const [query, setQuery] = useState('');
  const [studentId, setStudentId] = useState('');
  const [kind, setKind] = useState<DocumentPdfKind>('success-attestation');
  const [busy, setBusy] = useState(false);

  useEffect(() => { apiListStudents().then(setStudents).catch(() => setStudents([])); }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return students;
    return students.filter((s) => String(s.id) === studentId || (s.name ?? '').toLowerCase().includes(q));
  }, [students, query, studentId]);

  async function generate() {
    if (!studentId) return;
    setBusy(true);
    try {
      await apiOpenDocumentPdf(kind, { studentId });
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">{t('Certificates & attestations')}</h3>
        <p className="text-xs text-surface-500">{t('Generate a pass certificate or enrollment attestation for one student, on demand.')}</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[220px] flex-1">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Student')}</label>
          <input className="field mb-2" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Search students by name…')} />
          <select className="field" value={studentId} onChange={(e) => setStudentId(e.target.value)}>
            <option value="">{t('Select a student…')}</option>
            {filtered.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <div className="w-56">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Document')}</label>
          <select className="field" value={kind} onChange={(e) => setKind(e.target.value as DocumentPdfKind)}>
            {CERT_KINDS.map((c) => <option key={c.kind} value={c.kind}>{c.label}</option>)}
          </select>
        </div>
        <button className="btn-primary" disabled={!studentId || busy} onClick={generate}>
          {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Award size={16} className="mr-1.5" />} {t('Generate')}
        </button>
      </div>
    </div>
  );
}
