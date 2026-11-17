import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen, CalendarDays, ChevronLeft, ChevronRight, Download, FileText, FolderOpen, Home, Info, Lock, Mic, PenLine, Upload, X,
} from 'lucide-react';
import {
  apiCreateJournalEntry,
  apiInternshipOverview,
  apiListInternshipDocuments,
  apiListJournal,
  apiOpenAssignmentLetter,
  apiOpenInternshipDocumentLink,
  apiPfeOverview,
  apiRequestMidTermDefense,
  apiSavePfeForm,
  apiSuggestCompanies,
  apiTransitionInternship,
  apiUpdateJournalEntry,
  apiUploadInternshipDocument,
  Internship,
  InternshipDocument,
  InternshipOverview,
  PfeJournalEntry,
  PfeOverview,
} from '../../api';
import { useToast } from '../../toast';
import { msg, useI18n, type TranslationKey } from '../../i18n';
import { LoadingState } from '../ui/States';
import { documentKindText, explainInternshipError, nextActionText } from './labels';
import { pfeBlockerText } from './pfeLabels';
import { readAsBase64 } from './Modals';
import { checkPeriod } from './period';
import {
  areaCls, btn, Card, Condition, Field, fieldCls, ItemRow, Journey, type JourneyStep, KeyValues, Meter, PageHeading, Pill,
  ProgressChart, Segmented, StatTile,
} from './stages-ui';

type T = ReturnType<typeof useI18n>['t'];

/** A PFE dossier as the student's space needs it: the file, its next step, the PFE state, the documents. */
export interface PfeDossier { internship: Internship; overview: InternshipOverview; pfe: PfeOverview; docs: InternshipDocument[] }

export function usePfeDossier(internshipId: string | null) {
  const { t } = useI18n();
  const [dossier, setDossier] = useState<PfeDossier | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!internshipId) return;
    try {
      const [overview, pfe, docs] = await Promise.all([
        apiInternshipOverview(internshipId), apiPfeOverview(internshipId), apiListInternshipDocuments(internshipId).catch(() => []),
      ]);
      setDossier({ internship: overview.internship, overview, pfe, docs });
      setError(null);
    } catch (e) {
      setError(explainInternshipError(t, (e as Error).message));
    }
  }, [internshipId, t]);
  useEffect(() => { void load(); }, [load]);
  return { dossier, error, reload: load };
}

const RUNNING = ['planned', 'ready', 'in-progress'];
const FORM_OPEN = ['draft', 'rejected'];
const AFTER_APPROVAL = ['approved', 'agreement_pending', 'ready', 'planned', 'in-progress', 'suspended', 'completed', 'evaluated', 'closed'];
const ENDED = ['completed', 'evaluated', 'closed'];
const today = () => new Date().toISOString().slice(0, 10);

/** The current version of a document kind (a replaced version no longer counts). */
const currentDoc = (docs: InternshipDocument[], kind: string) =>
  docs.filter((d) => d.kind === kind && !d.supersededAt).sort((a, b) => Number(b.id) - Number(a.id))[0];

function docState(pfe: PfeOverview, kind: string): 'validated' | 'pending' | 'rejected' | 'missing' {
  if (pfe.documents.validated.includes(kind)) return 'validated';
  if (pfe.documents.pending.includes(kind)) return 'pending';
  if (pfe.documents.rejected.includes(kind)) return 'rejected';
  return 'missing';
}
const allDocsValidated = (pfe: PfeOverview) => pfe.documents.required.every((k) => pfe.documents.validated.includes(k));

/** Whole months between two ISO dates, rounded (display only — the rule itself is checkPeriod). */
function monthsBetween(start: string, end: string): number | null {
  if (!start || !end || end < start) return null;
  const a = new Date(`${start}T00:00:00Z`);
  const b = new Date(`${end}T00:00:00Z`);
  return Math.max(0, Math.round(((b.getTime() - a.getTime()) / 86_400_000 + 1) / 30.44));
}
function daysUntil(iso: string): number {
  return Math.round((new Date(`${iso}T00:00:00Z`).getTime() - new Date(`${today()}T00:00:00Z`).getTime()) / 86_400_000);
}

/**
 * The eight steps of a PFE file as the design draws them, derived from what the
 * API already states (documents, status, letter, supervisor, defenses, PV). A
 * step the school switched off is not shown; the follow-up defense is optional.
 */
export function journeySteps(t: T, d: PfeDossier): JourneyStep[] {
  const { internship: i, pfe } = d;
  const s = i.status;
  const midTerm = pfe.defenses.find((x) => x.kind === 'mid_term' && x.status !== 'withdrawn');
  const pendingSupervision = pfe.supervisionRequests.some((r) => r.status === 'pending');
  const raw: Array<{ key: string; label: string; done: boolean; optional?: boolean; doneNote: string; openNote: string; currentNote?: string }> = [
    { key: 'dossier', label: t('File'), done: allDocsValidated(pfe), doneNote: t('Validated'), openNote: t('Documents'),
      currentNote: t('{n} of {total} validated', { n: pfe.documents.validated.length, total: pfe.documents.required.length }) },
    { key: 'form', label: t('PFE form'), done: AFTER_APPROVAL.includes(s), doneNote: t('Validated'), openNote: t('To fill in'),
      currentNote: ['submitted', 'under_review'].includes(s) ? t('Submitted') : s === 'rejected' ? t('To correct') : t('To fill in') },
    ...(pfe.phases.assignmentLetter ? [{ key: 'letter', label: t('Assignment letter'), done: !!pfe.letterDocumentId, doneNote: t('Available'), openNote: t('After validation') }] : []),
    { key: 'supervision', label: t('Supervision'), done: !!i.supervisorTeacherId, doneNote: t('Validated'), openNote: t('Academic supervisor'),
      currentNote: pendingSupervision ? t('Awaiting validation') : t('To request') },
    ...(pfe.phases.journal ? [{ key: 'journal', label: t('Daily follow-up'), done: ENDED.includes(s), doneNote: t('Done'), openNote: t('Journal'), currentNote: t('In progress') }] : []),
    ...(pfe.midTerm.enabled ? [{ key: 'midterm', label: t('Follow-up defense'), optional: true, done: midTerm?.status === 'accepted' || midTerm?.status === 'held',
      doneNote: midTerm?.status === 'held' ? t('Held') : t('Accepted'), openNote: midTerm?.status === 'requested' ? t('Requested') : t('Optional') }] : []),
    { key: 'closing', label: t('Closing'), done: ENDED.includes(s) && i.reportSubmitted, doneNote: t('Done'), openNote: t('Sheet and report') },
    ...(pfe.phases.pv ? [{ key: 'final', label: t('Final defense'), done: pfe.pv?.status === 'locked', doneNote: t('PV validated'), openNote: t('PV') }] : []),
  ];
  let currentSeen = false;
  return raw.map((r) => {
    if (r.done) return { key: r.key, label: r.label, state: 'done' as const, note: r.doneNote };
    if (r.optional) return { key: r.key, label: r.label, state: 'optional' as const, note: r.openNote };
    if (!currentSeen) {
      currentSeen = true;
      return { key: r.key, label: r.label, state: 'current' as const, note: r.currentNote ?? t('In progress') };
    }
    return { key: r.key, label: r.label, state: 'todo' as const, note: r.openNote };
  });
}

// ===================================================================================
// Mon stage
// ===================================================================================

export function StudentOverview({ dossier, go, onChanged }: { dossier: PfeDossier; go: (tab: 'dossier' | 'form' | 'journal') => void; onChanged: () => void }) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const { internship: i, pfe, overview } = dossier;
  const steps = journeySteps(t, dossier);
  const currentIdx = steps.findIndex((s) => s.state === 'current');
  const next = nextActionText(t, overview.nextAction, formatDate);
  const p = pfe.progress;
  const pct = Math.round(p.pct ?? 0);
  const above = pct > p.thresholdPct;
  const reached = p.milestones.filter((m) => m.reached).length;
  const running = RUNNING.includes(i.status);
  const filledToday = p.calendar.find((c) => c.date === today())?.status === 'filled';
  const midTerm = pfe.defenses.find((x) => x.kind === 'mid_term' && x.status !== 'withdrawn');
  const [busy, setBusy] = useState(false);
  const left = daysUntil(i.endDate);
  const months = monthsBetween(i.startDate, i.endDate);
  const companySup = [pfe.companySupervisor.firstName, pfe.companySupervisor.lastName].filter(Boolean).join(' ');
  const authorizationShown = pfe.companyAuthorized || pfe.midTerm.missing.includes('company_authorization');

  const requestMidTerm = async () => {
    setBusy(true);
    try {
      await apiRequestMidTermDefense(i.id);
      toast(t('Request sent'), 'success');
      onChanged();
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeading
        eyebrow={currentIdx >= 0 ? t('Step {n} of {total} · {label}', { n: currentIdx + 1, total: steps.length, label: steps[currentIdx].label }) : t('Internship')}
        title={t('My internship')}
        lede={<><span className="font-semibold text-surface-900 dark:text-surface-50">{next.title}.</span> {next.hint}</>}
        actions={running && pfe.phases.journal ? <button type="button" className={btn('primary', false, 'h-12 px-5 text-[15px]')} onClick={() => go('journal')}><PenLine size={17} aria-hidden />{t('Fill in today’s journal')}</button> : undefined}
      />
      <Card title={t('My internship journey')}>
        <Journey steps={steps} label={t('Steps of the internship')} />
      </Card>
      <div className="flex flex-wrap items-start gap-5">
        <div className="flex min-w-0 flex-[3_1_480px] flex-col gap-5">
          <Card title={t('Internship progress')} description={t('Computed from the validated journal entries and the milestones of the specifications.')}>
            <div className="flex flex-wrap items-baseline gap-3">
              <span className="text-[52px] font-bold leading-none tracking-[-2px] tabular-nums">{pct} %</span>
              {p.pct !== null && (above
                ? <Pill tone="success">{t('Above the {pct} % threshold', { pct: p.thresholdPct })}</Pill>
                : <Pill tone="neutral" icon={false}>{t('Threshold: {pct} %', { pct: p.thresholdPct })}</Pill>)}
            </div>
            {p.series.length > 0 ? (
              <ProgressChart series={p.series} thresholdPct={p.thresholdPct}
                thresholdLabel={t('Follow-up defense threshold: {pct} %', { pct: p.thresholdPct })}
                ariaLabel={t('Progress {pct} %, threshold {threshold} %', { pct, threshold: p.thresholdPct })} />
            ) : <p className="text-sm text-surface-600 dark:text-surface-400">{t('The curve appears with the first validated journal entry.')}</p>}
            <p className="text-[13px] text-surface-600 dark:text-surface-400">
              {t('Tasks {tasks} % × {wt} % + journal {journal} % × {wj} %', { tasks: Math.round(p.tasksPct), wt: p.weights.tasksPct, journal: Math.round(p.journalPct), wj: p.weights.journalPct })}
            </p>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2.5">
              <StatTile label={t('Milestones reached')} value={t('{n} of {total}', { n: reached, total: p.milestones.length })} />
              <StatTile label={t('Days filled')} value={t('{n} of {total}', { n: p.filledDays, total: p.expectedDays })} />
              <StatTile label={t('End of the internship')} value={left > 0 ? t('in {n} days', { n: left }) : left === 0 ? t('Today') : formatDate(i.endDate)} />
            </div>
          </Card>
          <Card title={t('My internship')} aside={i.typeLabel ? <Pill tone="accent" icon={false}>{i.typeLabel}</Pill> : undefined}>
            <KeyValues rows={[
              { k: t('Company'), v: i.company },
              { k: t('Subject'), v: i.subject },
              { k: t('Speciality'), v: pfe.speciality ?? '—' },
              { k: t('Period'), v: `${formatDate(i.startDate)} → ${formatDate(i.endDate)}${months ? ` · ${t('{n} months', { n: months })}` : ''}` },
              { k: t('Company supervisor'), v: companySup ? `${companySup}${pfe.companySupervisor.position ? ` · ${pfe.companySupervisor.position}` : ''}` : '—' },
              { k: t('Academic supervisor'), v: i.supervisorTeacherName
                ? <span className="inline-flex flex-wrap items-center gap-2">{i.supervisorTeacherName}<Pill tone="success">{t('Validated')}</Pill></span>
                : pfe.supervisionRequests.some((r) => r.status === 'pending') ? <Pill tone="warning">{t('Awaiting validation')}</Pill> : t('Not assigned yet') },
            ]} />
          </Card>
        </div>
        <div className="flex min-w-0 flex-[2_1_340px] flex-col gap-5">
          {pfe.midTerm.enabled && (
            <Card title={t('Follow-up defense')} description={t('Optional. You can request it once the conditions are met.')}>
              <div className="flex flex-col gap-3.5">
                <Condition state={above ? 'met' : 'unmet'} title={t('Progress above {pct} %', { pct: pfe.midTerm.thresholdPct })} detail={t('Your current progress is {pct} %.', { pct })} />
                {authorizationShown && (
                  <Condition state={pfe.companyAuthorized ? 'met' : 'waiting'} title={t('Authorization of your company supervisor')}
                    detail={pfe.companyAuthorized && pfe.companyAuthorizedAt ? t('Given on {date}.', { date: formatDate(pfe.companyAuthorizedAt.slice(0, 10)) }) : t('Not given yet.')} />
                )}
              </div>
              {midTerm ? (
                <div className="flex flex-col gap-1">
                  <Pill tone={midTerm.status === 'accepted' || midTerm.status === 'held' ? 'success' : midTerm.status === 'requested' ? 'warning' : 'danger'}>{t(DEFENSE_STATUS[midTerm.status])}</Pill>
                  {midTerm.scheduledAt && <span className="text-[13.5px] text-surface-600 dark:text-surface-400">{formatDate(midTerm.scheduledAt.slice(0, 10))}{midTerm.location ? ` · ${midTerm.location}` : ''}</span>}
                  {midTerm.status === 'rejected' && midTerm.reason && <span className="text-[13.5px] text-red-700 dark:text-red-300">{midTerm.reason}</span>}
                </div>
              ) : (
                <>
                  <button type="button" className={btn('primary')} disabled={busy || !pfe.midTerm.eligible} aria-describedby="midterm-why" onClick={() => void requestMidTerm()}>
                    <Mic size={16} aria-hidden />{t('Request the follow-up defense')}
                  </button>
                  {!pfe.midTerm.eligible && (
                    <span id="midterm-why" className="text-[13.5px] text-surface-600 dark:text-surface-400">
                      {t('Available once {list}.', { list: pfe.midTerm.missing.map((c) => pfeBlockerText(t, c, pfe.midTerm.thresholdPct)).join(' · ') })}
                    </span>
                  )}
                </>
              )}
            </Card>
          )}
          {pfe.phases.journal && (
            <Card title={t('Daily journal')} aside={running ? (filledToday ? <Pill tone="success">{t('Filled in today')}</Pill> : <Pill tone="warning">{t('Not filled in today yet')}</Pill>) : undefined}>
              <p className="text-[14.5px] leading-normal text-surface-600 dark:text-surface-400">{t('Fill in your journal every working day: tasks, difficulties, skills and work mode.')}</p>
              <div className="flex items-center gap-3">
                <span className="flex-none text-sm text-surface-600 dark:text-surface-400">{t('{n} days of {total}', { n: p.filledDays, total: p.expectedDays })}</span>
                <Meter value={p.filledDays} max={p.expectedDays} label={t('Days filled')} />
              </div>
              <button type="button" className={btn(running ? 'primary' : 'secondary')} onClick={() => go('journal')}>
                {running ? <><PenLine size={16} aria-hidden />{t('Fill in today’s journal')}</> : <><BookOpen size={16} aria-hidden />{t('Open the journal')}</>}
              </button>
            </Card>
          )}
          <Card title={t('My official documents')} className="gap-2">
            <div>
              <ItemRow first icon={<FileText size={19} aria-hidden />} title={t('Assignment letter')}
                detail={pfe.letterDocumentId ? (pfe.letterVersions > 1 ? t('Version {n} · PDF', { n: pfe.letterVersions }) : 'PDF') : t('Generated once every document is validated')}
                right={pfe.letterDocumentId
                  ? <button type="button" className={btn('secondary', true)} onClick={() => apiOpenAssignmentLetter(i.id).catch((e) => toast(explainInternshipError(t, (e as Error).message), 'error'))}><Download size={16} aria-hidden />{t('Download')}</button>
                  : <Pill tone="neutral" locked>{t('Not available yet')}</Pill>} />
              {pfe.phases.pv && pfe.evaluationSheet.opensOn && (
                <ItemRow icon={<Upload size={19} aria-hidden />} title={documentKindText(t, pfe.evaluationSheet.documentCode)}
                  detail={pfe.evaluationSheet.open ? t('To file now, signed by the company') : t('To file from {date}, signed by the company', { date: formatDate(pfe.evaluationSheet.opensOn) })}
                  right={currentDoc(dossier.docs, pfe.evaluationSheet.documentCode) ? <Pill tone="success">{t('Filed')}</Pill> : pfe.evaluationSheet.open
                    ? <button type="button" className={btn('secondary', true)} onClick={() => go('dossier')}>{t('File it')}</button>
                    : <Pill tone="neutral" icon={false}>{t('Later')}</Pill>} />
              )}
              <ItemRow icon={pfe.finalReportAllowed ? <FileText size={19} aria-hidden /> : <Lock size={19} aria-hidden />} title={t('Final report')}
                detail={i.reportSubmitted ? (i.reportFilename ?? '') : pfe.finalReportAllowed ? t('You can file it from the internship file.') : t('Needs the authorization of your company supervisor')}
                right={i.reportSubmitted ? <Pill tone="success">{t('Filed')}</Pill> : pfe.finalReportAllowed ? <Pill tone="neutral" icon={false}>{t('Open')}</Pill> : <Pill tone="neutral" locked>{t('Locked')}</Pill>} />
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}

const DEFENSE_STATUS: Record<'requested' | 'accepted' | 'rejected' | 'withdrawn' | 'held' | 'cancelled', TranslationKey> = {
  requested: msg('Requested'), accepted: msg('Accepted'), rejected: msg('Rejected'), withdrawn: msg('Withdrawn'), held: msg('Held'), cancelled: msg('Cancelled'),
};

// ===================================================================================
// Dossier et documents
// ===================================================================================

export function StudentDossier({ dossier, onChanged }: { dossier: PfeDossier; onChanged: () => void }) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const { internship: i, pfe, docs } = dossier;
  const [busy, setBusy] = useState<string | null>(null);
  const closed = ['closed', 'cancelled', 'rejected'].includes(i.status);
  const validated = pfe.documents.validated.length;
  const total = pfe.documents.required.length;
  const kinds = [...pfe.documents.required];
  if (pfe.evaluationSheet.opensOn && !kinds.includes(pfe.evaluationSheet.documentCode)) kinds.push(pfe.evaluationSheet.documentCode);

  const upload = async (kind: string, f: File) => {
    setBusy(kind);
    try {
      await apiUploadInternshipDocument(i.id, kind as never, f.name, await readAsBase64(f));
      toast(t('Document sent for review'), 'success');
      onChanged();
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setBusy(null);
    }
  };
  const open = (d: InternshipDocument) => apiOpenInternshipDocumentLink(d).catch((e) => toast(explainInternshipError(t, (e as Error).message), 'error'));

  return (
    <>
      <PageHeading eyebrow={t('Step {n} · {label}', { n: 1, label: t('File') })} title={t('File and documents')}
        lede={t('File the documents of your internship. The administration checks them one by one.')} />
      <div className="flex flex-wrap items-start gap-5">
        <div className="flex min-w-0 flex-[3_1_480px] flex-col gap-5">
          <Card title={t('Nature of your internship')} description={t('Chosen when you declared the internship; it sets the documents and steps asked of you.')}>
            <div className="flex items-start gap-3 rounded-[14px] border-2 border-brand-600 bg-brand-500/5 p-4 dark:bg-brand-500/10">
              <span aria-hidden className="mt-0.5 h-5 w-5 flex-none rounded-full border-[6px] border-brand-600 bg-white" />
              <span className="flex flex-col gap-1">
                <span className="text-[15px] font-semibold">{i.typeLabel ?? t('Internship')}</span>
                <span className="text-[13.5px] leading-snug text-surface-600 dark:text-surface-400">
                  {t('Expected duration: {min} to {max} months.', { min: pfe.durationMonths.min, max: pfe.durationMonths.max })}
                </span>
              </span>
            </div>
          </Card>
          <Card title={t('Documents to file')} aside={<span className="text-[13px] text-surface-600 dark:text-surface-400">{t('PDF, JPG or PNG')}</span>}>
            {kinds.length === 0 ? <p className="text-sm text-surface-600 dark:text-surface-400">{t('This internship type requires no document.')}</p> : (
              <div>
                {kinds.map((k, idx) => {
                  const d = currentDoc(docs, k);
                  const st = pfe.documents.required.includes(k) ? docState(pfe, k) : d ? (d.reviewStatus ?? 'pending') : 'missing';
                  const versions = docs.filter((x) => x.kind === k).length;
                  const mayUpload = !closed && st !== 'pending';
                  return (
                    <ItemRow key={k} first={idx === 0} icon={<FileText size={19} aria-hidden />}
                      title={documentKindText(t, k)}
                      detail={d ? `${d.filename} · ${formatDate(d.createdAt.slice(0, 10))}${versions > 1 ? ` · ${t('version {n}', { n: versions })}` : ''}` : t('Not filed yet')}
                      right={
                        <span className="flex flex-wrap items-center gap-2">
                          <DocPill state={st} />
                          {d && <button type="button" className={btn('ghost', true)} onClick={() => void open(d)}>{t('Open')}</button>}
                          {mayUpload && <FileButton label={st === 'missing' ? t('File') : t('Replace')} primary={st === 'missing' || st === 'rejected'} busy={busy === k}
                            confirmText={st === 'validated' ? t('This document is already validated. Replacing it sends it back for review and the assignment letter will be regenerated.') : undefined}
                            onFile={(f) => void upload(k, f)} />}
                        </span>
                      }>
                      {st === 'rejected' && d?.reviewReason && (
                        <div className="ml-[52px] rounded-[10px] bg-red-50 px-3.5 py-2.5 text-sm leading-snug dark:bg-red-500/10">
                          <strong className="text-red-700 dark:text-red-300">{t('Reason for rejection:')}</strong> {d.reviewReason}
                        </div>
                      )}
                    </ItemRow>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
        <div className="flex min-w-0 flex-[2_1_340px] flex-col gap-5">
          <Card title={t('Assignment letter')} aside={pfe.letterDocumentId ? <Pill tone="success">{t('Available')}</Pill> : <Pill tone="neutral" locked>{t('Not available yet')}</Pill>}>
            {pfe.letterDocumentId ? (
              <>
                <p className="text-[14.5px] leading-normal text-surface-600 dark:text-surface-400">{t('Your assignment letter is ready. It cannot be modified.')}</p>
                {pfe.letterNeedsRegeneration && <Pill tone="warning">{t('To regenerate: a validated document was replaced')}</Pill>}
                <button type="button" className={btn('primary')} onClick={() => apiOpenAssignmentLetter(i.id).catch((e) => toast(explainInternshipError(t, (e as Error).message), 'error'))}><Download size={16} aria-hidden />{t('Download the letter')}</button>
              </>
            ) : (
              <>
                <p className="text-[14.5px] leading-normal text-surface-600 dark:text-surface-400">{t('It is generated automatically once all your documents are validated.')}</p>
                <div className="flex items-center gap-3">
                  <span className="flex-none text-sm text-surface-600 dark:text-surface-400">{t('Documents validated')} <strong className="text-surface-900 dark:text-surface-50">{t('{n} of {total}', { n: validated, total })}</strong></span>
                  <Meter value={validated} max={total} label={t('Documents validated')} />
                </div>
              </>
            )}
          </Card>
          <Card title={t('How does it work?')}>
            <ol className="flex list-none flex-col gap-3">
              {[t('Check the nature of your internship.'), t('File each requested document (PDF, JPG or PNG).'), t('The administration checks your documents. If one is rejected, the reason is shown and you can file it again.'), t('Once everything is validated, your assignment letter is available here.')].map((line, n) => (
                <li key={n} className="flex items-start gap-3 text-[14.5px] leading-snug">
                  <span className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-surface-100 text-[13px] font-semibold text-surface-600 dark:bg-surface-800 dark:text-surface-300">{n + 1}</span>
                  {line}
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </>
  );
}

function DocPill({ state }: { state: 'validated' | 'pending' | 'rejected' | 'missing' }) {
  const { t } = useI18n();
  if (state === 'validated') return <Pill tone="success">{t('Validated')}</Pill>;
  if (state === 'pending') return <Pill tone="warning">{t('Awaiting review')}</Pill>;
  if (state === 'rejected') return <Pill tone="danger">{t('Rejected')}</Pill>;
  return <Pill tone="neutral" icon={false}>{t('To file')}</Pill>;
}

/** A file picker as a button (keyboard-reachable, the native input hidden), with an optional confirmation. */
function FileButton({ label, primary, busy, confirmText, onFile }: { label: string; primary?: boolean; busy: boolean; confirmText?: string; onFile: (f: File) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const { t } = useI18n();
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <input ref={ref} type="file" className="sr-only" tabIndex={-1} aria-hidden accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} />
      <button type="button" className={btn(primary ? 'primary' : 'secondary', true)} disabled={busy} onClick={() => (confirmText ? setConfirm(true) : ref.current?.click())}>
        <Upload size={15} aria-hidden />{label}
      </button>
      {confirm && (
        <div role="alertdialog" aria-label={label} className="basis-full rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm dark:border-amber-500/30 dark:bg-amber-500/10">
          <p>{confirmText}</p>
          <div className="mt-2 flex gap-2">
            <button type="button" className={btn('secondary', true)} onClick={() => setConfirm(false)}>{t('Cancel')}</button>
            <button type="button" className={btn('primary', true)} onClick={() => { setConfirm(false); ref.current?.click(); }}>{t('Choose the new file')}</button>
          </div>
        </div>
      )}
    </>
  );
}

// ===================================================================================
// Formulaire PFE
// ===================================================================================

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function StudentPfeForm({ dossier, onChanged }: { dossier: PfeDossier; onChanged: () => void }) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const { internship: i, pfe } = dossier;
  const editable = FORM_OPEN.includes(i.status);
  const [f, setF] = useState({
    company: i.company ?? '', subject: i.subject ?? '', startDate: i.startDate, endDate: i.endDate,
    firstName: pfe.companySupervisor.firstName ?? '', lastName: pfe.companySupervisor.lastName ?? '', email: pfe.companySupervisor.email ?? '',
    phone: pfe.companySupervisor.phone ?? '', position: pfe.companySupervisor.position ?? '',
  });
  const [busy, setBusy] = useState<null | 'draft' | 'submit'>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  useEffect(() => {
    const q = f.company.trim();
    if (!editable || q.length < 2) { setSuggestions([]); return; }
    const timer = setTimeout(() => { apiSuggestCompanies(q).then(setSuggestions).catch(() => setSuggestions([])); }, 250);
    return () => clearTimeout(timer);
  }, [f.company, editable]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  const order = !!f.startDate && !!f.endDate && f.endDate < f.startDate;
  const period = order ? null : checkPeriod(f.startDate, f.endDate, pfe.durationMonths);
  const months = monthsBetween(f.startDate, f.endDate);
  const periodText = order ? t('The end date must be after the start date.')
    : period === 'too_short' ? t('The internship period must last at least {min} months.', { min: pfe.durationMonths.min })
      : period === 'too_long' ? t('The internship period must last at most {max} months.', { max: pfe.durationMonths.max }) : null;
  const periodOk = !!f.startDate && !!f.endDate && !order && !period;
  const emailOk = EMAIL_RE.test(f.email.trim());
  const complete = [f.company, f.subject, f.firstName, f.lastName, f.email, f.phone, f.position].every((v) => v.trim()) && periodOk && emailOk;
  const docsOk = allDocsValidated(pfe);
  const maySubmit = i.nextStatuses.includes('submitted') || (i.status === 'rejected' && i.nextStatuses.includes('draft'));

  const payload = () => ({
    company: f.company.trim(), subject: f.subject.trim(), startDate: f.startDate, endDate: f.endDate,
    companySupervisor: { firstName: f.firstName.trim(), lastName: f.lastName.trim(), email: f.email.trim(), phone: f.phone.trim(), position: f.position.trim() },
  });
  const save = async (submit: boolean) => {
    setBusy(submit ? 'submit' : 'draft');
    try {
      await apiSavePfeForm(i.id, payload());
      if (submit) {
        if (i.status === 'rejected') await apiTransitionInternship(i.id, { status: 'draft' });
        await apiTransitionInternship(i.id, { status: 'submitted' });
      }
      toast(submit ? t('Form submitted') : t('Draft saved'), 'success');
      onChanged();
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setBusy(null);
    }
  };

  if (!editable) {
    const sup = [pfe.companySupervisor.firstName, pfe.companySupervisor.lastName].filter(Boolean).join(' ');
    return (
      <>
        <PageHeading eyebrow={t('Step {n} · {label}', { n: 2, label: t('PFE form') })} title={t('PFE form')}
          lede={AFTER_APPROVAL.includes(i.status) ? t('Your form was validated by the administration.') : t('Your form was submitted. The administration is reviewing it.')} />
        <Card title={t('My form')} aside={AFTER_APPROVAL.includes(i.status) ? <Pill tone="success">{t('Validated')}</Pill> : <Pill tone="warning">{t('Under review')}</Pill>}>
          <KeyValues rows={[
            { k: t('Host company'), v: i.company },
            { k: t('Speciality'), v: pfe.speciality ?? '—' },
            { k: t('PFE subject'), v: i.subject },
            { k: t('Period'), v: `${formatDate(i.startDate)} → ${formatDate(i.endDate)}` },
            { k: t('Company supervisor'), v: sup ? `${sup}${pfe.companySupervisor.position ? ` · ${pfe.companySupervisor.position}` : ''}` : '—' },
            { k: t('Professional e-mail'), v: pfe.companySupervisor.email ?? '—' },
            { k: t('Phone'), v: pfe.companySupervisor.phone ?? '—' },
            { k: t('Supervisor account'), v: pfe.companySupervisor.hasAccount ? t('Created') : t('Created when the request is approved') },
          ]} />
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeading eyebrow={t('Step {n} · {label}', { n: 2, label: t('PFE form') })} title={t('PFE form')}
        lede={t('Fill in your company, your subject and your company supervisor. Every field is required.')} />
      {i.status === 'rejected' && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800 dark:bg-red-500/10 dark:text-red-200">{t('Your request was returned. Correct the form, then submit it again.')}</p>}
      <form className="flex flex-wrap items-start gap-5" onSubmit={(e) => { e.preventDefault(); if (complete && maySubmit) void save(true); }}>
        <div className="flex min-w-0 flex-[3_1_480px] flex-col gap-5">
          <Card title={t('1. The internship')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('Host company')} className="sm:col-span-2">
                <input className={fieldCls} value={f.company} onChange={set('company')} required maxLength={200} list="pfe-company-suggestions" autoComplete="off" />
              </Field>
              <datalist id="pfe-company-suggestions">{suggestions.map((c) => <option key={c} value={c} />)}</datalist>
              <Field label={t('Speciality')} hint={t('From your academic record. Not editable.')} className="sm:col-span-2">
                <span className="relative">
                  <input className={`${fieldCls} pr-10`} value={pfe.speciality ?? t('Taken from your academic record when you submit')} disabled readOnly />
                  <Lock size={16} className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-surface-500" aria-hidden />
                </span>
              </Field>
              <Field label={t('PFE subject')} className="sm:col-span-2">
                <input className={fieldCls} value={f.subject} onChange={set('subject')} required maxLength={300} />
              </Field>
              <Field label={t('Start date')}>
                <input className={fieldCls} type="date" value={f.startDate} onChange={set('startDate')} required aria-describedby="pfe-period" />
              </Field>
              <Field label={t('End date')}>
                <input className={fieldCls} type="date" value={f.endDate} onChange={set('endDate')} required aria-describedby="pfe-period" aria-invalid={!!periodText} />
              </Field>
              <p id="pfe-period" role={periodText ? 'alert' : undefined}
                className={`text-[13.5px] sm:col-span-2 ${periodText ? 'font-medium text-red-700 dark:text-red-300' : 'text-surface-600 dark:text-surface-400'}`}>
                {periodText ?? (months ? t('Duration: {n} months — within the {min} to {max} months expected.', { n: months, min: pfe.durationMonths.min, max: pfe.durationMonths.max }) : t('Between {min} and {max} months', pfe.durationMonths))}
              </p>
            </div>
          </Card>
          <Card title={t('2. Company supervisor')} description={t('The person who follows you in the company.')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('Last name')}><input className={fieldCls} value={f.lastName} onChange={set('lastName')} required maxLength={80} autoComplete="off" /></Field>
              <Field label={t('First name')}><input className={fieldCls} value={f.firstName} onChange={set('firstName')} required maxLength={80} autoComplete="off" /></Field>
              <Field label={t('Professional e-mail')} error={f.email && !emailOk ? t('Check the address: the account link is sent there.') : undefined}>
                <input className={fieldCls} type="email" value={f.email} onChange={set('email')} required maxLength={200} autoComplete="off" />
              </Field>
              <Field label={t('Phone')}><input className={fieldCls} value={f.phone} onChange={set('phone')} required maxLength={40} autoComplete="off" /></Field>
              <Field label={t('Position')} className="sm:col-span-2"><input className={fieldCls} value={f.position} onChange={set('position')} required maxLength={120} /></Field>
            </div>
            <div className="flex items-start gap-3 rounded-xl bg-brand-500/5 p-4 dark:bg-brand-500/10">
              <Info size={18} className="mt-0.5 flex-none text-brand-700 dark:text-brand-300" aria-hidden />
              <p className="text-[14px] leading-snug"><strong>{t('An account will be created for your supervisor.')}</strong> {t('When the form is validated, the platform creates their account and e-mails them a link to set their password.')}</p>
            </div>
            <div className="flex flex-wrap justify-end gap-2.5">
              <button type="button" className={btn('secondary')} disabled={!!busy || !!periodText} onClick={() => void save(false)}>{t('Save the draft')}</button>
              {maySubmit && <button type="submit" className={btn('primary')} disabled={!!busy || !complete}>{t('Submit the form')}</button>}
            </div>
          </Card>
        </div>
        <div className="flex min-w-0 flex-[2_1_300px] flex-col gap-5">
          <Card title={t('To check before sending')}>
            <div className="flex flex-col gap-3.5">
              <Condition state={docsOk ? 'met' : 'waiting'} title={t('File validated')} detail={docsOk ? t('Your {n} documents are validated.', { n: pfe.documents.required.length }) : t('{n} of {total} validated', { n: pfe.documents.validated.length, total: pfe.documents.required.length })} />
              <Condition state={pfe.speciality ? 'met' : 'waiting'} title={t('Speciality filled in')} detail={pfe.speciality ?? t('Taken from your academic record when you submit')} />
              <Condition state={periodOk ? 'met' : 'unmet'} title={t('Period of {min} to {max} months', pfe.durationMonths)} detail={periodOk ? t('The duration entered is compliant.') : t('Change the internship dates.')} />
              <Condition state={emailOk ? 'met' : 'unmet'} title={t('Supervisor e-mail')} detail={t('Check the address: the account link is sent there.')} />
            </div>
          </Card>
        </div>
      </form>
    </>
  );
}

// ===================================================================================
// Journal de stage
// ===================================================================================

export function StudentJournal({ dossier, onChanged }: { dossier: PfeDossier; onChanged: () => void }) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const { internship: i, pfe } = dossier;
  const [entries, setEntries] = useState<PfeJournalEntry[] | null>(null);
  const [date, setDate] = useState(today());
  const load = useCallback(() => apiListJournal(i.id).then((r) => setEntries(r.entries)).catch(() => setEntries([])), [i.id]);
  useEffect(() => { void load(); }, [load]);
  const running = RUNNING.includes(i.status);
  const entry = entries?.find((e) => e.entryDate === date) ?? null;
  const fmtLong = (iso: string) => formatDate(`${iso}T12:00:00Z`, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const fmtShort = (iso: string) => formatDate(`${iso}T12:00:00Z`, { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

  return (
    <>
      <PageHeading eyebrow={t('Daily follow-up')} title={t('Internship journal')}
        lede={t('One entry per working day. Your supervisors read and validate it, and it counts in your progress.')} />
      <div className="flex flex-wrap items-start gap-5">
        <div className="flex min-w-0 flex-[3_1_480px] flex-col gap-5">
          {entries === null ? <LoadingState /> : (
            <JournalForm key={`${date}-${entry?.id ?? 'new'}`} title={t('Journal of {date}', { date: fmtLong(date) })} date={date} entry={entry} pfe={pfe} running={running}
              onSaved={async (input) => {
                try {
                  if (entry) await apiUpdateJournalEntry(i.id, entry.id, input);
                  else await apiCreateJournalEntry(i.id, { entryDate: date, ...input });
                  toast(t('Journal entry saved'), 'success');
                  await load();
                  onChanged();
                } catch (e) {
                  toast(explainInternshipError(t, (e as Error).message), 'error');
                }
              }} />
          )}
        </div>
        <div className="flex min-w-0 flex-[2_1_340px] flex-col gap-5">
          <JournalCalendar calendar={pfe.progress.calendar} selected={date} onPick={setDate} start={i.startDate} end={i.endDate} />
          <Card title={t('Latest entries')}>
            {!entries || entries.length === 0 ? <p className="text-sm text-surface-600 dark:text-surface-400">{t('No journal entry yet.')}</p> : (
              <div>
                {entries.slice(0, 5).map((e, n) => (
                  <button key={e.id} type="button" onClick={() => setDate(e.entryDate)}
                    className={`flex w-full flex-col gap-1 py-3 text-left ${n ? 'border-t border-surface-200 dark:border-surface-800' : ''}`}>
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[14.5px] font-semibold">{cap(fmtShort(e.entryDate))}{e.workMode ? ` · ${e.workMode === 'remote' ? t('Remote') : t('On site')}` : ''}</span>
                      <EntryPill status={e.status} />
                    </span>
                    <span className="line-clamp-2 text-[13.5px] text-surface-600 dark:text-surface-400">{e.tasks}</span>
                  </button>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}

function EntryPill({ status }: { status: string }) {
  const { t } = useI18n();
  if (status === 'approved') return <Pill tone="success">{t('Validated')}</Pill>;
  if (status === 'needs_revision') return <Pill tone="danger">{t('To revise')}</Pill>;
  return <Pill tone="warning">{t('Awaiting validation')}</Pill>;
}

function JournalForm({ title, date, entry, pfe, running, onSaved }: {
  title: string; date: string; entry: PfeJournalEntry | null; pfe: PfeOverview; running: boolean;
  onSaved: (input: { tasks: string; difficulties?: string; skills: string; workMode: 'on_site' | 'remote'; milestoneIds: string[] }) => Promise<void>;
}) {
  const { t } = useI18n();
  const [mode, setMode] = useState<'on_site' | 'remote'>(entry?.workMode ?? 'on_site');
  const [tasks, setTasks] = useState(entry?.tasks ?? '');
  const [difficulties, setDifficulties] = useState(entry?.difficulties ?? '');
  const [skills, setSkills] = useState<string[]>(() => (entry?.skills ?? '').split(/[,;\n]/).map((s) => s.trim()).filter(Boolean));
  const [skill, setSkill] = useState('');
  const [milestones, setMilestones] = useState<string[]>(entry?.milestoneIds ?? []);
  const [saving, setSaving] = useState(false);
  const readOnly = entry ? !entry.editable : !running;
  const open = pfe.progress.milestones.filter((m) => !m.reached || milestones.includes(m.id));
  const addSkill = () => {
    const v = skill.trim();
    if (v && !skills.includes(v)) setSkills([...skills, v]);
    setSkill('');
  };
  const submit = async () => {
    setSaving(true);
    await onSaved({ tasks: tasks.trim(), difficulties: difficulties.trim() || undefined, skills: skills.join(', '), workMode: mode, milestoneIds: milestones });
    setSaving(false);
  };
  const status = entry ? <EntryPill status={entry.status} /> : date === today() && running ? <Pill tone="warning">{t('To fill in today')}</Pill> : undefined;

  if (readOnly && !entry) {
    return (
      <Card title={title} aside={status}>
        <p className="text-sm text-surface-600 dark:text-surface-400">{running ? t('No entry for this day.') : t('The journal opens when the internship starts.')}</p>
      </Card>
    );
  }
  return (
    <Card title={title} aside={status}>
      <form className="flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); if (!readOnly && tasks.trim() && skills.length) void submit(); }}>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold" id="journal-mode">{t('Work mode')}</span>
          {readOnly ? <span className="text-[14.5px]">{mode === 'remote' ? t('Remote') : t('On site')}</span>
            : <Segmented label={t('Work mode')} value={mode} onChange={setMode} options={[{ value: 'on_site', label: t('On site') }, { value: 'remote', label: t('Remote') }]} />}
        </div>
        {open.length > 0 && (
          <fieldset className="flex flex-col gap-1.5" disabled={readOnly}>
            <legend className="mb-1.5 text-sm font-semibold">{t('Milestone of the specifications concerned')}</legend>
            <div className="flex flex-wrap gap-2">
              {open.map((m) => {
                const on = milestones.includes(m.id);
                return (
                  <button key={m.id} type="button" aria-pressed={on} disabled={readOnly}
                    onClick={() => setMilestones(on ? milestones.filter((x) => x !== m.id) : [...milestones, m.id])}
                    className={`min-h-[40px] rounded-xl border px-3 text-[13.5px] font-medium transition ${on ? 'border-brand-600 bg-brand-500/10 text-brand-700 dark:text-brand-300' : 'border-surface-200 text-surface-700 hover:bg-surface-50 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800'}`}>
                    {m.title}
                  </button>
                );
              })}
            </div>
            <span className="text-[13px] text-surface-600 dark:text-surface-400">{t('The milestone counts in the computation of your progress.')}</span>
          </fieldset>
        )}
        <Field label={t('Tasks carried out')}>
          <textarea className={areaCls} rows={4} value={tasks} onChange={(e) => setTasks(e.target.value)} required maxLength={4000} readOnly={readOnly} />
        </Field>
        <Field label={t('Difficulties encountered')}>
          <textarea className={areaCls} rows={3} value={difficulties} onChange={(e) => setDifficulties(e.target.value)} maxLength={4000} readOnly={readOnly} />
        </Field>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="journal-skill" className="text-sm font-semibold">{t('Skills acquired')}</label>
          <div className="flex min-h-[46px] flex-wrap items-center gap-2 rounded-xl border border-surface-200 px-2.5 py-1.5 dark:border-surface-700">
            {skills.map((s) => (
              <span key={s} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-surface-100 pl-2.5 pr-1 text-[13.5px] font-medium dark:bg-surface-800">
                {s}
                {!readOnly && <button type="button" className="flex h-6 w-6 items-center justify-center rounded-md hover:bg-surface-200 dark:hover:bg-surface-700" aria-label={t('Remove {name}', { name: s })} onClick={() => setSkills(skills.filter((x) => x !== s))}><X size={13} aria-hidden /></button>}
              </span>
            ))}
            {!readOnly && (
              <input id="journal-skill" value={skill} onChange={(e) => setSkill(e.target.value)} maxLength={80}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addSkill(); } }} onBlur={addSkill}
                placeholder={skills.length ? '' : t('Type a skill, then Enter')} className="h-8 min-w-[8rem] flex-1 bg-transparent text-[14.5px] outline-none" />
            )}
          </div>
        </div>
        {entry?.feedback && <p className="rounded-xl bg-surface-50 px-4 py-3 text-sm dark:bg-surface-800/60"><strong>{t('Feedback')} :</strong> {entry.feedback}</p>}
        {entry && entry.comments.length > 0 && (
          <ul className="flex flex-col gap-1.5 border-l-2 border-surface-200 pl-3 text-[13.5px] dark:border-surface-700">
            {entry.comments.map((c) => <li key={c.id}><strong>{c.authorName ?? '—'}</strong> : {c.body}</li>)}
          </ul>
        )}
        {!readOnly && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-[13px] text-surface-600 dark:text-surface-400">{t('Editable for {hours} hours, until your supervisor validates it.', { hours: pfe.journal.editWindowHours })}</span>
            <button type="submit" className={btn('primary')} disabled={saving || !tasks.trim() || !skills.length}>{entry ? t('Save the changes') : t('Save the entry')}</button>
          </div>
        )}
        {readOnly && entry && <span className="inline-flex items-center gap-1.5 text-[13px] text-surface-600 dark:text-surface-400"><Lock size={13} aria-hidden />{t('This entry is locked.')}</span>}
      </form>
    </Card>
  );
}

/** A month of working days: filled / not filled / today, Monday first; a day opens its entry. */
function JournalCalendar({ calendar, selected, onPick, start, end }: { calendar: PfeOverview['progress']['calendar']; selected: string; onPick: (d: string) => void; start: string; end: string }) {
  const { t, formatDate } = useI18n();
  const status = useMemo(() => new Map(calendar.map((c) => [c.date, c.status])), [calendar]);
  const [month, setMonth] = useState(() => (selected || today()).slice(0, 7));
  const [y, m] = month.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7;
  const iso = (d: number) => `${month}-${String(d).padStart(2, '0')}`;
  const inMonth = calendar.filter((c) => c.date.startsWith(month) && c.status !== 'upcoming');
  const filled = inMonth.filter((c) => c.status === 'filled').length;
  const shift = (n: number) => { const d = new Date(Date.UTC(y, m - 1 + n, 1)); setMonth(d.toISOString().slice(0, 7)); };
  const canPrev = month > start.slice(0, 7);
  const canNext = month < end.slice(0, 7) && month < today().slice(0, 7);
  const title = formatDate(first, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  // 1 January 2024 was a Monday: seven narrow weekday names, Monday first, in the interface language.
  const weekdays = Array.from({ length: 7 }, (_, n) => formatDate(new Date(Date.UTC(2024, 0, 1 + n)), { weekday: 'narrow', timeZone: 'UTC' }));
  const td = today();
  return (
    <Card title={<span className="capitalize">{title}</span>} aside={
      <span className="flex items-center gap-1">
        <span className="mr-2 text-[13.5px] text-surface-600 dark:text-surface-400">{t('{n} days of {total}', { n: filled, total: inMonth.length })}</span>
        <button type="button" className={btn('ghost', true, 'h-9 w-9 px-0')} aria-label={t('Previous month')} disabled={!canPrev} onClick={() => shift(-1)}><ChevronLeft size={16} aria-hidden /></button>
        <button type="button" className={btn('ghost', true, 'h-9 w-9 px-0')} aria-label={t('Next month')} disabled={!canNext} onClick={() => shift(1)}><ChevronRight size={16} aria-hidden /></button>
      </span>
    }>
      <div className="grid grid-cols-7 gap-1.5 text-center" role="grid" aria-label={t('Journal calendar')}>
        {weekdays.map((w, n) => <span key={n} aria-hidden className="text-[12px] font-semibold text-surface-500">{w}</span>)}
        {Array.from({ length: lead }, (_, n) => <span key={`e${n}`} />)}
        {Array.from({ length: days }, (_, n) => {
          const d = iso(n + 1);
          const st = status.get(d);
          const isToday = d === td;
          const cls = st === 'filled' ? 'bg-emerald-50 font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
            : st === 'missing' ? 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300'
              : 'text-surface-500';
          const pickable = st === 'filled' || st === 'missing' || isToday;
          return (
            <button key={d} type="button" disabled={!pickable} onClick={() => onPick(d)} aria-pressed={selected === d}
              aria-label={`${d} — ${st === 'filled' ? t('filled') : st === 'missing' ? t('missing') : isToday ? t('Today') : ''}`}
              className={`flex h-10 items-center justify-center rounded-lg text-[13.5px] ${cls} ${isToday ? 'ring-2 ring-brand-600' : ''} ${selected === d ? 'outline outline-2 outline-offset-1 outline-surface-900 dark:outline-surface-50' : ''} disabled:cursor-default`}>
              {n + 1}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-4 text-[12.5px] text-surface-600 dark:text-surface-400">
        <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-3 w-3 rounded bg-emerald-200 dark:bg-emerald-500/40" />{t('Filled')}</span>
        <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-3 w-3 rounded bg-red-200 dark:bg-red-500/40" />{t('Not filled')}</span>
        <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-3 w-3 rounded ring-2 ring-brand-600" />{t('Today')}</span>
      </div>
    </Card>
  );
}

/** The student space's sub-navigation (the design's sidebar), in order. */
export const STUDENT_TABS = [
  { key: 'overview', label: msg('My internship'), icon: <Home size={18} aria-hidden /> },
  { key: 'dossier', label: msg('File and documents'), icon: <FolderOpen size={18} aria-hidden /> },
  { key: 'form', label: msg('PFE form'), icon: <FileText size={18} aria-hidden /> },
  { key: 'journal', label: msg('Internship journal'), icon: <BookOpen size={18} aria-hidden /> },
  { key: 'all', label: msg('All my internships'), icon: <CalendarDays size={18} aria-hidden /> },
] as const;
