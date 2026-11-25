import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
  apiDeclareInternship,
  apiListInternshipTypes,
  apiTransitionInternship,
  apiUpdateInternship,
  Internship,
  InternshipType,
} from '../../api';
import { Modal } from '../ui/Modal';
import { useI18n } from '../../i18n';
import { explainInternshipError } from './labels';
import { checkPeriod } from './period';

/**
 * A student's own internship request.
 *
 *  - no `internship`            → declare a new one (draft, or submitted straight away);
 *  - draft / rejected           → edit everything, optionally submit;
 *  - any later, still-open stage → only the company supervisor's details (the rest is
 *                                  locked: it was approved as it stands).
 *
 * The server enforces all of this; the form only avoids offering what would be refused.
 */
/** The company supervisor's name in two parts: stored ones first, else the single legacy name split (QA T3). */
function splitSupervisorName(i: Internship | null | undefined): { supFirstName: string; supLastName: string } {
  if (i?.companySupervisorFirstName || i?.companySupervisorLastName) {
    return { supFirstName: i.companySupervisorFirstName ?? '', supLastName: i.companySupervisorLastName ?? '' };
  }
  const words = (i?.professionalSupervisorName ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return { supFirstName: '', supLastName: words[0] ?? '' };
  return { supFirstName: words[0], supLastName: words.slice(1).join(' ') };
}

export function StudentRequestModal({
  internship,
  onClose,
  onSaved,
}: {
  internship?: Internship | null;
  onClose: () => void;
  onSaved: (created?: Internship) => void;
}) {
  const { t } = useI18n();
  const editing = !!internship;
  const coreEditable = !internship || internship.status === 'draft' || internship.status === 'returned' || internship.status === 'rejected';
  const [types, setTypes] = useState<InternshipType[]>([]);
  const [form, setForm] = useState({
    typeId: internship?.typeId ?? '',
    company: internship?.company ?? '',
    subject: internship?.subject ?? '',
    description: internship?.description ?? '',
    skills: internship?.skills ?? [],
    startDate: internship?.startDate ?? '',
    endDate: internship?.endDate ?? '',
    // QA T3: first and last name apart, so the PFE form never asks again nor swaps them. An older file
    // holding one « Nom » is split on its first space (the same rule as the server).
    ...splitSupervisorName(internship),
    supEmail: internship?.professionalSupervisorEmail ?? '',
    supPhone: internship?.professionalSupervisorPhone ?? '',
  });
  const [saving, setSaving] = useState<null | 'save' | 'submit'>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiListInternshipTypes(true).then(setTypes).catch(() => undefined);
  }, []);

  const type = types.find((ty) => ty.id === form.typeId) ?? null;
  const weeks = form.startDate && form.endDate && form.endDate >= form.startDate
    ? (Math.round((Date.parse(form.endDate) - Date.parse(form.startDate)) / 86400000) + 1) / 7
    : null;
  const periodIssue = type?.periodMonths ? checkPeriod(form.startDate, form.endDate, type.periodMonths) : null;
  const input = 'mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm disabled:bg-surface-50 disabled:text-surface-500 dark:border-surface-700 dark:bg-surface-800 dark:disabled:bg-surface-900';

  function periodMessage(): string {
    const b = type!.periodMonths!;
    return periodIssue === 'too_short'
      ? t('The internship period must last at least {min} months.', { min: b.min })
      : t('The internship period must last at most {max} months.', { max: b.max });
  }

  async function save(submit: boolean) {
    setError(null);
    if (coreEditable) {
      if (types.length > 0 && !form.typeId) return setError(t('Choose an internship type.'));
      if (!form.company.trim() || !form.subject.trim() || !form.startDate || !form.endDate) return setError(t('Fill in the company, the subject and the dates.'));
      if (form.endDate < form.startDate) return setError(t('The end date must be on or after the start date.'));
      // Already said under the dates: not repeated at the top (QA T7).
      if (periodIssue) return;
    }
    // « Save and submit » skips the browser's own checks: the same rules as the server (QA C3).
    const email = form.supEmail.trim();
    const phone = form.supPhone.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return setError(t('The company supervisor’s e-mail address is not valid.'));
    if (phone && (!/^\+?[0-9 ().-]+$/.test(phone) || phone.replace(/\D/g, '').length < 6)) return setError(t('The company supervisor’s phone number is not valid.'));
    setSaving(submit ? 'submit' : 'save');
    try {
      const sup = {
        professionalSupervisorFirstName: form.supFirstName.trim() || undefined,
        professionalSupervisorLastName: form.supLastName.trim() || undefined,
        professionalSupervisorEmail: form.supEmail.trim() || undefined,
        professionalSupervisorPhone: form.supPhone.trim() || undefined,
      };
      if (!internship) {
        const created = await apiDeclareInternship({
          typeId: form.typeId || undefined,
          company: form.company.trim(),
          subject: form.subject.trim(),
          description: form.description.trim() || undefined,
          skills: form.skills,
          startDate: form.startDate,
          endDate: form.endDate,
          ...sup,
          submit,
        });
        onSaved(created);
        return;
      }
      await apiUpdateInternship(internship.id, {
        ...(coreEditable ? {
          typeId: form.typeId || null,
          company: form.company.trim(),
          subject: form.subject.trim(),
          description: form.description.trim() || undefined,
          skills: form.skills,
          startDate: form.startDate,
          endDate: form.endDate,
        } : {}),
        // Blank means "clear it": the API takes null for that.
        professionalSupervisorFirstName: form.supFirstName.trim() || null,
        professionalSupervisorLastName: form.supLastName.trim() || null,
        professionalSupervisorEmail: form.supEmail.trim() || null,
        professionalSupervisorPhone: form.supPhone.trim() || null,
      });
      if (submit && (internship.status === 'draft' || internship.status === 'returned')) await apiTransitionInternship(internship.id, { status: 'submitted' });
      onSaved();
    } catch (e) {
      setError(explainInternshipError(t, (e as Error).message));
    } finally {
      setSaving(null);
    }
  }

  const isDraft = !internship || internship.status === 'draft' || internship.status === 'returned';

  return (
    <Modal
      onClose={onClose}
      size="lg"
      title={editing ? (coreEditable ? t('My internship request') : t('Company supervisor details')) : t('Declare an internship')}
      description={!editing ? t('Tell us where you will do your internship. The office checks it and tells you what documents are needed.') : undefined}
      onSubmit={(e) => { e.preventDefault(); void save(false); }}
      footer={(
        <>
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="submit" disabled={saving !== null} className="inline-flex items-center gap-2 rounded-lg border border-surface-300 px-4 py-2 text-sm font-semibold hover:bg-surface-50 disabled:opacity-50 dark:border-surface-700 dark:hover:bg-surface-800">
            {saving === 'save' && <Loader2 size={14} className="animate-spin" />}{isDraft && coreEditable ? t('Save as draft') : t('Save')}
          </button>
          {isDraft && coreEditable && (
            <button type="button" disabled={saving !== null} onClick={() => void save(true)} className="btn-primary inline-flex items-center gap-2">
              {saving === 'submit' && <Loader2 size={14} className="animate-spin" />}{t('Save and submit')}
            </button>
          )}
        </>
      )}
    >
      <div className="space-y-4">
        {/* At the top, where it is seen: at the bottom of a long form it went unnoticed (QA T7). */}
        {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm font-medium text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
        {!coreEditable && <p className="rounded-lg bg-surface-50 p-3 text-sm text-surface-600 dark:bg-surface-800 dark:text-surface-300">{t('This request was approved as it stands. You can still complete your company supervisor’s details.')}</p>}

        {coreEditable && (
          <>
            <fieldset>
              <legend className="text-sm font-medium">{t('Internship type')}</legend>
              {types.length === 0 ? (
                <p className="mt-1 text-sm text-surface-500">{t('No type (no requirements)')}</p>
              ) : (
                <div className="mt-1 space-y-2">
                  {types.map((ty) => (
                    <label key={ty.id} className={'flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 text-sm ' + (form.typeId === ty.id ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/20' : 'border-surface-200 dark:border-surface-700')}>
                      <input type="radio" name="internship-type" value={ty.id} checked={form.typeId === ty.id} onChange={() => setForm({ ...form, typeId: ty.id })} required className="mt-0.5" />
                      <span>
                        <span className="font-medium">{ty.label}</span>
                        {ty.description && <span className="block text-xs font-normal text-surface-500">{ty.description}</span>}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </fieldset>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium">{t('Company')}<input value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} required className={input} /></label>
              <label className="text-sm font-medium">{t('Subject')}<input value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} required className={input} /></label>
            </div>
            <label className="block text-sm font-medium">{t('Description')}<textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} className={input} /></label>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium">{t('Start date')}<input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} required className={input} /></label>
              <label className="text-sm font-medium">{t('End date')}<input type="date" value={form.endDate} min={form.startDate || undefined} onChange={(e) => setForm({ ...form, endDate: e.target.value })} required className={input} /></label>
            </div>
            {periodIssue && <p role="alert" className="text-sm font-medium text-red-600 dark:text-red-400">{periodMessage()}</p>}
            {type?.minWeeks && weeks !== null && (
              <p className={'text-xs ' + (weeks >= type.minWeeks ? 'text-emerald-600' : 'text-amber-700 dark:text-amber-300')}>
                {weeks >= type.minWeeks
                  ? t('Planned length: {planned} weeks — meets the {required} weeks asked for this type.', { planned: Math.round(weeks * 10) / 10, required: type.minWeeks })
                  : t('Planned length: {planned} weeks — this type asks for at least {required}.', { planned: Math.round(weeks * 10) / 10, required: type.minWeeks })}
              </p>
            )}
          </>
        )}

        <fieldset className="rounded-lg border border-surface-200 p-3 dark:border-surface-700">
          <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-surface-400">{t('Company supervisor')}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium">{t('First name')}<input value={form.supFirstName} autoComplete="off" onChange={(e) => setForm({ ...form, supFirstName: e.target.value })} className={input} /></label>
            <label className="text-sm font-medium">{t('Last name')}<input value={form.supLastName} autoComplete="off" onChange={(e) => setForm({ ...form, supLastName: e.target.value })} className={input} /></label>
            <label className="text-sm font-medium">{t('Email')}<input type="email" value={form.supEmail} onChange={(e) => setForm({ ...form, supEmail: e.target.value })} className={input} /></label>
            <label className="text-sm font-medium">{t('Phone')}<input type="tel" inputMode="tel" placeholder="+216 …" pattern="\+?[0-9 ().\-]{6,40}" value={form.supPhone} onChange={(e) => setForm({ ...form, supPhone: e.target.value })} className={input} /></label>
          </div>
        </fieldset>

      </div>
    </Modal>
  );
}
