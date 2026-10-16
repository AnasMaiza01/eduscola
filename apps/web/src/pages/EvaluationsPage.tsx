import { useEffect, useMemo, useState } from 'react';
import {
  ClipboardList,
  SlidersHorizontal,
  Gavel,
  RefreshCw,
  Megaphone,
  FileText,
  Loader2,
  Save,
  Award,
  Plus,
  ListChecks,
} from 'lucide-react';
import {
  apiListClasses,
  apiGetGradingFormula,
  apiSetGradingFormula,
  apiListPrograms,
  apiUpdateProgram,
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
import { StudentMarksTable } from '../components/StudentMarksTable';
import { DeliberationPage } from './DeliberationPage';
import { TranscriptsPage } from './TranscriptsPage';
import { PageTabs } from '../components/ui/Tabs';
import { ConfirmModal } from '../components/ui/Modal';
import { CcGrades } from '../components/CcGrades';
import { describeFormula, formatFormula, parseFormula } from '../utils/gradeFormula';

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
 * "Saisie des notes" (reset to a class + subject table of the students' marks;
 * the former entry page is still GradesPage, used by Scolarité) and "Gestion
 * notes CC" tabs — "evaluate their own students in their own
 * classes", not administer the grading lifecycle.
 * Formulas/PV/Retakes/Publication/Documents stay Admin+Manager-only: formulas
 * change how every student in a class or program is graded, PV and retakes
 * are the DeliberationController's Admin/Manager-only surface (a teacher
 * hitting it would just 403), and Documents reaches any student's transcript,
 * not only a teacher's own.
 */

type Tab = 'entry' | 'cc' | 'formulas' | 'pv' | 'retakes' | 'publication' | 'documents';

const TABS: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
  { key: 'entry', label: 'Saisie des notes', icon: <ClipboardList size={16} /> },
  { key: 'cc', label: 'Gestion notes CC', icon: <ListChecks size={16} /> },
  { key: 'formulas', label: 'Barèmes & Formules', icon: <SlidersHorizontal size={16} /> },
  { key: 'pv', label: 'PV annuels', icon: <Gavel size={16} /> },
  { key: 'retakes', label: 'Rattrapages', icon: <RefreshCw size={16} /> },
  { key: 'publication', label: 'Publication', icon: <Megaphone size={16} /> },
  { key: 'documents', label: 'Relevés & attestations', icon: <FileText size={16} /> },
];

const TEACHER_TABS: Tab[] = ['entry', 'cc'];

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
      <PageTabs
        label="Evaluations"
        value={tab}
        onChange={setTab}
        tabs={tabs.map((tb) => ({ key: tb.key, label: t(tb.label), icon: tb.icon }))}
      >
        {tab === 'entry' && <StudentMarksTable />}
        {tab === 'cc' && <CcGrades />}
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
      </PageTabs>
    </div>
  );
}

/* ======================= 2. Barèmes & Formules ======================= */

function FormulasTab() {
  const { t } = useI18n();
  const toast = useToast();
  const { academicYearId } = useAcademicYear();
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
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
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

      <LevelFormulas programs={programs} onChanged={(updated) => setPrograms((prev) => prev.map((x) => updated.find((u) => u.id === x.id) ?? x))} />

      <div className="card space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">{t('Program defaults')}</h3>
          <p className="text-xs text-surface-500">{t('The CC/Exam formula every module in a program falls back to when its class has no override.')}</p>
          <p className="text-xs text-surface-500">Saisissez les poids de calcul de la moyenne pour chaque filière : CC, DS et Examen (leur total doit faire 100 %). Le rattrapage remplace la note d'examen quand il est meilleur.</p>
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
                    <ProgramFormulaEditor formula={p.gradeFormula} saving={programSaving === p.id} onSave={(f) => saveProgramFormula(p, f)} />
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

/** Level names are free text ("Ingenieur", "Ingénieur", "licence"): compare without case or accents. */
const levelKey = (level: string | null | undefined) =>
  (level ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

/** The formula a school usually gives a level — only a starting point in the editor, never applied on its own. */
function suggestedFormula(key: string, fallback: string): string {
  if (/licence|license|bachelor|master/.test(key)) return 'CC_30_EX_70';
  if (/ingenieur|engineer/.test(key)) return 'CC_40_EX_60';
  return fallback;
}

/**
 * One formula for every programme of a level (feedback #514): the pedagogical service types the
 * weights once for "Licence", "Master" or "Ingénieur" and applies them to all of that level's
 * programmes, instead of editing dozens one by one. Nothing is applied until the button is
 * clicked and confirmed; the programmes that already have the formula are left untouched.
 */
function LevelFormulas({ programs, onChanged }: { programs: Program[]; onChanged: (updated: Program[]) => void }) {
  const toast = useToast();
  const [applying, setApplying] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ key: string; label: string; formula: string; targets: Program[] } | null>(null);

  const groups = useMemo(() => {
    const byKey = new Map<string, { key: string; label: string; programs: Program[] }>();
    for (const p of programs) {
      const key = levelKey(p.level);
      if (!key) continue;
      const g = byKey.get(key) ?? { key, label: (p.level ?? '').trim(), programs: [] };
      g.programs.push(p);
      byKey.set(key, g);
    }
    const rank = (k: string) => (/licence|license|bachelor/.test(k) ? 0 : /master/.test(k) ? 1 : /ingenieur|engineer/.test(k) ? 2 : 3);
    return [...byKey.values()].sort((a, b) => rank(a.key) - rank(b.key) || a.label.localeCompare(b.label));
  }, [programs]);

  async function apply() {
    if (!confirm) return;
    const { key, formula, targets } = confirm;
    setConfirm(null);
    setApplying(key);
    const updated: Program[] = [];
    try {
      for (const p of targets) updated.push(await apiUpdateProgram(p.id, { gradeFormula: formula }));
      toast(`Formule appliquée à ${updated.length} filière${updated.length > 1 ? 's' : ''}`, 'success');
    } catch (e) {
      toast(`${(e as Error).message} — ${updated.length} filière(s) déjà mise(s) à jour`, 'error');
    } finally {
      if (updated.length) onChanged(updated);
      setApplying(null);
    }
  }

  if (groups.length === 0) return null;
  return (
    <div className="card space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">Formule par niveau</h3>
        <p className="text-xs text-surface-500">Appliquez les mêmes poids à toutes les filières d'un niveau (Licence, Master, Ingénieur…). Rien n'est modifié avant votre confirmation.</p>
      </div>
      <div className="divide-y divide-surface-100 rounded-lg border border-surface-200 dark:divide-surface-800 dark:border-surface-800">
        {groups.map((g) => {
          const formulas = [...new Set(g.programs.map((p) => p.gradeFormula))];
          const uniform = formulas.length === 1 ? describeFormula(parseFormula(formulas[0])) : null;
          return (
            <div key={g.key} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-[12rem]">
                <p className="font-medium">{g.label}</p>
                <p className="text-xs text-surface-500">
                  {g.programs.length} filière{g.programs.length > 1 ? 's' : ''} · {uniform ? `actuellement ${uniform}` : `${formulas.length} formules différentes`}
                </p>
              </div>
              <ProgramFormulaEditor
                formula={suggestedFormula(g.key, formulas[0] ?? 'CC_40_EX_60')}
                saving={applying === g.key}
                requireChange={false}
                actionLabel={`Appliquer aux ${g.programs.length} filière${g.programs.length > 1 ? 's' : ''}`}
                onSave={(formula) => {
                  const targets = g.programs.filter((p) => p.gradeFormula !== formula);
                  if (targets.length === 0) { toast('Toutes les filières de ce niveau ont déjà cette formule', 'info'); return; }
                  setConfirm({ key: g.key, label: g.label, formula, targets });
                }}
              />
            </div>
          );
        })}
      </div>
      {confirm && (
        <ConfirmModal
          title={`Appliquer la formule aux filières « ${confirm.label} » ?`}
          description={`${describeFormula(parseFormula(confirm.formula))} sera appliquée à ${confirm.targets.length} filière${confirm.targets.length > 1 ? 's' : ''} (${confirm.targets.slice(0, 5).map((p) => p.name).join(', ')}${confirm.targets.length > 5 ? '…' : ''}). Les moyennes et les PV de ces filières seront calculés avec ces poids.`}
          confirmLabel="Appliquer"
          cancelLabel="Annuler"
          destructive={false}
          busy={applying !== null}
          onClose={() => setConfirm(null)}
          onConfirm={apply}
        />
      )}
    </div>
  );
}

/**
 * The pedagogical service types the weights of a filière's average (feedback #511): CC, DS and
 * Examen — plus TP when the stored formula already has one, so nothing is hidden. Each weight is a
 * whole number 0–99 and the total must be 100.
 */
function ProgramFormulaEditor({
  formula, saving, onSave, actionLabel = 'Enregistrer', requireChange = true,
}: {
  formula: string;
  saving: boolean;
  onSave: (formula: string) => void;
  actionLabel?: string;
  /** false = the action is available whenever the weights are valid (applying a formula to several programmes). */
  requireChange?: boolean;
}) {
  const current = useMemo(() => parseFormula(formula), [formula]);
  const [w, setW] = useState({ cc: String(current.cc), tp: String(current.tp), ds: String(current.ds), exam: String(current.exam) });
  useEffect(() => setW({ cc: String(current.cc), tp: String(current.tp), ds: String(current.ds), exam: String(current.exam) }), [current]);
  const num = (v: string) => (/^\d{1,2}$/.test(v.trim()) ? Number(v) : NaN);
  const parsed = { cc: num(w.cc), tp: num(w.tp), ds: num(w.ds), exam: num(w.exam) };
  const valid = Object.values(parsed).every((n) => Number.isFinite(n));
  const total = valid ? parsed.cc + parsed.tp + parsed.ds + parsed.exam : NaN;
  const next = valid && total === 100 ? formatFormula(parsed) : null;
  const dirty = next !== null && (!requireChange || next !== formatFormula(current));
  const field = (key: 'cc' | 'tp' | 'ds' | 'exam', label: string) => (
    <label key={key} className="flex items-center gap-1 text-xs text-surface-500">
      {label}
      <input
        className="field h-9 w-14 px-2 text-center"
        inputMode="numeric"
        value={w[key]}
        disabled={saving}
        onChange={(e) => setW((prev) => ({ ...prev, [key]: e.target.value.replace(/[^0-9]/g, '').slice(0, 2) }))}
        aria-label={`${label} (%)`}
      />
      %
    </label>
  );
  return (
    <div className="flex flex-wrap items-center gap-3">
      {field('cc', 'CC')}
      {field('ds', 'DS')}
      {current.tp > 0 && field('tp', 'TP')}
      {field('exam', 'Examen')}
      <span className={'text-xs font-semibold tabular-nums ' + (total === 100 ? 'text-emerald-600' : 'text-amber-600')}>
        Total {Number.isFinite(total) ? total : '—'} %
      </span>
      <button className="btn-secondary h-9 px-3 py-0 text-xs" disabled={!dirty || saving} onClick={() => next && onSave(next)}>
        {saving ? '…' : actionLabel}
      </button>
    </div>
  );
}

const fmt = (n: number | null) => (n === null ? '—' : n.toFixed(2));

/* ============================ 5. Rattrapages ============================ */

function RetakesTab() {
  const { t } = useI18n();
  const toast = useToast();
  const { academicYearId } = useAcademicYear();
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
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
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
  const { academicYearId } = useAcademicYear();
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
                    <td className="px-4 py-2 font-medium">{c.name}</td>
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
