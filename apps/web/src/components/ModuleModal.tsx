import { useState, FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { apiCreateModule, apiUpdateModule, Module, ModuleInput, Program } from '../api';
import { Modal } from './ui/Modal';
import { useI18n } from '../i18n';
import { useAcademicYear } from '../academic-year';
import { studyYearLabel } from '../utils/studyYear';
import { MODULE_REGIME_LABEL, normalizeModuleRegime } from '../utils/moduleRegime';
import { describeFormula, formatFormula, parseFormula } from '../utils/gradeFormula';

/**
 * Create/edit modal for a Module (Unité d'Enseignement), shared by the list
 * page and the detail page. A module belongs to exactly one program (strict
 * hierarchy), so the program is mandatory and defaults to the passed program
 * when arriving from a program detail page.
 *
 * Régime and formula (feedback #543): a subject is Mixte (CC + exam) or Contrôle continu (CC
 * only), and takes its filière's formula for that régime unless "Formule" gives it its own —
 * CC / DS / Examen weights for a Mixte subject (the subject sheet computes with them), a written
 * rule for a CC one. A Projet subject (projet semestriel / annuel, PFA, PFE, stage) has no
 * formula: its one mark counts 100 %. A legacy régime the school typed stays selectable so saving
 * keeps it.
 */
export function ModuleModal({
  module,
  programs,
  academicYearId,
  defaultProgramId,
  defaultUnit,
  defaultStudyYear,
  defaultSemester,
  fixedProgram = false,
  fixedPlacement = false,
  intent = 'module',
  onClose,
  onSaved,
}: {
  module: Module | null;
  programs: Program[];
  academicYearId?: string;
  defaultProgramId?: string;
  defaultUnit?: string;
  defaultStudyYear?: string;
  defaultSemester?: string;
  fixedProgram?: boolean;
  fixedPlacement?: boolean;
  /** Academics "Add Semester" opens this same form, because a semester is the
   *  first module that sits in that (year, semester). The dialog must say so
   *  and show the placement — hiding it made the button look like the wrong modal. */
  intent?: 'module' | 'semester';
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [programId, setProgramId] = useState(module?.programId ?? defaultProgramId ?? programs[0]?.id ?? '');
  const [name, setName] = useState(module?.name ?? '');
  const [code, setCode] = useState(module?.code ?? '');
  const { lang, t } = useI18n();
  const [studyYear, setStudyYear] = useState(String(module?.studyYear ?? defaultStudyYear ?? 1));
  const [semester, setSemester] = useState(String(module?.semester ?? defaultSemester ?? 1));
  const [unit, setUnit] = useState(module?.unit ?? defaultUnit ?? '');
  const [credits, setCredits] = useState(String(module?.credits ?? 0));
  const [coefficient, setCoefficient] = useState(module?.coefficient != null ? String(module.coefficient) : '');
  const [heuresCours, setHeuresCours] = useState(module?.heuresCours != null ? String(module.heuresCours) : '');
  const [heuresTd, setHeuresTd] = useState(module?.heuresTd != null ? String(module.heuresTd) : '');
  const [heuresTp, setHeuresTp] = useState(module?.heuresTp != null ? String(module.heuresTp) : '');
  const [regime, setRegime] = useState(normalizeModuleRegime(module?.regime) ?? module?.regime ?? '');
  const legacyRegime = module?.regime && !normalizeModuleRegime(module.regime) ? module.regime : null;
  const isCcRegime = regime === 'CC';
  const isProjectRegime = regime === 'P';
  // null = the filière's formula; otherwise the subject's own (weights for Mixte, text for CC).
  const [ownFormula, setOwnFormula] = useState<string | null>(module?.gradeFormula ?? null);
  const [weights, setWeights] = useState(() => parseFormula(module?.gradeFormula));
  const prerequisites = module?.prerequisites ?? [];
  const description = module?.description ?? '';
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /*
   * Feedback #394: a study plan is STANDING — it holds for every year until
   * someone changes it — so "every year" is the default and a single year is
   * the explicit exception. null on the wire = permanent (modules.list returns
   * NULL-year rows under every header year). Feedback #417: the exception is
   * a SET of years, not one — "Selected years" ticks any of the tenant's years.
   */
  const { years } = useAcademicYear();
  const initialYears = module ? module.academicYearIds ?? (module.academicYearId ? [module.academicYearId] : []) : [];
  const [validity, setValidity] = useState<'all' | 'years'>(initialYears.length ? 'years' : 'all');
  const [yearIds, setYearIds] = useState<string[]>(initialYears.length ? initialYears : academicYearId ? [academicYearId] : []);
  const toggleYear = (id: string) => setYearIds((cur) => (cur.includes(id) ? cur.filter((y) => y !== id) : [...cur, id]));
  // A pinned year the tenant has since deleted still shows, so it can be unticked.
  const yearChoices = [
    ...years.map((y) => ({ id: String(y.id), name: y.name })),
    ...yearIds.filter((id) => !years.some((y) => String(y.id) === id)).map((id) => ({ id, name: id })),
  ];
  // A module sits in an année d'études and one of its TWO semesters (feedback
  // #381: "there is no semester 5 or 6"). The year range follows the picked
  // programme's duration; a programme with no duration gets a free number.
  const program = programs.find((p) => p.id === programId);
  const yearMax = program?.durationYears || undefined;
  const inheritedFormula = isCcRegime ? program?.ccGradeFormula ?? null : program?.gradeFormula ?? null;
  const weightTotal = weights.cc + weights.tp + weights.ds + weights.exam;
  // TP only shows when the formula already carries it (CC_x_TP_y_EX_z is rare).
  const weightKeys = weights.tp ? (['cc', 'tp', 'ds', 'exam'] as const) : (['cc', 'ds', 'exam'] as const);
  function startOwnFormula() {
    if (isCcRegime) setOwnFormula(program?.ccGradeFormula ?? '');
    else {
      const w = parseFormula(program?.gradeFormula);
      setWeights(w);
      setOwnFormula(formatFormula(w));
    }
  }
  function changeRegime(next: string) {
    // A Mixte formula is weights, a CC one is text: switching between them starts over from the filière's.
    if ((next === 'CC') !== isCcRegime || next === 'P') setOwnFormula(null);
    setRegime(next);
  }
  const setWeight = (k: 'cc' | 'tp' | 'ds' | 'exam', v: string) => {
    const w = { ...weights, [k]: Math.max(0, Math.min(99, Math.round(Number(v) || 0))) };
    setWeights(w);
    setOwnFormula(formatFormula(w));
  };
  const yearOptions = yearMax ? Array.from({ length: yearMax }, (_, i) => i + 1) : null;
  // "Add Semester" is not a second copy of "Add Module": the title names the
  // semester, and the year / semester stay visible even when the page pins placement.
  const addingSemester = !module && intent === 'semester';
  const showPlacement = !fixedPlacement || addingSemester;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (ownFormula !== null && !isCcRegime && !isProjectRegime && weightTotal !== 100) {
      setError(t('The formula weights must total 100 %.'));
      return;
    }
    if (validity === 'years' && yearIds.length === 0) {
      setError(t('Select at least one academic year, or choose “Every academic year”.'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload: ModuleInput = {
        programId,
        name: name.trim(),
        code: code.trim(),
        studyYear: Number(studyYear) || 1,
        semester: Number(semester) === 2 ? 2 : 1,
        unit: unit.trim() || null,
        credits: Number(credits) || 0,
        description: description.trim() || null,
        coefficient: coefficient === '' ? null : Number(coefficient),
        heuresCours: heuresCours === '' ? null : Number(heuresCours),
        heuresTd: heuresTd === '' ? null : Number(heuresTd),
        heuresTp: heuresTp === '' ? null : Number(heuresTp),
        regime: regime || null,
        gradeFormula: isProjectRegime ? null : ownFormula?.trim() || null,
        prerequisites: prerequisites.length > 0 ? prerequisites : null,
        academicYearIds: validity === 'years' ? yearIds : null,
      };
      if (module) await apiUpdateModule(module.id, payload);
      else await apiCreateModule({ ...payload, description: payload.description ?? undefined });
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      onSubmit={onSubmit}
      title={module ? t('Edit module') : addingSemester ? t('Add Semester') : t('Add module')}
      footer={
        <>
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {saving ? t('Saving…') : module ? t('Save changes') : addingSemester ? t('Create the semester') : t('Create module')}
          </button>
        </>
      }
    >
      {addingSemester && (
        <p className="mb-4 text-sm text-surface-500">
          {t('A semester is added with its first module. Choose the year and semester, then enter that module.')}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {showPlacement && (
          <>
            {!fixedProgram && !fixedPlacement && (
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Program')}</label>
                <select className="field" value={programId} onChange={(e) => setProgramId(e.target.value)} required>
                  {programs.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
                {t('Year of study')} {yearMax ? <span className="text-surface-400">(1–{yearMax})</span> : null}
              </label>
              {yearOptions ? (
                <select className="field" value={studyYear} onChange={(e) => setStudyYear(e.target.value)} required>
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>{studyYearLabel(y, lang)}</option>
                  ))}
                </select>
              ) : (
                <input className="field" type="number" min={1} value={studyYear} onChange={(e) => setStudyYear(e.target.value)} required />
              )}
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Semester')}</label>
              <select className="field" value={semester} onChange={(e) => setSemester(e.target.value)} required>
                <option value="1">{t('Semester {semester}', { semester: 1 })}</option>
                <option value="2">{t('Semester {semester}', { semester: 2 })}</option>
              </select>
            </div>
          </>
        )}
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Name')}</label>
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Code')}</label>
          <input className="field" value={code} onChange={(e) => setCode(e.target.value)} required />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            {t('Unit (UE)')} <span className="text-surface-400">{t('(optional)')}</span>
          </label>
          <input
            className="field"
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
            placeholder={t('e.g. Sciences Fondamentales I')}
          />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Credits')}</label>
          <input className="field" type="number" min={0} step="0.5" value={credits} onChange={(e) => setCredits(e.target.value)} required />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Coefficient')} <span className="text-surface-400">{t('(optional)')}</span></label>
          <input className="field" type="number" min={0} step="0.25" value={coefficient} onChange={(e) => setCoefficient(e.target.value)} />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Regime')} <span className="text-surface-400">{t('(optional)')}</span></label>
          <select className="field" value={regime} onChange={(e) => changeRegime(e.target.value)}>
            <option value="">—</option>
            <option value="MX">{t(MODULE_REGIME_LABEL.MX)}</option>
            <option value="CC">{t(MODULE_REGIME_LABEL.CC)}</option>
            <option value="P">{t(MODULE_REGIME_LABEL.P)}</option>
            {legacyRegime && <option value={legacyRegime}>{legacyRegime}</option>}
          </select>
        </div>
        {isProjectRegime ? (
          <div className="sm:col-span-2 rounded-lg border border-surface-200 p-3 text-sm text-surface-600 dark:border-surface-800 dark:text-surface-300">
            <span className="font-medium text-surface-700 dark:text-surface-300">{t('Formula')}</span> : {t('the project mark counts 100 %.')}
          </div>
        ) : (
        <div className="sm:col-span-2 rounded-lg border border-surface-200 p-3 dark:border-surface-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium text-surface-700 dark:text-surface-300">{t('Formula')}</span>
            {ownFormula === null ? (
              <button type="button" className="btn-secondary h-8 px-3 text-xs" onClick={startOwnFormula}>{t('Formula')}…</button>
            ) : (
              <button type="button" className="text-xs font-medium text-brand-700 hover:underline dark:text-brand-300" onClick={() => setOwnFormula(null)}>
                {t("Use the filière's formula")}
              </button>
            )}
          </div>
          {ownFormula === null ? (
            <p className="mt-1 text-xs text-surface-500">
              {t("The filière's formula")} :{' '}
              {inheritedFormula ? (
                <span className="font-mono text-surface-700 dark:text-surface-300">{isCcRegime ? inheritedFormula : describeFormula(parseFormula(inheritedFormula))}</span>
              ) : (
                <span className="text-surface-400">{t('not set')}</span>
              )}
            </p>
          ) : isCcRegime ? (
            <>
              {/* i18n-ignore: the placeholder is formula syntax, not interface text */}
              <input className="field mt-2 font-mono text-sm" value={ownFormula} maxLength={500} placeholder="=50%Note1 + 50%Note2" onChange={(e) => setOwnFormula(e.target.value)} />
              {/* The grade sheet reads the two percentages as CC then DS (feedback #549). */}
              <p className="mt-1 text-xs text-surface-400">{t('The two percentages are read in order: the CC mark, then the DS mark.')}</p>
            </>
          ) : (
            <div className="mt-2 flex flex-wrap items-end gap-3">
              {weightKeys.map((k) => (
                <label key={k} className="w-24 text-xs text-surface-500">
                  <span className="mb-1 block">{k === 'exam' ? t('Exam') : k.toUpperCase()} (%)</span>
                  <input className="field h-9" type="number" min={0} max={99} step={1} value={weights[k]} onChange={(e) => setWeight(k, e.target.value)} />
                </label>
              ))}
              <span className={`pb-2 text-xs ${weightTotal === 100 ? 'text-surface-500' : 'font-medium text-red-600'}`}>
                {t('Total')} : {weightTotal} %
              </span>
            </div>
          )}
        </div>
        )}
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Hours — CM (lecture)')} <span className="text-surface-400">{t('(optional)')}</span></label>
          <input className="field" type="number" min={0} step="0.5" value={heuresCours} onChange={(e) => setHeuresCours(e.target.value)} />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Hours — TD')} <span className="text-surface-400">{t('(optional)')}</span></label>
          <input className="field" type="number" min={0} step="0.5" value={heuresTd} onChange={(e) => setHeuresTd(e.target.value)} />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Hours — TP')} <span className="text-surface-400">{t('(optional)')}</span></label>
          <input className="field" type="number" min={0} step="0.5" value={heuresTp} onChange={(e) => setHeuresTp(e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Valid for')}</label>
          <select className="field" value={validity} onChange={(e) => setValidity(e.target.value === 'years' ? 'years' : 'all')}>
            <option value="all">{t('Every academic year — until it is changed')}</option>
            <option value="years">{t('Selected academic years only')}</option>
          </select>
          {validity === 'years' && (
            <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={t('Academic years')}>
              {yearChoices.length === 0 && <span className="text-xs text-surface-400">{t('No academic year exists yet.')}</span>}
              {yearChoices.map((y) => {
                const on = yearIds.includes(y.id);
                return (
                  <label
                    key={y.id}
                    className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm transition-colors ${
                      on
                        ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300'
                        : 'border-surface-200 text-surface-600 hover:border-surface-300 dark:border-surface-700 dark:text-surface-300'
                    }`}
                  >
                    <input type="checkbox" className="accent-brand-600" checked={on} onChange={() => toggleYear(y.id)} />
                    {y.name}
                  </label>
                );
              })}
            </div>
          )}
          <p className="mt-1 text-xs text-surface-400">
            {validity === 'all'
              ? t('The module stays in the study plan whatever year the header shows. Edit it here to change it for every year.')
              : t('The module is listed under each ticked academic year only.')}
          </p>
        </div>
      </div>
      {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
    </Modal>
  );
}
