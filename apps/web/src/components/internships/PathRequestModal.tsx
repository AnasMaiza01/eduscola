import { useState } from 'react';
import { BookOpen, CheckCircle2, FileText, Loader2, Upload, UserRound, X } from 'lucide-react';
import {
  apiDeclareInternship,
  apiPfeOverview,
  apiRequestSupervision,
  apiTransitionInternship,
  apiUpdateInternship,
  apiUploadInternshipDocument,
  type Internship,
  type InternshipType,
} from '../../api';
import { Modal } from '../ui/Modal';
import { EntityPicker } from '../EntityPicker';
import { useI18n } from '../../i18n';
import { explainInternshipError } from './labels';
import { readAsBase64 } from './Modals';
import { checkPeriod } from './period';
import { useTeachers } from './PfePanel';
import { PERIOD_LABEL, yearText } from './StudyPath';

/**
 * A student's request for the internship their study path opens now, in three steps:
 *
 *  1. The internship and its agreement (« convention de stage »): company, subject, dates and the
 *     agreement file. Continuing CREATES the request as a draft and uploads the file for real —
 *     a request needs a file before anything can be attached to it. A student who stops here
 *     finds the draft in their list.
 *  2. The supervisors: the company supervisor always; the academic supervisor only when the type
 *     asks for one (`requiresAcademicSupervisor`, the PFE in the Tunisian preset). The academic
 *     supervisor is a PROPOSAL the school validates, sent only if the school lets students propose.
 *     Continuing submits the request to the internship office.
 *  3. Done, with the way to the internship journal.
 *
 * Every rule (period, year, documents) is checked by the server; this form only says it early.
 */
export function PathRequestModal({
  type,
  onClose,
  onDone,
  onOpenJournal,
}: {
  type: InternshipType;
  onClose: () => void;
  /** Called whenever the request changed (draft created, submitted), so the list behind can refresh. */
  onDone: () => void;
  onOpenJournal: (internshipId: string) => void;
}) {
  const { t } = useI18n();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [file, setFile] = useState<Internship | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | 'upload' | 'submit'>(null);
  const [note, setNote] = useState<string | null>(null);

  // step 1
  const [form, setForm] = useState({ company: '', subject: '', startDate: '', endDate: '' });
  const [agreement, setAgreement] = useState<File | null>(null);
  // step 2
  const [sup, setSup] = useState({ firstName: '', lastName: '', email: '', phone: '' });
  const [teacherId, setTeacherId] = useState('');
  /** Whether this school lets a student propose their academic supervisor (read once the request exists). */
  const [mayPropose, setMayPropose] = useState<boolean | null>(null);

  const needsAcademic = type.requiresAcademicSupervisor;
  const periodIssue = type.periodMonths && form.startDate && form.endDate ? checkPeriod(form.startDate, form.endDate, type.periodMonths) : null;
  const input = 'mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800';

  /** Step 1 → 2: create the draft, then upload the agreement to it. */
  async function saveAgreement() {
    setError(null);
    if (!form.company.trim() || !form.subject.trim() || !form.startDate || !form.endDate) return setError(t('Fill in the company, the subject and the dates.'));
    if (form.endDate < form.startDate) return setError(t('The end date must be on or after the start date.'));
    if (periodIssue) return;
    if (type.requiresConvention && !agreement) return setError(t('Add your internship agreement.'));
    setBusy('upload');
    try {
      // A retry after a failed upload reuses the draft already created.
      const created = file ?? await apiDeclareInternship({
        typeId: type.id, company: form.company.trim(), subject: form.subject.trim(), startDate: form.startDate, endDate: form.endDate,
      });
      setFile(created);
      onDone();
      if (agreement) await apiUploadInternshipDocument(created.id, 'convention', agreement.name, await readAsBase64(agreement));
      if (needsAcademic) {
        const pfe = await apiPfeOverview(created.id).catch(() => null);
        setMayPropose(!!pfe && pfe.phases.matching && pfe.matching.studentToTeacher);
      }
      setStep(2);
    } catch (e) {
      setError(explainInternshipError(t, (e as Error).message));
    } finally {
      setBusy(null);
    }
  }

  /** Step 2 → 3: the supervisors, then submit to the office, then the academic supervisor proposal. */
  async function submit() {
    if (!file) return;
    setError(null);
    const email = sup.email.trim();
    const phone = sup.phone.trim();
    if (type.requiresCompanySupervisor && (!sup.firstName.trim() || !sup.lastName.trim() || !email)) return setError(t('Give your company supervisor’s name and e-mail.'));
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return setError(t('The company supervisor’s e-mail address is not valid.'));
    if (phone && (!/^\+?[0-9 ().-]+$/.test(phone) || phone.replace(/\D/g, '').length < 6)) return setError(t('The company supervisor’s phone number is not valid.'));
    setBusy('submit');
    try {
      await apiUpdateInternship(file.id, {
        professionalSupervisorFirstName: sup.firstName.trim() || null,
        professionalSupervisorLastName: sup.lastName.trim() || null,
        professionalSupervisorEmail: email || null,
        professionalSupervisorPhone: phone || null,
      });
      await apiTransitionInternship(file.id, { status: 'submitted' });
      onDone();
      if (needsAcademic && mayPropose && teacherId) {
        // The request is sent; a refused proposal must not look like a failed request.
        await apiRequestSupervision(file.id, teacherId)
          .catch((e) => setNote(t('Your request is sent, but the supervisor proposal was not: {reason}', { reason: explainInternshipError(t, (e as Error).message) })));
      }
      setStep(3);
    } catch (e) {
      setError(explainInternshipError(t, (e as Error).message));
    } finally {
      setBusy(null);
    }
  }

  const steps = [t('Agreement'), t('Supervisors'), t('Done')];

  return (
    <Modal
      onClose={onClose}
      size="lg"
      title={type.label}
      description={[type.studyYear ? yearText(t, type.studyYear) : null, type.cycle, type.period ? t(PERIOD_LABEL[type.period]) : null].filter(Boolean).join(' · ') || undefined}
      onSubmit={(e) => { e.preventDefault(); if (step === 1) void saveAgreement(); else if (step === 2) void submit(); }}
      footer={step === 3 ? (
        <>
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Close')}</button>
          <button type="button" onClick={() => file && onOpenJournal(file.id)} className="btn-primary inline-flex items-center gap-2"><BookOpen size={16} aria-hidden /> {t('Open my internship journal')}</button>
        </>
      ) : (
        <>
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{step === 2 ? t('Finish later') : t('Cancel')}</button>
          <button type="submit" disabled={busy !== null} className="btn-primary inline-flex items-center gap-2">
            {busy && <Loader2 size={14} className="animate-spin" aria-hidden />}
            {step === 1 ? (busy === 'upload' ? t('Uploading…') : t('Next')) : t('Send my request')}
          </button>
        </>
      )}
    >
      {/* stepper */}
      <ol className="mb-5 flex items-center gap-2 text-xs font-semibold">
        {steps.map((label, i) => {
          const n = (i + 1) as 1 | 2 | 3;
          const state = n < step ? 'done' : n === step ? 'current' : 'todo';
          return (
            <li key={label} className="flex flex-1 items-center gap-2" aria-current={state === 'current' ? 'step' : undefined}>
              <span className={'grid h-7 w-7 shrink-0 place-items-center rounded-full ' + (state === 'done' ? 'bg-emerald-600 text-white' : state === 'current' ? 'bg-brand-600 text-white' : 'bg-surface-200 text-surface-500 dark:bg-surface-700')}>
                {state === 'done' ? <CheckCircle2 size={15} aria-hidden /> : n}
              </span>
              <span className={state === 'todo' ? 'text-surface-400' : ''}>{label}</span>
              {n < 3 && <span className="h-px flex-1 bg-surface-200 dark:bg-surface-700" aria-hidden />}
            </li>
          );
        })}
      </ol>

      {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm font-medium text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      {step === 1 && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium">{t('Company')}<input value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} required disabled={!!file} className={input} /></label>
            <label className="text-sm font-medium">{t('Subject')}<input value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} required disabled={!!file} className={input} /></label>
            <label className="text-sm font-medium">{t('Start date')}<input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} required disabled={!!file} className={input} /></label>
            <label className="text-sm font-medium">{t('End date')}<input type="date" value={form.endDate} min={form.startDate || undefined} onChange={(e) => setForm({ ...form, endDate: e.target.value })} required disabled={!!file} className={input} /></label>
          </div>
          {periodIssue && type.periodMonths && (
            <p role="alert" className="text-sm font-medium text-red-600 dark:text-red-400">
              {periodIssue === 'too_short'
                ? t('The internship period must last at least {min} months.', { min: type.periodMonths.min })
                : t('The internship period must last at most {max} months.', { max: type.periodMonths.max })}
            </p>
          )}

          <div className="rounded-xl border-2 border-dashed border-surface-300 p-4 dark:border-surface-700">
            <p className="flex items-center gap-2 text-sm font-semibold"><FileText size={16} aria-hidden /> {t('Internship agreement')}{type.requiresConvention ? '' : ` (${t('optional')})`}</p>
            <p className="mt-0.5 text-xs text-surface-500">{t('The agreement signed by the company (PDF, Word or a photo). The office checks it.')}</p>
            {agreement ? (
              <p className="mt-3 flex items-center gap-2 text-sm">
                <CheckCircle2 size={16} className="text-emerald-600" aria-hidden />
                <span className="min-w-0 truncate font-medium">{agreement.name}</span>
                {busy !== 'upload' && (
                  <button type="button" onClick={() => setAgreement(null)} aria-label={t('Remove the file')} className="rounded p-1 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800"><X size={14} /></button>
                )}
              </p>
            ) : (
              <label className="mt-3 inline-flex cursor-pointer items-center gap-2 rounded-lg border border-surface-300 px-3 py-2 text-sm font-semibold hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">
                <Upload size={15} aria-hidden /> {t('Choose a file')}
                <input type="file" accept=".pdf,.docx,.png,.jpg,.jpeg" className="sr-only" onChange={(e) => setAgreement(e.target.files?.[0] ?? null)} />
              </label>
            )}
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <fieldset className="rounded-lg border border-surface-200 p-3 dark:border-surface-700">
            <legend className="flex items-center gap-1.5 px-1 text-xs font-semibold uppercase tracking-wide text-surface-500"><UserRound size={13} aria-hidden /> {t('Company supervisor')}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium">{t('First name')}<input value={sup.firstName} autoComplete="off" onChange={(e) => setSup({ ...sup, firstName: e.target.value })} required={type.requiresCompanySupervisor} className={input} /></label>
              <label className="text-sm font-medium">{t('Last name')}<input value={sup.lastName} autoComplete="off" onChange={(e) => setSup({ ...sup, lastName: e.target.value })} required={type.requiresCompanySupervisor} className={input} /></label>
              <label className="text-sm font-medium">{t('Email')}<input type="email" value={sup.email} onChange={(e) => setSup({ ...sup, email: e.target.value })} required={type.requiresCompanySupervisor} className={input} /></label>
              <label className="text-sm font-medium">{t('Phone')}<input type="tel" inputMode="tel" placeholder="+216 …" value={sup.phone} onChange={(e) => setSup({ ...sup, phone: e.target.value })} className={input} /></label>
            </div>
          </fieldset>

          {needsAcademic && (
            <fieldset className="rounded-lg border border-surface-200 p-3 dark:border-surface-700">
              <legend className="flex items-center gap-1.5 px-1 text-xs font-semibold uppercase tracking-wide text-surface-500"><UserRound size={13} aria-hidden /> {t('Academic supervisor')}</legend>
              {mayPropose ? <AcademicPicker value={teacherId} onChange={setTeacherId} /> : (
                <p className="text-sm text-surface-600 dark:text-surface-300">{t('The school assigns your academic supervisor.')}</p>
              )}
            </fieldset>
          )}
        </div>
      )}

      {step === 3 && (
        <div className="flex flex-col items-center gap-3 py-4 text-center">
          <span className="grid h-14 w-14 place-items-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"><CheckCircle2 size={30} aria-hidden /></span>
          <p className="text-lg font-bold">{t('Your request is sent')}</p>
          <p className="max-w-md text-sm text-surface-600 dark:text-surface-300">{t('The internship office checks your request and your agreement. You will be notified of its decision.')}</p>
          {note && <p className="max-w-md rounded-lg bg-amber-50 p-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">{note}</p>}
        </div>
      )}
    </Modal>
  );
}

/** The teachers who still have room, as in the supervision screen; optional (the school can assign one later). */
function AcademicPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { t } = useI18n();
  const teachers = useTeachers();
  if (teachers === null) return <Loader2 className="animate-spin" size={16} aria-label={t('Loading…')} />;
  const options = teachers.filter((x) => x.remaining > 0).map((x) => ({ id: x.teacherId, label: x.teacherName ?? x.teacherId, hint: t('{n} places left', { n: x.remaining }) }));
  return (
    <>
      <EntityPicker options={options} value={value} onChange={onChange} label={t('Teacher')} emptyText={t('No teacher has room left')} />
      <p className="mt-1.5 text-xs text-surface-500">{t('The proposal stays pending until the administration validates it.')}</p>
    </>
  );
}
