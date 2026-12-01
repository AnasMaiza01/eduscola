import { useState } from 'react';
import { AlertTriangle, ArrowLeft, BadgeCheck, Building2, CalendarDays, Clock, FilePen, GraduationCap, Hourglass, Info, MapPin, Quote, RefreshCw, ShieldCheck, UserRound } from 'lucide-react';
import { apiStageAction, type Stage, type StageType } from '../../../api';
import { useI18n } from '../../../i18n';
import { useToast } from '../../../toast';
import { ConfirmModal } from '../../ui/Modal';
import { explainStageError } from '../labels';
import { Card, Eyebrow, readiness, weeksOf } from './parts';

/**
 * Step 2 — the request is with the office: where it stands (sent → office review → follow-up),
 * what was sent, and how complete it is. A request sent back for correction shows the office's
 * reason and the way back to the form; a rejected or cancelled one says so, with the reason.
 */
export function ReviewPanel({ stage, type, onChanged, onEdit, onBack }: {
  stage: Stage;
  type: StageType;
  onChanged: (s: Stage) => void;
  onEdit: () => void;
  onBack: () => void;
}) {
  const { t, formatDate, formatDateTime } = useI18n();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = stage.status === 'submitted';
  const returned = stage.status === 'returned';
  const closed = stage.status === 'rejected' || stage.status === 'cancelled';

  async function withdraw() {
    setBusy(true);
    try {
      onChanged(await apiStageAction(stage.id, 'withdraw'));
      setConfirm(false);
      toast(t('stage::Your request was withdrawn.'), 'success');
    } catch (e) {
      toast(explainStageError((e as Error).message), 'error');
    } finally {
      setBusy(false);
    }
  }

  const items = readiness(stage, type);
  const done = items.filter((x) => x.done).length;
  const circuit: Array<{ state: 'done' | 'current' | 'todo' | 'failed'; title: string; text: string; foot: string }> = [
    { state: 'done', title: t('stage::1. Request sent'), text: t('stage::Sent by you'), foot: stage.submittedAt ? formatDateTime(stage.submittedAt) : '' },
    {
      state: pending ? 'current' : closed || returned ? 'failed' : 'done',
      title: t('stage::2. Internship office'),
      text: t('stage::Checks the agreement, the dates and the supervisors'),
      foot: returned ? t('stage::Sent back for correction') : stage.status === 'rejected' ? t('stage::Rejected') : stage.status === 'cancelled' ? t('stage::Cancelled') : t('stage::Being reviewed'),
    },
    { state: 'todo', title: t('stage::3. Follow-up & journal'), text: t('stage::Your journal opens once the internship is validated'), foot: t('stage::Next step') },
  ];

  return (
    <div className="flex flex-col gap-6">
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">{t('stage::Approval circuit')}</h2>
          <span className="rounded-md bg-surface-100 px-2 py-1 text-xs text-surface-600 dark:bg-surface-800 dark:text-surface-300">{t('stage::File no. {id}', { id: stage.id })}</span>
        </div>
        <ol className="mt-4 grid gap-3 md:grid-cols-3">
          {circuit.map((c) => (
            <li key={c.title} className={'rounded-lg p-4 ' + (c.state === 'current' ? 'bg-brand-50 ring-1 ring-inset ring-brand-200 dark:bg-brand-500/10 dark:ring-brand-500/30'
              : c.state === 'failed' ? 'bg-red-50 dark:bg-red-500/10' : 'bg-surface-50 dark:bg-surface-800/50')}>
              <p className={'flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider ' + (c.state === 'done' ? 'text-emerald-700 dark:text-emerald-300' : c.state === 'current' ? 'text-brand-700 dark:text-brand-300' : c.state === 'failed' ? 'text-red-700 dark:text-red-300' : 'text-surface-500')}>
                {c.state === 'done' ? <BadgeCheck size={14} aria-hidden /> : c.state === 'current' ? <RefreshCw size={14} aria-hidden /> : c.state === 'failed' ? <AlertTriangle size={14} aria-hidden /> : <Clock size={14} aria-hidden />}
                {c.state === 'done' ? t('stage::Done') : c.state === 'current' ? t('stage::In progress') : c.state === 'failed' ? t('stage::Stopped') : t('stage::Waiting')}
              </p>
              <p className="mt-2 font-semibold">{c.title}</p>
              <p className="text-sm text-surface-600 dark:text-surface-300">{c.text}</p>
              {c.foot && <p className={'mt-3 text-xs ' + (c.state === 'current' ? 'font-medium text-brand-700 dark:text-brand-300' : 'text-surface-500')}>{c.foot}</p>}
            </li>
          ))}
        </ol>
      </Card>

      <Card className={'overflow-hidden border-t-4 p-5 sm:p-6 ' + (pending ? 'border-t-brand-600' : closed || returned ? 'border-t-red-500' : 'border-t-emerald-500')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className={'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ' + (pending ? 'bg-brand-50 text-brand-800 dark:bg-brand-500/10 dark:text-brand-200' : 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300')}>
            <Hourglass size={13} aria-hidden />
            {pending ? t('stage::Awaiting validation') : returned ? t('stage::To correct') : stage.status === 'rejected' ? t('stage::Rejected') : t('stage::Cancelled')}
          </span>
        </div>
        <h2 className="mt-4 text-2xl font-bold tracking-tight sm:text-3xl">
          {pending ? t('stage::Your file is being reviewed') : returned ? t('stage::Your file needs a correction') : stage.status === 'rejected' ? t('stage::Your request was not accepted') : t('stage::This request is closed')}
        </h2>
        <p className="mt-2 text-surface-600 dark:text-surface-300">
          {pending ? t('stage::The internship office checks your request and your agreement. Your journal opens as soon as it is validated.')
            : returned ? t('stage::Read the office’s reason below, correct your file and send it again.')
              : stage.status === 'rejected' ? t('stage::You can start a new request for this internship from your internships page.')
                : t('stage::You can start a new request for this internship from your internships page.')}
        </p>

        <div className="mt-6 grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className="flex min-h-[11rem] flex-col justify-end rounded-xl bg-gradient-to-br from-brand-900 via-brand-700 to-brand-500 p-5 text-white">
            <Building2 size={28} className="mb-auto opacity-70" aria-hidden />
            <p className="mt-6 text-[11px] font-semibold uppercase tracking-wider text-white/75">{t('stage::Host company')}</p>
            <p className="text-xl font-bold">{stage.company}</p>
            {stage.companyCity && <p className="flex items-center gap-1 text-sm text-white/85"><MapPin size={13} aria-hidden /> {stage.companyCity}</p>}
          </div>
          <div className="rounded-xl bg-surface-50 p-5 dark:bg-surface-800/50">
            <Eyebrow>{t('stage::Subject of the internship')}</Eyebrow>
            <p className="mt-1 font-semibold">« {stage.subject} »</p>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <Eyebrow>{t('stage::Period and duration')}</Eyebrow>
                <p className="mt-1 flex items-center gap-1.5 text-sm"><CalendarDays size={14} className="text-brand-600" aria-hidden /> {formatDate(stage.startDate)} – {formatDate(stage.endDate)}</p>
                <p className="text-xs text-surface-500">{t('stage::{n} weeks', { n: weeksOf(stage.startDate, stage.endDate) })}</p>
              </div>
              <div>
                <Eyebrow>{t('stage::Company supervisor')}</Eyebrow>
                {stage.companySupervisor ? (
                  <>
                    <p className="mt-1 flex items-center gap-1.5 text-sm"><UserRound size={14} className="text-brand-600" aria-hidden /> {stage.companySupervisor.name}</p>
                    {stage.companySupervisor.jobTitle && <p className="text-xs text-surface-500">{stage.companySupervisor.jobTitle}</p>}
                  </>
                ) : <p className="mt-1 text-sm text-surface-500">{t('stage::Not given yet')}</p>}
              </div>
            </div>
            {type.requiresAcademic && (
              <div className="mt-4">
                <Eyebrow>{t('stage::Proposed academic supervisor')}</Eyebrow>
                <p className="mt-1 flex items-center gap-1.5 text-sm"><GraduationCap size={14} className="text-brand-600" aria-hidden /> {stage.academicTeacherName ?? t('stage::To be assigned')}</p>
                <p className="text-xs text-brand-700 dark:text-brand-300">{t('stage::Confirmed by the office when it validates')}</p>
              </div>
            )}
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-brand-50/70 px-4 py-3 dark:bg-brand-500/10">
          <p className="flex items-center gap-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-white"><ShieldCheck size={16} aria-hidden /></span>
            <span>
              <span className="block text-sm font-semibold">{t('stage::{done} of {total} items provided', { done, total: items.length })}</span>
              <span className="block text-xs text-surface-600 dark:text-surface-300">
                {items.map((x) => `${x.key === 'agreement' ? t('stage::Agreement') : x.key === 'company' ? t('stage::Company supervisor') : t('stage::Academic supervisor')} ${x.done ? '✓' : '—'}`).join(' • ')}
              </span>
            </span>
          </p>
          <span className="flex gap-1" aria-hidden>
            {items.map((x) => <span key={x.key} className={'h-1.5 w-8 rounded-full ' + (x.done ? 'bg-brand-600' : 'bg-surface-300 dark:bg-surface-700')} />)}
          </span>
        </div>

        {pending && (
          <div className="mt-5 flex justify-end">
            <button type="button" onClick={() => setConfirm(true)} className="rounded-lg border border-red-300 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 dark:border-red-500/40 dark:text-red-300 dark:hover:bg-red-500/10">
              {t('stage::Withdraw my request')}
            </button>
          </div>
        )}
      </Card>

      {(returned || closed) && stage.staffNote && (
        <section className="rounded-xl border border-red-200 bg-red-50 p-5 dark:border-red-500/30 dark:bg-red-500/10 sm:p-6">
          <h3 className="flex items-center gap-2 font-semibold text-red-800 dark:text-red-200">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-red-600 text-white"><AlertTriangle size={15} aria-hidden /></span>
            {returned ? t('stage::Correction requested') : stage.status === 'rejected' ? t('stage::Reason for the refusal') : t('stage::Reason for the cancellation')}
          </h3>
          {returned && <span className="mt-2 inline-block rounded-full bg-red-600 px-2.5 py-0.5 text-[11px] font-bold uppercase text-white">{t('stage::Action required')}</span>}
          <p className="mt-3 text-sm font-medium text-red-800 dark:text-red-200">{t('stage::Message from the internship office:')}</p>
          <blockquote className="mt-2 flex gap-3 rounded-lg bg-white p-4 text-sm italic text-surface-700 dark:bg-surface-900 dark:text-surface-200">
            <Quote size={18} className="shrink-0 text-red-600" aria-hidden />
            <span className="whitespace-pre-line">{stage.staffNote}</span>
          </blockquote>
          {stage.decidedAt && <p className="mt-3 flex items-center gap-1.5 text-xs text-red-700 dark:text-red-300"><Clock size={13} aria-hidden /> {t('stage::Answered on {date}', { date: formatDateTime(stage.decidedAt) })}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            {returned ? (
              <button type="button" onClick={onEdit} className="inline-flex items-center gap-2 rounded-lg bg-red-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-800">
                <FilePen size={16} aria-hidden /> {t('stage::Correct and send my file again')}
              </button>
            ) : (
              <button type="button" onClick={onBack} className="inline-flex items-center gap-2 rounded-lg border border-surface-300 bg-white px-4 py-2.5 text-sm font-semibold hover:bg-surface-50 dark:border-surface-700 dark:bg-surface-900">
                <ArrowLeft size={16} aria-hidden /> {t('stage::Back to my internships')}
              </button>
            )}
          </div>
        </section>
      )}

      {returned && !stage.staffNote && (
        <button type="button" onClick={onEdit} className="inline-flex items-center gap-2 self-start rounded-lg bg-red-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-800">
          <FilePen size={16} aria-hidden /> {t('stage::Correct and send my file again')}
        </button>
      )}

      <p className="flex items-start gap-2 rounded-xl bg-surface-50 px-4 py-3 text-xs text-surface-600 dark:bg-surface-800/50 dark:text-surface-300">
        <Info size={15} className="mt-0.5 shrink-0" aria-hidden />
        {t('stage::A question about your internship? Contact your school’s internship office.')}
      </p>

      {confirm && (
        <ConfirmModal title={t('stage::Withdraw')} description={t('stage::Withdraw this request? You can start a new one afterwards.')}
          confirmLabel={t('stage::Withdraw my request')} busy={busy} onConfirm={() => void withdraw()} onClose={() => setConfirm(false)} />
      )}
    </div>
  );
}
