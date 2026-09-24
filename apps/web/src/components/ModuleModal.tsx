import { useState, FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { apiCreateModule, apiUpdateModule, Module, ModuleInput, Program } from '../api';
import { Modal } from './ui/Modal';
import { useI18n } from '../i18n';
import { useAcademicYear } from '../academic-year';
import { studyYearLabel } from '../utils/studyYear';

/**
 * Create/edit modal for a Module (Unité d'Enseignement), shared by the list
 * page and the detail page. A module belongs to exactly one program (strict
 * hierarchy), so the program is mandatory and defaults to the passed program
 * when arriving from a program detail page.
 */
export function ModuleModal({
  module,
  programs,
  academicYearId,
  defaultProgramId,
  defaultUnit,
  defaultStudyYear,
  defaultSemester,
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
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [programId, setProgramId] = useState(module?.programId ?? defaultProgramId ?? programs[0]?.id ?? '');
  const [name, setName] = useState(module?.name ?? '');
  const [code, setCode] = useState(module?.code ?? '');
  const { lang } = useI18n();
  const [studyYear, setStudyYear] = useState(String(module?.studyYear ?? defaultStudyYear ?? 1));
  const [semester, setSemester] = useState(String(module?.semester ?? defaultSemester ?? 1));
  const [unit, setUnit] = useState(module?.unit ?? defaultUnit ?? '');
  const [credits, setCredits] = useState(String(module?.credits ?? 0));
  const [coefficient, setCoefficient] = useState(module?.coefficient != null ? String(module.coefficient) : '');
  const [heuresCours, setHeuresCours] = useState(module?.heuresCours != null ? String(module.heuresCours) : '');
  const [heuresTd, setHeuresTd] = useState(module?.heuresTd != null ? String(module.heuresTd) : '');
  const [heuresTp, setHeuresTp] = useState(module?.heuresTp != null ? String(module.heuresTp) : '');
  const [regime, setRegime] = useState(module?.regime ?? '');
  const [prerequisites, setPrerequisites] = useState((module?.prerequisites ?? []).join(', '));
  const [description, setDescription] = useState(module?.description ?? '');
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
  const yearMax = programs.find((p) => p.id === programId)?.durationYears || undefined;
  const yearOptions = yearMax ? Array.from({ length: yearMax }, (_, i) => i + 1) : null;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (validity === 'years' && yearIds.length === 0) {
      setError('Select at least one academic year, or choose "Every academic year".');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const prereq = prerequisites
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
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
        prerequisites: prereq.length > 0 ? prereq : null,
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
      title={module ? 'Edit module' : 'Add module'}
      footer={
        <>
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {saving ? 'Saving…' : module ? 'Save changes' : 'Create module'}
          </button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Program</label>
          <select className="field" value={programId} onChange={(e) => setProgramId(e.target.value)} required>
            {programs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} — {p.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Name</label>
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Code</label>
          <input className="field" value={code} onChange={(e) => setCode(e.target.value)} required />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            Year of study {yearMax ? <span className="text-surface-400">(1–{yearMax})</span> : null}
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
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Semester</label>
          <select className="field" value={semester} onChange={(e) => setSemester(e.target.value)} required>
            <option value="1">Semester 1</option>
            <option value="2">Semester 2</option>
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            Unit (UE) <span className="text-surface-400">(optional)</span>
          </label>
          <input
            className="field"
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
            placeholder="e.g. Sciences Fondamentales I"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Credits</label>
          <input className="field" type="number" min={0} step="0.5" value={credits} onChange={(e) => setCredits(e.target.value)} required />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Coefficient <span className="text-surface-400">(optional)</span></label>
          <input className="field" type="number" min={0} step="0.25" value={coefficient} onChange={(e) => setCoefficient(e.target.value)} />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Regime <span className="text-surface-400">(optional)</span></label>
          <select className="field" value={regime} onChange={(e) => setRegime(e.target.value)}>
            <option value="">—</option>
            <option value="normal">Normal</option>
            <option value="special">Special</option>
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Hours — CM (cours) <span className="text-surface-400">(optional)</span></label>
          <input className="field" type="number" min={0} step="0.5" value={heuresCours} onChange={(e) => setHeuresCours(e.target.value)} />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Hours — TD <span className="text-surface-400">(optional)</span></label>
          <input className="field" type="number" min={0} step="0.5" value={heuresTd} onChange={(e) => setHeuresTd(e.target.value)} />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Hours — TP <span className="text-surface-400">(optional)</span></label>
          <input className="field" type="number" min={0} step="0.5" value={heuresTp} onChange={(e) => setHeuresTp(e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Valid for</label>
          <select className="field" value={validity} onChange={(e) => setValidity(e.target.value === 'years' ? 'years' : 'all')}>
            <option value="all">Every academic year — until it is changed</option>
            <option value="years">Selected academic years only</option>
          </select>
          {validity === 'years' && (
            <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Academic years">
              {yearChoices.length === 0 && <span className="text-xs text-surface-400">No academic year exists yet.</span>}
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
              ? 'The module stays in the study plan whatever year the header shows. Edit it here to change it for every year.'
              : 'The module is listed under each ticked academic year only.'}
          </p>
        </div>
        <div className="sm:col-span-2">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            Prerequisites <span className="text-surface-400">(comma-separated)</span>
          </label>
          <input className="field" value={prerequisites} onChange={(e) => setPrerequisites(e.target.value)} placeholder="e.g. MATH101, PHYS201" />
        </div>
      </div>
      <div className="mt-4">
        <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
          Description <span className="text-surface-400">(optional)</span>
        </label>
        <textarea className="field min-h-[64px]" value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
    </Modal>
  );
}

