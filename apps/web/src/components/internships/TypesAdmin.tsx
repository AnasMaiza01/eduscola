import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Eye, Loader2, Pencil, Plus, Trash2, Wand2 } from 'lucide-react';
import {
  apiApplyInternshipTypePreset,
  apiCreateInternshipType,
  apiDeleteInternshipType,
  apiInternshipDocTypes,
  apiListInternshipTypes,
  apiListPrograms,
  apiUpdateInternshipType,
  INTERNSHIP_DOCUMENT_KINDS,
  INTERNSHIP_PERIODS,
  type InternshipPeriod,
  INTERNSHIP_UPLOAD_ONLY_KINDS,
  InternshipType,
  InternshipTypeInput,
  Program,
} from '../../api';
import { Badge } from '../ui/Badge';
import { Modal, ConfirmModal } from '../ui/Modal';
import { EmptyState, LoadingState } from '../ui/States';
import { useToast } from '../../toast';
import { useI18n } from '../../i18n';
import { documentKindText, explainInternshipError } from './labels';
import { pathCycles, PERIOD_LABEL, StudyPathGrid, yearText } from './StudyPath';

/**
 * Internship types — the school's own rules, one per kind of internship.
 *
 * Each type says which paperwork, supervisors, durations and evaluation steps a
 * stage of that kind needs. Nothing here is imposed by the platform: the types
 * a new school starts with are a convenient starting point, and every flag,
 * length and document below is theirs to confirm, change or remove. The optional
 * "legal reference" is a free-text note the school can attach (for example the
 * text it follows); the platform does not interpret it.
 */

// i18n-ignore: an example identifier shown as a placeholder, not interface text
const CODE_EXAMPLE = 'pfe';

const ALL_KINDS = [...INTERNSHIP_DOCUMENT_KINDS, ...INTERNSHIP_UPLOAD_ONLY_KINDS] as const;

export function TypesAdmin() {
  const { t } = useI18n();
  const toast = useToast();
  const [types, setTypes] = useState<InternshipType[] | null>(null);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [editing, setEditing] = useState<InternshipType | 'new' | null>(null);
  const [deleting, setDeleting] = useState<InternshipType | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [presetAsked, setPresetAsked] = useState(false);
  const [applying, setApplying] = useState(false);

  const load = useCallback(async () => {
    try {
      setTypes(await apiListInternshipTypes(false));
      setError(null);
    } catch (e) {
      setError(explainInternshipError(t, (e as Error).message));
    }
  }, [t]);
  useEffect(() => { void load(); apiListPrograms().then(setPrograms).catch(() => undefined); }, [load]);

  async function toggleActive(ty: InternshipType) {
    try {
      await apiUpdateInternshipType(ty.id, { isActive: !ty.isActive });
      await load();
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    }
  }

  async function remove(ty: InternshipType) {
    try {
      await apiDeleteInternshipType(ty.id);
      setDeleting(null);
      toast(t('Internship type deleted'), 'success');
      await load();
    } catch (e) {
      setDeleting(null);
      toast(explainInternshipError(t, (e as Error).message), 'error');
    }
  }

  async function applyPreset() {
    setApplying(true);
    try {
      const res = await apiApplyInternshipTypePreset('tn-university');
      toast(t('{created} type(s) created, {skipped} already there (left unchanged).', { created: res.created.length, skipped: res.skipped.length }), 'success');
      await load();
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setApplying(false);
      setPresetAsked(false);
    }
  }

  if (types === null) return error ? <p role="alert" className="text-sm text-red-600">{error}</p> : <LoadingState />;
  const programName = (id: string | null) => (id ? programs.find((p) => String(p.id) === id)?.name ?? id : null);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight">{t('Internship types')}</h2>
          <p className="max-w-2xl text-sm text-surface-500">{t('Each type sets the documents, supervisors and conditions an internship of that kind needs. These are your institution’s rules: the starting types are only a convenience — confirm or change every one against your own regulations.')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setPresetAsked(true)} disabled={applying} className="inline-flex items-center gap-2 rounded-lg border border-surface-300 px-3 py-2 text-sm font-semibold hover:bg-surface-50 disabled:opacity-50 dark:border-surface-700 dark:hover:bg-surface-800">
            {applying ? <Loader2 size={16} className="animate-spin" /> : <Wand2 size={16} />} {t('Tunisian university path')}
          </button>
          <button type="button" onClick={() => setEditing('new')} className="btn-primary inline-flex items-center gap-2"><Plus size={16} /> {t('New type')}</button>
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}

      <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        {types.length === 0 ? (
          <EmptyState title={t('No internship type yet')} action={<button type="button" onClick={() => setEditing('new')} className="btn-primary">{t('New type')}</button>} />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                <th className="px-4 py-3">{t('Type')}</th>
                <th className="px-4 py-3">{t('Conditions')}</th>
                <th className="px-4 py-3">{t('In use')}</th>
                <th className="px-4 py-3">{t('Status')}</th>
                <th className="px-4 py-3 text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {types.map((ty) => (
                <tr key={ty.id}>
                  <td className="px-4 py-3">
                    <p className="font-medium">{ty.label}</p>
                    <p className="text-xs text-surface-500"><code>{ty.code}</code>{ty.isDiploma ? ` · ${t('Counts toward the diploma')}` : ''}{programName(ty.programId) ? ` · ${programName(ty.programId)}` : ''}</p>
                    {ty.studyYear != null && (
                      <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
                        {[ty.cycle, yearText(t, ty.studyYear), ty.period ? t(PERIOD_LABEL[ty.period]) : null].filter(Boolean).join(' · ')}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span className="flex flex-wrap gap-1">
                      {ty.requiresConvention && <Badge>{t('Agreement')}</Badge>}
                      {ty.requiresAcademicSupervisor && <Badge>{t('Academic supervisor')}</Badge>}
                      {ty.requiresCompanySupervisor && <Badge>{t('Company supervisor')}</Badge>}
                      {ty.requiresLogbook && <Badge>{t('Logbook')}</Badge>}
                      {ty.requiresReport && <Badge>{t('Report')}</Badge>}
                      {ty.requiresDefense && <Badge>{t('Defense')}</Badge>}
                      {ty.periodMonths && <Badge tone="info">{t('{min}–{max} months', { min: ty.periodMonths.min, max: ty.periodMonths.max })}</Badge>}
                      {ty.minWeeks && <Badge tone="info">{t('{count} weeks min.', { count: ty.minWeeks })}</Badge>}
                      {ty.minHours && <Badge tone="info">{t('{count} h min.', { count: ty.minHours })}</Badge>}
                      {ty.requiredDocuments.length + ty.completionDocuments.length > 0 && <Badge tone="info">{t('{count} document(s)', { count: ty.requiredDocuments.length + ty.completionDocuments.length })}</Badge>}
                    </span>
                  </td>
                  <td className="px-4 py-3 tabular-nums">{ty.internshipCount}</td>
                  <td className="px-4 py-3">
                    <button type="button" onClick={() => void toggleActive(ty)} aria-pressed={ty.isActive} title={ty.isActive ? t('Deactivate') : t('Activate')}>
                      <Badge tone={ty.isActive ? 'success' : 'neutral'}>{ty.isActive ? t('Active') : t('Inactive')}</Badge>
                    </button>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      <button type="button" onClick={() => setEditing(ty)} aria-label={t('Edit {name}', { name: ty.label })} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800"><Pencil size={14} /></button>
                      <button type="button" onClick={() => setDeleting(ty)} disabled={ty.internshipCount > 0} aria-label={t('Delete {name}', { name: ty.label })} title={ty.internshipCount > 0 ? t('In use: deactivate it instead') : undefined} className="rounded-lg p-1.5 text-surface-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30 dark:hover:bg-red-500/10"><Trash2 size={14} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <PathPreview types={types} />

      {editing && <TypeForm type={editing === 'new' ? null : editing} cycles={pathCycles(types)} programs={programs} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />}
      {presetAsked && (
        <ConfirmModal
          title={t('Add the Tunisian university path?')}
          description={t('Creates six types: Licence and Ingénieur, years 1 to 3 (initiation and advanced internships in summer, PFE in semester 2 with an academic supervisor). Types that already exist are left unchanged, and every new type can be edited afterwards.')}
          confirmLabel={t('Add the types')}
          onConfirm={() => void applyPreset()}
          onClose={() => setPresetAsked(false)}
        />
      )}
      {deleting && (
        <ConfirmModal
          title={t('Delete this internship type?')}
          description={t('“{name}” will be removed. Internships already using it are not affected.', { name: deleting.label })}
          confirmLabel={t('Delete')}
          onConfirm={() => void remove(deleting)}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------

type FormState = Omit<InternshipTypeInput, 'minWeeks' | 'minHours' | 'minMonths' | 'maxMonths' | 'description' | 'legalReference' | 'programId' | 'cycle' | 'studyYear' | 'period'> & {
  cycle: string;
  studyYear: string;
  period: InternshipPeriod | '';
  minMonths: string;
  maxMonths: string;
  minWeeks: string;
  minHours: string;
  description: string;
  legalReference: string;
  programId: string;
};

function TypeForm({ type, cycles, programs, onClose, onSaved }: { type: InternshipType | null; cycles: string[]; programs: Program[]; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [f, setF] = useState<FormState>({
    code: type?.code ?? '',
    label: type?.label ?? '',
    description: type?.description ?? '',
    isDiploma: type?.isDiploma ?? false,
    requiresConvention: type?.requiresConvention ?? true,
    requiresAcademicSupervisor: type?.requiresAcademicSupervisor ?? true,
    requiresCompanySupervisor: type?.requiresCompanySupervisor ?? true,
    requiresLogbook: type?.requiresLogbook ?? false,
    requiresReport: type?.requiresReport ?? false,
    requiresDefense: type?.requiresDefense ?? false,
    minMonths: type?.minMonths != null ? String(type.minMonths) : '',
    maxMonths: type?.maxMonths != null ? String(type.maxMonths) : '',
    minWeeks: type?.minWeeks != null ? String(type.minWeeks) : '',
    minHours: type?.minHours != null ? String(type.minHours) : '',
    requiredDocuments: type?.requiredDocuments ?? [],
    completionDocuments: type?.completionDocuments ?? [],
    legalReference: type?.legalReference ?? '',
    programId: type?.programId ?? '',
    cycle: type?.cycle ?? '',
    studyYear: type?.studyYear != null ? String(type.studyYear) : '',
    period: type?.period ?? '',
    isActive: type?.isActive ?? true,
    sortOrder: type?.sortOrder ?? 100,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Documents switched off in the document list: not offered any more, but one a type still lists stays
  // visible (marked) so it can be unticked (feedback #671).
  const [switchedOff, setSwitchedOff] = useState<Set<string>>(new Set());
  useEffect(() => {
    apiInternshipDocTypes().then((list) => setSwitchedOff(new Set(list.filter((d) => !d.isActive).map((d) => d.code)))).catch(() => undefined);
  }, []);
  const input = 'mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800';

  const toggle = (key: 'requiredDocuments' | 'completionDocuments', kind: string) =>
    setF((s) => ({ ...s, [key]: s[key].includes(kind) ? s[key].filter((k) => k !== kind) : [...s[key], kind] }));

  async function save() {
    setSaving(true);
    setError(null);
    const body: InternshipTypeInput = {
      ...f,
      code: f.code.trim().toLowerCase(),
      label: f.label.trim(),
      description: f.description.trim() || null,
      minMonths: f.minMonths === '' ? null : Number(f.minMonths),
      maxMonths: f.maxMonths === '' ? null : Number(f.maxMonths),
      minWeeks: f.minWeeks === '' ? null : Number(f.minWeeks),
      minHours: f.minHours === '' ? null : Number(f.minHours),
      legalReference: f.legalReference.trim() || null,
      programId: f.programId || null,
      cycle: f.cycle.trim() || null,
      studyYear: f.studyYear === '' ? null : Number(f.studyYear),
      period: f.period || null,
    };
    try {
      if (type) await apiUpdateInternshipType(type.id, body);
      else await apiCreateInternshipType(body);
      onSaved();
    } catch (e) {
      setError(explainInternshipError(t, (e as Error).message));
      setSaving(false);
    }
  }

  const Flag = ({ k, label }: { k: 'isDiploma' | 'requiresConvention' | 'requiresAcademicSupervisor' | 'requiresCompanySupervisor' | 'requiresLogbook' | 'requiresReport' | 'requiresDefense' | 'isActive'; label: string }) => (
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="rounded" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} /> {label}</label>
  );
  const DocPicker = ({ k, title }: { k: 'requiredDocuments' | 'completionDocuments'; title: string }) => (
    <fieldset className="rounded-lg border border-surface-200 p-3 dark:border-surface-700">
      <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-surface-400">{title}</legend>
      <div className="grid gap-1 sm:grid-cols-2">
        {ALL_KINDS.filter((kind) => !switchedOff.has(kind) || f[k].includes(kind)).map((kind) => (
          <label key={kind} className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="rounded" checked={f[k].includes(kind)} onChange={() => toggle(k, kind)} /> {documentKindText(t, kind)}
            {switchedOff.has(kind) && <span className="text-xs text-amber-700 dark:text-amber-300">({t('switched off: students cannot file it')})</span>}
          </label>
        ))}
      </div>
    </fieldset>
  );

  return (
    <Modal
      onClose={onClose}
      size="xl"
      title={type ? t('Edit internship type') : t('New internship type')}
      onSubmit={(e) => { e.preventDefault(); void save(); }}
      footer={(
        <>
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="submit" disabled={saving} className="btn-primary inline-flex items-center gap-2">{saving ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}{t('Save')}</button>
        </>
      )}
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm font-medium sm:col-span-2">{t('Name')}<input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} required className={input} /></label>
          <label className="text-sm font-medium">{t('Code')}<input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} required pattern="[a-zA-Z0-9][a-zA-Z0-9_\-]{1,39}" className={input + ' font-mono'} placeholder={CODE_EXAMPLE} /></label>
        </div>
        <label className="block text-sm font-medium">{t('Description (shown to students)')}<textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} rows={2} className={input} /></label>

        <fieldset className="rounded-lg border border-surface-200 p-3 dark:border-surface-700">
          <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-surface-400">{t('Conditions')}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            <Flag k="isDiploma" label={t('Counts toward the diploma')} />
            <Flag k="requiresConvention" label={t('Signed agreement required')} />
            <Flag k="requiresAcademicSupervisor" label={t('Academic supervisor required')} />
            <Flag k="requiresCompanySupervisor" label={t('Company supervisor required')} />
            <Flag k="requiresLogbook" label={t('Logbook approved before completion')} />
            <Flag k="requiresReport" label={t('Report required before evaluation')} />
            <Flag k="requiresDefense" label={t('Defense required before evaluation')} />
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium">{t('Minimum length (weeks)')}<input type="number" min={1} max={104} value={f.minWeeks} onChange={(e) => setF({ ...f, minWeeks: e.target.value })} className={input} placeholder={t('No minimum')} /></label>
            <label className="text-sm font-medium">{t('Minimum validated hours')}<input type="number" min={1} step="0.5" value={f.minHours} onChange={(e) => setF({ ...f, minHours: e.target.value })} className={input} placeholder={t('No minimum')} /></label>
          </div>
          <p className="mt-2 text-xs text-surface-500">{t('Leave a length empty if your institution sets none for this type.')}</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium">{t('Minimum length (months)')}<input type="number" min={0} max={36} value={f.minMonths} onChange={(e) => setF({ ...f, minMonths: e.target.value })} className={input} placeholder={t('School default')} /></label>
            <label className="text-sm font-medium">{t('Maximum length (months)')}<input type="number" min={1} max={36} value={f.maxMonths} onChange={(e) => setF({ ...f, maxMonths: e.target.value })} className={input} placeholder={t('School default')} /></label>
          </div>
          <p className="mt-2 text-xs text-surface-500">{t('Every internship of this type must last between these two lengths. Left empty, the school default applies (Internship configuration).')}</p>
        </fieldset>

        <div className="grid gap-4 md:grid-cols-2">
          <DocPicker k="requiredDocuments" title={t('Documents required before the start')} />
          <DocPicker k="completionDocuments" title={t('Documents required before completion')} />
        </div>

        <fieldset className="rounded-lg border border-surface-200 p-3 dark:border-surface-700">
          <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-surface-400">{t('Study path')}</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-sm font-medium">{t('Cycle')}
              <input value={f.cycle} onChange={(e) => setF({ ...f, cycle: e.target.value })} list="internship-cycles" maxLength={60} className={input} placeholder={t('All cycles')} />
              <datalist id="internship-cycles">
                {[...new Set(['Licence', 'Ingénieur', 'Master', ...cycles])].map((c) => <option key={c} value={c} />)}
              </datalist>
            </label>
            <label className="text-sm font-medium">{t('Year of study')}
              <select value={f.studyYear} onChange={(e) => setF({ ...f, studyYear: e.target.value })} className={input}>
                <option value="">{t('Not on the path')}</option>
                {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{yearText(t, n)}</option>)}
              </select>
            </label>
            <label className="text-sm font-medium">{t('Usual period')}
              <select value={f.period} onChange={(e) => setF({ ...f, period: e.target.value as InternshipPeriod | '' })} className={input}>
                <option value="">{t('Not specified')}</option>
                {INTERNSHIP_PERIODS.map((p) => <option key={p} value={p}>{t(PERIOD_LABEL[p])}</option>)}
              </select>
            </label>
          </div>
          <p className="mt-2 text-xs text-surface-500">{t('With a year, students see this type on their internship path and may request it only in that year of study (read from their class level, e.g. L2 or 2A). The cycle is matched against the level of the student’s programme. Without a year, any student may request it. The office can always file any type for a student.')}</p>
        </fieldset>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-medium">{t('Only for this programme (optional)')}
            <select value={f.programId} onChange={(e) => setF({ ...f, programId: e.target.value })} className={input}>
              <option value="">{t('All programmes')}</option>
              {programs.map((p) => <option key={p.id} value={String(p.id)}>{p.name}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium">{t('Reference (optional note)')}<input value={f.legalReference} onChange={(e) => setF({ ...f, legalReference: e.target.value })} maxLength={300} className={input} placeholder={t('E.g. the text or internal rule this type follows')} /></label>
        </div>
        <Flag k="isActive" label={t('Active (students can choose it)')} />
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------

/**
 * What a student sees on their internship path, for a cycle and a year picked here — to check
 * the configuration without signing in as a student. Staff only, never shown to students.
 */
function PathPreview({ types }: { types: InternshipType[] }) {
  const { t } = useI18n();
  const cycles = pathCycles(types);
  const years = [...new Set(types.filter((ty) => ty.isActive && ty.studyYear != null).map((ty) => ty.studyYear!))].sort((a, b) => a - b);
  const [cycle, setCycle] = useState('');
  const [year, setYear] = useState('');
  const shownCycle = cycle || cycles[0] || '';
  const shownYear = year ? Number(year) : years[0] ?? 1;
  const select = 'mt-1 rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800';

  return (
    <section aria-labelledby="path-preview-title" className="flex flex-col gap-3 rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
      <div>
        <h3 id="path-preview-title" className="flex items-center gap-2 text-base font-bold"><Eye size={16} aria-hidden /> {t('Student preview')}</h3>
        <p className="text-sm text-surface-500">{t('Pick a cycle and a year to see the internship path exactly as such a student sees it.')}</p>
      </div>
      {years.length === 0 ? (
        <p className="text-sm text-surface-500">{t('No type is on the study path yet: give a type a year of study, or add the Tunisian university path.')}</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-3">
            {cycles.length > 0 && (
              <label className="text-sm font-medium">{t('Cycle')}
                <select value={shownCycle} onChange={(e) => setCycle(e.target.value)} className={select + ' block'}>
                  {cycles.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
            )}
            <label className="text-sm font-medium">{t('Year of study')}
              <select value={String(shownYear)} onChange={(e) => setYear(e.target.value)} className={select + ' block'}>
                {[...new Set([...years, 1, 2, 3])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{yearText(t, n)}</option>)}
              </select>
            </label>
          </div>
          <StudyPathGrid types={types} standing={{ cycle: shownCycle || null, studyYear: shownYear }} preview />
        </>
      )}
    </section>
  );
}
