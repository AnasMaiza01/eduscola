import { useCallback, useEffect, useMemo, useState } from 'react';
import { Eye, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import {
  apiApplyStagePreset,
  apiCreateStageType,
  apiDeleteStageType,
  apiListStageTypes,
  apiUpdateStageType,
  type StagePeriod,
  type StageType,
  type StageTypeInput,
} from '../../api';
import { useI18n } from '../../i18n';
import { useToast } from '../../toast';
import { Badge } from '../ui/Badge';
import { ConfirmModal, Modal } from '../ui/Modal';
import { LoadingState } from '../ui/States';
import { PERIOD_LABEL, durationText, explainStageError, yearText } from './labels';
import { StudyPathGrid, pathCycles } from './StudyPathGrid';

/**
 * Internship types — the configuration that drives the whole module: which cycle and year of
 * study each type opens to, its period and duration, whether it needs an academic supervisor and
 * a defence. The Tunisian university rules are a ready-made PRESET the office applies, then edits
 * like any type; nothing is hardcoded. The student preview below shows the grid a student of a
 * given cycle and year would see.
 */
export function TypesAdmin() {
  const { t } = useI18n();
  const toast = useToast();
  const [types, setTypes] = useState<StageType[] | null>(null);
  const [editing, setEditing] = useState<StageType | 'new' | null>(null);
  const [deleting, setDeleting] = useState<StageType | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    apiListStageTypes(true).then(setTypes).catch((e) => toast(explainStageError((e as Error).message), 'error'));
  }, [toast]);
  useEffect(load, [load]);

  async function applyPreset() {
    setBusy(true);
    try {
      const r = await apiApplyStagePreset('tn-university');
      toast(t('stage::{created} type(s) created, {skipped} already there.', { created: r.created.length, skipped: r.skipped.length }), 'success');
      load();
    } catch (e) {
      toast(explainStageError((e as Error).message), 'error');
    } finally {
      setBusy(false);
    }
  }

  if (!types) return <LoadingState />;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-surface-600 dark:text-surface-300">
          {t('stage::Each type opens to the students of one cycle and one year of study. A student requests only the type of their current year; the others stay locked.')}
        </p>
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={() => void applyPreset()} className="inline-flex items-center gap-2 rounded-lg border border-surface-300 px-3 py-2 text-sm font-semibold hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800"
            title={t('stage::Licence and Ingénieur, years 1 to 3. Creates the missing types only.')}>
            <Sparkles size={15} aria-hidden /> {t('stage::Apply the Tunisian university preset')}
          </button>
          <button type="button" onClick={() => setEditing('new')} className="btn-primary inline-flex items-center gap-2"><Plus size={15} aria-hidden /> {t('stage::New type')}</button>
        </div>
      </div>

      {types.length === 0 ? (
        <p className="rounded-xl border border-dashed border-surface-300 p-6 text-center text-sm text-surface-500 dark:border-surface-700">{t('stage::No internship type yet. Apply the preset or create one.')}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-surface-200 dark:border-surface-800">
          <table className="w-full text-sm">
            <thead className="bg-surface-50 text-left text-xs uppercase tracking-wide text-surface-500 dark:bg-surface-800/60">
              <tr>
                <th className="px-3 py-2">{t('stage::Type')}</th>
                <th className="px-3 py-2">{t('stage::Cycle')}</th>
                <th className="px-3 py-2">{t('stage::Year')}</th>
                <th className="px-3 py-2">{t('stage::Period')}</th>
                <th className="px-3 py-2">{t('stage::Duration')}</th>
                <th className="px-3 py-2">{t('stage::Requires')}</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {types.map((ty) => (
                <tr key={ty.id} className={'border-t border-surface-200 dark:border-surface-800' + (ty.active ? '' : ' opacity-60')}>
                  <td className="px-3 py-2"><span className="font-semibold">{ty.label}</span> <span className="text-xs text-surface-500">{ty.code}</span>{!ty.active && <Badge tone="neutral" className="ml-2">{t('stage::Inactive')}</Badge>}</td>
                  <td className="px-3 py-2">{ty.cycle ?? '—'}</td>
                  <td className="px-3 py-2">{ty.studyYear ? yearText(t, ty.studyYear) : t('stage::Any year')}</td>
                  <td className="px-3 py-2">{ty.period ? t(PERIOD_LABEL[ty.period]) : '—'}</td>
                  <td className="px-3 py-2">{durationText(t, ty) ?? '—'}</td>
                  <td className="px-3 py-2">
                    <span className="flex flex-wrap gap-1">
                      {ty.requiresAcademic && <Badge tone="info">{t('stage::Academic supervisor')}</Badge>}
                      {ty.hasDefence && <Badge tone="accent">{t('stage::Defence and grade')}</Badge>}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    <button type="button" onClick={() => setEditing(ty)} className="rounded p-1.5 text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label={t('stage::Edit {name}', { name: ty.label })}><Pencil size={15} /></button>
                    {ty.usage === 0 && (
                      <button type="button" onClick={() => setDeleting(ty)} className="rounded p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" aria-label={t('stage::Delete {name}', { name: ty.label })}><Trash2 size={15} /></button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <StudentPreview types={types} />

      {editing && <TypeModal type={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {deleting && (
        <ConfirmModal destructive title={t('stage::Delete {name}', { name: deleting.label })} description={t('stage::No internship uses this type.')}
          confirmLabel={t('Delete')} busy={busy} onClose={() => setDeleting(null)}
          onConfirm={() => {
            setBusy(true);
            apiDeleteStageType(deleting.id).then(() => { setDeleting(null); load(); })
              .catch((e) => toast(explainStageError((e as Error).message), 'error')).finally(() => setBusy(false));
          }} />
      )}
    </div>
  );
}

/**
 * The « student simulator »: pick a cycle and a year and see the grid such a student gets.
 * Staff-only and read-only; a real student's cycle and year come from their records.
 */
function StudentPreview({ types }: { types: StageType[] }) {
  const { t } = useI18n();
  const cycles = useMemo(() => pathCycles(types), [types]);
  const years = useMemo(() => [...new Set(types.filter((x) => x.active && x.studyYear != null).map((x) => x.studyYear!))].sort((a, b) => a - b), [types]);
  const [cycle, setCycle] = useState('');
  const [year, setYear] = useState('');
  const shownCycle = cycle || cycles[0] || '';
  const shownYear = year ? Number(year) : (years[0] ?? null);
  if (!years.length) return null;
  const select = 'mt-1 rounded-lg border border-surface-300 bg-white px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-900';
  return (
    <section aria-labelledby="stage-preview-title" className="flex flex-col gap-3 rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
      <h3 id="stage-preview-title" className="flex items-center gap-2 text-base font-bold"><Eye size={16} aria-hidden /> {t('stage::Student preview')}</h3>
      <p className="text-sm text-surface-600 dark:text-surface-300">{t('stage::Choose a cycle and a year to see what such a student is offered.')}</p>
      <div className="flex flex-wrap gap-3">
        {cycles.length > 0 && (
          <label className="text-sm font-medium">{t('stage::Cycle')}
            <select value={shownCycle} onChange={(e) => setCycle(e.target.value)} className={select + ' ml-2'}>
              {cycles.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        )}
        <label className="text-sm font-medium">{t('stage::Year')}
          <select value={shownYear ?? ''} onChange={(e) => setYear(e.target.value)} className={select + ' ml-2'}>
            {years.map((y) => <option key={y} value={y}>{yearText(t, y)}</option>)}
          </select>
        </label>
      </div>
      <StudyPathGrid types={types} standing={{ cycle: shownCycle || null, studyYear: shownYear }} preview />
    </section>
  );
}

const EMPTY: StageTypeInput = {
  code: '', label: '', cycle: null, studyYear: null, period: null, minMonths: null, maxMonths: null,
  requiresAcademic: false, hasDefence: false, active: true, sortOrder: 0,
};

function TypeModal({ type, onClose, onSaved }: { type: StageType | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [form, setForm] = useState<StageTypeInput>(type ? { ...EMPTY, ...type } : EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = 'mt-1 w-full rounded-lg border border-surface-300 bg-white px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-900';
  const num = (v: string): number | null => (v.trim() === '' ? null : Number(v));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (form.minMonths != null && form.maxMonths != null && form.minMonths > form.maxMonths) return setError(t('stage::The minimum duration is longer than the maximum.'));
    setBusy(true);
    try {
      const body = { ...form, cycle: form.cycle?.trim() || null };
      if (type) await apiUpdateStageType(type.id, body);
      else await apiCreateStageType(body);
      onSaved();
    } catch (err) {
      setError(explainStageError((err as Error).message));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose} size="lg" title={type ? t('stage::Edit {name}', { name: type.label }) : t('stage::New type')} onSubmit={(e) => void save(e)}
      footer={(
        <>
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="submit" disabled={busy} className="btn-primary">{t('Save')}</button>
        </>
      )}>
      {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium">{t('stage::Name')}<input value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} required className={input} /></label>
        <label className="text-sm font-medium">{t('stage::Code')}<input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toLowerCase() })} required pattern="[a-z0-9][a-z0-9-]{1,39}" className={input} /></label>
        <label className="text-sm font-medium">{t('stage::Cycle')}<input value={form.cycle ?? ''} onChange={(e) => setForm({ ...form, cycle: e.target.value })} placeholder="Licence, Ingénieur…" translate="no" className={input} /></label>
        <label className="text-sm font-medium">{t('stage::Year of study')}
          <select value={form.studyYear ?? ''} onChange={(e) => setForm({ ...form, studyYear: num(e.target.value) })} className={input}>
            <option value="">{t('stage::Any year')}</option>
            {[1, 2, 3, 4, 5].map((y) => <option key={y} value={y}>{yearText(t, y)}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">{t('stage::Period')}
          <select value={form.period ?? ''} onChange={(e) => setForm({ ...form, period: (e.target.value || null) as StagePeriod | null })} className={input}>
            <option value="">—</option>
            {(Object.keys(PERIOD_LABEL) as StagePeriod[]).map((p) => <option key={p} value={p}>{t(PERIOD_LABEL[p])}</option>)}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm font-medium">{t('stage::Min. months')}<input type="number" min={0} max={36} value={form.minMonths ?? ''} onChange={(e) => setForm({ ...form, minMonths: num(e.target.value) })} className={input} /></label>
          <label className="text-sm font-medium">{t('stage::Max. months')}<input type="number" min={0} max={36} value={form.maxMonths ?? ''} onChange={(e) => setForm({ ...form, maxMonths: num(e.target.value) })} className={input} /></label>
        </div>
      </div>
      <div className="mt-4 flex flex-col gap-2 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.requiresAcademic} onChange={(e) => setForm({ ...form, requiresAcademic: e.target.checked })} /> {t('stage::Requires an academic supervisor')}</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.hasDefence} onChange={(e) => setForm({ ...form, hasDefence: e.target.checked })} /> {t('stage::Ends with a defence and a grade (final-year project)')}</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> {t('stage::Open to requests')}</label>
      </div>
    </Modal>
  );
}
