import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
  apiCreateInternshipDocType,
  apiDecideSupervision,
  apiInternshipDocTypes,
  apiInternshipSettings,
  apiListSupervisionRequests,
  apiSetTeacherQuota,
  apiSupervisionCapacity,
  apiUpdateInternshipDocType,
  apiUpdateInternshipSettings,
  InternshipDocType,
  InternshipPfeSettings,
  SupervisionRequest,
  TeacherCapacity,
} from '../../api';
import { Badge } from '../ui/Badge';
import { EmptyState, ErrorState, LoadingState } from '../ui/States';
import { useToast } from '../../toast';
import { useI18n } from '../../i18n';
import { documentKindText, explainInternshipError } from './labels';
import { ReasonModal } from './PfePanel';

/**
 * Staff: the supervision requests waiting for a decision (both flows) and every
 * teacher's load against their quota. Validation is where the quota is enforced —
 * server-side, transactionally; a full teacher answers "no place left".
 */
export function SupervisionDesk({ isAdmin }: { isAdmin: boolean }) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const [requests, setRequests] = useState<SupervisionRequest[] | null>(null);
  const [teachers, setTeachers] = useState<TeacherCapacity[]>([]);
  const [rejecting, setRejecting] = useState<SupervisionRequest | null>(null);

  const load = useCallback(async () => {
    try {
      setRequests(await apiListSupervisionRequests({ status: 'pending' }));
      setTeachers(await apiSupervisionCapacity());
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
      setRequests([]);
    }
  }, [t, toast]);
  useEffect(() => { void load(); }, [load]);

  const decide = async (r: SupervisionRequest, decision: 'validated' | 'rejected', reason?: string) => {
    try {
      await apiDecideSupervision(r.id, decision, reason);
      toast(decision === 'validated' ? t('Supervision validated') : t('Supervision refused'), 'success');
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    }
    await load();
  };

  if (requests === null) return <LoadingState />;
  return (
    <div className="flex flex-col gap-6">
      <section aria-label={t('Supervision requests')}>
        <h2 className="mb-2 text-sm font-semibold">{t('Supervision requests')}</h2>
        {requests.length === 0 ? <EmptyState title={t('No request waiting')} /> : (
          <ul className="divide-y divide-surface-100 rounded-xl border border-surface-200 bg-white text-sm dark:divide-surface-800 dark:border-surface-800 dark:bg-surface-900">
            {requests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <span className="flex-1">
                  <span className="font-medium">{r.studentName ?? '—'}</span> → {r.teacherName ?? '—'}
                  <span className="block text-xs text-surface-500">{r.initiator === 'student' ? t('proposed by the student') : t('selected by the teacher')} · {formatDate(r.createdAt.slice(0, 10))}</span>
                </span>
                <button type="button" className="btn-primary px-2 py-1 text-xs" onClick={() => void decide(r, 'validated')}>{t('Validate')}</button>
                <button type="button" className="btn-danger px-2 py-1 text-xs" onClick={() => setRejecting(r)}>{t('Reject')}</button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {rejecting && <ReasonModal title={t('Why is this supervision refused?')} onClose={() => setRejecting(null)} onSubmit={(reason) => { const r = rejecting; setRejecting(null); void decide(r, 'rejected', reason); }} />}
      <section aria-label={t('Teacher quotas')}>
        <h2 className="mb-2 text-sm font-semibold">{t('Teacher quotas')}</h2>
        <table className="w-full rounded-xl border border-surface-200 bg-white text-sm dark:border-surface-800 dark:bg-surface-900">
          <thead><tr className="text-left text-xs uppercase text-surface-400"><th className="px-4 py-2">{t('Teacher')}</th><th className="px-4 py-2">{t('Supervised')}</th><th className="px-4 py-2">{t('Quota')}</th></tr></thead>
          <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
            {teachers.map((x) => (
              <tr key={x.teacherId}>
                <td className="px-4 py-2">{x.teacherName ?? x.teacherId}</td>
                <td className="px-4 py-2">{x.active ?? 0} / {x.quota ?? 0} {x.remaining === 0 && <Badge tone="warning">{t('Full')}</Badge>}</td>
                <td className="px-4 py-2">
                  {isAdmin ? <QuotaInput value={x.overridden ? x.quota ?? null : null} placeholder={String(x.quota ?? '')} onSave={async (v) => {
                    try { await apiSetTeacherQuota(x.teacherId, v); await load(); } catch (e) { toast(explainInternshipError(t, (e as Error).message), 'error'); }
                  }} /> : (x.overridden ? x.quota : t('Default'))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function QuotaInput({ value, placeholder, onSave }: { value: number | null; placeholder: string; onSave: (v: number | null) => Promise<void> }) {
  const { t } = useI18n();
  const [v, setV] = useState(value === null ? '' : String(value));
  return (
    <input className="field w-24 py-1" type="number" min={0} max={500} value={v} placeholder={placeholder} aria-label={t('Quota')}
      onChange={(e) => setV(e.target.value)} onBlur={() => void onSave(v.trim() === '' ? null : Number(v))} />
  );
}

/** Admin: the tenant's PFE settings and its document types. Everything an institution may want different lives here. */
export function PfeSettingsAdmin() {
  const { t } = useI18n();
  const toast = useToast();
  const [s, setS] = useState<InternshipPfeSettings | null>(null);
  const [types, setTypes] = useState<InternshipDocType[]>([]);
  const [saving, setSaving] = useState(false);
  const [newType, setNewType] = useState({ code: '', label: '', maxMb: '' });
  // A failed first load must end the spinner: with `s` still null the tab
  // would otherwise show « Chargement… » forever (feedback #604).
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setS(await apiInternshipSettings());
      setTypes(await apiInternshipDocTypes());
    } catch (e) {
      const msg = explainInternshipError(t, (e as Error).message);
      setLoadError(msg);
      toast(msg, 'error');
    }
  }, [t, toast]);
  useEffect(() => { void load(); }, [load]);

  if (!s && loadError) {
    return (
      <ErrorState
        title={t('The PFE settings could not be loaded')}
        description={loadError}
        action={<button type="button" className="btn-secondary" onClick={() => void load()}>{t('Retry')}</button>}
      />
    );
  }
  if (!s) return <LoadingState />;
  const save = async () => {
    setSaving(true);
    try {
      setS(await apiUpdateInternshipSettings({
        durationMonths: s.durationMonths, midTermThresholdPct: s.midTermThresholdPct, defaultTeacherQuota: s.defaultTeacherQuota,
        phases: s.phases, matching: s.matching, journal: s.journal, uploads: s.uploads, accountSetupLinkHours: s.accountSetupLinkHours,
        mail: { defaultLang: s.mail.defaultLang },
      }));
      toast(t('Settings saved'), 'success');
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setSaving(false);
    }
  };
  const num = (v: string) => (v === '' ? 0 : Number(v));
  const phaseLabels: Array<[keyof InternshipPfeSettings['phases'], string]> = [
    ['documentReview', t('Staff validate each document')],
    ['assignmentLetter', t('Issue the assignment letter')],
    ['companyAccounts', t('Create the company supervisor’s account')],
    ['matching', t('Student / teacher supervision matching')],
    ['journal', t('Daily journal and progress')],
    ['midTermDefense', t('Optional mid-term defense')],
    ['pv', t('Jury report (PV)')],
  ];

  return (
    <div className="flex flex-col gap-6">
      <form className="grid gap-4 rounded-xl border border-surface-200 bg-white p-4 sm:grid-cols-2 dark:border-surface-800 dark:bg-surface-900" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <p className="text-sm text-surface-500 sm:col-span-2">{t('These rules apply to internship types that follow the PFE workflow (set on each type).')}</p>
        <label className="label">{t('Minimum length (months)')}<input className="field mt-1" type="number" min={0} max={36} value={s.durationMonths.min} onChange={(e) => setS({ ...s, durationMonths: { ...s.durationMonths, min: num(e.target.value) } })} /></label>
        <label className="label">{t('Maximum length (months)')}<input className="field mt-1" type="number" min={1} max={36} value={s.durationMonths.max} onChange={(e) => setS({ ...s, durationMonths: { ...s.durationMonths, max: num(e.target.value) } })} /></label>
        <label className="label">{t('Mid-term defense: progress above (%)')}<input className="field mt-1" type="number" min={0} max={100} value={s.midTermThresholdPct} onChange={(e) => setS({ ...s, midTermThresholdPct: num(e.target.value) })} /></label>
        <label className="label">{t('Students per teacher (default quota)')}<input className="field mt-1" type="number" min={0} max={500} value={s.defaultTeacherQuota} onChange={(e) => setS({ ...s, defaultTeacherQuota: num(e.target.value) })} /></label>
        <label className="label">{t('Default upload limit (MB)')}<input className="field mt-1" type="number" min={1} max={25} value={s.uploads.defaultMaxMb} onChange={(e) => setS({ ...s, uploads: { defaultMaxMb: num(e.target.value) } })} /></label>
        <label className="label">{t('Set-password link valid for (hours)')}<input className="field mt-1" type="number" min={1} max={336} value={s.accountSetupLinkHours} onChange={(e) => setS({ ...s, accountSetupLinkHours: num(e.target.value) })} /></label>
        <fieldset className="sm:col-span-2">
          <legend className="label">{t('Phases')}</legend>
          <div className="grid gap-1 sm:grid-cols-2">
            {phaseLabels.map(([k, label]) => (
              <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.phases[k]} onChange={(e) => setS({ ...s, phases: { ...s.phases, [k]: e.target.checked } })} /> {label}</label>
            ))}
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.matching.studentToTeacher} onChange={(e) => setS({ ...s, matching: { ...s.matching, studentToTeacher: e.target.checked } })} /> {t('Students may propose a supervisor')}</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.matching.teacherToStudent} onChange={(e) => setS({ ...s, matching: { ...s.matching, teacherToStudent: e.target.checked } })} /> {t('Teachers may select students')}</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.journal.companyMayValidate} onChange={(e) => setS({ ...s, journal: { ...s.journal, companyMayValidate: e.target.checked } })} /> {t('The company supervisor may validate journal entries')}</label>
          </div>
        </fieldset>
        <label className="label">{t('E-mail language')}
          <select className="field mt-1" value={s.mail.defaultLang} onChange={(e) => setS({ ...s, mail: { ...s.mail, defaultLang: e.target.value as 'fr' | 'en' } })}>
            <option value="fr" translate="no">Français</option>
            <option value="en" translate="no">English</option>
          </select>
        </label>
        <div className="flex items-end justify-end sm:col-span-2">
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={14} className="animate-spin" /> : t('Save')}</button>
        </div>
      </form>

      <section aria-label={t('Document types')} className="rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
        <h2 className="mb-2 text-sm font-semibold">{t('Document types')}</h2>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs uppercase text-surface-400"><th className="py-1">{t('Document')}</th><th>{t('Formats')}</th><th>{t('Limit (MB)')}</th><th>{t('Active')}</th></tr></thead>
          <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
            {types.map((d) => (
              <tr key={d.code}>
                {/* Built-ins use the interface catalogue; a school's own type shows its own label. */}
                <td className="py-1.5">{d.builtIn ? documentKindText(t, d.code) : d.label} <span className="text-xs text-surface-400">{d.code}</span>{d.generated && <Badge tone="info">{t('Generated')}</Badge>}</td>
                <td className="text-xs">{d.formats.join(', ').toUpperCase()}</td>
                <td>{d.generated ? '—' : <input className="field w-20 py-1" type="number" min={1} max={25} defaultValue={d.maxMb ?? ''} placeholder={String(s.uploads.defaultMaxMb)} aria-label={t('Limit (MB)')}
                  onBlur={(e) => void apiUpdateInternshipDocType(d.code, { maxMb: e.target.value === '' ? null : Number(e.target.value) }).catch((err) => toast(explainInternshipError(t, (err as Error).message), 'error'))} />}</td>
                <td><input type="checkbox" checked={d.isActive} aria-label={t('Active')} onChange={(e) => void apiUpdateInternshipDocType(d.code, { isActive: e.target.checked }).then(load).catch((err) => toast(explainInternshipError(t, (err as Error).message), 'error'))} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => {
          e.preventDefault();
          apiCreateInternshipDocType({ code: newType.code.trim(), label: newType.label.trim(), formats: ['pdf', 'png', 'jpg', 'docx'], maxMb: newType.maxMb ? Number(newType.maxMb) : null })
            .then(() => { setNewType({ code: '', label: '', maxMb: '' }); void load(); })
            .catch((err) => toast(explainInternshipError(t, (err as Error).message), 'error'));
        }}>
          <label className="label">{t('Code')}<input className="field mt-1 w-40" value={newType.code} onChange={(e) => setNewType({ ...newType, code: e.target.value })} required pattern="[a-z0-9][a-z0-9-]{1,39}" /></label>
          <label className="label flex-1">{t('Label')}<input className="field mt-1" value={newType.label} onChange={(e) => setNewType({ ...newType, label: e.target.value })} required maxLength={120} /></label>
          <label className="label">{t('Limit (MB)')}<input className="field mt-1 w-24" type="number" min={1} max={25} value={newType.maxMb} onChange={(e) => setNewType({ ...newType, maxMb: e.target.value })} /></label>
          <button type="submit" className="btn-secondary">{t('Add a document type')}</button>
        </form>
      </section>
    </div>
  );
}
