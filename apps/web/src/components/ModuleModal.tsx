import { useState, FormEvent } from 'react';
import { X, Loader2 } from 'lucide-react';
import { apiCreateModule, apiUpdateModule, Module, ModuleInput, Program } from '../api';
import { Overlay } from './ui/Modal';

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
  defaultSemester,
  onClose,
  onSaved,
}: {
  module: Module | null;
  programs: Program[];
  academicYearId?: string;
  defaultProgramId?: string;
  defaultUnit?: string;
  defaultSemester?: string;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [programId, setProgramId] = useState(module?.programId ?? defaultProgramId ?? programs[0]?.id ?? '');
  const [name, setName] = useState(module?.name ?? '');
  const [code, setCode] = useState(module?.code ?? '');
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
  // Two semesters per academic year, numbered cumulatively across the programme
  // — a 3-year filière has semesters 1..6, never a 7th. Derived from the
  // currently-picked programme so it follows the dropdown.
  const semesterMax = (programs.find((p) => p.id === programId)?.durationYears ?? 0) * 2 || undefined;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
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
        semester: Number(semester) || 1,
        unit: unit.trim() || null,
        credits: Number(credits) || 0,
        description: description.trim() || null,
        coefficient: coefficient === '' ? null : Number(coefficient),
        heuresCours: heuresCours === '' ? null : Number(heuresCours),
        heuresTd: heuresTd === '' ? null : Number(heuresTd),
        heuresTp: heuresTp === '' ? null : Number(heuresTp),
        regime: regime || null,
        prerequisites: prereq.length > 0 ? prereq : null,
        academicYearId: academicYearId ?? null,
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
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{module ? 'Edit module' : 'Add module'}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label="Close">
            <X size={18} />
          </button>
        </div>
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
              Semester {semesterMax ? <span className="text-surface-400">(1–{semesterMax})</span> : null}
            </label>
            <input
              className="field"
              type="number"
              min={1}
              max={semesterMax}
              value={semester}
              onChange={(e) => setSemester(e.target.value)}
              required
            />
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
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Coefficient</label>
            <input className="field" type="number" min={0} step="0.25" value={coefficient} onChange={(e) => setCoefficient(e.target.value)} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Regime</label>
            <select className="field" value={regime} onChange={(e) => setRegime(e.target.value)}>
              <option value="">—</option>
              <option value="normal">Normal</option>
              <option value="special">Special</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Hours — CM (cours)</label>
            <input className="field" type="number" min={0} step="0.5" value={heuresCours} onChange={(e) => setHeuresCours(e.target.value)} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Hours — TD</label>
            <input className="field" type="number" min={0} step="0.5" value={heuresTd} onChange={(e) => setHeuresTd(e.target.value)} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Hours — TP</label>
            <input className="field" type="number" min={0} step="0.5" value={heuresTp} onChange={(e) => setHeuresTp(e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
              Prerequisites <span className="text-surface-400">(comma-separated)</span>
            </label>
            <input className="field" value={prerequisites} onChange={(e) => setPrerequisites(e.target.value)} placeholder="e.g. MATH101, PHYS201" />
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            Description <span className="text-surface-400">(optional)</span>
          </label>
          <textarea className="field min-h-[64px]" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {saving ? 'Saving…' : module ? 'Save changes' : 'Create module'}
          </button>
        </div>
      </form>
    </Overlay>
  );
}

