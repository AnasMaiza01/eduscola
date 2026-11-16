import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Circle, FileText, Gavel, Loader2, Lock, ShieldCheck, Target, UserPlus, XCircle } from 'lucide-react';
import {
  apiCreateJournalEntry,
  apiCreateMilestone,
  apiDecideDefense,
  apiDecideSupervision,
  apiDeleteMilestone,
  apiListInternshipDocuments,
  apiLockPv,
  apiOpenAssignmentLetter,
  apiOpenInternshipFile,
  apiOpenPvPdf,
  apiPfeOverview,
  apiRequestMidTermDefense,
  apiRequestSupervision,
  apiReviewInternshipDocument,
  apiSavePfeForm,
  apiSavePvRow,
  apiScheduleFinalDefense,
  apiSetCompanyAuthorization,
  apiSetPvJury,
  apiSupervisionCapacity,
  apiWithdrawSupervision,
  Internship,
  InternshipDocument,
  PfeDefense,
  PfeOverview,
  PfeProgress,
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

/** Who is looking. Only decides what is OFFERED; every route is gated server-side. */
export type PfeViewer = 'staff' | 'student' | 'supervisor' | 'company' | 'jury' | 'readonly';

const PRESTART = ['draft', 'submitted', 'under_review', 'approved', 'agreement_pending', 'ready', 'planned'];

/**
 * The five-phase PFE workflow inside the internship sheet: documents + assignment
 * letter, the PFE form, supervision matching, journal / progress / mid-term, and
 * the jury PV. Rendered only for an internship whose type follows the workflow.
 */
export function PfePanel({ internship, viewer, isAdmin, onChanged }: {
  internship: Internship;
  viewer: PfeViewer;
  /** Admin / Manager: may lock the PV. */
  isAdmin: boolean;
  onChanged: () => void;
}) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const [pfe, setPfe] = useState<PfeOverview | null>(null);
  const [docs, setDocs] = useState<InternshipDocument[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [modal, setModal] = useState<null | 'form' | 'propose' | 'jury' | 'final' | 'journal' | 'milestone'>(null);
  const [ask, setAsk] = useState<null | { title: string; run: (reason: string) => Promise<unknown> }>(null);

  const load = useCallback(async () => {
    try {
      setPfe(await apiPfeOverview(internship.id));
      setDocs(await apiListInternshipDocuments(internship.id).catch(() => []));
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    }
  }, [internship.id, t, toast]);
  useEffect(() => { void load(); }, [load]);

  const act = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try {
      await fn();
      if (ok) toast(ok, 'success');
      await load();
      onChanged();
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setBusy(null);
    }
  };

  if (!pfe) return <div className="flex items-center gap-2 text-sm text-surface-500"><Loader2 size={14} className="animate-spin" /> {t('Loading…')}</div>;
  if (!pfe.enabled) return null;

  const staff = viewer === 'staff';
  const status = internship.status;
  const closed = status === 'closed' || status === 'cancelled';
  const pendingDocs = docs.filter((d) => d.reviewStatus === 'pending');
  const midTerm = pfe.defenses.find((d) => d.kind === 'mid_term' && d.status !== 'withdrawn');
  const final = pfe.defenses.find((d) => d.kind === 'final' && d.status !== 'cancelled');
  const pendingReq = pfe.supervisionRequests.filter((r) => r.status === 'pending');
  const myRow = pfe.viewerTeacherId ? pfe.pv?.rows.find((r) => r.teacherId === String(pfe.viewerTeacherId)) : undefined;

  return (
    <section aria-label={t('PFE workflow')} className="space-y-4 rounded-xl border border-surface-200 p-4 dark:border-surface-800">
      {/* ----- stepper ----- */}
      <ol className="flex flex-wrap gap-2 text-xs">
        {([1, 2, 3, 4, 5] as const).map((n) => (
          <li key={n} className={`flex items-center gap-1 rounded-full px-2.5 py-1 ${n < pfe.phase ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : n === pfe.phase ? 'bg-brand-600 text-white' : 'bg-surface-100 text-surface-500 dark:bg-surface-800'}`}>
            {n < pfe.phase ? <CheckCircle2 size={12} /> : <Circle size={12} />} {n}. {t(PFE_PHASE_LABEL[n])}
          </li>
        ))}
      </ol>

      {/* ----- phase 1: documents + letter ----- */}
      <Block title={t('Initial documents')} icon={<FileText size={15} />}>
        <ul className="flex flex-wrap gap-1.5">
          {pfe.documents.required.map((k) => (
            <li key={k}>
              <Badge tone={pfe.documents.validated.includes(k) ? 'success' : pfe.documents.pending.includes(k) ? 'warning' : pfe.documents.rejected.includes(k) ? 'danger' : 'neutral'}>
                {documentKindText(t, k)} · {pfe.documents.validated.includes(k) ? t('Validated') : pfe.documents.pending.includes(k) ? t('Awaiting review') : pfe.documents.rejected.includes(k) ? t('Rejected — upload a new version') : t('Missing')}
              </Badge>
            </li>
          ))}
        </ul>
        {staff && pfe.phases.documentReview && pendingDocs.length > 0 && (
          <ul className="mt-3 divide-y divide-surface-100 rounded-lg border border-surface-200 dark:divide-surface-800 dark:border-surface-700">
            {pendingDocs.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                <span className="flex-1">{documentKindText(t, d.kind)} <span className="text-surface-500">· {d.filename}</span></span>
                <button type="button" className="text-xs font-semibold text-brand-600 hover:underline" onClick={() => void act(`open-${d.id}`, () => openDoc(d.id))}>{t('Open')}</button>
                <button type="button" className="btn-primary px-2 py-1 text-xs" disabled={!!busy} onClick={() => void act(`v-${d.id}`, () => apiReviewInternshipDocument(internship.id, d.id, 'validated'), t('Document validated'))}>{t('Validate')}</button>
                <button type="button" className="btn-danger px-2 py-1 text-xs" disabled={!!busy} onClick={() => setAsk({ title: t('Why is this document rejected?'), run: (r) => apiReviewInternshipDocument(internship.id, d.id, 'rejected', r) })}>{t('Reject')}</button>
              </li>
            ))}
          </ul>
        )}
        {docs.filter((d) => d.reviewStatus === 'rejected' && d.reviewReason).slice(-3).map((d) => (
          <p key={d.id} className="mt-2 text-xs text-red-600 dark:text-red-400">{documentKindText(t, d.kind)} : {d.reviewReason}</p>
        ))}
        {pfe.letterDocumentId && (
          <button type="button" className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-brand-600 hover:underline" onClick={() => void act('letter', () => apiOpenAssignmentLetter(internship.id))}>
            <FileText size={14} /> {t('Assignment letter')}
          </button>
        )}
      </Block>

      {/* ----- phase 2: form + company supervisor ----- */}
      <Block title={t('PFE form and company supervisor')} icon={<UserPlus size={15} />}>
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <Row k={t('Speciality')} v={pfe.speciality ?? '—'} hint={t('From the academic record')} />
          <Row k={t('Period')} v={`${formatDate(internship.startDate)} → ${formatDate(internship.endDate)}`} hint={t('Between {min} and {max} months', pfe.durationMonths)} />
          <Row k={t('Company supervisor')} v={[pfe.companySupervisor.firstName, pfe.companySupervisor.lastName].filter(Boolean).join(' ') || '—'} hint={pfe.companySupervisor.position ?? undefined} />
          <Row k={t('Account')} v={pfe.companySupervisor.hasAccount ? t('Created') : t('Created when the request is approved')} hint={pfe.companySupervisor.email ?? undefined} />
        </dl>
        {((viewer === 'student' && ['draft', 'rejected'].includes(status)) || (staff && ['draft', 'rejected'].includes(status))) && (
          <button type="button" className="btn-primary mt-3" onClick={() => setModal('form')}>{t('Fill in the PFE form')}</button>
        )}
      </Block>

      {/* ----- phase 3: supervision ----- */}
      <Block title={t('Academic supervision')} icon={<ShieldCheck size={15} />}>
        <p className="text-sm">{internship.supervisorTeacherName ? t('Supervised by {name}', { name: internship.supervisorTeacherName }) : t('No academic supervisor yet')}</p>
        {pfe.supervisionRequests.length > 0 && (
          <ul className="mt-2 space-y-1 text-sm">
            {pfe.supervisionRequests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2">
                <Badge tone={r.status === 'validated' ? 'success' : r.status === 'pending' ? 'warning' : 'neutral'}>{t(REQ_STATUS[r.status])}</Badge>
                <span>{r.teacherName ?? '—'}</span>
                <span className="text-xs text-surface-500">{r.initiator === 'student' ? t('proposed by the student') : t('selected by the teacher')}</span>
                {staff && r.status === 'pending' && (
                  <>
                    <button type="button" className="btn-primary px-2 py-1 text-xs" disabled={!!busy} onClick={() => void act(`sv-${r.id}`, () => apiDecideSupervision(r.id, 'validated'), t('Supervision validated'))}>{t('Validate')}</button>
                    <button type="button" className="btn-danger px-2 py-1 text-xs" disabled={!!busy} onClick={() => setAsk({ title: t('Why is this supervision refused?'), run: (reason) => apiDecideSupervision(r.id, 'rejected', reason) })}>{t('Reject')}</button>
                  </>
                )}
                {viewer === 'student' && r.status === 'pending' && r.initiator === 'student' && (
                  <button type="button" className="text-xs font-semibold text-surface-500 hover:underline" onClick={() => void act(`sw-${r.id}`, () => apiWithdrawSupervision(r.id))}>{t('Withdraw')}</button>
                )}
              </li>
            ))}
          </ul>
        )}
        {viewer === 'student' && pfe.phases.matching && pfe.matching.studentToTeacher && !internship.supervisorTeacherId && !closed && !pendingReq.some((r) => r.initiator === 'student') && status !== 'draft' && (
          <button type="button" className="btn-secondary mt-3" onClick={() => setModal('propose')}>{t('Propose a supervisor')}</button>
        )}
      </Block>

      {/* ----- phase 4: progress, journal, authorization, mid-term ----- */}
      <Block title={t('Progress')} icon={<Target size={15} />}>
        <ProgressChart progress={pfe.progress} />
        <ul className="mt-2 space-y-1 text-sm">
          {pfe.progress.milestones.map((m) => (
            <li key={m.id} className="flex items-center gap-2">
              {m.reached ? <CheckCircle2 size={14} className="text-emerald-600" /> : <Circle size={14} className="text-surface-400" />}
              <span className="flex-1">{m.title} <span className="text-xs text-surface-500">× {m.weight}{m.dueDate ? ` · ${formatDate(m.dueDate)}` : ''}</span></span>
              {mayPlan(viewer, status) && !m.reached && (
                <button type="button" className="text-xs text-surface-500 hover:text-red-600" onClick={() => void act(`md-${m.id}`, () => apiDeleteMilestone(internship.id, m.id))}>{t('Remove')}</button>
              )}
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap gap-2">
          {mayPlan(viewer, status) && <button type="button" className="btn-secondary" onClick={() => setModal('milestone')}>{t('Add a milestone')}</button>}
          {viewer === 'student' && pfe.phases.journal && ['planned', 'ready', 'in-progress'].includes(status) && (
            <button type="button" className="btn-primary" onClick={() => setModal('journal')}>{t('Write today’s journal')}</button>
          )}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-surface-100 pt-3 text-sm dark:border-surface-800">
          <span className="font-medium">{t('Company authorization')}:</span>
          <Badge tone={pfe.companyAuthorized ? 'success' : 'warning'}>{pfe.companyAuthorized ? t('Given') : t('Not given yet')}</Badge>
          {(viewer === 'company' || staff) && !closed && !pfe.companyAuthorized && (
            <button type="button" className="btn-primary px-2 py-1 text-xs" disabled={!!busy} onClick={() => void act('auth', () => apiSetCompanyAuthorization(internship.id, true), t('Authorization recorded'))}>{t('Authorize')}</button>
          )}
          {(viewer === 'company' || staff) && !closed && pfe.companyAuthorized && !internship.reportSubmitted && (
            <button type="button" className="text-xs font-semibold text-surface-500 hover:underline" onClick={() => setAsk({ title: t('Why is the authorization withdrawn?'), run: (r) => apiSetCompanyAuthorization(internship.id, false, r) })}>{t('Withdraw')}</button>
          )}
        </div>
        {pfe.midTerm.enabled && (
          <div className="mt-3 text-sm">
            <span className="font-medium">{t('Mid-term defense (optional)')}:</span>{' '}
            {midTerm ? <Badge tone={midTerm.status === 'accepted' || midTerm.status === 'held' ? 'success' : midTerm.status === 'requested' ? 'warning' : 'danger'}>{t(DEF_STATUS[midTerm.status])}</Badge> : null}
            {!midTerm && viewer === 'student' && (
              pfe.midTerm.eligible
                ? <button type="button" className="btn-primary ml-2 px-2 py-1 text-xs" disabled={!!busy} onClick={() => void act('mt', () => apiRequestMidTermDefense(internship.id), t('Request sent'))}>{t('Request the mid-term defense')}</button>
                : <span className="text-surface-500">{t('Available once {list}.', { list: pfe.midTerm.missing.map((c) => pfeBlockerText(t, c, pfe.midTerm.thresholdPct)).join(' · ') || t('the internship is in progress') })}</span>
            )}
            {staff && midTerm?.status === 'requested' && (
              <span className="ml-2 inline-flex gap-2">
                <button type="button" className="btn-primary px-2 py-1 text-xs" onClick={() => void act('mta', () => apiDecideDefense(midTerm.id, 'validated'), t('Defense accepted'))}>{t('Accept')}</button>
                <button type="button" className="btn-danger px-2 py-1 text-xs" onClick={() => setAsk({ title: t('Why is the defense refused?'), run: (r) => apiDecideDefense(midTerm.id, 'rejected', r) })}>{t('Reject')}</button>
              </span>
            )}
          </div>
        )}
        {!pfe.finalReportAllowed && <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">{t('The final report can be filed once the company has given its authorization.')}</p>}
      </Block>

      {/* ----- phase 5: final defense + PV ----- */}
      {pfe.phases.pv && (
        <Block title={t('Defense and jury report')} icon={<Gavel size={15} />}>
          <p className="text-sm">
            {final ? t('Final defense: {date}{place}', { date: final.scheduledAt ? formatDate(final.scheduledAt.slice(0, 10)) : '—', place: final.location ? ` · ${final.location}` : '' }) : t('Final defense not scheduled yet')}
          </p>
          {staff && !final && !closed && <button type="button" className="btn-secondary mt-2" onClick={() => setModal('final')}>{t('Schedule the final defense')}</button>}
          {pfe.pv && (
            <table className="mt-3 w-full text-sm">
              <thead><tr className="text-left text-xs uppercase text-surface-400"><th className="py-1">{t('Jury')}</th><th>{t('Grade')}</th><th>{t('Comment')}</th></tr></thead>
              <tbody>
                {pfe.pv.rows.map((r) => (
                  <tr key={r.teacherId} className="border-t border-surface-100 dark:border-surface-800">
                    <td className="py-1.5">{r.teacherName ?? '—'} <span className="text-xs text-surface-500">· {t(PV_ROLE_LABEL[r.role])}</span></td>
                    <td>{r.grade === null ? '—' : `${r.grade} / 20`}</td>
                    <td className="text-surface-600 dark:text-surface-300">{r.comment ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {pfe.pv && <p className="mt-2 text-sm font-semibold">{t('Final grade')}: {pfe.pv.finalGrade === null ? '—' : `${pfe.pv.finalGrade} / 20`} {pfe.pv.status === 'locked' && <Badge tone="accent"><Lock size={11} className="mr-1 inline" />{t('Locked')}</Badge>}</p>}
          {pfe.pv && pfe.pv.missingRoles.length > 0 && <p className="text-xs text-amber-700 dark:text-amber-300">{t('Missing on the jury: {roles}', { roles: pfe.pv.missingRoles.map((r) => t(PV_ROLE_LABEL[r])).join(', ') })}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {staff && pfe.pv?.status !== 'locked' && !closed && <button type="button" className="btn-secondary" onClick={() => setModal('jury')}>{pfe.pv ? t('Change the jury') : t('Set the jury')}</button>}
            {myRow && pfe.pv?.status === 'open' && <PvRowForm initial={myRow} onSave={(g, c) => act('row', () => apiSavePvRow(internship.id, g, c), t('Grade saved'))} />}
            {staff && isAdmin && pfe.pv?.status === 'open' && pfe.pv.allGraded && pfe.pv.missingRoles.length === 0 && (
              <button type="button" className="btn-primary" disabled={!!busy} onClick={() => void act('lock', () => apiLockPv(internship.id), t('PV locked'))}><Lock size={14} className="mr-1 inline" />{t('Verify and lock the PV')}</button>
            )}
            {pfe.pv && <button type="button" className="btn-secondary" onClick={() => void act('pvpdf', () => apiOpenPvPdf(internship.id))}>{pfe.pv.status === 'locked' ? t('PV (PDF)') : t('Draft PV (PDF)')}</button>}
          </div>
        </Block>
      )}

      {modal === 'form' && <PfeFormModal internship={internship} pfe={pfe} onClose={() => setModal(null)} onSave={(input) => act('form', () => apiSavePfeForm(internship.id, input), t('PFE form saved')).then(() => setModal(null))} />}
      {modal === 'propose' && <TeacherModal title={t('Propose a supervisor')} studentView onClose={() => setModal(null)} onPick={(id) => act('prop', () => apiRequestSupervision(internship.id, id), t('Proposal sent')).then(() => setModal(null))} />}
      {modal === 'jury' && <JuryModal initial={pfe.pv?.rows ?? []} onClose={() => setModal(null)} onSave={(m) => act('jury', () => apiSetPvJury(internship.id, m), t('Jury saved')).then(() => setModal(null))} />}
      {modal === 'final' && <FinalDefenseModal onClose={() => setModal(null)} onSave={(at, loc) => act('final', () => apiScheduleFinalDefense(internship.id, at, loc), t('Defense scheduled')).then(() => setModal(null))} />}
      {modal === 'milestone' && <MilestoneModal onClose={() => setModal(null)} onSave={(m) => act('ms', () => apiCreateMilestone(internship.id, m), t('Milestone added')).then(() => setModal(null))} />}
      {modal === 'journal' && <JournalModal progress={pfe.progress} onClose={() => setModal(null)} onSave={(e) => act('j', () => apiCreateJournalEntry(internship.id, e), t('Journal entry sent for review')).then(() => setModal(null))} />}
      {ask && <ReasonModal title={ask.title} onClose={() => setAsk(null)} onSubmit={(r) => { const a = ask; setAsk(null); void act('reason', () => a.run(r)); }} />}
    </section>
  );

  function openDoc(docId: string) {
    return apiOpenInternshipFile(`/documents/${docId}/file`);
  }
}

const REQ_STATUS: Record<SupervisionRequest['status'], TranslationKey> = {
  pending: msg('Pending'), validated: msg('Validated'), rejected: msg('Rejected'), withdrawn: msg('Withdrawn'),
};
const DEF_STATUS: Record<PfeDefense['status'], TranslationKey> = {
  requested: msg('Requested'), accepted: msg('Accepted'), rejected: msg('Rejected'), withdrawn: msg('Withdrawn'), held: msg('Held'), cancelled: msg('Cancelled'),
};

function mayPlan(viewer: PfeViewer, status: string): boolean {
  return viewer === 'staff' || viewer === 'supervisor' || (viewer === 'student' && PRESTART.includes(status));
}

function Block({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div>
      <h4 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">{icon} {title}</h4>
      {children}
    </div>
  );
}
function Row({ k, v, hint }: { k: string; v: string; hint?: string }) {
  return (
    <div>
      <dt className="text-xs text-surface-500">{k}</dt>
      <dd>{v}{hint ? <span className="ml-1 text-xs text-surface-400">({hint})</span> : null}</dd>
    </div>
  );
}

/** Progress over time, from the validated journal entries. Plain SVG: no chart library on this screen. */
function ProgressChart({ progress }: { progress: PfeProgress }) {
  const { t } = useI18n();
  if (progress.pct === null) return <p className="text-sm text-surface-500">{t('Add the milestones of the specifications to measure progress.')}</p>;
  const pts = progress.series;
  const W = 320;
  const H = 70;
  const path = pts.length
    ? pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${pts.length === 1 ? W : (i / (pts.length - 1)) * W},${H - (p.pct / 100) * H}`).join(' ')
    : '';
  return (
    <div className="flex items-center gap-4">
      <div className="text-2xl font-bold tabular-nums">{Math.round(progress.pct)}%</div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-16 w-full max-w-xs text-brand-600" role="img" aria-label={t('Progress {pct}%', { pct: Math.round(progress.pct) })}>
        <line x1="0" y1={H} x2={W} y2={H} className="stroke-surface-200 dark:stroke-surface-700" />
        {path && <path d={pts.length === 1 ? `M0,${H} ${path.replace('M', 'L')}` : path} fill="none" stroke="currentColor" strokeWidth="2" />}
      </svg>
    </div>
  );
}

function PvRowForm({ initial, onSave }: { initial: { grade: number | null; comment: string | null }; onSave: (grade: number, comment?: string) => Promise<unknown> }) {
  const { t } = useI18n();
  const [grade, setGrade] = useState(initial.grade === null ? '' : String(initial.grade));
  const [comment, setComment] = useState(initial.comment ?? '');
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void onSave(Number(grade), comment.trim() || undefined); }}>
      <label className="text-sm">{t('My grade')}<input className="field mt-1 w-24" type="number" min={0} max={20} step={0.25} required value={grade} onChange={(e) => setGrade(e.target.value)} /></label>
      <label className="flex-1 text-sm">{t('Comment')}<input className="field mt-1" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} /></label>
      <button type="submit" className="btn-primary">{t('Save my line')}</button>
    </form>
  );
}

export function ReasonModal({ title, onClose, onSubmit }: { title: string; onClose: () => void; onSubmit: (reason: string) => void }) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  return (
    <Modal onClose={onClose} title={title} onSubmit={() => reason.trim() && onSubmit(reason.trim())}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button><button type="submit" className="btn-primary" disabled={!reason.trim()}>{t('Confirm')}</button></>}>
      <textarea className="field" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required autoFocus />
    </Modal>
  );
}

function PfeFormModal({ internship, pfe, onClose, onSave }: { internship: Internship; pfe: PfeOverview; onClose: () => void; onSave: (i: Parameters<typeof apiSavePfeForm>[1]) => Promise<unknown> }) {
  const { t } = useI18n();
  const [f, setF] = useState({
    company: internship.company ?? '', subject: internship.subject ?? '', startDate: internship.startDate, endDate: internship.endDate,
    firstName: pfe.companySupervisor.firstName ?? '', lastName: pfe.companySupervisor.lastName ?? '', email: pfe.companySupervisor.email ?? '',
    phone: pfe.companySupervisor.phone ?? '', position: pfe.companySupervisor.position ?? '',
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal onClose={onClose} title={t('PFE form')} size="lg"
      onSubmit={() => onSave({ company: f.company, subject: f.subject, startDate: f.startDate, endDate: f.endDate, companySupervisor: { firstName: f.firstName, lastName: f.lastName, email: f.email, phone: f.phone, position: f.position } })}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button><button type="submit" className="btn-primary">{t('Save')}</button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="label sm:col-span-2">{t('Company')}<input className="field mt-1" value={f.company} onChange={set('company')} required maxLength={200} /></label>
        <label className="label sm:col-span-2">{t('PFE subject')}<input className="field mt-1" value={f.subject} onChange={set('subject')} required maxLength={300} /></label>
        <label className="label">{t('Start date')}<input className="field mt-1" type="date" value={f.startDate} onChange={set('startDate')} required /></label>
        <label className="label">{t('End date')}<input className="field mt-1" type="date" value={f.endDate} onChange={set('endDate')} required /></label>
        <p className="text-xs text-surface-500 sm:col-span-2">{t('Between {min} and {max} months', pfe.durationMonths)} · {t('Speciality')}: {pfe.speciality ?? t('taken from your academic record when you submit')}</p>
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

function TeacherModal({ title, studentView, onClose, onPick }: { title: string; studentView?: boolean; onClose: () => void; onPick: (teacherId: string) => Promise<unknown> }) {
  const { t } = useI18n();
  const teachers = useTeachers();
  const [id, setId] = useState('');
  const options = (teachers ?? []).filter((x) => !studentView || x.remaining > 0).map((x) => ({ id: x.teacherId, label: x.teacherName ?? x.teacherId, hint: t('{n} places left', { n: x.remaining }) }));
  return (
    <Modal onClose={onClose} title={title} onSubmit={() => id && onPick(id)}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button><button type="submit" className="btn-primary" disabled={!id}>{t('Send')}</button></>}>
      {teachers === null ? <Loader2 className="animate-spin" size={16} /> : <EntityPicker options={options} value={id} onChange={setId} label={t('Teacher')} required emptyText={t('No teacher has room left')} />}
    </Modal>
  );
}

function JuryModal({ initial, onClose, onSave }: { initial: Array<{ teacherId: string; role: PvJuryRole }>; onClose: () => void; onSave: (m: Array<{ teacherId: string; role: PvJuryRole }>) => Promise<unknown> }) {
  const { t } = useI18n();
  const teachers = useTeachers();
  const [rows, setRows] = useState(initial.length ? initial.map((r) => ({ teacherId: r.teacherId, role: r.role })) : [{ teacherId: '', role: 'president' as PvJuryRole }, { teacherId: '', role: 'rapporteur' as PvJuryRole }]);
  const options = (teachers ?? []).map((x) => ({ id: x.teacherId, label: x.teacherName ?? x.teacherId }));
  return (
    <Modal onClose={onClose} title={t('Jury')} size="lg" onSubmit={() => onSave(rows.filter((r) => r.teacherId))}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button><button type="submit" className="btn-primary">{t('Save')}</button></>}>
      <div className="space-y-3">
        {rows.map((r, i) => (
          <div key={i} className="flex items-end gap-2">
            <div className="flex-1"><EntityPicker options={options} value={r.teacherId} onChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, teacherId: v } : x)))} label={t('Teacher')} /></div>
            <select className="field w-40" aria-label={t('Role')} value={r.role} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, role: e.target.value as PvJuryRole } : x)))}>
              {PV_JURY_ROLES.map((role) => <option key={role} value={role}>{t(PV_ROLE_LABEL[role])}</option>)}
            </select>
            <button type="button" className="btn-icon" aria-label={t('Remove')} onClick={() => setRows(rows.filter((_, j) => j !== i))}><XCircle size={16} /></button>
          </div>
        ))}
        <button type="button" className="text-sm font-semibold text-brand-600 hover:underline" onClick={() => setRows([...rows, { teacherId: '', role: 'member' }])}>{t('Add a member')}</button>
      </div>
    </Modal>
  );
}

function FinalDefenseModal({ onClose, onSave }: { onClose: () => void; onSave: (at: string, location?: string) => Promise<unknown> }) {
  const { t } = useI18n();
  const [at, setAt] = useState('');
  const [loc, setLoc] = useState('');
  return (
    <Modal onClose={onClose} title={t('Schedule the final defense')} onSubmit={() => at && onSave(new Date(at).toISOString(), loc.trim() || undefined)}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button><button type="submit" className="btn-primary" disabled={!at}>{t('Save')}</button></>}>
      <label className="label">{t('Date and time')}<input className="field mt-1" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} required /></label>
      <label className="label mt-3">{t('Room')}<input className="field mt-1" value={loc} onChange={(e) => setLoc(e.target.value)} maxLength={200} /></label>
    </Modal>
  );
}

function MilestoneModal({ onClose, onSave }: { onClose: () => void; onSave: (m: { title: string; weight: number; dueDate?: string | null }) => Promise<unknown> }) {
  const { t } = useI18n();
  const [title, setTitle] = useState('');
  const [weight, setWeight] = useState('1');
  const [due, setDue] = useState('');
  return (
    <Modal onClose={onClose} title={t('Add a milestone')} onSubmit={() => title.trim() && onSave({ title: title.trim(), weight: Number(weight) || 1, dueDate: due || null })}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button><button type="submit" className="btn-primary">{t('Save')}</button></>}>
      <label className="label">{t('Milestone (from the specifications)')}<input className="field mt-1" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} autoFocus /></label>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <label className="label">{t('Weight')}<input className="field mt-1" type="number" min={1} max={100} value={weight} onChange={(e) => setWeight(e.target.value)} /></label>
        <label className="label">{t('Due date')}<input className="field mt-1" type="date" value={due} onChange={(e) => setDue(e.target.value)} /></label>
      </div>
    </Modal>
  );
}

function JournalModal({ progress, onClose, onSave }: { progress: PfeProgress; onClose: () => void; onSave: (e: Parameters<typeof apiCreateJournalEntry>[1]) => Promise<unknown> }) {
  const { t } = useI18n();
  const [f, setF] = useState({ entryDate: new Date().toISOString().slice(0, 10), tasks: '', difficulties: '', skills: '', workMode: 'on_site' as 'on_site' | 'remote', milestoneIds: [] as string[] });
  const open = progress.milestones.filter((m) => !m.reached);
  return (
    <Modal onClose={onClose} title={t('Daily journal')} size="lg"
      onSubmit={() => onSave({ ...f, tasks: f.tasks.trim(), difficulties: f.difficulties.trim() || undefined, skills: f.skills.trim() })}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button><button type="submit" className="btn-primary">{t('Send for review')}</button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="label">{t('Date')}<input className="field mt-1" type="date" value={f.entryDate} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setF({ ...f, entryDate: e.target.value })} required /></label>
        <label className="label">{t('Work mode')}
          <select className="field mt-1" value={f.workMode} onChange={(e) => setF({ ...f, workMode: e.target.value as 'on_site' | 'remote' })}>
            <option value="on_site">{t('On site')}</option>
            <option value="remote">{t('Remote')}</option>
          </select>
        </label>
        <label className="label sm:col-span-2">{t('Tasks carried out')}<textarea className="field mt-1" rows={3} value={f.tasks} onChange={(e) => setF({ ...f, tasks: e.target.value })} required maxLength={4000} /></label>
        <label className="label sm:col-span-2">{t('Difficulties')}<textarea className="field mt-1" rows={2} value={f.difficulties} onChange={(e) => setF({ ...f, difficulties: e.target.value })} maxLength={4000} /></label>
        <label className="label sm:col-span-2">{t('Skills used')}<input className="field mt-1" value={f.skills} onChange={(e) => setF({ ...f, skills: e.target.value })} maxLength={2000} /></label>
      </div>
      {open.length > 0 && (
        <fieldset className="mt-3">
          <legend className="label">{t('Milestones reached today')}</legend>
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
