import { useCallback, useEffect, useRef, useState } from 'react';
import { useStagesAccess } from './stages-access';
import {
  AlertTriangle, CalendarDays, CheckCircle2, Circle, Clock, FileText, Gavel, Loader2, Lock, MessageSquare, RefreshCw, ShieldCheck,
  Target, Unlock, Upload, UserPlus, XCircle,
} from 'lucide-react';
import {
  apiCommentJournal,
  apiCreateJournalEntry,
  apiCreateMilestone,
  apiDecideDefense,
  apiDecideSupervision,
  apiDeleteMilestone,
  apiListInternshipDocuments,
  apiListJournal,
  apiLockPv,
  apiOpenAssignmentLetter,
  apiOpenInternshipDocumentLink,
  apiOpenPvPdf,
  apiPfeOverview,
  apiRegenerateAssignmentLetter,
  apiReopenPv,
  apiRequestMidTermDefense,
  apiRequestSupervision,
  apiReviewInternshipDocument,
  apiReviewInternshipLogbookEntry,
  apiSavePfeForm,
  apiSavePvRow,
  apiScheduleFinalDefense,
  apiSetCompanyAuthorization,
  apiSetPvJury,
  apiSuggestCompanies,
  apiSupervisionCapacity,
  apiLockJournal,
  apiUnlockJournal,
  apiUpdateJournalEntry,
  apiUploadInternshipDocument,
  apiValidateAllJournal,
  apiValidateMilestone,
  apiWithdrawSupervision,
  Internship,
  InternshipDocument,
  JuryMember,
  PfeDefense,
  PfeJournalEntry,
  PfeOverview,
  PfeProgress,
  PfePv,
  PfePvRow,
  SupervisionRequest,
  PV_JURY_ROLES,
  PvJuryRole,
  TeacherCapacity,
} from '../../api';
import { Badge } from '../ui/Badge';
import { Modal } from '../ui/Modal';
import { EntityPicker } from '../EntityPicker';
import { useToast } from '../../toast';
import { msg, useI18n, type TranslationKey } from '../../i18n';
import { documentKindText, explainInternshipError } from './labels';
import { PFE_PHASE_LABEL, PV_ROLE_LABEL, pfeBlockerText } from './pfeLabels';
import { readAsBase64 } from './Modals';

/** Who is looking. Only decides what is OFFERED; every route is gated server-side. */
export type PfeViewer = 'staff' | 'student' | 'supervisor' | 'company' | 'jury' | 'readonly';

const CLOSED = ['closed', 'cancelled', 'withdrawn'];
const todayIso = () => new Date().toISOString().slice(0, 10);
const RUNNING = ['planned', 'ready', 'in-progress'];

/**
 * The PFE workflow inside the internship sheet: the student's dossier (documents,
 * replacement, assignment letter), the PFE form, supervision, follow-up (tasks,
 * daily journal, progress, company authorization, follow-up defense) and the
 * final defense with its jury PV. Rendered only for an internship whose type
 * follows the workflow; each block states where it stands and the next action.
 */
export function PfePanel({ internship, viewer, onChanged }: {
  internship: Internship;
  viewer: PfeViewer;
  /** Kept for callers; the PV / journal powers below come from stages permissions. */
  isAdmin?: boolean;
  onChanged: () => void;
}) {
  const { t, formatDate } = useI18n();
  const { has } = useStagesAccess();
  const mayValidatePv = has('stages.pv.validate');
  const toast = useToast();
  const [pfe, setPfe] = useState<PfeOverview | null>(null);
  const [docs, setDocs] = useState<InternshipDocument[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [modal, setModal] = useState<null | 'form' | 'propose' | 'jury' | 'final' | 'journal' | 'milestone' | 'midterm'>(null);
  const [ask, setAsk] = useState<null | { title: string; run: (reason: string) => Promise<unknown> }>(null);
  const [journalKey, setJournalKey] = useState(0);

  const load = useCallback(async () => {
    try {
      const [overview, list] = await Promise.all([apiPfeOverview(internship.id), apiListInternshipDocuments(internship.id).catch(() => [] as InternshipDocument[])]);
      setPfe(overview);
      setDocs(list);
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    }
  }, [internship.id, t, toast]);
  useEffect(() => { void load(); }, [load]);

  /** Resolves true on success: a dialog closes only then, so a refused save keeps what was typed (QA C1). */
  const act = async (key: string, fn: () => Promise<unknown>, ok?: string): Promise<boolean> => {
    setBusy(key);
    try {
      await fn();
      if (ok) toast(ok, 'success');
      await load();
      setJournalKey((k) => k + 1);
      onChanged();
      return true;
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
      return false;
    } finally {
      setBusy(null);
    }
  };
  const closeOnSuccess = (ok: boolean) => { if (ok) setModal(null); };

  if (!pfe) return <div className="flex items-center gap-2 text-sm text-surface-500" role="status"><Loader2 size={14} className="animate-spin" aria-hidden /> {t('Loading…')}</div>;

  const staff = viewer === 'staff';
  const status = internship.status;
  const closed = CLOSED.includes(status);
  const midTerm = pfe.defenses.find((d) => d.kind === 'mid_term' && d.status !== 'withdrawn');
  const final = pfe.defenses.find((d) => d.kind === 'final' && d.status !== 'cancelled');
  const pendingReq = pfe.supervisionRequests.filter((r) => r.status === 'pending');
  const myRow = pfe.viewerTeacherId ? pfe.pv?.rows.find((r) => r.teacherId === String(pfe.viewerTeacherId)) : undefined;
  const mayUpload = (viewer === 'student' || staff) && !closed && status !== 'rejected';
  // Follow-up and closing acts belong to a stage that exists: not to a request still under review (QA L1).
  const approvedOn = !['draft', 'submitted', 'under_review', 'rejected'].includes(status);
  const startedOn = ['in-progress', 'suspended', 'completed', 'evaluated'].includes(status);
  const mayAddTask = (viewer === 'student' || viewer === 'supervisor' || staff) && !closed;
  // QA L5/C8: the company supervisor always holds the button, the academic supervisor when the school
  // allows it; only once the stage has started (QA L10), as the server checks.
  const taskValidator = viewer === 'company' || staff || (viewer === 'supervisor' && !!pfe.tasks?.academicMayValidate);
  const tasksOpen = ['in-progress', 'suspended', 'completed'].includes(status);
  const mayValidateTask = taskValidator && tasksOpen;
  // Who validates the daily journal — the same callers as the server's review route: the office,
  // the academic supervisor, the company supervisor when the school allows it. Without it every
  // entry stayed « awaiting », so the `logbook` requirement to complete the stage was never met.
  const mayReviewJournal = !closed && (staff
    || (viewer === 'supervisor' && has('stages.journal.validate'))
    || (viewer === 'company' && pfe.journal.companyMayValidate && has('stages.journal.validate')));
  const current = (kind: string) => docs.filter((d) => d.kind === kind && !d.supersededAt).sort((a, b) => Number(b.id) - Number(a.id))[0];
  const versions = (kind: string) => docs.filter((d) => d.kind === kind).length;

  // Matching exists for every stage; only the rest of this panel is PFE-specific.
  const supervisionBlock = (
    <Block title={t('Academic supervision')} icon={<ShieldCheck size={15} aria-hidden />}
      hint={t('One validated academic supervisor per internship. Any change is a new proposal validated by the administration.')}>
      <p className="text-sm">{internship.supervisorTeacherName ? t('Supervised by {name}', { name: internship.supervisorTeacherName }) : t('No academic supervisor yet')}</p>
      {pfe.supervisionRequests.length > 0 && (
        <ul className="mt-2 space-y-1 text-sm">
          {pfe.supervisionRequests.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2">
              <Badge tone={r.status === 'validated' ? 'success' : r.status === 'pending' ? 'warning' : 'neutral'}>{t(REQ_STATUS[r.status])}</Badge>
              <span>{r.teacherName ?? '—'}</span>
              <span className="text-xs text-surface-500">{t(INITIATOR[r.initiator])}</span>
              {staff && r.status === 'pending' && (
                <>
                  <button type="button" className="btn-primary px-2 py-1 text-xs" disabled={!!busy} onClick={() => void act(`sv-${r.id}`, () => apiDecideSupervision(r.id, 'validated'), t('Supervision validated'))}>{t('Validate')}</button>
                  <button type="button" className="btn-danger px-2 py-1 text-xs" disabled={!!busy} onClick={() => setAsk({ title: t('Why is this supervision refused?'), run: (reason) => apiDecideSupervision(r.id, 'rejected', reason) })}>{t('Reject')}</button>
                </>
              )}
              {viewer === 'student' && r.status === 'pending' && r.initiator === 'student' && (
                <button type="button" className="text-xs font-semibold text-surface-600 hover:underline dark:text-surface-300" onClick={() => void act(`sw-${r.id}`, () => apiWithdrawSupervision(r.id))}>{t('Withdraw')}</button>
              )}
            </li>
          ))}
        </ul>
      )}
      {((viewer === 'student' && pfe.phases.matching && pfe.matching.studentToTeacher && !pendingReq.some((r) => r.initiator === 'student') && status !== 'draft') || (staff && pfe.phases.matching && !pendingReq.length)) && !closed && (
        <button type="button" className="btn-secondary mt-3" onClick={() => setModal('propose')}>
          {internship.supervisorTeacherId ? t('Propose another supervisor') : t('Propose a supervisor')}
        </button>
      )}
    </Block>
  );
  const proposeModal = modal === 'propose' && <TeacherModal title={internship.supervisorTeacherId ? t('Propose another supervisor') : t('Propose a supervisor')} studentView={viewer === 'student'} onClose={() => setModal(null)} onPick={(id) => act('prop', () => apiRequestSupervision(internship.id, id), t('Proposal sent')).then(closeOnSuccess)} />;
  const reasonModal = ask && <ReasonModal title={ask.title} onClose={() => setAsk(null)} onSubmit={(r) => { const a = ask; setAsk(null); void act('reason', () => a.run(r)); }} />;
  if (!pfe.enabled) {
    const offered = pfe.phases.matching && (viewer === 'student' || staff) && (!!internship.supervisorTeacherId || pfe.supervisionRequests.length > 0 || !closed);
    // Every internship keeps the daily journal (feedback #529). The student writes it on its own
    // page; the office and both supervisors read and comment it here.
    const journal = pfe.phases.journal && approvedOn && viewer !== 'student' && viewer !== 'readonly';
    if (!offered && !journal) return null;
    return (
      <section aria-label={offered ? t('Academic supervision') : t('Daily journal')} className="rounded-xl border border-surface-200 p-4 dark:border-surface-800">
        {offered && supervisionBlock}
        {journal && <JournalPanel key={journalKey} internship={internship} pfe={pfe} viewer={viewer} isAdmin={has('stages.documents.validate')} mayReview={mayReviewJournal} onWrite={() => undefined} onChanged={() => void load()} />}
        {proposeModal}
        {reasonModal}
      </section>
    );
  }

  return (
    <section aria-label={t('PFE workflow')} className="space-y-5 rounded-xl border border-surface-200 p-4 dark:border-surface-800">
      {/* ----- stepper ----- */}
      <ol className="flex flex-wrap gap-2 text-xs" aria-label={t('Steps')}>
        {([1, 2, 3, 4, 5] as const).map((n) => (
          <li key={n} aria-current={n === pfe.phase ? 'step' : undefined}
            className={`flex items-center gap-1 rounded-full px-2.5 py-1 ${n < pfe.phase ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300' : n === pfe.phase ? 'bg-brand-600 text-white' : 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300'}`}>
            {n < pfe.phase ? <CheckCircle2 size={12} aria-hidden /> : <Circle size={12} aria-hidden />} {n}. {t(PFE_PHASE_LABEL[n])}
            {n < pfe.phase && <span className="sr-only">({t('done')})</span>}
          </li>
        ))}
      </ol>

      {/* ----- 1. my dossier: documents + assignment letter ----- */}
      {/* The office reads and validates every document in « The student's documents » at the top of the
          file (feedback #665): here it keeps only the assignment letter. */}
      <Block title={viewer === 'student' ? t('My dossier') : staff ? t('Assignment letter') : t('Initial documents')} icon={<FileText size={15} aria-hidden />}
        hint={staff ? undefined : t('Each required document is checked by the administration. A rejected document can be replaced; every version is kept.')}>
        {staff ? null : pfe.documents.required.length === 0 ? <p className="text-sm text-surface-500">{t('This internship type requires no document.')}</p> : (
          <ul className="divide-y divide-surface-100 rounded-lg border border-surface-200 dark:divide-surface-800 dark:border-surface-700">
            {pfe.documents.required.map((k) => {
              const d = current(k);
              const st = pfe.documents.validated.includes(k) ? 'validated' : pfe.documents.pending.includes(k) ? 'pending' : pfe.documents.rejected.includes(k) ? 'rejected' : 'missing';
              return (
                <li key={k} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                  <span className="min-w-[10rem] flex-1 font-medium">{documentKindText(t, k)}{versions(k) > 1 && <span className="ml-1 text-xs font-normal text-surface-500">· {t('version {n}', { n: versions(k) })}</span>}</span>
                  <DocStatus status={st} />
                  {d && <button type="button" className="text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300" onClick={() => void act(`open-${d.id}`, () => apiOpenInternshipDocumentLink(d))}>{t('action::Open')}</button>}
                  {mayUpload && st !== 'pending' && (st !== 'validated' || viewer === 'student') && (
                    <UploadButton label={st === 'missing' ? t('Upload') : t('Replace')} busy={busy === `up-${k}`}
                      confirmText={st === 'validated' ? t('This document is already validated. Replacing it sends it back for review and the assignment letter will be regenerated.') : undefined}
                      onFile={(f) => act(`up-${k}`, async () => apiUploadInternshipDocument(internship.id, k as never, f.name, await readAsBase64(f)), t('Document sent for review'))} />
                  )}
                  {staff && pfe.phases.documentReview && d && st === 'pending' && (
                    <>
                      <button type="button" className="btn-primary px-2 py-1 text-xs" disabled={!!busy} onClick={() => void act(`v-${d.id}`, () => apiReviewInternshipDocument(internship.id, d.id, 'validated'), t('Document validated'))}>{t('Validate')}</button>
                      <button type="button" className="btn-danger px-2 py-1 text-xs" disabled={!!busy} onClick={() => setAsk({ title: t('Why is this document rejected?'), run: (r) => apiReviewInternshipDocument(internship.id, d.id, 'rejected', r) })}>{t('Reject')}</button>
                    </>
                  )}
                  {st === 'rejected' && d?.reviewReason && <p className="w-full text-xs text-red-700 dark:text-red-300"><span className="font-semibold">{t('Reason')} :</span> {d.reviewReason}</p>}
                </li>
              );
            })}
          </ul>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          {pfe.letterDocumentId ? (
            <button type="button" className="btn-secondary inline-flex items-center gap-1.5" onClick={() => void act('letter', () => apiOpenAssignmentLetter(internship.id))}>
              <FileText size={14} aria-hidden /> {t('Assignment letter')}{pfe.letterVersions > 1 ? ` (v${pfe.letterVersions})` : ''}
            </button>
          ) : <span className="text-surface-500">{t('The assignment letter is generated once every required document is validated.')}</span>}
          {pfe.letterNeedsRegeneration && <Badge tone="warning"><AlertTriangle size={11} className="mr-1 inline" aria-hidden />{t('To regenerate: a validated document was replaced')}</Badge>}
          {staff && pfe.letterDocumentId && !closed && (
            <button type="button" className="text-xs font-semibold text-surface-600 hover:underline dark:text-surface-300" onClick={() => setAsk({ title: t('Why issue a new version of the letter?'), run: (r) => apiRegenerateAssignmentLetter(internship.id, r) })}>
              <RefreshCw size={12} className="mr-1 inline" aria-hidden />{t('Regenerate the letter')}
            </button>
          )}
        </div>
      </Block>

      {/* ----- 2. PFE form + company supervisor ----- */}
      <Block title={t('PFE form and company supervisor')} icon={<UserPlus size={15} aria-hidden />}
        hint={['draft', 'returned', 'rejected'].includes(status) ? t('Fill in the form, then submit your request. After submission only the corrections asked by the administration are possible.') : undefined}>
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <Row k={t('Speciality')} v={pfe.speciality ?? '—'} hint={t('From the academic record')} />
          <Row k={t('Period')} v={`${formatDate(internship.startDate)} → ${formatDate(internship.endDate)}`} hint={t('Between {min} and {max} months', pfe.durationMonths)} />
          <Row k={t('Company supervisor')} v={[pfe.companySupervisor.firstName, pfe.companySupervisor.lastName].filter(Boolean).join(' ') || '—'} hint={pfe.companySupervisor.position ?? undefined} />
          <Row k={t('Account')} v={pfe.companySupervisor.hasAccount ? t('Created') : t('Created when the request is approved')} hint={pfe.companySupervisor.email ?? undefined} />
        </dl>
        {(viewer === 'student' || staff) && ['draft', 'returned', 'rejected'].includes(status) && (
          <button type="button" className="btn-primary mt-3" onClick={() => setModal('form')}>{t('Fill in the PFE form')}</button>
        )}
      </Block>

      {supervisionBlock}

      {/* ----- 4. follow-up: progress, tasks, journal, authorization, follow-up defense ----- */}
      <Block title={t('Follow-up')} icon={<Target size={15} aria-hidden />}>
        <ProgressPanel progress={pfe.progress} />
        <h5 className="mt-4 text-xs font-semibold uppercase tracking-wide text-surface-500">{t('Tasks of the specifications')}</h5>
        {pfe.progress.milestones.length === 0 ? <p className="mt-1 text-sm text-surface-500">{t('No task yet: the student enters the tasks of the specifications; the company supervisor validates them.')}</p> : (
          <ul className="mt-1 space-y-1 text-sm">
            {pfe.progress.milestones.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-2">
                {m.reached ? <CheckCircle2 size={14} className="text-emerald-700 dark:text-emerald-400" aria-hidden /> : <Circle size={14} className="text-surface-500" aria-hidden />}
                <span className="flex-1">{m.title} <span className="text-xs text-surface-500">× {m.weight}{m.dueDate ? ` · ${formatDate(m.dueDate)}` : ''}</span></span>
                <span className="text-xs">{m.reached ? t('Validated on {date}', { date: formatDate(m.reachedOn ?? '') }) : m.reportedOn ? t('Reported done on {date}', { date: formatDate(m.reportedOn) }) : t('To do')}</span>
                {mayValidateTask && !m.reached && <button type="button" className="btn-primary px-2 py-1 text-xs" disabled={!!busy}
                  onClick={() => (staff
                    // The company supervisor's act: the office does it on their behalf, says why, and it is recorded so (QA M4).
                    ? setAsk({ title: t('Validate this task on behalf of the company supervisor? Say why (recorded in the history).'), run: (r) => apiValidateMilestone(internship.id, m.id, true, r) })
                    : void act(`mv-${m.id}`, () => apiValidateMilestone(internship.id, m.id, true), t('Task validated')))}>{staff ? t('Validate on their behalf') : t('Validate')}</button>}
                {mayValidateTask && m.reached && <button type="button" className="text-xs font-semibold text-surface-600 hover:underline dark:text-surface-300" onClick={() => setAsk({ title: t('Why is this validation withdrawn?'), run: (r) => apiValidateMilestone(internship.id, m.id, false, r) })}>{t('Withdraw')}</button>}
                {mayAddTask && !m.reached && (
                  <button type="button" className="text-xs text-surface-600 hover:text-red-700 dark:text-surface-300" aria-label={t('Remove {name}', { name: m.title })} onClick={() => void act(`md-${m.id}`, () => apiDeleteMilestone(internship.id, m.id))}>{t('Remove')}</button>
                )}
              </li>
            ))}
          </ul>
        )}
        {taskValidator && !tasksOpen && !closed && pfe.progress.milestones.length > 0 && (
          <p className="mt-1 text-xs text-surface-500">{t('You validate the tasks once the internship has started.')}</p>
        )}
        {mayAddTask && <button type="button" className="btn-secondary mt-2" onClick={() => setModal('milestone')}>{t('Add a task')}</button>}

        {pfe.phases.journal && (
          <JournalPanel key={journalKey} internship={internship} pfe={pfe} viewer={viewer} isAdmin={has('stages.documents.validate')} mayReview={mayReviewJournal}
            onWrite={() => setModal('journal')} onChanged={() => void load()} />
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-surface-100 pt-3 text-sm dark:border-surface-800">
          <span className="font-medium">{t('Company authorization')} :</span>
          <Badge tone={pfe.companyAuthorized ? 'success' : 'warning'}>{pfe.companyAuthorized ? <><CheckCircle2 size={11} className="mr-1 inline" aria-hidden />{t('Given')}</> : <><Clock size={11} className="mr-1 inline" aria-hidden />{t('Not given yet')}</>}</Badge>
          {(viewer === 'company' || staff) && !closed && approvedOn && !pfe.companyAuthorized && (
            <button type="button" className="btn-primary px-2 py-1 text-xs" disabled={!!busy}
              onClick={() => (staff
                ? setAsk({ title: t('Record the company’s authorization on behalf of the company supervisor? Say how it was given (recorded in the history).'), run: (r) => apiSetCompanyAuthorization(internship.id, true, r) })
                : void act('auth', () => apiSetCompanyAuthorization(internship.id, true), t('Authorization recorded')))}>{staff ? t('Record on their behalf') : t('Authorize')}</button>
          )}
          {(viewer === 'company' || staff) && !closed && approvedOn && pfe.companyAuthorized && !internship.reportSubmitted && (
            <button type="button" className="text-xs font-semibold text-surface-600 hover:underline dark:text-surface-300" onClick={() => setAsk({ title: t('Why is the authorization withdrawn?'), run: (r) => apiSetCompanyAuthorization(internship.id, false, r) })}>{t('Withdraw')}</button>
          )}
        </div>
        {!pfe.finalReportAllowed && <p className="mt-2 text-xs text-amber-800 dark:text-amber-300">{t('The final report can be filed once the company has given its authorization.')}</p>}
        {pfe.midTerm.enabled && (
          <div className="mt-3 text-sm">
            <span className="font-medium">{t('Follow-up defense (optional)')} :</span>{' '}
            {midTerm ? <DefenseBadge d={midTerm} /> : null}
            {midTerm?.status === 'accepted' && midTerm.scheduledAt && <span className="ml-2 text-surface-600 dark:text-surface-300">{formatDate(midTerm.scheduledAt.slice(0, 10))}{midTerm.location ? ` · ${midTerm.location}` : ''}</span>}
            {midTerm?.status === 'rejected' && midTerm.reason && <span className="ml-2 text-xs text-red-700 dark:text-red-300">{midTerm.reason}</span>}
            {!midTerm && viewer === 'student' && (
              <span className="ml-2 inline-flex flex-wrap items-center gap-2">
                <button type="button" className="btn-primary px-2 py-1 text-xs" disabled={!!busy || !pfe.midTerm.eligible} aria-describedby="midterm-why"
                  onClick={() => void act('mt', () => apiRequestMidTermDefense(internship.id), t('Request sent'))}>{t('Request the follow-up defense')}</button>
                {!pfe.midTerm.eligible && (
                  <span id="midterm-why" className="text-surface-600 dark:text-surface-300">
                    {t('Available once {list}.', { list: pfe.midTerm.missing.map((c) => pfeBlockerText(t, c, pfe.midTerm.thresholdPct)).join(' · ') })}
                  </span>
                )}
              </span>
            )}
            {staff && midTerm?.status === 'requested' && (
              <span className="ml-2 inline-flex gap-2">
                <button type="button" className="btn-primary px-2 py-1 text-xs" onClick={() => setModal('midterm')}>{t('Accept')}</button>
                <button type="button" className="btn-danger px-2 py-1 text-xs" onClick={() => setAsk({ title: t('Why is the defense refused?'), run: (r) => apiDecideDefense(midTerm.id, 'rejected', { reason: r }) })}>{t('Reject')}</button>
              </span>
            )}
            <p className="mt-1 text-xs text-surface-500">{t('This defense is optional and never blocks the rest of the internship.')}</p>
          </div>
        )}
      </Block>

      {/* ----- 5. closing: evaluation sheet, final defense, PV ----- */}
      {pfe.phases.pv && (
        <Block title={t('Closing: defense and jury report')} icon={<Gavel size={15} aria-hidden />}>
          <p className="text-sm text-surface-600 dark:text-surface-300">
            {pfe.evaluationSheet.opensOn
              ? (pfe.evaluationSheet.open
                ? t('The signed evaluation sheet can be filed now ({name}).', { name: documentKindText(t, pfe.evaluationSheet.documentCode) })
                : t('The signed evaluation sheet can be filed from {date}.', { date: formatDate(pfe.evaluationSheet.opensOn) }))
              : null}
          </p>
          {mayUpload && pfe.evaluationSheet.open && !current(pfe.evaluationSheet.documentCode) && (
            <div className="mt-2"><UploadButton label={t('Upload the signed evaluation sheet')} busy={busy === 'eval'}
              onFile={(f) => act('eval', async () => apiUploadInternshipDocument(internship.id, pfe.evaluationSheet.documentCode as never, f.name, await readAsBase64(f)), t('Document sent for review'))} /></div>
          )}
          <p className="mt-3 text-sm">
            {final ? t('Final defense: {date}{place}', { date: final.scheduledAt ? formatDate(final.scheduledAt.slice(0, 10)) : '—', place: final.location ? ` · ${final.location}` : '' }) : t('Final defense not scheduled yet')}
          </p>
          {staff && !final && !closed && startedOn && <button type="button" className="btn-secondary mt-2" onClick={() => setModal('final')}>{t('Schedule the final defense')}</button>}
          {pfe.pv && <PvTable pv={pfe.pv} />}
          {pfe.pv && <p className="mt-2 text-sm font-semibold">{t('Final grade')} : {pfe.pv.finalGrade === null ? '—' : `${pfe.pv.finalGrade} / 20`} {pfe.pv.technicalGrade !== null && <span className="font-normal text-surface-600 dark:text-surface-300">· {t('Technical grade')} {pfe.pv.technicalGrade} / 20</span>} {pfe.pv.status === 'locked' && <Badge tone="accent"><Lock size={11} className="mr-1 inline" aria-hidden />{t('Validated and locked')}</Badge>}</p>}
          {pfe.pv && pfe.pv.missingRoles.length > 0 && <p className="text-xs text-amber-800 dark:text-amber-300">{t('Missing on the jury: {roles}', { roles: pfe.pv.missingRoles.map((r) => t(PV_ROLE_LABEL[r])).join(', ') })}</p>}
          {pfe.pv && pfe.pv.status === 'open' && staff && !pfe.pv.allGraded && <p className="text-xs text-surface-600 dark:text-surface-300">{t('The PV can be validated once every jury member has submitted their grade.')}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {staff && pfe.pv?.status !== 'locked' && !closed && (startedOn || !!pfe.pv) && <button type="button" className="btn-secondary" onClick={() => setModal('jury')}>{pfe.pv ? t('Change the jury') : t('Set the jury')}</button>}
            {myRow && pfe.pv?.status === 'open' && !myRow.submitted && <PvRowForm pv={pfe.pv} initial={myRow} onSave={(sc, c, submit) => act('row', () => apiSavePvRow(internship.id, sc, c, submit), submit ? t('Grade submitted') : t('Draft saved'))} />}
            {myRow?.submitted && pfe.pv?.status === 'open' && <p className="text-sm text-surface-600 dark:text-surface-300"><CheckCircle2 size={14} className="mr-1 inline text-emerald-700" aria-hidden />{t('Your grade is submitted.')}</p>}
            {staff && mayValidatePv && pfe.pv?.status === 'open' && pfe.pv.allGraded && pfe.pv.missingRoles.length === 0 && (
              <button type="button" className="btn-primary" disabled={!!busy} onClick={() => void act('lock', () => apiLockPv(internship.id), t('PV validated'))}><Lock size={14} className="mr-1 inline" aria-hidden />{t('Validate and lock the PV')}</button>
            )}
            {staff && mayValidatePv && pfe.pv?.status === 'locked' && !closed && (
              <button type="button" className="btn-secondary" onClick={() => setAsk({ title: t('Why is the PV reopened? (recorded in the history)'), run: (r) => apiReopenPv(internship.id, r) })}><Unlock size={14} className="mr-1 inline" aria-hidden />{t('Reopen the PV')}</button>
            )}
            {pfe.pv && (pfe.pv.status === 'locked' || staff || myRow) && <button type="button" className="btn-secondary" onClick={() => void act('pvpdf', () => apiOpenPvPdf(internship.id))}>{pfe.pv.status === 'locked' ? t('PV (PDF)') : t('Draft PV (PDF)')}</button>}
          </div>
        </Block>
      )}

      {modal === 'form' && <PfeFormModal internship={internship} pfe={pfe} onClose={() => setModal(null)} onSave={(input) => act('form', () => apiSavePfeForm(internship.id, input), t('PFE form saved')).then(closeOnSuccess)} />}
      {proposeModal}
      {modal === 'jury' && <JuryModal initial={pfe.pv?.rows ?? []} min={pfe.pv?.minJurors ?? 2} onClose={() => setModal(null)} onSave={(m) => act('jury', () => apiSetPvJury(internship.id, m), t('Jury saved')).then(closeOnSuccess)} />}
      {modal === 'final' && <DefenseModal title={t('Schedule the final defense')} min={pfe.pv?.minJurors ?? 2} earliest={todayIso()} notBefore={internship.endDate} initialJury={pfe.pv?.rows ?? []} onClose={() => setModal(null)} onSave={(at, loc, jury) => act('final', () => apiScheduleFinalDefense(internship.id, at, loc, jury), t('Defense scheduled')).then(closeOnSuccess)} />}
      {modal === 'midterm' && midTerm && <DefenseModal title={t('Accept the follow-up defense')} min={1} earliest={todayIso()} latest={internship.endDate} initialJury={[]} onClose={() => setModal(null)} onSave={(at, loc, jury) => act('mta', () => apiDecideDefense(midTerm.id, 'validated', { scheduledAt: at, location: loc, jury }), t('Defense accepted')).then(closeOnSuccess)} />}
      {modal === 'milestone' && <MilestoneModal startDate={internship.startDate} endDate={internship.endDate} onClose={() => setModal(null)} onSave={(m) => act('ms', () => apiCreateMilestone(internship.id, m), t('Task added')).then(closeOnSuccess)} />}
      {modal === 'journal' && <JournalModal progress={pfe.progress} startDate={internship.startDate} endDate={internship.endDate} onClose={() => setModal(null)} onSave={(e) => act('j', () => apiCreateJournalEntry(internship.id, e), t('Journal entry saved')).then(closeOnSuccess)} />}
      {reasonModal}
    </section>
  );
}

export const REQ_STATUS: Record<SupervisionRequest['status'], TranslationKey> = {
  pending: msg('Pending'), validated: msg('Validated'), rejected: msg('Rejected'), withdrawn: msg('Withdrawn'), replaced: msg('Replaced'),
};
export const INITIATOR: Record<SupervisionRequest['initiator'], TranslationKey> = {
  student: msg('proposed by the student'), teacher: msg('selected by the teacher'), staff: msg('proposed by the administration'),
};
const DEF_STATUS: Record<PfeDefense['status'], TranslationKey> = {
  requested: msg('Requested'), accepted: msg('Accepted'), rejected: msg('Rejected'), withdrawn: msg('Withdrawn'), held: msg('Held'), cancelled: msg('Cancelled'),
};

function DocStatus({ status }: { status: 'validated' | 'pending' | 'rejected' | 'missing' }) {
  const { t } = useI18n();
  if (status === 'validated') return <Badge tone="success"><CheckCircle2 size={11} className="mr-1 inline" aria-hidden />{t('Validated')}</Badge>;
  if (status === 'pending') return <Badge tone="warning"><Clock size={11} className="mr-1 inline" aria-hidden />{t('Awaiting review')}</Badge>;
  if (status === 'rejected') return <Badge tone="danger"><XCircle size={11} className="mr-1 inline" aria-hidden />{t('Rejected')}</Badge>;
  return <Badge tone="neutral"><Circle size={11} className="mr-1 inline" aria-hidden />{t('Missing')}</Badge>;
}

function DefenseBadge({ d }: { d: PfeDefense }) {
  const { t } = useI18n();
  return <Badge tone={d.status === 'accepted' || d.status === 'held' ? 'success' : d.status === 'requested' ? 'warning' : 'danger'}>{t(DEF_STATUS[d.status])}</Badge>;
}

function Block({ title, icon, hint, children }: { title: string; icon: React.ReactNode; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <h4 className="mb-1 flex items-center gap-1.5 text-sm font-semibold">{icon} {title}</h4>
      {hint && <p className="mb-2 text-xs text-surface-600 dark:text-surface-400">{hint}</p>}
      {children}
    </div>
  );
}
function Row({ k, v, hint }: { k: string; v: string; hint?: string }) {
  return (
    <div>
      <dt className="text-xs text-surface-500">{k}</dt>
      <dd>{v}{hint ? <span className="ml-1 text-xs text-surface-500">({hint})</span> : null}</dd>
    </div>
  );
}

/** A file picker as a button: keyboard-reachable, the native input stays hidden. */
function UploadButton({ label, busy, confirmText, onFile }: { label: string; busy: boolean; confirmText?: string; onFile: (f: File) => Promise<unknown> }) {
  const ref = useRef<HTMLInputElement>(null);
  const [confirm, setConfirm] = useState(false);
  const { t } = useI18n();
  return (
    <>
      <input ref={ref} type="file" className="sr-only" tabIndex={-1} aria-hidden accept=".pdf,.png,.jpg,.jpeg,.docx,application/pdf,image/png,image/jpeg,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void onFile(f); }} />
      <button type="button" className="btn-secondary inline-flex items-center gap-1 px-2 py-1 text-xs" disabled={busy}
        onClick={() => (confirmText ? setConfirm(true) : ref.current?.click())}>
        {busy ? <Loader2 size={12} className="animate-spin" aria-hidden /> : <Upload size={12} aria-hidden />} {label}
      </button>
      {confirm && (
        <Modal onClose={() => setConfirm(false)} title={label} onSubmit={() => { setConfirm(false); ref.current?.click(); }}
          footer={<><button type="button" className="btn-secondary" onClick={() => setConfirm(false)}>{t('Cancel')}</button><button type="submit" className="btn-primary">{t('Choose the new file')}</button></>}>
          <p className="text-sm">{confirmText}</p>
        </Modal>
      )}
    </>
  );
}

/**
 * Progress: the value, how it is made (tasks × weight + journal × weight), its
 * history against the configured threshold (plain SVG — no chart library on this
 * screen) and the same history as a table for screen readers.
 */
function ProgressPanel({ progress }: { progress: PfeProgress }) {
  const { t, formatDate } = useI18n();
  const pct = progress.pct ?? 0;
  const pts = progress.series;
  const W = 320;
  const H = 80;
  const y = (v: number) => H - (v / 100) * H;
  const x = (i: number) => (pts.length <= 1 ? W : (i / (pts.length - 1)) * W);
  const path = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i)},${y(p.pct)}`).join(' ');
  return (
    <div>
      <div className="flex flex-wrap items-center gap-4">
        <div>
          <div className="text-3xl font-bold tabular-nums">{Math.round(pct)} %</div>
          <div className="text-xs text-surface-600 dark:text-surface-300">
            {t('Tasks {tasks} % × {wt} % + journal {journal} % × {wj} %', { tasks: Math.round(progress.tasksPct), wt: progress.weights.tasksPct, journal: Math.round(progress.journalPct), wj: progress.weights.journalPct })}
          </div>
          <div className="text-xs text-surface-600 dark:text-surface-300">{t('{filled} of {expected} working days filled', { filled: progress.filledDays, expected: progress.expectedDays })}</div>
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} className="h-20 w-full max-w-xs text-brand-600" role="img" aria-labelledby="pfe-progress-title">
          <title id="pfe-progress-title">{t('Progress {pct} %, threshold {threshold} %', { pct: Math.round(pct), threshold: progress.thresholdPct })}</title>
          <line x1="0" y1={H} x2={W} y2={H} className="stroke-surface-300 dark:stroke-surface-600" />
          <line x1="0" y1={y(progress.thresholdPct)} x2={W} y2={y(progress.thresholdPct)} strokeDasharray="4 3" className="stroke-amber-600" />
          {path && <path d={pts.length === 1 ? `M0,${H} L${W},${y(pts[0].pct)}` : path} fill="none" stroke="currentColor" strokeWidth="2" />}
        </svg>
      </div>
      <p className="mt-1 text-xs text-surface-600 dark:text-surface-300"><span className="mr-1 inline-block h-0 w-4 border-t-2 border-dashed border-amber-600 align-middle" aria-hidden />{t('Follow-up defense threshold: {pct} %', { pct: progress.thresholdPct })}</p>
      {pts.length > 0 && (
        <details className="mt-1 text-xs">
          <summary className="cursor-pointer text-surface-600 dark:text-surface-300">{t('Progress history (table)')}</summary>
          <table className="mt-1"><caption className="sr-only">{t('Progress history (table)')}</caption>
            <thead><tr><th className="pr-4 text-left">{t('Date')}</th><th className="text-left">{t('Progress')}</th></tr></thead>
            <tbody>{pts.map((p) => <tr key={p.date}><td className="pr-4">{formatDate(p.date)}</td><td>{p.pct} %</td></tr>)}</tbody>
          </table>
        </details>
      )}
    </div>
  );
}

/** The daily journal: a calendar of filled / missing working days, the entries, lock state, comments. */
function JournalPanel({ internship, pfe, viewer, isAdmin, mayReview, onWrite, onChanged }: {
  internship: Internship; pfe: PfeOverview; viewer: PfeViewer; isAdmin: boolean; mayReview: boolean; onWrite: () => void; onChanged: () => void;
}) {
  const { t, plural, formatDate } = useI18n();
  const toast = useToast();
  const [entries, setEntries] = useState<PfeJournalEntry[] | null>(null);
  const [editing, setEditing] = useState<PfeJournalEntry | null>(null);
  const [unlocking, setUnlocking] = useState<PfeJournalEntry | null>(null);
  const [locking, setLocking] = useState<PfeJournalEntry | null>(null);
  const [sendingBack, setSendingBack] = useState<PfeJournalEntry | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [validating, setValidating] = useState(false);
  const load = useCallback(() => apiListJournal(internship.id).then((r) => setEntries(r.entries)).catch(() => setEntries([])), [internship.id]);
  useEffect(() => { void load(); }, [load]);
  const run = async (fn: () => Promise<unknown>, ok: string): Promise<boolean> => {
    try { await fn(); toast(ok, 'success'); await load(); onChanged(); return true; } catch (e) { toast(explainInternshipError(t, (e as Error).message), 'error'); return false; }
  };
  const cal = pfe.progress.calendar;
  const missing = cal.filter((d) => d.status === 'missing').length;
  const mayComment = viewer === 'supervisor' || viewer === 'company' || viewer === 'staff';
  const today = new Date().toISOString().slice(0, 10);
  const awaiting = (entries ?? []).filter((e) => e.status === 'submitted').length;
  // A stage written after the fact brings every day at once: all of them stay reachable (not only
  // the latest 15) and one act validates whatever still awaits review.
  const shown = showAll ? entries ?? [] : (entries ?? []).slice(0, 15);
  const validateAll = async () => {
    setValidating(true);
    await run(() => apiValidateAllJournal(internship.id), t('Journal entries validated'));
    setValidating(false);
  };
  return (
    <div className="mt-4 scroll-mt-20" id="pfe-daily-journal">
      <h5 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-surface-500"><CalendarDays size={13} aria-hidden />{t('Daily journal')}</h5>
      <p className="mt-1 text-xs text-surface-600 dark:text-surface-300">
        {t('One entry per working day. The student can correct an entry until it is validated or the administration locks it.')}
        {missing > 0 && <> {t('{n} working days without an entry.', { n: missing })}</>}
      </p>
      {cal.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-0.5" aria-label={t('Journal calendar')}>
          {cal.filter((d) => d.date <= today).slice(-60).map((d) => (
            <li key={d.date} title={`${formatDate(d.date)} — ${d.status === 'filled' ? t('filled') : t('missing')}`}
              className={`h-3 w-3 rounded-sm ${d.status === 'filled' ? 'bg-emerald-600' : 'bg-red-300 dark:bg-red-500/50'}`}>
              <span className="sr-only">{formatDate(d.date)} : {d.status === 'filled' ? t('filled') : t('missing')}</span>
            </li>
          ))}
        </ul>
      )}
      {viewer === 'student' && RUNNING.includes(internship.status) && (internship.startDate <= today
        ? <button type="button" className="btn-primary mt-2" onClick={onWrite}>{t('Write today’s journal')}</button>
        // Entries are dated within the period: before it starts there is no day to write about (QA C1).
        : <p className="mt-2 text-sm text-surface-600 dark:text-surface-300">{t('The journal opens on {date}, the first day of the internship.', { date: formatDate(internship.startDate) })}</p>)}
      {mayReview && awaiting > 0 && (
        <button type="button" className="btn-primary mt-2" disabled={validating} onClick={() => void validateAll()}>
          {validating ? <Loader2 size={14} className="mr-1 inline animate-spin" aria-hidden /> : <CheckCircle2 size={14} className="mr-1 inline" aria-hidden />}
          {plural(awaiting, { one: 'Validate {count} entry awaiting validation', other: 'Validate {count} entries awaiting validation' })}
        </button>
      )}
      {entries === null ? <Loader2 size={14} className="mt-2 animate-spin" aria-label={t('Loading…')} /> : entries.length === 0 ? (
        <p className="mt-2 text-sm text-surface-500">{t('No journal entry yet.')}</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {shown.map((e) => (
            <li key={e.id} className="rounded-lg border border-surface-200 p-2 text-sm dark:border-surface-700">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{formatDate(e.entryDate)}</span>
                {e.status === 'approved' ? <Badge tone="success"><CheckCircle2 size={10} className="mr-1 inline" aria-hidden />{t('Validated')}</Badge>
                  : e.status === 'needs_revision' ? <Badge tone="danger">{t('To revise')}</Badge>
                  : <Badge tone="warning">{t('Awaiting validation')}</Badge>}
                {e.status !== 'approved' && (e.editable ? <Badge tone="info">{t('Editable')}</Badge> : <Badge tone="neutral"><Lock size={10} className="mr-1 inline" aria-hidden />{t('Locked')}</Badge>)}
                <span className="text-xs text-surface-500">{e.hours} h</span>
                <span className="flex-1" />
                {viewer === 'student' && e.editable && <button type="button" className="text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300" onClick={() => setEditing(e)}>{t('Edit')}</button>}
                {mayReview && e.status !== 'approved' && (
                  <button type="button" className="text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-300" onClick={() => void run(() => apiReviewInternshipLogbookEntry(internship.id, e.id, { status: 'approved' }), t('Entry validated'))}>{t('Validate')}</button>
                )}
                {mayReview && e.status !== 'needs_revision' && (
                  <button type="button" className="text-xs font-semibold text-amber-700 hover:underline dark:text-amber-300" onClick={() => setSendingBack(e)}>{t('Send back to the student')}</button>
                )}
                {viewer === 'staff' && isAdmin && e.status !== 'approved' && (e.lockedAt
                  ? <button type="button" className="text-xs font-semibold text-surface-600 hover:underline dark:text-surface-300" onClick={() => setUnlocking(e)}><Unlock size={11} className="mr-1 inline" aria-hidden />{t('Unlock')}</button>
                  : <button type="button" className="text-xs font-semibold text-surface-600 hover:underline dark:text-surface-300" onClick={() => setLocking(e)}><Lock size={11} className="mr-1 inline" aria-hidden />{t('Lock')}</button>)}
              </div>
              <p className="mt-1 whitespace-pre-line">{e.tasks}</p>
              {e.feedback && <p className="mt-1 text-xs text-amber-800 dark:text-amber-200"><span className="font-semibold">{t('Supervisor feedback')} :</span> {e.feedback}</p>}
              {e.difficulties && <p className="mt-1 text-xs text-surface-600 dark:text-surface-300"><span className="font-semibold">{t('Difficulties')} :</span> {e.difficulties}</p>}
              {e.comments.length > 0 && (
                <ul className="mt-2 space-y-1 border-l-2 border-surface-200 pl-2 text-xs dark:border-surface-700">
                  {e.comments.map((c) => (
                    <li key={c.id}><MessageSquare size={11} className="mr-1 inline" aria-hidden /><span className="font-semibold">{t(AUTHOR[c.authorRole])}</span>{c.authorName ? ` (${c.authorName})` : ''} : {c.body}</li>
                  ))}
                </ul>
              )}
              {mayComment && <CommentForm onSend={(body) => run(() => apiCommentJournal(internship.id, e.id, body), t('Comment added'))} />}
            </li>
          ))}
        </ul>
      )}
      {entries && entries.length > 15 && (
        <button type="button" className="mt-2 text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300" onClick={() => setShowAll((v) => !v)}>
          {showAll ? t('Show the latest 15 only') : t('Show all {n} entries', { n: entries.length })}
        </button>
      )}
      {sendingBack && <ReasonModal title={t('What should the student change in this entry?')} onClose={() => setSendingBack(null)} onSubmit={(r) => { const e = sendingBack; setSendingBack(null); void run(() => apiReviewInternshipLogbookEntry(internship.id, e.id, { status: 'needs_revision', supervisorFeedback: r }), t('Entry sent back to the student')); }} />}
      {editing && <JournalModal progress={pfe.progress} startDate={internship.startDate} endDate={internship.endDate} entry={editing} onClose={() => setEditing(null)} onSave={(v) => run(() => apiUpdateJournalEntry(internship.id, editing.id, v), t('Journal entry saved')).then((ok) => { if (ok) setEditing(null); })} />}
      {locking && <ReasonModal title={t('Why lock this entry? (recorded in the history)')} onClose={() => setLocking(null)} onSubmit={(r) => { const e = locking; setLocking(null); void run(() => apiLockJournal(internship.id, e.id, r), t('Entry locked')); }} />}
      {unlocking && <ReasonModal title={t('Why unlock this entry? (recorded in the history)')} onClose={() => setUnlocking(null)} onSubmit={(r) => { const e = unlocking; setUnlocking(null); void run(() => apiUnlockJournal(internship.id, e.id, r), t('Entry unlocked')); }} />}
    </div>
  );
}
const AUTHOR: Record<'academic' | 'company' | 'staff', TranslationKey> = {
  academic: msg('Academic supervisor'), company: msg('Company supervisor'), staff: msg('Administration'),
};

function CommentForm({ onSend }: { onSend: (body: string) => Promise<unknown> }) {
  const { t } = useI18n();
  const [body, setBody] = useState('');
  return (
    <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (body.trim()) void onSend(body.trim()).then(() => setBody('')); }}>
      <input className="field flex-1 py-1 text-xs" value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} aria-label={t('Comment')} placeholder={t('Add a comment')} />
      <button type="submit" className="btn-secondary px-2 py-1 text-xs" disabled={!body.trim()}>{t('Send')}</button>
    </form>
  );
}

/** The jury's lines. Another member's line stays hidden until the viewer submitted theirs. */
function PvTable({ pv }: { pv: PfePv }) {
  const { t } = useI18n();
  return (
    <table className="mt-3 w-full text-sm">
      <caption className="sr-only">{t('Jury')}</caption>
      <thead><tr className="text-left text-xs uppercase text-surface-500"><th className="py-1">{t('Jury')}</th><th>{t('Grade')}</th><th>{t('Technical grade')}</th><th>{t('Comment')}</th></tr></thead>
      <tbody>
        {pv.rows.map((r) => (
          <tr key={r.teacherId} className="border-t border-surface-100 dark:border-surface-800">
            <td className="py-1.5">{r.teacherName ?? '—'} <span className="text-xs text-surface-500">· {t(PV_ROLE_LABEL[r.role])}</span>
              <span className="ml-1 text-xs">{r.submitted ? <><CheckCircle2 size={11} className="inline text-emerald-700" aria-hidden /> {t('submitted')}</> : <><Clock size={11} className="inline" aria-hidden /> {t('not submitted')}</>}</span></td>
            <td>{r.hidden ? <span className="text-xs text-surface-500">{t('hidden')}</span> : r.grade === null ? '—' : `${r.grade} / 20`}</td>
            <td>{r.hidden || r.technicalGrade === null ? '—' : `${r.technicalGrade} / 20`}</td>
            <td className="text-surface-600 dark:text-surface-300">{r.hidden ? '' : r.comment ?? ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The member's own line: one score per grid criterion, saved as a draft or submitted (then frozen). */
function PvRowForm({ pv, initial, onSave }: { pv: PfePv; initial: PfePvRow; onSave: (scores: Record<string, number>, comment: string | undefined, submit: boolean) => Promise<unknown> }) {
  const { t, lang } = useI18n();
  const [scores, setScores] = useState<Record<string, string>>(() => Object.fromEntries(pv.grid.map((c) => [c.code, initial.scores?.[c.code] !== undefined ? String(initial.scores[c.code]) : ''])));
  const [comment, setComment] = useState(initial.comment ?? '');
  const [submit, setSubmit] = useState(false);
  const complete = pv.grid.every((c) => scores[c.code] !== '' && Number(scores[c.code]) >= 0 && Number(scores[c.code]) <= c.max);
  const values = () => Object.fromEntries(pv.grid.map((c) => [c.code, Number(scores[c.code])]));
  return (
    <form className="w-full rounded-lg border border-surface-200 p-3 dark:border-surface-700" onSubmit={(e) => { e.preventDefault(); if (complete) void onSave(values(), comment.trim() || undefined, submit); }}>
      <p className="mb-2 text-sm font-medium">{t('My grade')}</p>
      <div className="flex flex-wrap items-end gap-3">
        {pv.grid.map((c) => (
          <label key={c.code} className="text-sm">{(lang === 'en' && c.labelEn) || c.label} <span className="text-xs text-surface-500">/ {c.max}{c.technical ? ` · ${t('technical grade')}` : ''}</span>
            <input className="field mt-1 w-24" type="number" min={0} max={c.max} step={0.25} required value={scores[c.code]} onChange={(e) => setScores({ ...scores, [c.code]: e.target.value })} />
          </label>
        ))}
        <label className="min-w-[12rem] flex-1 text-sm">{t('Comment')}<input className="field mt-1" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} /></label>
      </div>
      <p className="mt-2 text-xs text-surface-600 dark:text-surface-300">{t('The other members’ grades are shown once you submit yours. A submitted grade can no longer be changed.')}</p>
      <div className="mt-2 flex gap-2">
        <button type="submit" className="btn-secondary" disabled={!complete} onClick={() => setSubmit(false)}>{t('Save as draft')}</button>
        <button type="submit" className="btn-primary" disabled={!complete} onClick={() => setSubmit(true)}>{t('Submit my grade')}</button>
      </div>
    </form>
  );
}

export function ReasonModal({ title, onClose, onSubmit }: { title: string; onClose: () => void; onSubmit: (reason: string) => void }) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  return (
    <Modal onClose={onClose} title={title} onSubmit={() => reason.trim() && onSubmit(reason.trim())}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button><button type="submit" className="btn-primary" disabled={!reason.trim()}>{t('Confirm')}</button></>}>
      <textarea className="field" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required autoFocus aria-label={title} />
    </Modal>
  );
}

/** Same rule as the server: an N-month stage ends on start + N months − 1 day, both ends inclusive. */
function periodProblem(start: string, end: string, b: { min: number; max: number }): 'order' | 'short' | 'long' | null {
  if (!start || !end) return null;
  if (end < start) return 'order';
  const bound = (n: number) => {
    const d = new Date(`${start}T00:00:00Z`);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + n;
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const e = new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), last)));
    return new Date(e.getTime() - 86400000).toISOString().slice(0, 10);
  };
  if (end < bound(b.min)) return 'short';
  if (end > bound(b.max)) return 'long';
  return null;
}

function PfeFormModal({ internship, pfe, onClose, onSave }: { internship: Internship; pfe: PfeOverview; onClose: () => void; onSave: (i: Parameters<typeof apiSavePfeForm>[1]) => Promise<unknown> }) {
  const { t } = useI18n();
  const [f, setF] = useState({
    company: internship.company ?? '', subject: internship.subject ?? '', startDate: internship.startDate, endDate: internship.endDate,
    firstName: pfe.companySupervisor.firstName ?? '', lastName: pfe.companySupervisor.lastName ?? '', email: pfe.companySupervisor.email ?? '',
    phone: pfe.companySupervisor.phone ?? '', position: pfe.companySupervisor.position ?? '',
  });
  const [suggestions, setSuggestions] = useState<string[]>([]);
  useEffect(() => {
    const q = f.company.trim();
    if (q.length < 2) { setSuggestions([]); return; }
    const timer = setTimeout(() => { apiSuggestCompanies(q).then(setSuggestions).catch(() => setSuggestions([])); }, 250);
    return () => clearTimeout(timer);
  }, [f.company]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const problem = periodProblem(f.startDate, f.endDate, pfe.durationMonths);
  const problemText = problem === 'order' ? t('The end date must be after the start date.')
    : problem === 'short' ? t('The internship must last at least {n} months.', { n: pfe.durationMonths.min })
      : problem === 'long' ? t('The internship must last at most {n} months.', { n: pfe.durationMonths.max }) : null;
  return (
    <Modal onClose={onClose} title={t('PFE form')} size="lg"
      onSubmit={() => !problem && onSave({ company: f.company, subject: f.subject, startDate: f.startDate, endDate: f.endDate, companySupervisor: { firstName: f.firstName, lastName: f.lastName, email: f.email, phone: f.phone, position: f.position } })}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button><button type="submit" className="btn-primary" disabled={!!problem}>{t('Save as draft')}</button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="label sm:col-span-2">{t('Company')}<input className="field mt-1" value={f.company} onChange={set('company')} required maxLength={200} list="pfe-company-suggestions" autoComplete="off" /></label>
        <datalist id="pfe-company-suggestions">{suggestions.map((c) => <option key={c} value={c} />)}</datalist>
        <label className="label sm:col-span-2">{t('PFE subject')}<input className="field mt-1" value={f.subject} onChange={set('subject')} required maxLength={300} /></label>
        <label className="label">{t('Start date')}<input className="field mt-1" type="date" value={f.startDate} onChange={set('startDate')} required aria-describedby="pfe-period-hint" /></label>
        <label className="label">{t('End date')}<input className="field mt-1" type="date" value={f.endDate} onChange={set('endDate')} required aria-describedby="pfe-period-hint" aria-invalid={!!problem} /></label>
        <p id="pfe-period-hint" className={`text-xs sm:col-span-2 ${problem ? 'text-red-700 dark:text-red-300' : 'text-surface-600 dark:text-surface-300'}`} role={problem ? 'alert' : undefined}>
          {problemText ?? t('Between {min} and {max} months', pfe.durationMonths)} · {t('Speciality')} : {pfe.speciality ?? t('taken from your academic record when you submit')}
        </p>
        <label className="label">{t('Supervisor first name')}<input className="field mt-1" value={f.firstName} onChange={set('firstName')} required maxLength={80} /></label>
        <label className="label">{t('Supervisor last name')}<input className="field mt-1" value={f.lastName} onChange={set('lastName')} required maxLength={80} /></label>
        <label className="label">{t('Professional e-mail')}<input className="field mt-1" type="email" value={f.email} onChange={set('email')} required maxLength={200} /></label>
        <label className="label">{t('Phone')}<input className="field mt-1" value={f.phone} onChange={set('phone')} required maxLength={40} /></label>
        <label className="label sm:col-span-2">{t('Position')}<input className="field mt-1" value={f.position} onChange={set('position')} required maxLength={120} /></label>
      </div>
    </Modal>
  );
}

function useTeachers() {
  const [teachers, setTeachers] = useState<TeacherCapacity[] | null>(null);
  useEffect(() => { apiSupervisionCapacity().then(setTeachers).catch(() => setTeachers([])); }, []);
  return teachers;
}

/** `direct`: the office names the supervisor itself — every teacher, no pending proposal. */
export function TeacherModal({ title, studentView, direct, onClose, onPick }: { title: string; studentView?: boolean; direct?: boolean; onClose: () => void; onPick: (teacherId: string) => Promise<unknown> }) {
  const { t } = useI18n();
  const teachers = useTeachers();
  const [id, setId] = useState('');
  const options = (teachers ?? []).filter((x) => direct || !studentView || x.remaining > 0).map((x) => ({ id: x.teacherId, label: x.teacherName ?? x.teacherId, hint: t('{n} places left', { n: x.remaining }) }));
  return (
    <Modal onClose={onClose} title={title} onSubmit={() => id && onPick(id)}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button><button type="submit" className="btn-primary" disabled={!id}>{direct ? t('Assign') : t('Send')}</button></>}>
      {!direct && <p className="mb-2 text-xs text-surface-600 dark:text-surface-300">{t('The proposal stays pending until the administration validates it.')}</p>}
      {teachers === null ? <Loader2 className="animate-spin" size={16} aria-label={t('Loading…')} /> : <EntityPicker options={options} value={id} onChange={setId} label={t('Teacher')} required emptyText={t('No teacher has room left')} />}
    </Modal>
  );
}

function JuryRows({ rows, setRows }: { rows: JuryMember[]; setRows: (r: JuryMember[]) => void }) {
  const { t } = useI18n();
  const teachers = useTeachers();
  const options = (teachers ?? []).map((x) => ({ id: x.teacherId, label: x.teacherName ?? x.teacherId }));
  return (
    <div className="space-y-3">
      {rows.map((r, i) => (
        <div key={i} className="flex items-end gap-2">
          <div className="flex-1"><EntityPicker options={options} value={r.teacherId} onChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, teacherId: v } : x)))} label={t('Teacher')} /></div>
          <select className="field w-40" aria-label={t('Role')} value={r.role} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, role: e.target.value as PvJuryRole } : x)))}>
            {PV_JURY_ROLES.map((role) => <option key={role} value={role}>{t(PV_ROLE_LABEL[role])}</option>)}
          </select>
          <button type="button" className="btn-icon" aria-label={t('Remove')} onClick={() => setRows(rows.filter((_, j) => j !== i))}><XCircle size={16} aria-hidden /></button>
        </div>
      ))}
      <button type="button" className="text-sm font-semibold text-brand-700 hover:underline dark:text-brand-300" onClick={() => setRows([...rows, { teacherId: '', role: 'member' }])}>{t('Add a member')}</button>
    </div>
  );
}

function JuryModal({ initial, min, onClose, onSave }: { initial: Array<{ teacherId: string; role: PvJuryRole }>; min: number; onClose: () => void; onSave: (m: JuryMember[]) => Promise<unknown> }) {
  const { t } = useI18n();
  const [rows, setRows] = useState<JuryMember[]>(initial.length ? initial.map((r) => ({ teacherId: r.teacherId, role: r.role })) : [{ teacherId: '', role: 'president' }, { teacherId: '', role: 'rapporteur' }]);
  const filled = rows.filter((r) => r.teacherId);
  return (
    <Modal onClose={onClose} title={t('Jury')} size="lg" onSubmit={() => filled.length >= min && onSave(filled)}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button><button type="submit" className="btn-primary" disabled={filled.length < min}>{t('Save')}</button></>}>
      <p className="mb-2 text-xs text-surface-600 dark:text-surface-300">{t('At least {n} members.', { n: min })}</p>
      <JuryRows rows={rows} setRows={setRows} />
    </Modal>
  );
}

/** Date + time, a room or a video link, and the jury (at least `min` members). */
function DefenseModal({ title, min, initialJury, earliest, latest, notBefore, onClose, onSave }: {
  title: string; min: number; initialJury: Array<{ teacherId: string; role: PvJuryRole }>;
  /** Today: an earlier date is allowed (a defense recorded after the fact) but said (QA L3). */
  earliest: string;
  /** A follow-up defense happens during the internship. */
  latest?: string;
  /** A final defense before the end of the internship is allowed, but said (QA L3). */
  notBefore?: string;
  onClose: () => void; onSave: (at: string, location: string | undefined, jury: JuryMember[]) => Promise<unknown>;
}) {
  const { t, formatDate } = useI18n();
  const [at, setAt] = useState('');
  const [loc, setLoc] = useState('');
  const [rows, setRows] = useState<JuryMember[]>(initialJury.length ? initialJury.map((r) => ({ teacherId: r.teacherId, role: r.role })) : [{ teacherId: '', role: 'president' }, ...(min > 1 ? [{ teacherId: '', role: 'rapporteur' as PvJuryRole }] : [])]);
  const jury = rows.filter((r) => r.teacherId);
  const day = at.slice(0, 10);
  const inRange = !!at && (!latest || day <= latest);
  const past = !!at && day < earliest;
  const ok = inRange && jury.length >= min;
  return (
    <Modal onClose={onClose} title={title} size="lg" onSubmit={() => ok && onSave(new Date(at).toISOString(), loc.trim() || undefined, jury)}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button><button type="submit" className="btn-primary" disabled={!ok}>{t('Save')}</button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="label">{t('Date and time')}<input className="field mt-1" type="datetime-local" value={at} max={latest ? `${latest}T23:59` : undefined} onChange={(e) => setAt(e.target.value)} required /></label>
        <label className="label">{t('Room or video link')}<input className="field mt-1" value={loc} onChange={(e) => setLoc(e.target.value)} maxLength={300} /></label>
      </div>
      {at && !inRange && latest && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{t('Choose a date until {date}, the end of the internship.', { date: formatDate(latest) })}</p>}
      {inRange && past && <p className="mt-2 text-sm text-amber-800 dark:text-amber-300">{t('This date is in the past: only for a defense that already took place.')}</p>}
      {inRange && !past && notBefore && day < notBefore && <p className="mt-2 text-sm text-amber-800 dark:text-amber-300">{t('This date is before the end of the internship ({date}).', { date: formatDate(notBefore) })}</p>}
      <p className="mb-2 mt-3 text-sm font-medium">{t('Jury')} <span className="text-xs font-normal text-surface-500">({t('At least {n} members.', { n: min })})</span></p>
      <JuryRows rows={rows} setRows={setRows} />
    </Modal>
  );
}

function MilestoneModal({ startDate, endDate, onClose, onSave }: { startDate: string; endDate: string; onClose: () => void; onSave: (m: { title: string; weight: number; dueDate?: string | null }) => Promise<unknown> }) {
  const { t, formatDate } = useI18n();
  const [title, setTitle] = useState('');
  const [weight, setWeight] = useState('1');
  const [due, setDue] = useState('');
  // A task of the internship is due within the internship (QA M6; the server checks too).
  const dueOut = !!due && (due < startDate || due > endDate);
  return (
    <Modal onClose={onClose} title={t('Add a task')} onSubmit={() => title.trim() && !dueOut && onSave({ title: title.trim(), weight: Number(weight) || 1, dueDate: due || null })}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button><button type="submit" className="btn-primary">{t('Save')}</button></>}>
      <label className="label">{t('Task (from the specifications)')}<input className="field mt-1" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} autoFocus /></label>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <label className="label">{t('Weight')}<input className="field mt-1" type="number" min={1} max={100} value={weight} onChange={(e) => setWeight(e.target.value)} /></label>
        <label className="label">{t('Due date')}<input className="field mt-1" type="date" value={due} min={startDate} max={endDate} onChange={(e) => setDue(e.target.value)} /></label>
      </div>
      {dueOut && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{t('Choose a date between {start} and {end}.', { start: formatDate(startDate), end: formatDate(endDate) })}</p>}
    </Modal>
  );
}

function JournalModal({ progress, entry, startDate, endDate, onClose, onSave }: {
  progress: PfeProgress;
  /** The internship period: an entry is dated inside it, never in the future (same rule as the server). */
  startDate: string;
  endDate: string;
  /** Editing an existing entry (its date is fixed). */
  entry?: PfeJournalEntry;
  onClose: () => void;
  onSave: (e: Parameters<typeof apiCreateJournalEntry>[1]) => Promise<unknown>;
}) {
  const { t, formatDate } = useI18n();
  const maxDate = endDate < todayIso() ? endDate : todayIso();
  const [f, setF] = useState({
    entryDate: entry?.entryDate ?? maxDate, tasks: entry?.tasks ?? '', difficulties: entry?.difficulties ?? '',
    skills: entry?.skills ?? '', workMode: (entry?.workMode ?? 'on_site') as 'on_site' | 'remote', hours: entry ? String(entry.hours) : '', milestoneIds: entry?.milestoneIds ?? ([] as string[]),
  });
  const open = progress.milestones.filter((m) => !m.reached);
  return (
    <Modal onClose={onClose} title={entry ? t('Edit the journal entry') : t('Daily journal')} size="lg"
      onSubmit={() => onSave({ entryDate: f.entryDate, tasks: f.tasks.trim(), difficulties: f.difficulties.trim() || undefined, skills: f.skills.trim(), workMode: f.workMode, milestoneIds: f.milestoneIds, ...(f.hours !== '' ? { hours: Number(f.hours) } : {}) })}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button><button type="submit" className="btn-primary">{t('Save')}</button></>}>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="label">{t('Date')}<input className="field mt-1" type="date" value={f.entryDate} min={startDate} max={maxDate} disabled={!!entry} onChange={(e) => setF({ ...f, entryDate: e.target.value })} required /></label>
        <label className="label">{t('Hours')}<input className="field mt-1" type="number" min={0} max={24} step={0.5} value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} /></label>
        <label className="label">{t('Work mode')}
          <select className="field mt-1" value={f.workMode} onChange={(e) => setF({ ...f, workMode: e.target.value as 'on_site' | 'remote' })}>
            <option value="on_site">{t('On site')}</option>
            <option value="remote">{t('Remote')}</option>
          </select>
        </label>
        <label className="label sm:col-span-3">{t('Activities')}<textarea className="field mt-1" rows={3} value={f.tasks} onChange={(e) => setF({ ...f, tasks: e.target.value })} required maxLength={4000} /></label>
        <label className="label sm:col-span-3">{t('Difficulties')}<textarea className="field mt-1" rows={2} value={f.difficulties} onChange={(e) => setF({ ...f, difficulties: e.target.value })} maxLength={4000} /></label>
        <label className="label sm:col-span-3">{t('Skills used')}<input className="field mt-1" value={f.skills} onChange={(e) => setF({ ...f, skills: e.target.value })} maxLength={2000} /></label>
      </div>
      {!entry && (f.entryDate < startDate || f.entryDate > maxDate) && (
        <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{t('The date must fall within the internship ({start} → {end}) and not in the future.', { start: formatDate(startDate), end: formatDate(endDate) })}</p>
      )}
      {open.length > 0 && (
        <fieldset className="mt-3">
          <legend className="label">{t('Tasks worked on')}</legend>
          {open.map((m) => (
            <label key={m.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={f.milestoneIds.includes(m.id)} onChange={(e) => setF({ ...f, milestoneIds: e.target.checked ? [...f.milestoneIds, m.id] : f.milestoneIds.filter((x) => x !== m.id) })} />
              {m.title}
            </label>
          ))}
        </fieldset>
      )}
    </Modal>
  );
}
