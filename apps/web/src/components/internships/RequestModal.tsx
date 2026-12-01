import { useEffect, useState } from 'react';
import { BookOpen, CheckCircle2, FileText, Loader2, Upload, UserRound, X } from 'lucide-react';
import {
  apiCreateStage,
  apiSetStageSupervisors,
  apiStageAction,
  apiStageTeachers,
  apiUpdateStage,
  apiUploadStageAgreement,
  type Stage,
  type StageType,
} from '../../api';
import { Modal } from '../ui/Modal';
import { EntityPicker } from '../EntityPicker';
import { useI18n } from '../../i18n';
import { PERIOD_LABEL, durationText, explainStageError, periodIssue, readAsBase64, yearText } from './labels';

/**
 * A student's request for the internship their study path opens, in three steps:
 *
 *  1. The internship and its agreement (« convention de stage »): company, subject, dates and the
 *     agreement file. « Next » creates the request as a draft (or updates the draft being resumed)
 *     and uploads the file for real, with a loading state. A student who stops here finds the
 *     draft on their path and continues later.
 *  2. The supervisors: the company supervisor always; the academic supervisor only when the type
 *     requires one (`requiresAcademic`, the PFE). « Send my request » submits it to the office.
 *  3. Done, with the way to the internship journal (it opens once the office validates).
 *
 * Every rule (year, cycle, duration, what is missing) is checked by the server; this form only
 * says it early.
 */
export function RequestModal({
  type,
  existing,
  staffForStudentId,
  onClose,
  onChanged,
  onOpenJournal,
}: {
  type: StageType;
  /**
   * Staff filing or editing an internship for a student: the last step SAVES (no submit — the
   * office validates from the internship's page) and the academic supervisor is assigned directly.
   */
  staffForStudentId?: string;
  /** A draft or a returned request being resumed. */
  existing?: Stage | null;
  onClose: () => void;
  /** The request changed (draft created, submitted): the page behind refreshes. */
  onChanged: () => void;
  onOpenJournal: (stage: Stage) => void;
}) {
  const { t } = useI18n();
  const staff = !!staffForStudentId;
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [stage, setStage] = useState<Stage | null>(existing ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | 'upload' | 'submit'>(null);

  const [form, setForm] = useState({
    company: existing?.company ?? '',
    companyCity: existing?.companyCity ?? '',
    subject: existing?.subject ?? '',
    startDate: existing?.startDate ?? '',
    endDate: existing?.endDate ?? '',
  });
  const [agreement, setAgreement] = useState<File | null>(null);
  const cs = existing?.companySupervisor;
  const [sup, setSup] = useState({ name: cs?.name ?? '', email: cs?.email ?? '', phone: cs?.phone ?? '', jobTitle: cs?.jobTitle ?? '' });
  const [academicId, setAcademicId] = useState(existing?.academicTeacherId ?? '');
  const [teachers, setTeachers] = useState<Array<{ id: string; name: string }> | null>(null);

  useEffect(() => {
    if (!type.requiresAcademic) return;
    apiStageTeachers().then(setTeachers).catch(() => setTeachers([]));
  }, [type.requiresAcademic]);

  const issue = periodIssue(t, form.startDate, form.endDate, type);
  const input = 'mt-1 w-full rounded-lg border border-surface-300 bg-white px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-900';

  /** Step 1 → 2: create (or update) the draft, then upload the agreement. */
  async function next() {
    setError(null);
    if (!form.company.trim() || !form.subject.trim() || !form.startDate || !form.endDate) return setError(t('stage::Fill in the company, the subject and the dates.'));
    if (issue) return setError(issue);
    if (!agreement && !stage?.agreement) return setError(t('stage::Add your internship agreement.'));
    setBusy('upload');
    try {
      const facts = { company: form.company.trim(), companyCity: form.companyCity.trim() || null, subject: form.subject.trim(), startDate: form.startDate, endDate: form.endDate };
      let current = stage ? await apiUpdateStage(stage.id, facts) : await apiCreateStage({ typeId: type.id, ...facts, ...(staff ? { studentId: staffForStudentId } : {}) });
      setStage(current);
      onChanged();
      if (agreement) current = await apiUploadStageAgreement(current.id, agreement.name, await readAsBase64(agreement));
      setStage(current);
      setAgreement(null);
      setStep(2);
    } catch (e) {
      setError(explainStageError((e as Error).message));
    } finally {
      setBusy(null);
    }
  }

  /** Step 2 → 3: the supervisors, then submit to the office. */
  async function send() {
    if (!stage) return;
    setError(null);
    if (!sup.name.trim() || !sup.email.trim()) return setError(t('stage::Give your company supervisor’s name and e-mail.'));
    setBusy('submit');
    try {
      const saved = await apiSetStageSupervisors(stage.id, {
        companySupervisor: { name: sup.name.trim(), email: sup.email.trim(), ...(sup.phone.trim() ? { phone: sup.phone.trim() } : {}), ...(sup.jobTitle.trim() ? { jobTitle: sup.jobTitle.trim() } : {}) },
        ...(type.requiresAcademic ? { academicTeacherId: academicId || null } : {}),
      });
      setStage(staff ? saved : await apiStageAction(stage.id, 'submit'));
      onChanged();
      setStep(3);
    } catch (e) {
      setError(explainStageError((e as Error).message));
    } finally {
      setBusy(null);
    }
  }

  const steps = [t('stage::Agreement'), t('stage::Supervisors'), t('stage::Done')];
  const duration = durationText(t, type);

  const footer = step === 3 ? (
    <>
      <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Close')}</button>
      <button type="button" onClick={() => stage && onOpenJournal(stage)} className="btn-primary inline-flex items-center gap-2">
        <BookOpen size={16} aria-hidden /> {staff ? t('stage::Open the internship') : t('stage::Open my internship journal')}
      </button>
    </>
  ) : (
    <>
      <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">
        {step === 2 ? t('stage::Finish later') : t('Cancel')}
      </button>
      {step === 2 && (
        <button type="button" onClick={() => setStep(1)} disabled={!!busy} className="rounded-lg border border-surface-300 px-4 py-2 text-sm font-medium dark:border-surface-700">{t('stage::Back')}</button>
      )}
      <button type="button" onClick={() => void (step === 1 ? next() : send())} disabled={!!busy} className="btn-primary inline-flex items-center gap-2">
        {busy && <Loader2 size={16} className="animate-spin" aria-hidden />}
        {step === 1 ? (busy === 'upload' ? t('stage::Uploading…') : t('stage::Next')) : staff ? t('Save') : t('stage::Send my request')}
      </button>
    </>
  );

  return (
    <Modal onClose={onClose} size="lg" title={type.label}
      description={[type.studyYear ? yearText(t, type.studyYear) : null, type.cycle, duration, type.period ? t(PERIOD_LABEL[type.period]) : null].filter(Boolean).join(' · ')}
      footer={footer}>
      <ol className="mb-5 flex items-center gap-2 text-xs font-semibold" aria-label={t('stage::Steps')}>
        {steps.map((label, i) => {
          const n = (i + 1) as 1 | 2 | 3;
          const state = n < step ? 'done' : n === step ? 'current' : 'todo';
          return (
            <li key={label} className="flex flex-1 items-center gap-2" aria-current={state === 'current' ? 'step' : undefined}>
              <span className={'flex h-6 w-6 shrink-0 items-center justify-center rounded-full ' + (state === 'done' ? 'bg-emerald-600 text-white' : state === 'current' ? 'bg-brand-600 text-white' : 'bg-surface-200 text-surface-600 dark:bg-surface-800 dark:text-surface-300')}>
                {state === 'done' ? <CheckCircle2 size={14} aria-hidden /> : n}
              </span>
              <span className={state === 'todo' ? 'text-surface-500' : ''}>{label}</span>
              {i < 2 && <span className="h-px flex-1 bg-surface-200 dark:bg-surface-700" aria-hidden />}
            </li>
          );
        })}
      </ol>

      {error && <p role="alert" className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
      {existing?.status === 'returned' && existing.staffNote && step < 3 && (
        <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
          {t('stage::The office sent your request back: {reason}', { reason: existing.staffNote })}
        </p>
      )}

      {step === 1 && (
        <div className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-medium">{t('stage::Company')}<input value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} required className={input} /></label>
            <label className="text-sm font-medium">{t('stage::City')}<input value={form.companyCity} onChange={(e) => setForm({ ...form, companyCity: e.target.value })} className={input} /></label>
            <label className="text-sm font-medium sm:col-span-2">{t('stage::Subject')}<input value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} required className={input} /></label>
            <label className="text-sm font-medium">{t('stage::Start date')}<input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} required className={input} /></label>
            <label className="text-sm font-medium">{t('stage::End date')}<input type="date" value={form.endDate} min={form.startDate || undefined} onChange={(e) => setForm({ ...form, endDate: e.target.value })} required className={input} /></label>
          </div>
          {issue && <p className="text-sm text-amber-700 dark:text-amber-300">{issue}</p>}

          <div className="rounded-xl border border-dashed border-surface-300 p-4 dark:border-surface-700">
            <p className="flex items-center gap-2 text-sm font-semibold"><FileText size={16} aria-hidden /> {t('stage::Internship agreement')}</p>
            <p className="mt-0.5 text-xs text-surface-500">{t('stage::The agreement signed by the company (PDF, Word or a photo). The office checks it.')}</p>
            {agreement ? (
              <p className="mt-3 flex items-center gap-2 text-sm">
                <span className="truncate font-medium">{agreement.name}</span>
                <button type="button" onClick={() => setAgreement(null)} aria-label={t('stage::Remove the file')} className="rounded p-1 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800"><X size={14} /></button>
              </p>
            ) : stage?.agreement ? (
              <p className="mt-3 flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-300"><CheckCircle2 size={15} aria-hidden /> {t('stage::Already uploaded: {name}', { name: stage.agreement.filename })}</p>
            ) : null}
            <label className="mt-3 inline-flex cursor-pointer items-center gap-2 rounded-lg border border-surface-300 px-3 py-1.5 text-sm font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">
              <Upload size={15} aria-hidden /> {stage?.agreement || agreement ? t('stage::Replace the file') : t('stage::Choose a file')}
              <input type="file" accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,application/pdf,image/*" className="sr-only"
                onChange={(e) => { setAgreement(e.target.files?.[0] ?? null); e.target.value = ''; }} />
            </label>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="flex flex-col gap-4">
          <fieldset className="rounded-xl border border-surface-200 p-4 dark:border-surface-800">
            <legend className="flex items-center gap-1.5 px-1 text-xs font-semibold uppercase tracking-wide text-surface-500"><UserRound size={13} aria-hidden /> {t('stage::Company supervisor')}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium">{t('stage::Full name')}<input value={sup.name} autoComplete="off" onChange={(e) => setSup({ ...sup, name: e.target.value })} required className={input} /></label>
              <label className="text-sm font-medium">{t('stage::Position')}<input value={sup.jobTitle} onChange={(e) => setSup({ ...sup, jobTitle: e.target.value })} className={input} /></label>
              <label className="text-sm font-medium">{t('Email')}<input type="email" value={sup.email} onChange={(e) => setSup({ ...sup, email: e.target.value })} required className={input} /></label>
              <label className="text-sm font-medium">{t('Phone')}<input type="tel" inputMode="tel" placeholder="+216 …" value={sup.phone} onChange={(e) => setSup({ ...sup, phone: e.target.value })} className={input} /></label>
            </div>
            <p className="mt-2 text-xs text-surface-500">{t('stage::Once your internship is validated, the office sends them a link to confirm it and evaluate you. They need no account.')}</p>
          </fieldset>

          {/* Only an internship that requires one (the PFE) asks for the academic supervisor. */}
          {type.requiresAcademic && (
            <fieldset className="rounded-xl border border-surface-200 p-4 dark:border-surface-800">
              <legend className="flex items-center gap-1.5 px-1 text-xs font-semibold uppercase tracking-wide text-surface-500"><UserRound size={13} aria-hidden /> {t('stage::Academic supervisor')}</legend>
              {teachers === null ? <Loader2 className="animate-spin" size={16} aria-label={t('Loading…')} /> : (
                <EntityPicker options={teachers.map((x) => ({ id: x.id, label: x.name }))} value={academicId} onChange={setAcademicId}
                  label={t('stage::Teacher')} emptyText={t('stage::No teacher found')} allowClear />
              )}
              {!staff && <p className="mt-1.5 text-xs text-surface-500">{t('stage::Your proposal: the office confirms it, or assigns another teacher, when it validates your internship.')}</p>}
            </fieldset>
          )}
        </div>
      )}

      {step === 3 && (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <CheckCircle2 size={48} className="text-emerald-600" aria-hidden />
          <p className="text-lg font-bold">{staff ? t('stage::The internship is saved') : t('stage::Your request is sent')}</p>
          <p className="max-w-md text-sm text-surface-600 dark:text-surface-300">{staff
            ? t('stage::Validate it from its page when everything is in order.')
            : t('stage::The internship office checks your request and your agreement. Your journal opens as soon as it is validated.')}</p>
        </div>
      )}
    </Modal>
  );
}
