import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  Award,
  BookOpen,
  CheckCircle2,
  Circle,
  FileText,
  Link2,
  Loader2,
  Lock,
  Pencil,
  Send,
  Upload,
  ArrowLeft,
} from 'lucide-react';
import {
  apiAddInternshipNote,
  apiInternshipOverview,
  apiTransitionInternship,
  apiUploadInternshipDocument,
  InternshipEvent,
  InternshipNoteCategory,
  InternshipOverview,
  InternshipRequirement,
  InternshipStatus,
} from '../../api';
import { Modal } from '../ui/Modal';
import { Badge } from '../ui/Badge';
import { LoadingState } from '../ui/States';
import { useToast } from '../../toast';
import { useI18n } from '../../i18n';
import { formatDateTime } from '../../i18n/runtime';
import {
  ACTION_LABEL,
  LIFECYCLE,
  NOTE_CATEGORY_LABEL,
  REASON_REQUIRED,
  STATUS_TONE,
  eventText,
  explainInternshipError,
  nextActionText,
  requirementShort,
  requirementText,
  statusText,
} from './labels';
import {
  DocumentsModal,
  EvaluateModal,
  InternshipModal,
  LogbookModal,
  MagicLinkModal,
  ReportModal,
  readAsBase64,
  studentLabel,
} from './Modals';
import { StudentRequestModal } from './StudentRequestModal';
import { PfePanel } from './PfePanel';

/**
 * The internship sheet: where a stage is understood and acted on.
 *
 *   timeline     — where it is in its life, at a glance
 *   next step    — what the viewer should do now (the student's guide)
 *   checklist    — what is still missing, each line with the action that fixes it
 *   actions      — only the moves the lifecycle allows from here (staff), or the
 *                  few a student / supervisor owns
 *   history      — who did what, when, why
 *
 * The same sheet serves three viewers. The BACKEND decides what each may do (every
 * mutating route is gated); `viewer` only decides what we OFFER, so nobody is shown
 * a button that would be refused.
 */

/** `company` = the company supervisor's account; `jury` = a teacher on the PV who does not supervise the stage. */
export type Viewer = 'staff' | 'student' | 'supervisor' | 'company' | 'jury' | 'readonly';

/** What a student may do to their own request — hand-mirror of STUDENT_INTERNSHIP_TRANSITIONS. */
const STUDENT_MOVES: Partial<Record<InternshipStatus, InternshipStatus[]>> = {
  draft: ['submitted', 'cancelled'],
  submitted: ['cancelled'],
  under_review: ['cancelled'],
  rejected: ['draft'],
};
const STUDENT_ACTION_LABEL: Partial<Record<InternshipStatus, 'Submit request' | 'Withdraw request' | 'Edit and resubmit'>> = {
  submitted: 'Submit request',
  cancelled: 'Withdraw request',
  draft: 'Edit and resubmit',
};

/** Forward steps first, undoing / stopping steps last. */
const FORWARD: InternshipStatus[] = ['under_review', 'approved', 'ready', 'in-progress', 'completed', 'closed', 'agreement_pending'];
const STOPPING: InternshipStatus[] = ['rejected', 'cancelled', 'suspended'];

export function InternshipDetail({
  internshipId,
  viewer,
  isAdmin = false,
  asPage = false,
  onClose,
  onChanged,
}: {
  internshipId: string;
  viewer: Viewer;
  /** Admin / Manager: may proceed despite missing requirements, with a written reason. */
  isAdmin?: boolean;
  /** A full page with a Back button (the file's own address) instead of a modal; `onClose` goes back. */
  asPage?: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { t, formatDate, formatCurrency } = useI18n();
  const toast = useToast();
  const [ov, setOv] = useState<InternshipOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // A move that needs words: a reason (reject / cancel / suspend) or an override of unmet requirements.
  const [ask, setAsk] = useState<{ status: InternshipStatus; override: boolean; missing: string[] } | null>(null);
  const [panel, setPanel] = useState<null | 'edit' | 'evaluate' | 'documents' | 'logbook' | 'report' | 'link' | 'request'>(null);

  const load = useCallback(async () => {
    try {
      setOv(await apiInternshipOverview(internshipId));
      setError(null);
    } catch (e) {
      setError(explainInternshipError(t, (e as Error).message));
    }
  }, [internshipId, t]);
  useEffect(() => { void load(); }, [load]);

  const changed = async () => { await load(); onChanged(); };

  /** The same sheet in a modal, or as a page of its own with a way back (a plain call, not a component: no remount per render). */
  const shell = (title: ReactNode, children: ReactNode, description?: string) => asPage ? (
    <div className="space-y-5">
      <button type="button" onClick={onClose} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">
        <ArrowLeft size={16} aria-hidden /> {t('Back to the list')}
      </button>
      <header>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {description && <p className="mt-1 text-sm text-surface-500">{description}</p>}
      </header>
      <div className="rounded-xl border border-surface-200 bg-white p-5 dark:border-surface-800 dark:bg-surface-900">{children}</div>
    </div>
  ) : (
    <Modal onClose={onClose} size="xl" title={title} description={description}>{children}</Modal>
  );

  if (!ov) {
    return (
      shell(t('Internship'), error ? <p className="text-sm text-red-600">{error}</p> : <LoadingState />)
    );
  }

  const i = ov.internship;
  const next = nextActionText(t, ov.nextAction, formatDate);
  const canStaff = viewer === 'staff';
  const canStudent = viewer === 'student';
  const canSupervise = viewer === 'supervisor' || viewer === 'staff';
  const closed = i.status === 'closed' || i.status === 'cancelled';

  async function move(status: InternshipStatus, opts: { reason?: string; override?: boolean } = {}) {
    setBusy(status);
    try {
      await apiTransitionInternship(i.id, { status, ...opts });
      setAsk(null);
      toast(t('Status updated'), 'success');
      await changed();
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setBusy(null);
    }
  }

  /** Click on a status button: ask for a reason when the move needs one, and for an override when requirements are missing. */
  function requestMove(status: InternshipStatus, missing: string[]) {
    const needsReason = REASON_REQUIRED.includes(status);
    if (missing.length > 0) {
      if (isAdmin) setAsk({ status, override: true, missing });
      return;
    }
    if (needsReason) setAsk({ status, override: false, missing: [] });
    else void move(status);
  }

  async function uploadFor(kind: string, file: File | undefined) {
    if (!file) return;
    setBusy(`doc:${kind}`);
    try {
      await apiUploadInternshipDocument(i.id, kind as never, file.name, await readAsBase64(file));
      toast(t('Document uploaded'), 'success');
      await changed();
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setBusy(null);
    }
  }

  // ---- which moves to offer ----------------------------------------------------------
  const options = ov.requirements.transitions.filter((o) => o.status !== 'evaluated' && o.status !== 'planned');
  const staffMoves = [
    ...FORWARD.map((s) => options.find((o) => o.status === s)).filter(Boolean),
    ...options.filter((o) => !FORWARD.includes(o.status) && !STOPPING.includes(o.status)),
    ...STOPPING.map((s) => options.find((o) => o.status === s)).filter(Boolean),
  ] as typeof options;
  const studentMoves = (STUDENT_MOVES[i.status] ?? []).filter((s) => i.nextStatuses.includes(s));

  const needsEvaluation = (i.status === 'completed' || i.status === 'evaluated' || (!i.typeId && ['planned', 'in-progress', 'ready'].includes(i.status)));
  const toStart = ov.requirements.requirements.filter((r) => r.requiredFor.some((s) => s === 'ready' || s === 'in-progress'));
  const toFinish = ov.requirements.requirements.filter((r) => !toStart.includes(r));

  return (
    <>
      {shell(
        <span className="flex flex-wrap items-center gap-2">
            {canStudent ? i.company : studentLabel(i)}
            <Badge tone={STATUS_TONE[i.status]}>{statusText(t, i.status)}</Badge>
            {i.typeLabel && <Badge tone="neutral">{i.typeLabel}</Badge>}
          </span>,
        <div className="space-y-6">
          <Timeline status={i.status} />

          {/* What happens next — the student's guide, and a useful summary for everyone else. */}
          <section aria-label={t('Next step')} className="rounded-xl border border-brand-200 bg-brand-50/60 p-4 dark:border-brand-500/30 dark:bg-brand-500/10">
            <p className="text-xs font-semibold uppercase tracking-wide text-brand-700 dark:text-brand-300">{canStudent ? t('What to do now') : t('Where it stands')}</p>
            <p className="mt-1 text-base font-semibold">{next.title}</p>
            <p className="mt-0.5 text-sm text-surface-600 dark:text-surface-300">{next.hint}</p>
            {canStudent && (
              <div className="mt-3 flex flex-wrap gap-2">
                {ov.nextAction.code === 'submit_request' && <button type="button" onClick={() => requestMove('submitted', [])} className="btn-primary">{t('Submit request')}</button>}
                {(ov.nextAction.code === 'fix_request') && <button type="button" onClick={() => requestMove('draft', [])} className="btn-primary">{t('Edit and resubmit')}</button>}
                {(ov.nextAction.code === 'upload_convention' || ov.nextAction.code === 'upload_documents') && <button type="button" onClick={() => setPanel('documents')} className="btn-primary">{t('Open my documents')}</button>}
                {(ov.nextAction.code === 'fill_logbook' || ov.nextAction.code === 'fix_logbook') && <button type="button" onClick={() => setPanel('logbook')} className="btn-primary">{t('Open my logbook')}</button>}
                {ov.nextAction.code === 'upload_report' && <button type="button" onClick={() => setPanel('report')} className="btn-primary">{t('Upload my report')}</button>}
                {ov.nextAction.code === 'assign_supervisor' && <button type="button" onClick={() => setPanel('request')} className="btn-primary">{t('Add supervisor details')}</button>}
              </div>
            )}
          </section>

          {(i.status === 'rejected' || i.status === 'cancelled' || i.status === 'suspended') && <StopReason events={ov.events} status={i.status} />}

          {/* ----- actions ----- */}
          {(canStaff || canStudent || canSupervise) && !closed && (
            <section aria-label={t('Actions')} className="flex flex-wrap items-center gap-2">
              {canStaff && staffMoves.map((o) => {
                const blocked = o.missing.length > 0;
                const stopping = STOPPING.includes(o.status);
                const label = t(ACTION_LABEL[o.status]);
                return (
                  <button
                    key={o.status}
                    type="button"
                    disabled={busy !== null || (blocked && !isAdmin)}
                    onClick={() => requestMove(o.status, o.missing)}
                    title={blocked ? t('Missing: {list}', { list: o.missing.map((k) => requirementShort(t, k)).join(', ') }) : undefined}
                    className={
                      'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition disabled:opacity-50 ' +
                      (stopping
                        ? 'border border-red-200 text-red-700 hover:bg-red-50 dark:border-red-500/30 dark:text-red-300 dark:hover:bg-red-500/10'
                        : blocked
                          ? 'border border-surface-300 text-surface-600 hover:bg-surface-50 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800'
                          : 'bg-brand-600 text-white hover:bg-brand-700')
                    }
                  >
                    {busy === o.status ? <Loader2 size={14} className="animate-spin" /> : blocked ? <Lock size={13} /> : null}
                    {label}
                  </button>
                );
              })}
              {canStudent && studentMoves.map((s) => {
                const label = STUDENT_ACTION_LABEL[s];
                if (!label || (ov.nextAction.code === 'submit_request' && s === 'submitted') || (ov.nextAction.code === 'fix_request' && s === 'draft')) return null;
                return (
                  <button key={s} type="button" disabled={busy !== null} onClick={() => requestMove(s, [])} className={s === 'cancelled' ? 'rounded-lg border border-red-200 px-3 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-50 dark:border-red-500/30 dark:text-red-300' : 'btn-primary'}>
                    {t(label)}
                  </button>
                );
              })}
              {canStudent && (i.status === 'draft' || i.status === 'rejected') && (
                <button type="button" onClick={() => setPanel('request')} className="inline-flex items-center gap-1.5 rounded-lg border border-surface-300 px-3 py-1.5 text-sm font-semibold hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">
                  <Pencil size={14} /> {t('Edit my request')}
                </button>
              )}
            </section>
          )}

          {/* ----- checklist ----- */}
          {ov.requirements.requirements.length > 0 && (
            <section aria-label={t('Requirements')}>
              <h3 className="mb-2 text-sm font-semibold">{t('Requirements')}{i.typeLabel ? <span className="font-normal text-surface-500"> · {i.typeLabel}</span> : null}</h3>
              <div className="grid gap-4 md:grid-cols-2">
                {[{ title: t('To start'), list: toStart }, { title: t('To finish'), list: toFinish }].filter((g) => g.list.length > 0).map((g) => (
                  <div key={g.title} className="rounded-xl border border-surface-200 dark:border-surface-800">
                    <p className="border-b border-surface-100 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-surface-400 dark:border-surface-800">{g.title}</p>
                    <ul className="divide-y divide-surface-100 dark:divide-surface-800">
                      {g.list.map((r) => (
                        <RequirementRow
                          key={r.key}
                          r={r}
                          busy={busy === `doc:${r.key.replace(/^(completion_)?document:/, '')}` || (r.key === 'convention' && busy === 'doc:convention')}
                          canUpload={(canStaff || canStudent) && !closed}
                          onUpload={(kind, file) => uploadFor(kind, file)}
                          onOpen={(what) => setPanel(what)}
                          viewer={viewer}
                        />
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* ----- facts ----- */}
          <section aria-label={t('Details')} className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            <Fact label={t('Company')}>{i.company}</Fact>
            <Fact label={t('Subject')}>{i.subject}</Fact>
            <Fact label={t('Academic supervisor')}>{i.supervisorTeacherName ?? <span className="text-surface-400">—</span>}</Fact>
            <Fact label={t('Company supervisor')}>
              {i.professionalSupervisorName ? (
                <span>{i.professionalSupervisorName}{(i.professionalSupervisorEmail || i.professionalSupervisorPhone) && <span className="block text-xs text-surface-500">{[i.professionalSupervisorEmail, i.professionalSupervisorPhone].filter(Boolean).join(' · ')}</span>}</span>
              ) : <span className="text-surface-400">—</span>}
            </Fact>
            {i.compensation !== null && <Fact label={t('Compensation')}>{formatCurrency(i.compensation)}</Fact>}
            {i.skills.length > 0 && <Fact label={t('Target skills')}><span className="flex flex-wrap gap-1">{i.skills.map((sk) => <span key={sk} className="rounded-full bg-surface-100 px-2 py-0.5 text-xs dark:bg-surface-800">{sk}</span>)}</span></Fact>}
            {(i.defenseDate || i.defenseLocation) && (
              <Fact label={t('Defense')}>
                {i.defenseDate ? formatDateTime(i.defenseDate) : '—'}
                {(i.defenseLocation || i.defenseJury) && <span className="block text-xs text-surface-500">{[i.defenseLocation, i.defenseJury].filter(Boolean).join(' · ')}</span>}
              </Fact>
            )}
            {i.evaluationGrade !== null && (
              <Fact label={t('Evaluation')}>
                <span className="font-semibold">{i.evaluationGrade} / 20</span> {i.validated && <Badge tone="success">{t('internships::Validated')}</Badge>}
              </Fact>
            )}
            {ov.logbook.entries > 0 && (
              <Fact label={t('Logbook')}>{t('{approved} of {entries} entries approved · {hours} h validated', { approved: ov.logbook.approved, entries: ov.logbook.entries, hours: ov.logbook.hoursApproved })}</Fact>
            )}
          </section>

          <PfePanel internship={i} viewer={viewer} isAdmin={isAdmin} onChanged={() => void changed()} />

          {/* ----- tools ----- */}
          <section aria-label={t('Files and follow-up')} className="flex flex-wrap gap-2 border-t border-surface-100 pt-4 dark:border-surface-800">
            {viewer !== 'company' && viewer !== 'jury' && <ToolButton icon={<FileText size={15} />} onClick={() => setPanel('documents')}>{t('Documents')}</ToolButton>}
            <ToolButton icon={<BookOpen size={15} />} onClick={() => setPanel('logbook')}>{t('Logbook')}</ToolButton>
            {(viewer !== 'company' || i.reportFilename) && <ToolButton icon={<Upload size={15} />} onClick={() => setPanel('report')}>{i.reportFilename ? t('Report') : t('Upload report')}</ToolButton>}
            {(canStaff || canStudent) && !closed && <ToolButton icon={<Link2 size={15} />} onClick={() => setPanel('link')}>{t('External supervisor link')}</ToolButton>}
            {canSupervise && needsEvaluation && !closed && <ToolButton icon={<Award size={15} />} onClick={() => setPanel('evaluate')}>{i.evaluationGrade !== null ? t('Change evaluation') : t('Evaluate')}</ToolButton>}
            {canStaff && !closed && <ToolButton icon={<Pencil size={15} />} onClick={() => setPanel('edit')}>{t('Edit details')}</ToolButton>}
          </section>

          {canSupervise && <NoteComposer internshipId={i.id} onSaved={changed} />}

          <History events={ov.events} showActor={viewer !== 'student' && viewer !== 'readonly'} />
        </div>,
        `${canStudent ? '' : `${i.company} · `}${i.subject} · ${formatDate(i.startDate)} → ${formatDate(i.endDate)}`,
      )}

      {ask && (
        <ReasonDialog
          ask={ask}
          label={t(ACTION_LABEL[ask.status])}
          busy={busy === ask.status}
          onCancel={() => setAsk(null)}
          onConfirm={(reason) => move(ask.status, { reason, override: ask.override })}
        />
      )}
      {panel === 'edit' && <InternshipModal internship={i} onClose={() => setPanel(null)} onSaved={() => { setPanel(null); void changed(); }} />}
      {panel === 'evaluate' && <EvaluateModal internship={i} onClose={() => setPanel(null)} onSaved={() => { setPanel(null); void changed(); }} />}
      {panel === 'documents' && <DocumentsModal internship={i} student={canStudent} withSpecs={!!ov?.requirements.requirements.some((r) => r.key === 'document:cahier-charges')} onClose={() => { setPanel(null); void changed(); }} onError={(m) => toast(m, 'error')} />}
      {panel === 'logbook' && <LogbookModal internship={i} onClose={() => { setPanel(null); void changed(); }} onError={(m) => toast(m, 'error')} />}
      {panel === 'report' && <ReportModal internship={i} onClose={() => setPanel(null)} onError={(m) => toast(m, 'error')} onSaved={() => { setPanel(null); void changed(); }} />}
      {panel === 'link' && <MagicLinkModal internship={i} onClose={() => setPanel(null)} onError={(m) => toast(m, 'info')} />}
      {panel === 'request' && <StudentRequestModal internship={i} onClose={() => setPanel(null)} onSaved={() => { setPanel(null); void changed(); }} />}
    </>
  );
}

// ---------------------------------------------------------------------------------------

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wide text-surface-400">{label}</p>
      <div className="mt-0.5">{children}</div>
    </div>
  );
}

function ToolButton({ icon, onClick, children }: { icon: React.ReactNode; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center gap-1.5 rounded-lg border border-surface-200 px-3 py-1.5 text-sm font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">
      {icon} {children}
    </button>
  );
}

/** The stage's place in its life. Side states (suspended / rejected / cancelled) mark where it stopped. */
function Timeline({ status }: { status: InternshipStatus }) {
  const { t } = useI18n();
  const index = status === 'planned' ? LIFECYCLE.indexOf('ready')
    : status === 'suspended' ? LIFECYCLE.indexOf('in-progress')
      : status === 'rejected' ? LIFECYCLE.indexOf('under_review')
        : status === 'cancelled' ? -1
          : LIFECYCLE.indexOf(status);
  const stopped = status === 'suspended' || status === 'rejected' || status === 'cancelled';
  return (
    <ol aria-label={t('Internship progress')} className="flex items-start gap-1 overflow-x-auto pb-1">
      {LIFECYCLE.map((s, n) => {
        const done = index >= 0 && n < index;
        const current = n === index;
        return (
          <li key={s} aria-current={current ? 'step' : undefined} className="flex min-w-[4.5rem] flex-1 flex-col items-center gap-1 text-center">
            <span
              className={
                'grid h-6 w-6 place-items-center rounded-full text-[11px] font-bold ' +
                (current ? (stopped ? 'bg-red-500 text-white' : 'bg-brand-600 text-white ring-4 ring-brand-100 dark:ring-brand-500/20')
                  : done ? 'bg-emerald-500 text-white'
                    : 'bg-surface-200 text-surface-500 dark:bg-surface-700 dark:text-surface-300')
              }
            >
              {done ? <CheckCircle2 size={14} /> : n + 1}
            </span>
            <span className={'text-[11px] leading-tight ' + (current ? 'font-semibold text-surface-900 dark:text-surface-100' : 'text-surface-500')}>{statusText(t, s)}</span>
          </li>
        );
      })}
    </ol>
  );
}

function StopReason({ events, status }: { events: InternshipEvent[]; status: InternshipStatus }) {
  const { t } = useI18n();
  const last = events.find((e) => e.toStatus === status);
  return (
    <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm dark:border-red-500/30 dark:bg-red-500/10">
      <AlertTriangle size={16} className="mt-0.5 shrink-0 text-red-600" />
      <div>
        <p className="font-semibold text-red-800 dark:text-red-200">{statusText(t, status)}</p>
        {last?.reason ? <p className="text-red-700 dark:text-red-300">{last.reason}</p> : <p className="text-red-700 dark:text-red-300">{t('No reason was recorded.')}</p>}
      </div>
    </div>
  );
}

function RequirementRow({
  r, busy, canUpload, viewer, onUpload, onOpen,
}: {
  r: InternshipRequirement;
  busy: boolean;
  canUpload: boolean;
  viewer: Viewer;
  onUpload: (kind: string, file: File | undefined) => void;
  onOpen: (what: 'edit' | 'logbook' | 'report' | 'request') => void;
}) {
  const { t } = useI18n();
  const docKind = r.key === 'convention' ? 'convention' : r.key.replace(/^(completion_)?document:/, '');
  const isDoc = r.key === 'convention' || r.key.startsWith('document:') || r.key.startsWith('completion_document:');
  return (
    <li className="flex items-start gap-2 px-3 py-2 text-sm">
      {r.met ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-500" aria-label={t('Done')} /> : <Circle size={16} className="mt-0.5 shrink-0 text-surface-300" aria-label={t('To do')} />}
      <span className={'min-w-0 flex-1 ' + (r.met ? 'text-surface-500' : '')}>{requirementText(t, r)}</span>
      {!r.met && isDoc && canUpload && (
        <label className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-xs font-semibold text-brand-600 hover:underline">
          {busy ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />} {t('Upload')}
          <input type="file" className="hidden" accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx" onChange={(e) => { onUpload(docKind, e.target.files?.[0]); e.target.value = ''; }} />
        </label>
      )}
      {!r.met && r.key === 'academic_supervisor' && viewer === 'staff' && <button type="button" onClick={() => onOpen('edit')} className="shrink-0 text-xs font-semibold text-brand-600 hover:underline">{t('Assign')}</button>}
      {!r.met && r.key === 'company_supervisor' && (viewer === 'staff' || viewer === 'student') && <button type="button" onClick={() => onOpen(viewer === 'staff' ? 'edit' : 'request')} className="shrink-0 text-xs font-semibold text-brand-600 hover:underline">{t('Add')}</button>}
      {!r.met && r.key === 'min_weeks' && viewer === 'staff' && <button type="button" onClick={() => onOpen('edit')} className="shrink-0 text-xs font-semibold text-brand-600 hover:underline">{t('Change dates')}</button>}
      {!r.met && (r.key === 'logbook' || r.key === 'min_hours') && <button type="button" onClick={() => onOpen('logbook')} className="shrink-0 text-xs font-semibold text-brand-600 hover:underline">{t('Open logbook')}</button>}
      {!r.met && r.key === 'report' && (viewer === 'staff' || viewer === 'student') && <button type="button" onClick={() => onOpen('report')} className="shrink-0 text-xs font-semibold text-brand-600 hover:underline">{t('Upload')}</button>}
    </li>
  );
}

/** Reason for a move that must be justified, or for proceeding despite unmet requirements (recorded). */
function ReasonDialog({
  ask, label, busy, onCancel, onConfirm,
}: {
  ask: { status: InternshipStatus; override: boolean; missing: string[] };
  label: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const short = reason.trim().length >= (ask.override ? 5 : 1);
  return (
    <Modal
      onClose={onCancel}
      size="md"
      title={ask.override ? t('Proceed despite missing requirements?') : label}
      onSubmit={(e) => { e.preventDefault(); if (short) onConfirm(reason.trim()); }}
      footer={(
        <>
          <button type="button" onClick={onCancel} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="submit" disabled={!short || busy} className="btn-primary">{busy && <Loader2 size={14} className="mr-1.5 animate-spin" />}{ask.override ? t('Proceed anyway') : label}</button>
        </>
      )}
    >
      {ask.override && (
        <p className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          {t('Still missing: {list}. Going ahead is recorded in the history with your reason.', { list: ask.missing.map((k) => requirementShort(t, k)).join(', ') })}
        </p>
      )}
      <label className="block text-sm font-medium">
        {t('Reason')}
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} required autoFocus className="mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800" />
      </label>
    </Modal>
  );
}

function NoteComposer({ internshipId, onSaved }: { internshipId: string; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [text, setText] = useState('');
  const [category, setCategory] = useState<InternshipNoteCategory>('meeting');
  const [saving, setSaving] = useState(false);
  async function save() {
    if (!text.trim()) return;
    setSaving(true);
    try {
      await apiAddInternshipNote(internshipId, text.trim(), category);
      setText('');
      onSaved();
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setSaving(false);
    }
  }
  return (
    <section aria-label={t('Supervision notes')} className="rounded-xl border border-surface-200 p-4 dark:border-surface-800">
      <h3 className="text-sm font-semibold">{t('Supervision notes')}</h3>
      <p className="mb-2 text-xs text-surface-500">{t('Meetings held, difficulties, feedback. Visible to the office and supervisors only, never to the student.')}</p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <select value={category} onChange={(e) => setCategory(e.target.value as InternshipNoteCategory)} className="rounded-lg border border-surface-200 bg-white px-2 py-2 text-sm dark:border-surface-700 dark:bg-surface-800" aria-label={t('Category')}>
          {(['meeting', 'difficulty', 'feedback'] as const).map((c) => <option key={c} value={c}>{t(NOTE_CATEGORY_LABEL[c])}</option>)}
        </select>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} placeholder={t('Write a note…')} className="min-w-0 flex-1 rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800" />
        <button type="button" onClick={save} disabled={saving || !text.trim()} className="btn-primary inline-flex items-center justify-center gap-1.5">
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} {t('Add note')}
        </button>
      </div>
    </section>
  );
}

function History({ events, showActor }: { events: InternshipEvent[]; showActor: boolean }) {
  const { t } = useI18n();
  if (events.length === 0) return null;
  return (
    <section aria-label={t('History')}>
      <h3 className="mb-2 text-sm font-semibold">{t('History')}</h3>
      <ol className="space-y-3 border-l border-surface-200 pl-4 dark:border-surface-700">
        {events.map((e) => (
          <li key={e.id} className="relative text-sm">
            <span className={'absolute -left-[1.4rem] top-1.5 h-2 w-2 rounded-full ' + (e.kind === 'override' ? 'bg-amber-500' : e.kind === 'note' ? 'bg-violet-500' : 'bg-surface-300 dark:bg-surface-600')} />
            <p className="font-medium">
              {e.kind === 'note' ? `${e.details?.category ? t(NOTE_CATEGORY_LABEL[String(e.details.category)] ?? NOTE_CATEGORY_LABEL.feedback) : t('Supervision note')}` : eventText(t, e)}
            </p>
            {e.reason && <p className="text-surface-600 dark:text-surface-300">{e.reason}</p>}
            <p className="text-xs text-surface-400">
              {formatDateTime(e.createdAt)}
              {showActor && (e.actorName || e.actorRole) && <> · {e.actorName ?? e.actorRole}</>}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}
