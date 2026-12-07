import { useState } from 'react';
import { Building2, CalendarCheck, CalendarClock, CheckCircle2, ClipboardCheck, Eye, FileText, Hourglass, Lock, Presentation, RefreshCw, ShieldCheck, UserRound } from 'lucide-react';
import { apiOpenStageAgreement, apiOpenStageFile, apiUploadStageFile, type Stage, type StageDeliverable, type StageType } from '../../../api';
import { useI18n } from '../../../i18n';
import { useToast } from '../../../toast';
import { explainStageError, readAsBase64 } from '../labels';
import { Card, Eyebrow, FileDrop, daysUntil, sizeText } from './parts';

/**
 * « Rendu final » — the documents of the end of the internship, in one list:
 *
 *   1. the final report (required), handed in by the student;
 *   2. the internship agreement, already in the file since the request;
 *   3. the company supervisor's evaluation, sent from their link (its content is for the school);
 *   4. the defence slides (types with a defence), optional.
 *
 * The student hands in or replaces 1 and 4 while the internship is validated; once it is
 * completed everything is read-only.
 */
export function DeliverablesTab({ stage, type, onChanged }: { stage: Stage; type: StageType; onChanged: (s: Stage) => void }) {
  const { t, formatDate, formatDateTime } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState<StageDeliverable | null>(null);
  const [replacing, setReplacing] = useState<StageDeliverable | null>(null);
  const open = stage.status === 'validated';
  const left = daysUntil(stage.endDate);

  async function upload(kind: StageDeliverable, f: File) {
    setBusy(kind);
    try {
      onChanged(await apiUploadStageFile(stage.id, kind, f.name, await readAsBase64(f)));
      setReplacing(null);
      toast(t('stage::Document handed in.'), 'success');
    } catch (e) {
      toast(explainStageError((e as Error).message), 'error');
    } finally {
      setBusy(null);
    }
  }
  const view = (kind: StageDeliverable | 'agreement') =>
    void (kind === 'agreement' ? apiOpenStageAgreement(stage.id) : apiOpenStageFile(stage.id, kind)).catch((e) => toast(explainStageError((e as Error).message), 'error'));

  const required = [!!stage.agreement, !!stage.report];
  const done = required.filter(Boolean).length;
  const percent = Math.round((done / required.length) * 100);

  return (
    <div className="flex flex-col gap-6">
      <Card className="flex flex-wrap items-center justify-between gap-4 border-amber-200 bg-amber-50/70 p-5 dark:border-amber-500/30 dark:bg-amber-500/10">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200"><CalendarClock size={20} aria-hidden /></span>
          <div>
            <p className="font-semibold">{t('stage::End of the internship:')} <span className="text-red-700 underline decoration-red-300 dark:text-red-300">{formatDate(stage.endDate)}</span></p>
            <p className="mt-0.5 text-sm text-surface-600 dark:text-surface-300">
              {stage.status === 'completed' ? t('stage::The internship is completed: the documents are archived.')
                : left > 0 ? t('stage::{n} day(s) left. Hand in your report before the end of the internship.', { n: left })
                  : t('stage::The internship has ended: hand in your report now if it is not done.')}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge ok={!!stage.companyEvaluatedAt} title={t('stage::Company supervisor')} text={stage.companyEvaluatedAt ? t('stage::Evaluation received') : stage.companyConfirmedAt ? t('stage::Internship confirmed') : t('stage::Evaluation to come')} />
          {type.requiresAcademic && <Badge ok={!!stage.academicTeacherName} title={t('stage::Academic supervisor')} text={stage.academicTeacherName ?? t('stage::To be assigned')} />}
        </div>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="p-5">
          <div className="flex items-center justify-between"><Eyebrow>{t('stage::File complete')}</Eyebrow><RefreshCw size={15} className="text-brand-600" aria-hidden /></div>
          <p className="mt-3 text-3xl font-bold tabular-nums">{percent}%<span className="ml-1 text-sm font-normal text-surface-500">({t('stage::{done} / {total} required', { done, total: required.length })})</span></p>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-200 dark:bg-surface-800" aria-hidden><div className="h-full rounded-full bg-brand-600" style={{ width: `${percent}%` }} /></div>
        </Card>
        <Card className="p-5">
          <div className="flex items-center justify-between"><Eyebrow>{t('stage::Journal')}</Eyebrow><ClipboardCheck size={15} className="text-emerald-600" aria-hidden /></div>
          <p className="mt-3 text-sm text-surface-600 dark:text-surface-300">{t('stage::Your weekly entries are part of the file your supervisors read.')}</p>
        </Card>
        <Card className="p-5">
          <div className="flex items-center justify-between"><Eyebrow>{type.hasDefence ? t('stage::Defence') : t('stage::Period')}</Eyebrow><CalendarCheck size={15} className="text-brand-600" aria-hidden /></div>
          {type.hasDefence ? (
            stage.defenceDate ? (
              <>
                <p className="mt-3 text-xl font-bold">{formatDate(stage.defenceDate.slice(0, 10))}{stage.defenceDate.length > 10 ? ` · ${stage.defenceDate.slice(11, 16)}` : ''}</p>
                {stage.defenceRoom && <p className="text-sm text-surface-600 dark:text-surface-300">{t('stage::Room {room}', { room: stage.defenceRoom })}</p>}
              </>
            ) : <p className="mt-3 text-sm text-surface-500">{t('stage::Not scheduled yet')}</p>
          ) : <p className="mt-3 text-sm font-semibold tabular-nums">{formatDate(stage.startDate)} – {formatDate(stage.endDate)}</p>}
        </Card>
        <section className="flex flex-col justify-between rounded-xl bg-gradient-to-br from-brand-800 to-brand-600 p-5 text-white shadow-sm">
          <div className="flex items-center justify-between"><p className="text-[11px] font-semibold uppercase tracking-wider text-white/75">{t('stage::Host company')}</p><Building2 size={15} className="text-white/75" aria-hidden /></div>
          <div className="mt-3">
            <p className="text-xl font-bold">{stage.company}</p>
            {stage.companyCity && <p className="text-sm text-white/80">{stage.companyCity}</p>}
          </div>
          {stage.companySupervisor && <p className="mt-3 flex items-center gap-1.5 text-xs text-white/85"><UserRound size={13} aria-hidden /> {t('stage::Supervised by {name}', { name: stage.companySupervisor.name })}</p>}
        </section>
      </div>

      <Card className="p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-bold">{t('stage::Documents to hand in')}</h2>
          <span className="rounded-md bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">{t('stage::{done}/{total} done', { done, total: required.length })}</span>
        </div>
        <p className="mt-1 text-sm text-surface-500">{t('stage::Your final report and the documents of the end of your internship.')}</p>

        <ol className="mt-5 flex flex-col gap-4">
          <DocRow n={1} icon={<FileText size={20} aria-hidden />} title={t('stage::Final internship report (required)')}
            hint={t('stage::PDF or Word, 30 MB max.')}
            status={stage.report ? { tone: 'done', text: t('stage::Handed in') } : { tone: 'waiting', text: t('stage::To hand in') }}
            file={stage.report} onView={() => view('report')}
            onReplace={open && stage.report ? () => setReplacing(replacing === 'report' ? null : 'report') : undefined}>
            {open && (!stage.report || replacing === 'report') && (
              <FileDrop accept=".pdf,.docx,application/pdf" busy={busy === 'report'} onFile={(f) => void upload('report', f)}
                title={t('stage::Drop your report here or')} hint={t('stage::PDF or Word, 30 MB max.')} />
            )}
          </DocRow>

          <DocRow n={2} icon={<ShieldCheck size={20} aria-hidden />} title={t('stage::Internship agreement')}
            hint={t('stage::Signed by the company, handed in with your request.')}
            status={stage.agreement ? { tone: 'done', text: t('stage::Signed and checked') } : { tone: 'waiting', text: t('stage::Missing') }}
            file={stage.agreement} onView={stage.agreement ? () => view('agreement') : undefined} />

          <DocRow n={3} icon={<ClipboardCheck size={20} aria-hidden />} title={t('stage::Company supervisor’s evaluation')}
            hint={t('stage::Filled in by your company supervisor from their own link; the grade goes to the school.')}
            status={stage.companyEvaluatedAt ? { tone: 'done', text: t('stage::Received on {date}', { date: formatDateTime(stage.companyEvaluatedAt) }) } : { tone: 'waiting', text: t('stage::Awaited from the company') }}
            aside={<span className="inline-flex items-center gap-1.5 rounded-lg border border-surface-200 px-3 py-1.5 text-xs text-surface-500 dark:border-surface-700"><Lock size={13} aria-hidden /> {t('stage::For the school only')}</span>} />

          {type.hasDefence && (
            <DocRow n={4} icon={<Presentation size={20} aria-hidden />} title={t('stage::Defence slides (PDF)')}
              hint={t('stage::Optional — the slides you present to the jury.')}
              status={stage.slides ? { tone: 'done', text: t('stage::Handed in') } : { tone: 'waiting', text: t('stage::Optional') }}
              file={stage.slides} onView={() => view('slides')}
              onReplace={open && stage.slides ? () => setReplacing(replacing === 'slides' ? null : 'slides') : undefined}>
              {open && (!stage.slides || replacing === 'slides') && (
                <FileDrop accept=".pdf,application/pdf" busy={busy === 'slides'} onFile={(f) => void upload('slides', f)}
                  title={t('stage::Drop your slides here or')} hint={t('stage::PDF, 30 MB max.')} />
              )}
            </DocRow>
          )}
        </ol>
      </Card>
    </div>
  );
}

function Badge({ ok, title, text }: { ok: boolean; title: string; text: string }) {
  return (
    <div className={'flex items-center gap-2 rounded-lg px-3 py-2 ' + (ok ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-100' : 'bg-white text-surface-700 ring-1 ring-inset ring-surface-200 dark:bg-surface-900 dark:text-surface-200 dark:ring-surface-700')}>
      {ok ? <CheckCircle2 size={17} aria-hidden /> : <Hourglass size={17} className="text-amber-600" aria-hidden />}
      <span>
        <span className="block text-[10px] font-semibold uppercase tracking-wider opacity-75">{title}</span>
        <span className="block text-xs font-semibold">{text}</span>
      </span>
    </div>
  );
}

function DocRow({ n, icon, title, hint, status, file, onView, onReplace, aside, children }: {
  n: number;
  icon: React.ReactNode;
  title: string;
  hint: string;
  status: { tone: 'done' | 'waiting'; text: string };
  file?: { filename: string; size: number; uploadedAt: string } | null;
  onView?: () => void;
  onReplace?: () => void;
  aside?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const { t, formatDateTime } = useI18n();
  return (
    <li className="rounded-xl bg-surface-50 p-4 dark:bg-surface-800/40">
      <div className="flex flex-wrap items-start gap-4">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-white text-brand-700 shadow-sm dark:bg-surface-900 dark:text-brand-300">{icon}</span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 font-semibold">
            {n}. {title}
            <span className={'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ' + (status.tone === 'done' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200' : 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200')}>
              {status.tone === 'done' ? <CheckCircle2 size={12} aria-hidden /> : <Hourglass size={12} aria-hidden />} {status.text}
            </span>
          </p>
          <p className="mt-0.5 text-sm text-surface-600 dark:text-surface-300">{hint}</p>
          {file && (
            <p className="mt-1.5 flex flex-wrap gap-x-3 text-xs text-surface-500">
              <span className="font-medium text-brand-700 dark:text-brand-300">{file.filename}</span>
              <span>{sizeText(file.size)}</span>
              <span>{t('stage::Handed in on {date}', { date: formatDateTime(file.uploadedAt) })}</span>
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {aside}
          {file && onView && (
            <button type="button" onClick={onView} className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-sm font-medium shadow-sm hover:bg-surface-50 dark:bg-surface-900 dark:hover:bg-surface-800">
              <Eye size={15} aria-hidden /> {t('stage::View')}
            </button>
          )}
          {onReplace && (
            <button type="button" onClick={onReplace} className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10">
              <RefreshCw size={15} aria-hidden /> {t('stage::Replace the file')}
            </button>
          )}
        </div>
      </div>
      {children && <div className="mt-4">{children}</div>}
    </li>
  );
}
