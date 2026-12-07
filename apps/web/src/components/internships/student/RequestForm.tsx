import { useEffect, useState } from 'react';
import { AlertTriangle, Building2, CheckCircle2, Circle, ClipboardList, FileText, Info, Loader2, Send, Save, ShieldCheck, Timer, UserRound, Users, X } from 'lucide-react';
import {
  apiCreateStage,
  apiOpenStageAgreement,
  apiSetStageSupervisors,
  apiStageAction,
  apiStageTeachers,
  apiUpdateStage,
  apiUploadStageAgreement,
  type Stage,
  type StageType,
} from '../../../api';
import { useI18n } from '../../../i18n';
import { useToast } from '../../../toast';
import { EntityPicker } from '../../EntityPicker';
import { durationText, explainStageError, periodIssue, readAsBase64 } from '../labels';
import { Avatar, Card, FileDrop, sizeText, weeksOf } from './parts';

/**
 * Step 1 — the request, on one page: the signed agreement, the company and the subject, the
 * dates (with the duration the type requires, checked as you type), the company supervisor and,
 * for a type that needs one (the PFE), the proposed academic supervisor.
 *
 * « Save as draft » keeps it for later; « Send my request » saves then submits it to the office.
 * Every rule is checked again by the server; this page only says it early.
 */
export function RequestForm({ type, stage, onSaved, onSubmitted, onCancel }: {
  type: StageType;
  stage: Stage | null;
  onSaved: (s: Stage) => void;
  onSubmitted: (s: Stage) => void;
  onCancel: () => void;
}) {
  const { t, formatDateTime } = useI18n();
  const toast = useToast();
  const [form, setForm] = useState({
    company: stage?.company ?? '',
    companyCity: stage?.companyCity ?? '',
    subject: stage?.subject ?? '',
    startDate: stage?.startDate ?? '',
    endDate: stage?.endDate ?? '',
  });
  const cs = stage?.companySupervisor;
  const [sup, setSup] = useState({ name: cs?.name ?? '', jobTitle: cs?.jobTitle ?? '', email: cs?.email ?? '', phone: cs?.phone ?? '' });
  const [academicId, setAcademicId] = useState(stage?.academicTeacherId ?? '');
  const [teachers, setTeachers] = useState<Array<{ id: string; name: string }> | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [current, setCurrent] = useState<Stage | null>(stage);
  const [busy, setBusy] = useState<null | 'draft' | 'submit' | 'upload'>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!type.requiresAcademic) return;
    apiStageTeachers().then(setTeachers).catch(() => setTeachers([]));
  }, [type.requiresAcademic]);

  const issue = periodIssue(t, form.startDate, form.endDate, type);
  const weeks = form.startDate && form.endDate && form.endDate >= form.startDate ? weeksOf(form.startDate, form.endDate) : null;
  const duration = durationText(t, type);
  const hasAgreement = !!file || !!current?.agreement;
  const supComplete = !!sup.name.trim() && !!sup.email.trim();
  const teacher = teachers?.find((x) => x.id === academicId) ?? null;
  const input = 'mt-1 w-full rounded-lg border border-surface-300 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 dark:border-surface-700 dark:bg-surface-900';
  const label = 'text-sm font-medium text-surface-700 dark:text-surface-200';

  /** Upload right away when the request exists; otherwise the file waits for the first save. */
  async function pick(f: File) {
    setError(null);
    if (!current) return setFile(f);
    setBusy('upload');
    try {
      const s = await apiUploadStageAgreement(current.id, f.name, await readAsBase64(f));
      setCurrent(s);
      setFile(null);
      onSaved(s);
      toast(t('stage::Agreement uploaded.'), 'success');
    } catch (e) {
      setError(explainStageError((e as Error).message));
    } finally {
      setBusy(null);
    }
  }

  /** Save everything given so far; returns the saved request. */
  async function save(): Promise<Stage | null> {
    if (!form.company.trim() || !form.subject.trim() || !form.startDate || !form.endDate) {
      setError(t('stage::Fill in the company, the subject and the dates.'));
      return null;
    }
    if (form.endDate < form.startDate) {
      setError(t('stage::The end date is before the start date.'));
      return null;
    }
    const facts = { company: form.company.trim(), companyCity: form.companyCity.trim() || null, subject: form.subject.trim(), startDate: form.startDate, endDate: form.endDate };
    let s = current ? await apiUpdateStage(current.id, facts) : await apiCreateStage({ typeId: type.id, ...facts });
    setCurrent(s);
    if (file) {
      s = await apiUploadStageAgreement(s.id, file.name, await readAsBase64(file));
      setFile(null);
      setCurrent(s);
    }
    if (supComplete) {
      s = await apiSetStageSupervisors(s.id, {
        companySupervisor: { name: sup.name.trim(), email: sup.email.trim(), ...(sup.phone.trim() ? { phone: sup.phone.trim() } : {}), ...(sup.jobTitle.trim() ? { jobTitle: sup.jobTitle.trim() } : {}) },
        ...(type.requiresAcademic ? { academicTeacherId: academicId || null } : {}),
      });
      setCurrent(s);
    }
    return s;
  }

  async function run(kind: 'draft' | 'submit') {
    setError(null);
    if (kind === 'submit') {
      if (issue) return setError(issue);
      if (!hasAgreement) return setError(t('stage::Add your internship agreement.'));
      if (!supComplete) return setError(t('stage::Give your company supervisor’s name and e-mail.'));
    }
    setBusy(kind);
    try {
      const s = await save();
      if (!s) return;
      if (kind === 'draft') {
        toast(t('stage::Draft saved.'), 'success');
        onSaved(s);
      } else {
        const sent = await apiStageAction(s.id, 'submit');
        toast(t('stage::Your request is sent'), 'success');
        onSubmitted(sent);
      }
    } catch (e) {
      setError(explainStageError((e as Error).message));
    } finally {
      setBusy(null);
    }
  }

  const checklist: Array<[boolean, string]> = [
    [hasAgreement, t('stage::The agreement signed by the company')],
    [!!form.company.trim() && !!form.subject.trim(), t('stage::The company and the subject')],
    [!!weeks && !issue, duration ? t('stage::Dates that fit the duration ({d})', { d: duration }) : t('stage::The dates of the internship')],
    [supComplete, t('stage::Your company supervisor’s details')],
    ...(type.requiresAcademic ? [[!!academicId, t('stage::An academic supervisor (proposed)')] as [boolean, string]] : []),
  ];
  const doneCount = checklist.filter(([ok]) => ok).length;

  return (
    <div className="flex flex-col gap-6 pb-24">
      {stage?.status === 'returned' && stage.staffNote && (
        <p className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
          <span>{t('stage::The office sent your request back: {reason}', { reason: stage.staffNote })}</span>
        </p>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="flex items-center gap-2 text-base font-semibold"><ClipboardList size={18} className="text-brand-700 dark:text-brand-300" aria-hidden /> {t('stage::What your request needs')}</h2>
          <p className="mt-1 inline-flex items-center gap-1.5 rounded-md bg-brand-50 px-2 py-1 text-xs font-medium text-brand-800 dark:bg-brand-500/10 dark:text-brand-200">
            <ShieldCheck size={13} aria-hidden /> {t('stage::Checked by the internship office')}
          </p>
          <ul className="mt-4 flex flex-col gap-2">
            {checklist.map(([ok, text]) => (
              <li key={text} className={'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm ' + (ok ? 'bg-emerald-50 dark:bg-emerald-500/10' : 'bg-surface-50 dark:bg-surface-800/50')}>
                {ok ? <CheckCircle2 size={17} className="shrink-0 text-emerald-600" aria-hidden /> : <Circle size={17} className="shrink-0 text-surface-400" aria-hidden />}
                <span className={ok ? 'font-medium text-emerald-900 dark:text-emerald-200' : ''}>{text}</span>
              </li>
            ))}
          </ul>
          <p className="mt-4 flex items-start gap-2 rounded-lg bg-brand-50/70 px-3 py-2.5 text-xs text-brand-900 dark:bg-brand-500/10 dark:text-brand-100">
            <Info size={14} className="mt-0.5 shrink-0" aria-hidden />
            {t('stage::Have the agreement signed by the company first, then upload the scanned copy here.')}
          </p>
        </Card>

        <Card className="p-5">
          <div className="flex items-start justify-between gap-3">
            <h2 className="flex items-center gap-2 text-base font-semibold"><FileText size={18} className="text-brand-700 dark:text-brand-300" aria-hidden /> {t('stage::Internship agreement')}</h2>
            <span className="rounded-md bg-brand-50 px-2 py-1 text-xs font-semibold text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">{t('stage::{done}/{total} done', { done: doneCount, total: checklist.length })}</span>
          </div>
          <div className="mt-4">
            <FileDrop accept=".pdf,.docx,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" onFile={(f) => void pick(f)} busy={busy === 'upload'}
              title={t('stage::Drop the signed agreement here or')} hint={t('stage::PDF, Word or a photo (JPG, PNG) — 10 MB max.')} />
          </div>
          {(file || current?.agreement) && (
            <div className="mt-3 flex items-center gap-3 rounded-lg border border-surface-200 px-3 py-2.5 text-sm dark:border-surface-800">
              <CheckCircle2 size={17} className={'shrink-0 ' + (file ? 'text-amber-500' : 'text-emerald-600')} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{t('stage::Internship agreement')}</span>
                {file
                  ? <span className="text-xs text-amber-700 dark:text-amber-300">{t('stage::{name} — uploaded when you save', { name: file.name })}</span>
                  : <span className="text-xs text-surface-500">{current!.agreement!.filename} · {sizeText(current!.agreement!.size)} · {formatDateTime(current!.agreement!.uploadedAt)}</span>}
              </span>
              {file ? (
                <button type="button" onClick={() => setFile(null)} aria-label={t('stage::Remove the file')} className="rounded p-1 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800"><X size={15} /></button>
              ) : (
                <button type="button" onClick={() => void apiOpenStageAgreement(current!.id).catch((e) => toast(explainStageError((e as Error).message), 'error'))}
                  className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-500/10 dark:text-emerald-200">
                  {t('stage::View')}
                </button>
              )}
            </div>
          )}
        </Card>
      </div>

      <Card className="p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"><ClipboardList size={20} aria-hidden /></span>
          <div>
            <h2 className="text-lg font-semibold">{t('stage::Internship registration form')}</h2>
            <p className="text-sm text-surface-500">{type.label}{duration ? ` • ${duration}` : ''}</p>
          </div>
        </div>

        <Section icon={<Building2 size={17} aria-hidden />} title={t('stage::1. Host company')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className={label}>{t('stage::Company name')} *<input value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} className={input} /></label>
            <label className={label}>{t('stage::City / country')}<input value={form.companyCity} onChange={(e) => setForm({ ...form, companyCity: e.target.value })} className={input} /></label>
          </div>
        </Section>

        <Section icon={<FileText size={17} aria-hidden />} title={t('stage::2. Subject and planning')}>
          <label className={label}>{t('stage::Subject of the internship')} *
            <input value={form.subject} maxLength={300} onChange={(e) => setForm({ ...form, subject: e.target.value })} className={input} />
          </label>
          <div className="mt-4 grid gap-4 sm:grid-cols-3 sm:items-end">
            <label className={label}>{t('stage::Start date')} *<input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} className={input} /></label>
            <label className={label}>{t('stage::End date')} *<input type="date" value={form.endDate} min={form.startDate || undefined} onChange={(e) => setForm({ ...form, endDate: e.target.value })} className={input} /></label>
            {weeks != null && (
              <p className={'flex items-start gap-2 rounded-lg px-3 py-2 text-sm font-medium ' + (issue ? 'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200' : 'bg-emerald-100 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-200')}>
                <Timer size={16} className="mt-0.5 shrink-0" aria-hidden />
                <span>{t('stage::Duration: {n} weeks', { n: weeks })}<span className="block text-xs font-normal">{issue ?? (duration ? t('stage::Fits the rule ({d})', { d: duration }) : '')}</span></span>
              </p>
            )}
          </div>
        </Section>

        <Section icon={<Users size={17} aria-hidden />} title={t('stage::3. Supervision')}>
          <div className={'grid gap-5 ' + (type.requiresAcademic ? 'lg:grid-cols-2' : '')}>
            <div className="rounded-xl bg-surface-50 p-4 dark:bg-surface-800/50">
              <h3 className="flex items-center gap-2 text-sm font-semibold"><Building2 size={16} aria-hidden /> {t('stage::Company supervisor')}</h3>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className={label}>{t('stage::Full name')} *<input value={sup.name} autoComplete="off" onChange={(e) => setSup({ ...sup, name: e.target.value })} className={input} /></label>
                <label className={label}>{t('stage::Position')}<input value={sup.jobTitle} onChange={(e) => setSup({ ...sup, jobTitle: e.target.value })} className={input} /></label>
                <label className={label}>{t('stage::Work e-mail')} *<input type="email" value={sup.email} onChange={(e) => setSup({ ...sup, email: e.target.value })} className={input} /></label>
                <label className={label}>{t('Phone')}<input type="tel" inputMode="tel" placeholder="+216 …" value={sup.phone} onChange={(e) => setSup({ ...sup, phone: e.target.value })} className={input} /></label>
              </div>
              <p className="mt-3 flex items-start gap-2 rounded-lg bg-brand-50 px-3 py-2 text-xs text-brand-900 dark:bg-brand-500/10 dark:text-brand-100">
                <Info size={14} className="mt-0.5 shrink-0" aria-hidden />
                {t('stage::Once your internship is validated, the office sends them a link to confirm it and evaluate you. They need no account.')}
              </p>
            </div>

            {type.requiresAcademic && (
              <div className="rounded-xl bg-surface-50 p-4 dark:bg-surface-800/50">
                <h3 className="flex items-center gap-2 text-sm font-semibold"><UserRound size={16} aria-hidden /> {t('stage::Propose an academic supervisor')}</h3>
                <div className="mt-3">
                  {teachers === null ? <Loader2 className="animate-spin" size={16} aria-label={t('Loading…')} /> : (
                    <EntityPicker options={teachers.map((x) => ({ id: x.id, label: x.name }))} value={academicId} onChange={setAcademicId}
                      label={t('stage::Teacher')} emptyText={t('stage::No teacher found')} allowClear />
                  )}
                </div>
                {teacher && (
                  <div className="mt-3 flex items-center gap-3 rounded-lg bg-white px-3 py-3 dark:bg-surface-900">
                    <Avatar name={teacher.name} />
                    <span className="font-semibold">{teacher.name}</span>
                  </div>
                )}
                <p className="mt-3 flex items-start gap-2 rounded-lg bg-brand-50 px-3 py-2 text-xs text-brand-900 dark:bg-brand-500/10 dark:text-brand-100">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
                  {t('stage::Your proposal: the office confirms it, or assigns another teacher, when it validates your internship.')}
                </p>
              </div>
            )}
          </div>
        </Section>
      </Card>

      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-surface-200 bg-white/95 px-4 py-3 shadow-lg backdrop-blur dark:border-surface-800 dark:bg-surface-900/95">
        <p className="flex items-center gap-2 text-sm text-surface-500">
          <Save size={16} aria-hidden />
          {current ? t('stage::Draft saved on {date}', { date: formatDateTime(current.updatedAt) }) : t('stage::Nothing saved yet')}
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onCancel} disabled={!!busy} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="button" onClick={() => void run('draft')} disabled={!!busy}
            className="inline-flex items-center gap-2 rounded-lg border border-surface-300 bg-white px-4 py-2 text-sm font-semibold hover:bg-surface-50 dark:border-surface-700 dark:bg-surface-900 dark:hover:bg-surface-800">
            {busy === 'draft' && <Loader2 size={15} className="animate-spin" aria-hidden />} {t('stage::Save as draft')}
          </button>
          <button type="button" onClick={() => void run('submit')} disabled={!!busy}
            className="inline-flex items-center gap-2 rounded-lg bg-brand-700 px-5 py-2 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-60">
            {busy === 'submit' ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Send size={15} aria-hidden />}
            {stage?.status === 'returned' ? t('stage::Send my request again') : t('stage::Send my request')}
          </button>
        </div>
      </div>
    </div>
  );
}

function Section({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="mt-6 border-t border-surface-200 pt-5 dark:border-surface-800">
      <h3 className="mb-3 flex items-center gap-2 text-base font-semibold text-surface-900 dark:text-surface-100">
        <span className="text-brand-700 dark:text-brand-300">{icon}</span> {title}
      </h3>
      {children}
    </div>
  );
}
