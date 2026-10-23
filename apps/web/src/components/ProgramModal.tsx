import { useState, FormEvent } from 'react';
import { X, Loader2 } from 'lucide-react';
import { apiCreateProgram, apiUpdateProgram, Program, ProgramInput } from '../api';
import { useI18n } from '../i18n';
import { Overlay } from './ui/Modal';

const GRADE_FORMULAS = ['CC_40_EX_60', 'CC_50_EX_50', 'CC_30_EX_70', 'CC_20_EX_80'];

/** Create/edit modal for a Program (Filière), shared by the list page and the detail page. */
export function ProgramModal({
  program,
  academicYearId,
  onClose,
  onSaved,
}: {
  program: Program | null;
  academicYearId?: string;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(program?.name ?? '');
  const [code, setCode] = useState(program?.code ?? '');
  const [description, setDescription] = useState(program?.description ?? '');
  const [durationYears, setDurationYears] = useState(String(program?.durationYears ?? 3));
  const [gradeFormula, setGradeFormula] = useState(program?.gradeFormula ?? 'CC_40_EX_60');
  const [level, setLevel] = useState(program?.level ?? '');
  const [tuition, setTuition] = useState(program?.tuition != null ? String(program.tuition) : '');
  const [hoursPerWeek, setHoursPerWeek] = useState(program?.hoursPerWeek != null ? String(program.hoursPerWeek) : '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 'CC_40_EX_60' → "CC 40% / Exam 60%"; any other stored formula shows as typed.
  const formulaLabel = (f: string) => {
    const m = /^CC_(\d+)_EX_(\d+)$/.exec(f);
    return m ? t('CC {cc}% / Exam {exam}%', { cc: m[1], exam: m[2] }) : f;
  };

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload: ProgramInput = {
        name: name.trim(),
        code: code.trim(),
        description: description.trim() || null,
        durationYears: Number(durationYears) || 3,
        gradeFormula: gradeFormula || undefined,
        level: level || undefined,
        tuition: tuition === '' ? undefined : Number(tuition),
        // Emptying it on EDIT clears it (null), so the classes go back to
        // deriving their hours from the subjects.
        hoursPerWeek: hoursPerWeek === '' ? (program ? null : undefined) : Number(hoursPerWeek),
      };
      if (program) await apiUpdateProgram(program.id, payload);
      else await apiCreateProgram({ ...payload, description: payload.description ?? undefined, academicYearId });
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{program ? t('Edit program') : t('Add program')}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}>
            <X size={18} />
          </button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Name')}</label>
            <input className="field" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Code')}</label>
            <input className="field" value={code} onChange={(e) => setCode(e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Duration (years)')}</label>
            <input className="field" type="number" min={1} value={durationYears} onChange={(e) => setDurationYears(e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Level')}</label>
            <select className="field" value={level} onChange={(e) => setLevel(e.target.value)}>
              <option value="">—</option>
              {['Licence', 'Master', 'Ingénieur'].map((l) => (
                <option key={l} value={l}>{l}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Tuition / year')}</label>
            <input
              className="field"
              type="number"
              min={0}
              step="0.01"
              value={tuition}
              onChange={(e) => setTuition(e.target.value)}
            />
          </div>
          {/* Feedback #388: set here, inherited by every class of the filière. */}
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
              {t('Hours / week')} <span className="text-surface-400">({t('optional')})</span>
            </label>
            <input className="field" type="number" min={0} max={168} step="0.5" value={hoursPerWeek} onChange={(e) => setHoursPerWeek(e.target.value)} />
            <p className="mt-1 text-xs text-surface-500">{t("Inherited by the filière's classes. Leave empty to add up its subjects' hours instead.")}</p>
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Grade formula')}</label>
            <select className="field" value={gradeFormula} onChange={(e) => setGradeFormula(e.target.value)}>
              {/* A filière already saved with another weighting keeps it listed, so opening the modal never silently changes it. */}
              {Array.from(new Set([...GRADE_FORMULAS, gradeFormula])).map((f) => (
                <option key={f} value={f}>{formulaLabel(f)}</option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            {t('Description')} <span className="text-surface-400">({t('optional')})</span>
          </label>
          <textarea className="field min-h-[64px]" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {saving ? t('Saving…') : program ? t('Save changes') : t('Create program')}
          </button>
        </div>
      </form>
    </Overlay>
  );
}

