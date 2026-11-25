import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  Award,
  Ban,
  BookOpen,
  Briefcase,
  Check,
  CheckCircle2,
  Circle,
  Eye,
  FileText,
  Hourglass,
  Link2,
  Loader2,
  Lock,
  Pencil,
  Route,
  Send,
  Undo2,
  Upload,
  ShieldCheck,
  XCircle,
  ArrowLeft,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  apiAddInternshipNote,
  apiReportInternshipProblem,
  apiReviewInternshipDocument,
  apiUpdateInternship,
  apiInternshipOverview,
  apiListInternshipDocuments,
  apiListInternshipLogbook,
  apiOpenInternshipDocumentLink,
  apiSetInternshipArchived,
  apiTransitionInternship,
  apiUploadInternshipDocument,
  apiVerifyInternshipCompany,
  InternshipDocument,
  InternshipLogbookEntry,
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
  LIFECYCLE_STEPS,
  lifecycleStepIndex,
  NOTE_CATEGORY_LABEL,
  REASON_REQUIRED,
  STATUS_TONE,
  eventText,
  documentKindText,
  explainInternshipError,
  nextActionText,
  staffNextActionText,
  INTERNSHIP_REVIEW_STATUSES,
  requirementShort,
  requirementText,
  statusText,
  uploadAccept,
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
import { PfePanel, ReasonModal, TeacherModal } from './PfePanel';
import { useStagesAccess } from './stages-access';
import { spacePath } from './spaces';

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
  draft: ['submitted', 'withdrawn'],
  returned: ['submitted', 'withdrawn'],
  submitted: ['withdrawn'],
  under_review: ['withdrawn'],
  rejected: ['draft'],
};
/** The student WITHDRAWS (→ Retiré); only the office cancels (QA L17). */
const STUDENT_ACTION_LABEL: Partial<Record<InternshipStatus, 'Submit request' | 'Withdraw request' | 'Edit and resubmit'>> = {
  submitted: 'Submit request',
  withdrawn: 'Withdraw request',
  draft: 'Edit and resubmit',
};

/**
 * « Validate the phase » = the next step forward, the first of these the file may take. Approval chains
 * on by itself (to ready, or to « waiting for the agreement » while paperwork is missing), and a file
 * waiting for its agreement turns ready on its own when the paperwork arrives.
 */
const VALIDATE_ORDER: InternshipStatus[] = ['approved', 'ready', 'in-progress', 'completed', 'closed'];
/**
 * The three decisions are coloured by what they do (feedback #504, #648): the school's colour
 * validates, amber reports a problem, rose cancels. Only amber and rose stay fixed, because their
 * meaning must not change with a theme.
 */
const ACTION_BUTTON = 'inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-semibold leading-none shadow-md transition hover:-translate-y-0.5 hover:shadow-lg active:translate-y-0 disabled:translate-y-0 disabled:opacity-50 disabled:shadow-none';
const ACTION_VALIDATE = 'border-brand-600 bg-brand-600 text-white shadow-brand-600/25 hover:bg-brand-700';
const ACTION_PROBLEM = 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200';
const ACTION_CANCEL = 'border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200';
const ACTION_TONE_DEFAULT = 'border-brand-300 bg-brand-50 text-brand-800 hover:bg-brand-100 dark:border-brand-500/40 dark:bg-brand-500/10 dark:text-brand-200';
const ACTION_BLOCKED = 'border-surface-300 bg-white text-surface-500 hover:bg-surface-50 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-300 dark:hover:bg-surface-800';

/** The tone of the « where it stands » box: a stop is rose, a request waiting on the office amber, a running file the school's colour. */
type StateTone = { box: string; bubble: string; ink: string; Icon: LucideIcon };
const STATE_TONE: Record<'stopped' | 'waiting' | 'running' | 'closed', StateTone> = {
  stopped: { box: 'border-rose-200 from-rose-50 dark:border-rose-500/30 dark:from-rose-500/10', bubble: 'bg-rose-100 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300', ink: 'text-rose-700 dark:text-rose-300', Icon: AlertTriangle },
  waiting: { box: 'border-amber-200 from-amber-50 dark:border-amber-500/30 dark:from-amber-500/10', bubble: 'bg-amber-100 text-amber-600 dark:bg-amber-500/20 dark:text-amber-300', ink: 'text-amber-700 dark:text-amber-300', Icon: Hourglass },
  running: { box: 'border-brand-200 from-brand-50 dark:border-brand-500/30 dark:from-brand-500/10', bubble: 'bg-brand-100 text-brand-700 dark:bg-brand-500/20 dark:text-brand-300', ink: 'text-brand-700 dark:text-brand-300', Icon: Briefcase },
  closed: { box: 'border-accent-200 from-accent-50 dark:border-accent-500/30 dark:from-accent-500/10', bubble: 'bg-accent-100 text-accent-700 dark:bg-accent-500/20 dark:text-accent-300', ink: 'text-accent-700 dark:text-accent-300', Icon: CheckCircle2 },
};

/** The plain white card of the full-page file (the phases card has its own tint). */
const PAGE_CARD = 'rounded-2xl border border-surface-200 bg-white p-5 shadow-sm dark:border-surface-800 dark:bg-surface-900';
/** Stopped files: the « where it stands » box turns rose. */
const STOPPING: InternshipStatus[] = ['rejected', 'cancelled', 'withdrawn', 'suspended'];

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
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const { user } = useAuth();
  const { has } = useStagesAccess();
  const mayReviewDocs = has('stages.documents.validate');
  // Same permissions as POST /internships/:id/company/verify (QA L12): never a button that 403s.
  const mayVerifyCompany = mayReviewDocs || has('stages.encadrement.validate');
  const [ov, setOv] = useState<InternshipOverview | null>(null);
  // What is filed per kind (current version only): a file awaiting review still leaves its requirement open, so the row says so (feedback #512).
  const [docStates, setDocStates] = useState<Record<string, 'pending' | 'rejected'>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // A move that needs words: a reason (reject / cancel / suspend) or an override of unmet requirements.
  const [ask, setAsk] = useState<{ status: InternshipStatus; override: boolean; missing: string[] } | null>(null);
  const [problemOpen, setProblemOpen] = useState(false);
  const [panel, setPanel] = useState<null | 'edit' | 'supervisor' | 'evaluate' | 'documents' | 'logbook' | 'report' | 'link' | 'request'>(null);
  const [filedDocs, setFiledDocs] = useState<InternshipDocument[]>([]);
  const [logEntries, setLogEntries] = useState<InternshipLogbookEntry[] | null>(null);
  const navigate = useNavigate();
  /** The student writes the daily journal on its own page (feedback #529). */
  const openJournalPage = () => navigate(spacePath('student', 'journal', internshipId));

  const load = useCallback(async () => {
    try {
      // Both at once: one after the other made every file page wait twice (QA T11).
      const [overview, docs, entries] = await Promise.all([
        apiInternshipOverview(internshipId),
        apiListInternshipDocuments(internshipId).catch(() => [] as InternshipDocument[]),
        apiListInternshipLogbook(internshipId).catch(() => null),
      ]);
      setOv(overview);
      // Unreadable for this viewer → no count rather than a false « everything missing ».
      setLogEntries(entries);
      setError(null);
      const next: Record<string, 'pending' | 'rejected'> = {};
      for (const d of docs) {
        if (d.supersededAt || (d.reviewStatus !== 'pending' && d.reviewStatus !== 'rejected')) continue;
        next[d.kind] = d.reviewStatus;
      }
      // A kind whose current version is validated is not in the map; a pending one wins over an older rejected one.
      for (const d of docs) if (!d.supersededAt && d.reviewStatus === 'validated') delete next[d.kind];
      setDocStates(next);
      setFiledDocs(docs.filter((d) => !d.supersededAt).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    } catch (e) {
      setError(explainInternshipError(t, (e as Error).message));
    }
  }, [internshipId, t]);
  useEffect(() => { void load(); }, [load]);

  const changed = async () => { await load(); onChanged(); };
  const [archiving, setArchiving] = useState(false);
  const [verifying, setVerifying] = useState(false);
  /** Staff only, any status: the file leaves (or returns to) the working list; the workflow is untouched (feedback #509). */
  const toggleArchived = async (archived: boolean) => {
    setArchiving(true);
    try {
      await apiSetInternshipArchived(internshipId, archived);
      toast(archived ? t('File archived') : t('File restored from the archive'), 'success');
      await changed();
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setArchiving(false);
    }
  };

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
      {children}
    </div>
  ) : (
    <Modal onClose={onClose} size="xl" title={title} description={description}>{children}</Modal>
  );

  if (!ov) {
    return (
      shell(t('Internship'), <div className={PAGE_CARD}>{error ? <p className="text-sm text-red-600">{error}</p> : <LoadingState />}</div>)
    );
  }

  const i = ov.internship;
  // The student's guide speaks to the student; everyone else gets the same step in the third person.
  const next = (viewer === 'student' ? nextActionText : staffNextActionText)(t, ov.nextAction, formatDate);
  const canStaff = viewer === 'staff';
  // Profile pages are Admin/Manager-only routes (StaffOnly in App.tsx): link only for them (feedback #643).
  // Under validation the office only reviews: no edits of the student's data, no uploads for them (feedback #644; the server refuses too).
  const reviewOnly = canStaff && INTERNSHIP_REVIEW_STATUSES.includes(i.status);
  const linkProfiles = canStaff && (user?.role === 'Admin' || user?.role === 'Manager');
  const profileLink = (to: string, label: ReactNode) => <Link to={to} className="text-brand-700 hover:underline dark:text-brand-300">{label}</Link>;
  const canStudent = viewer === 'student';
  const canSupervise = viewer === 'supervisor' || viewer === 'staff';
  // The company supervisor writes supervision notes too (feedback #524); they see only their own back.
  const canNote = canSupervise || viewer === 'company';
  const closed = i.status === 'closed' || i.status === 'cancelled' || i.status === 'withdrawn';

  /** QA L12: the office verifies the company and the supervisor's e-mail; only then the supervisor may act. */
  async function verifyCompany() {
    setVerifying(true);
    try {
      await apiVerifyInternshipCompany(i.id);
      toast(t('Company and supervisor verified'), 'success');
      await changed();
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setVerifying(false);
    }
  }

  async function move(status: InternshipStatus, opts: { reason?: string; override?: boolean; shiftDates?: boolean } = {}) {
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
    // Sending a request back to the student says what to change: the student reads it (QA M1).
    const needsReason = REASON_REQUIRED.includes(status);
    // Only the calendar is missing: the office may move the dates instead of overriding (QA C4).
    if (missing.length === 1 && missing[0] === 'start_date') {
      setAsk({ status, override: true, missing });
      return;
    }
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
  // The office has four decisions on a file: validate the phase it is in (the next step forward),
  // tell the student about a problem (notification + e-mail), reject a request under validation
  // (QA L15, a written reason the student reads), or cancel the internship (with a reason the student
  // receives the same way). Nothing else: no review, suspend or wait buttons beside them. The
  // « three decisions » rule of feedback #664 was superseded by the QA report of 2026-11-25.
  const transitions = ov.requirements.transitions;
  // A move with missing requirements is offered only to whoever may force it (an Admin), or when only
  // the start date is missing (the dialog then moves the dates); never a greyed, locked button (#664).
  const mayDo = (o: (typeof transitions)[number]) => isAdmin || o.missing.length === 0 || (o.missing.length === 1 && o.missing[0] === 'start_date');
  const validateMove = VALIDATE_ORDER.map((s) => transitions.find((o) => o.status === s)).find((o) => o && mayDo(o));
  const cancelMove = transitions.find((o) => o.status === 'cancelled');
  const rejectMove = INTERNSHIP_REVIEW_STATUSES.includes(i.status) ? transitions.find((o) => o.status === 'rejected') : undefined;
  const canReport = canStaff && !closed;
  const studentMoves = (STUDENT_MOVES[i.status] ?? []).filter((s) => i.nextStatuses.includes(s));
  // The « Actions » panel exists only when it holds a button: an empty one told the student to look
  // for something that is not theirs to do (feedback #658).
  const shownStudentMoves = studentMoves.filter((s) => STUDENT_ACTION_LABEL[s] && !((ov.nextAction.code === 'submit_request' && s === 'submitted') || (ov.nextAction.code === 'fix_request' && s === 'draft')));
  const studentEditable = i.status === 'draft' || i.status === 'returned' || i.status === 'rejected';
  const hasActions = (canStaff && (!!validateMove || !!cancelMove || !!rejectMove || canReport))
    || (canStudent && (shownStudentMoves.length > 0 || studentEditable));

  const needsEvaluation = (i.status === 'completed' || i.status === 'evaluated' || (!i.typeId && ['planned', 'in-progress', 'ready'].includes(i.status)));
  const toStart = ov.requirements.requirements.filter((r) => r.requiredFor.some((s) => s === 'ready' || s === 'in-progress'));
  const toFinish = ov.requirements.requirements.filter((r) => !toStart.includes(r));
  // The student is shown the end-of-internship steps only once everything needed to start is in
  // order (a document counts once it is accepted): asking for the report on day one is noise
  // (feedback #625). While the request is still a request (draft or under validation) nobody needs
  // them: the office decides on the request, not on a report that cannot exist yet (feedback #645).
  const isRequest = i.status === 'draft' || i.status === 'returned' || INTERNSHIP_REVIEW_STATUSES.includes(i.status);
  const stepIndex = lifecycleStepIndex(i.status);
  const progress = stepIndex < 0 ? 0 : Math.round((stepIndex / (LIFECYCLE_STEPS.length - 1)) * 100);
  const tone = STATE_TONE[
    STOPPING.includes(i.status) ? 'stopped' : i.status === 'closed' ? 'closed' : isRequest || i.status === 'approved' ? 'waiting' : 'running'
  ];
  const finishLocked = isRequest || (canStudent && toStart.some((r) => !r.met));
  const openStart = toStart.filter((r) => !r.met && r.key !== 'start_date');
  // Same moment as the server (QA M3): end-of-internship documents once the stage has started.
  const started = ['in-progress', 'suspended', 'completed', 'evaluated'].includes(i.status) && i.startDate <= new Date().toISOString().slice(0, 10);
  const uploadOpen = (key: string) => !key.startsWith('completion_document:') || started;
  // What is still missing, shown on the buttons below (feedback #528). A document counts as
  // missing until it is filed (a pending one waits for the office, it is not missing).
  const docReqs = [...toStart, ...(finishLocked ? [] : toFinish)].filter((r) => r.key === 'convention' || /^(completion_)?document:/.test(r.key)).filter((r) => uploadOpen(r.key));
  const docsMissing = docReqs.filter((r) => !r.met && docStates[r.key === 'convention' ? 'convention' : r.key.replace(/^(completion_)?document:/, '')] !== 'pending').length;
  const logDaysMissing = started && logEntries ? missingWorkingDays(i.startDate, i.endDate, logEntries) : null;
  const weeklyEntries = (logEntries ?? []).filter((e) => !e.entryDate).length;
  const journalBadge = logDaysMissing === null ? undefined : logDaysMissing > 0 ? { warn: true, text: t('{n} days missing', { n: logDaysMissing }) } : { warn: false, text: t('Up to date') };

  return (
    <>
      {shell(
        <span className="flex flex-wrap items-center gap-2">
            {canStudent ? i.company : linkProfiles ? profileLink(`/dashboard/students/${encodeURIComponent(i.studentId)}`, studentLabel(i)) : studentLabel(i)}
            <Badge tone={STATUS_TONE[i.status]}>{statusText(t, i.status)}</Badge>
            {i.typeLabel && <Badge tone="neutral">{i.typeLabel}</Badge>}
            {i.archivedAt && <Badge tone="neutral"><Archive size={12} className="mr-1 inline" aria-hidden />{t('internship::Archived')}</Badge>}
          </span>,
        <div className="space-y-6">
          {/* Two cards: the phases and the decisions in a tinted, raised one of their own, the rest
              of the file (requirements, documents, history) in a plain white one (feedback #648). */}
          {/* A student sees no phase card, only what they can do (feedback #527). */}
          {canStudent && !closed && (
            <div className="flex flex-wrap items-center gap-2">
                {ov.nextAction.code === 'submit_request' && <button type="button" onClick={() => requestMove('submitted', [])} className="btn-primary">{t('Submit request')}</button>}
                {(ov.nextAction.code === 'fix_request') && <button type="button" onClick={() => requestMove('draft', [])} className="btn-primary">{t('Edit and resubmit')}</button>}
                {(ov.nextAction.code === 'upload_convention' || ov.nextAction.code === 'upload_documents') && <button type="button" onClick={() => setPanel('documents')} className="btn-primary">{t('Open my documents')}</button>}
                {(ov.nextAction.code === 'fill_logbook' || ov.nextAction.code === 'fix_logbook') && <button type="button" onClick={() => (ov.dailyJournal ? openJournalPage() : setPanel('logbook'))} className="btn-primary">{t('Open my logbook')}</button>}
                {ov.nextAction.code === 'upload_report' && ov.reportAllowed !== false && <button type="button" onClick={() => setPanel('report')} className="btn-primary">{t('Upload my report')}</button>}
                {ov.nextAction.code === 'assign_supervisor' && <button type="button" onClick={() => setPanel('request')} className="btn-primary">{t('Add supervisor details')}</button>}
                {canStudent && studentMoves.map((s) => {
                  const label = STUDENT_ACTION_LABEL[s];
                  if (!label || (ov.nextAction.code === 'submit_request' && s === 'submitted') || (ov.nextAction.code === 'fix_request' && s === 'draft')) return null;
                  return (
                    <button key={s} type="button" disabled={busy !== null} onClick={() => requestMove(s, [])} className={'inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-semibold leading-none shadow-md transition hover:-translate-y-0.5 hover:shadow-lg disabled:opacity-50 ' + (s === 'withdrawn' ? ACTION_CANCEL : ACTION_TONE_DEFAULT)}>
                      {t(label)}
                    </button>
                  );
                })}
                {canStudent && studentEditable && (
                  <button type="button" onClick={() => setPanel('request')} className="inline-flex items-center gap-1.5 rounded-lg border border-surface-300 px-3 py-1.5 text-sm font-semibold hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">
                    <Pencil size={14} /> {t('Edit my request')}
                  </button>
                )}
            </div>
          )}
          {!canStudent && (
          <div className="overflow-hidden rounded-2xl border border-brand-200 bg-white shadow-lg shadow-brand-500/10 dark:border-brand-500/30 dark:bg-surface-900">
          <header className="relative flex flex-wrap items-center gap-3 overflow-hidden bg-gradient-to-r from-brand-700 via-brand-600 to-accent-600 px-5 py-4 text-white">
            <span aria-hidden className="pointer-events-none absolute -right-10 -top-12 h-36 w-36 rounded-full bg-white/10" />
            <span aria-hidden className="pointer-events-none absolute right-24 -bottom-14 h-28 w-28 rounded-full bg-white/10" />
            <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/20 ring-1 ring-white/30"><Route size={20} aria-hidden /></span>
            <div className="relative min-w-0 flex-1">
              <p className="text-base font-bold leading-tight">{t('Internship steps')}</p>
              <p className="mt-0.5 truncate text-sm text-white/80">
                {stepIndex >= 0 ? t('Phase {n} of {total}: {name}', { n: stepIndex + 1, total: LIFECYCLE_STEPS.length, name: t(LIFECYCLE_STEPS[stepIndex].label) }) : statusText(t, i.status)}
              </p>
            </div>
            {stepIndex >= 0 && (
              <div className="relative flex w-full items-center gap-3 sm:w-48">
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/25">
                  <div className="h-full rounded-full bg-white shadow-[0_0_12px_rgba(255,255,255,0.7)] transition-all duration-700" style={{ width: `${progress}%` }} />
                </div>
                {/* Steps, not a percentage: a « 60 % » here read like the follow-up progress score, a different number (QA T8). */}
                <span className="text-sm font-bold tabular-nums" aria-label={t('Step {n} of {total}', { n: stepIndex + 1, total: LIFECYCLE_STEPS.length })}>{stepIndex + 1}/{LIFECYCLE_STEPS.length}</span>
              </div>
            )}
          </header>
          <div className="space-y-5 bg-gradient-to-b from-brand-50/80 via-white to-white p-4 sm:p-5 dark:from-brand-500/10 dark:via-surface-900 dark:to-surface-900">
          <Timeline status={i.status} requirements={ov.requirements.requirements} events={ov.events} />

          {/* What happens next — the student's guide, and a useful summary for everyone else. */}
          <section aria-label={t('Next step')} className={`rounded-xl border bg-gradient-to-r to-white p-4 shadow-sm dark:to-surface-900 ${tone.box}`}>
            <div className="flex items-start gap-3">
              <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${tone.bubble}`}><tone.Icon size={20} aria-hidden /></span>
              <div className="min-w-0">
                <p className={`text-xs font-bold uppercase tracking-wider ${tone.ink}`}>{canStudent ? t('What to do now') : t('Where it stands')}</p>
                <p className="mt-1 text-base font-semibold text-surface-900 dark:text-surface-50">{next.title}</p>
                <p className="mt-0.5 text-sm text-surface-600 dark:text-surface-300">{next.hint}</p>
                {/* Everything still open before the start, not only the first item (QA L5). */}
                {!isRequest && ['approved', 'agreement_pending', 'ready', 'planned'].includes(i.status) && openStart.length > 1 && (
                  <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-surface-700 dark:text-surface-200">
                    {openStart.map((r) => {
                      const kind = r.key === 'convention' ? 'convention' : r.key.replace(/^document:/, '');
                      const state = docStates[kind];
                      return (
                        <li key={r.key}>
                          {requirementText(t, r)}
                          {state === 'rejected' && <span className="ml-1 font-semibold text-red-700 dark:text-red-300">— {t('rejected, to file again')}</span>}
                          {state === 'pending' && <span className="ml-1 text-amber-700 dark:text-amber-300">— {t('awaiting validation')}</span>}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
            {/* The decisions sit in the same card as the state they answer (feedback #647). */}
            {hasActions && !closed && (
              // Its own bordered panel, not just a rule, so the decisions read as a separate block
              // from the state above while staying in the same card (feedback #505, #647).
              <section aria-label={t('Actions')} className="mt-4 rounded-xl border border-surface-200 bg-white/80 p-3 backdrop-blur dark:border-surface-700 dark:bg-surface-800/60">
                <p className="mb-2.5 text-xs font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400">{t('Actions')}</p>
                <div className="flex flex-wrap items-center gap-2">
                {canStaff && validateMove && (() => {
                  const o = validateMove;
                  const blocked = o.missing.length > 0;
                  return (
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => requestMove(o.status, o.missing)}
                      title={blocked ? t('Missing: {list}', { list: o.missing.map((k) => requirementShort(t, k)).join(', ') }) : undefined}
                      className={`${ACTION_BUTTON} ${blocked ? ACTION_BLOCKED : ACTION_VALIDATE}`}
                    >
                      {busy === o.status ? <Loader2 size={15} className="animate-spin" aria-hidden /> : blocked ? <Lock size={15} aria-hidden /> : <CheckCircle2 size={15} aria-hidden />}
                      {t('Validate the phase')}
                      <span className="font-normal opacity-80">→ {statusText(t, o.status)}</span>
                    </button>
                  );
                })()}
                {canReport && (
                  <button type="button" disabled={busy !== null} onClick={() => setProblemOpen(true)} className={`${ACTION_BUTTON} ${ACTION_PROBLEM}`}>
                    <AlertTriangle size={15} aria-hidden />{t('Report a problem')}
                  </button>
                )}
                {canStaff && rejectMove && (
                  <button type="button" disabled={busy !== null} onClick={() => setAsk({ status: 'rejected', override: false, missing: [] })} className={`${ACTION_BUTTON} ${ACTION_CANCEL}`}>
                    {busy === 'rejected' ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <XCircle size={15} aria-hidden />}{t('Reject the request')}
                  </button>
                )}
                {canStaff && cancelMove && (
                  <button type="button" disabled={busy !== null} onClick={() => setAsk({ status: 'cancelled', override: false, missing: [] })} className={`${ACTION_BUTTON} ${ACTION_CANCEL}`}>
                    {busy === 'cancelled' ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Ban size={15} aria-hidden />}{t('Cancel internship')}
                  </button>
                )}
                </div>
              </section>
            )}
          </section>
          </div>
          </div>
          )}

          <div className={asPage ? `space-y-6 ${PAGE_CARD}` : 'space-y-6'}>
          {(i.status === 'rejected' || i.status === 'cancelled' || i.status === 'withdrawn' || i.status === 'suspended') && <StopReason events={ov.events} status={i.status} />}
          {(i.status === 'returned' || i.status === 'draft') && <ReturnReason events={ov.events} />}

          {/* What the student filed, at a glance, for the office (feedback: easy access to the documents). */}
          {canStaff && (
            <StudentDocuments
              internshipId={i.id}
              required={docReqs}
              docs={filedDocs}
              canReview={!closed && mayReviewDocs}
              onAdd={!closed && !reviewOnly ? () => setPanel('documents') : undefined}
              onChanged={() => void changed()}
            />
          )}

          {/* ----- checklist ----- */}
          {ov.requirements.requirements.length > 0 && (
            <section aria-label={t('Requirements')}>
              <h3 className="mb-2 text-sm font-semibold">{t('Requirements')}{i.typeLabel ? <span className="font-normal text-surface-500"> · {i.typeLabel}</span> : null}</h3>
              <div className="grid gap-4 md:grid-cols-2">
                {[
                  { title: t('To start'), list: canStaff ? toStart.filter((r) => !isDocRequirement(r.key)) : toStart, head: 'border-brand-100 bg-brand-50 text-brand-700 dark:border-brand-500/20 dark:bg-brand-500/10 dark:text-brand-300' },
                  { title: t('To finish'), list: finishLocked ? [] : canStaff ? toFinish.filter((r) => !isDocRequirement(r.key)) : toFinish, head: 'border-accent-100 bg-accent-50 text-accent-700 dark:border-accent-500/20 dark:bg-accent-500/10 dark:text-accent-300' },
                ].filter((g) => g.list.length > 0).map((g) => (
                  <div key={g.title} className="overflow-hidden rounded-xl border border-surface-200 shadow-sm dark:border-surface-800">
                    <p className={`border-b px-3 py-2 text-xs font-bold uppercase tracking-wider ${g.head}`}>{g.title}</p>
                    <ul className="divide-y divide-surface-100 dark:divide-surface-800">
                      {g.list.map((r) => (
                        <RequirementRow
                          key={r.key}
                          r={r}
                          filed={docStates[r.key === 'convention' ? 'convention' : r.key.replace(/^(completion_)?document:/, '')]}
                          busy={busy === `doc:${r.key.replace(/^(completion_)?document:/, '')}` || (r.key === 'convention' && busy === 'doc:convention')}
                          canUpload={((canStaff && !reviewOnly) || canStudent) && !closed && uploadOpen(r.key)}
                          reviewOnly={reviewOnly}
                          reportAllowed={ov.reportAllowed !== false}
                          onUpload={(kind, file) => uploadFor(kind, file)}
                          onOpen={(what) => setPanel(what)}
                          viewer={viewer}
                        />
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
              {finishLocked && canStudent && toFinish.length > 0 && (
                <p className="mt-2 text-xs text-surface-500">{t('The end-of-internship steps will appear here once everything needed to start is in order.')}</p>
              )}
            </section>
          )}

          {/* ----- facts ----- */}
          <section aria-label={t('Details')} className="grid gap-x-6 gap-y-3 rounded-xl border border-surface-100 bg-surface-50/70 p-4 text-sm sm:grid-cols-2 dark:border-surface-800 dark:bg-surface-800/40">
            <Fact label={t('Company')}>{i.company}</Fact>
            <Fact label={t('Subject')}>{i.subject}</Fact>
            <Fact label={t('Academic supervisor')}>{i.supervisorTeacherName ? (linkProfiles && i.supervisorTeacherId ? profileLink(`/dashboard/teachers/${encodeURIComponent(i.supervisorTeacherId)}`, i.supervisorTeacherName) : i.supervisorTeacherName) : <span className="text-surface-400">—</span>}</Fact>
            <Fact label={t('Company supervisor')}>
              {i.professionalSupervisorName ? (
                <span>{canStaff ? profileLink(spacePath('validations', 'supervision', `f-${i.id}`), i.professionalSupervisorName) : i.professionalSupervisorName}{(i.professionalSupervisorEmail || i.professionalSupervisorPhone) && <span className="block text-xs text-surface-500">{[i.professionalSupervisorEmail, i.professionalSupervisorPhone].filter(Boolean).join(' · ')}</span>}
                  {/* QA L12: until the office verifies the company and this e-mail, the supervisor only reads the file. */}
                  {i.professionalSupervisorEmail && (i.companySupervisorVerified
                    ? <span className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300"><ShieldCheck size={12} aria-hidden />{t('Company verified')}</span>
                    : canStaff && mayVerifyCompany && !closed
                      ? <button type="button" disabled={verifying} onClick={() => void verifyCompany()} className="mt-1 inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">{verifying ? <Loader2 size={12} className="animate-spin" aria-hidden /> : <ShieldCheck size={12} aria-hidden />}{t('Verify the company and this supervisor')}</button>
                      : <span className="mt-1 block text-xs text-amber-700 dark:text-amber-300">{t('Company not verified yet')}</span>)}
                </span>
              ) : <span className="text-surface-400">—</span>}
            </Fact>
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

          {/* Reloads when a document changes, so a letter issued by the last validation shows at once. */}
          <PfePanel key={filedDocs.map((d) => `${d.id}:${d.reviewStatus}`).join(',')} internship={i} viewer={viewer} isAdmin={isAdmin} onChanged={() => void changed()} />

          {/* ----- tools ----- */}
          <section aria-label={t('Files and follow-up')} className="flex flex-wrap gap-2 border-t border-surface-100 pt-4 dark:border-surface-800">
            {viewer !== 'company' && viewer !== 'jury' && !canStaff && <ToolButton icon={<FileText size={15} />} onClick={() => setPanel('documents')}
              badge={docReqs.length === 0 ? undefined : docsMissing > 0 ? { warn: true, text: t('{n} missing', { n: docsMissing }) } : { warn: false, text: t('Complete') }}>{t('Documents')}</ToolButton>}
            {/* Under validation the office reads the student's papers; logbook and external link come once the stage is approved (feedback #645). */}
            {/* A PFE daily-journal file keeps ONE journal (in the PFE panel): no weekly logbook beside it (QA M2). */}
            {(!ov.dailyJournal || weeklyEntries > 0) && !(reviewOnly && ov.logbook.entries === 0) && <ToolButton icon={<BookOpen size={15} />} onClick={() => setPanel('logbook')}
              badge={ov.dailyJournal ? undefined : journalBadge}>{ov.dailyJournal ? t('Weekly logbook') : t('Logbook')}</ToolButton>}
            {ov.dailyJournal && canStudent && <ToolButton icon={<BookOpen size={15} />} onClick={openJournalPage} badge={journalBadge}>{t('Logbook')}</ToolButton>}
            {(viewer !== 'company' || i.reportFilename) && (!finishLocked || i.reportFilename) && (!reviewOnly || i.reportFilename) && (ov.reportAllowed !== false || i.reportFilename) && <ToolButton icon={<Upload size={15} />} onClick={() => setPanel('report')}
              badge={i.reportFilename ? { warn: false, text: t('Filed') } : started ? { warn: true, text: t('Missing') } : undefined}>{i.reportFilename ? t('Report') : t('Upload report')}</ToolButton>}
            {(canStaff || canStudent) && !closed && !reviewOnly && <ToolButton icon={<Link2 size={15} />} onClick={() => setPanel('link')}>{t('External supervisor link')}</ToolButton>}
            {canSupervise && needsEvaluation && !closed && <ToolButton icon={<Award size={15} />} onClick={() => setPanel('evaluate')}>{i.evaluationGrade !== null ? t('Change evaluation') : t('Evaluate')}</ToolButton>}
            {canStaff && !closed && <ToolButton icon={<Pencil size={15} />} onClick={() => setPanel('edit')}>{t('Edit details')}</ToolButton>}
            {canStaff && (
              <ToolButton icon={archiving ? <Loader2 size={15} className="animate-spin" /> : i.archivedAt ? <ArchiveRestore size={15} /> : <Archive size={15} />} onClick={() => { if (!archiving) void toggleArchived(!i.archivedAt); }}>
                {i.archivedAt ? t('Restore from the archive') : t('Archive this file')}
              </ToolButton>
            )}
          </section>

          {/* Notes and history are looked up, not read every time: folded by default (feedback #645). */}
          {(canNote || ov.events.length > 0) && (
            <details className="group rounded-xl border border-surface-200 dark:border-surface-800">
              <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold hover:bg-surface-50 dark:hover:bg-surface-800/60">
                {canNote ? t('History and notes') : t('History')}{ov.events.length > 0 && <span className="font-normal text-surface-500"> ({ov.events.length})</span>}
              </summary>
              <div className="space-y-4 border-t border-surface-100 p-4 dark:border-surface-800">
                {canNote && <NoteComposer internshipId={i.id} onSaved={changed} />}
                <History events={ov.events} showActor={viewer !== 'student' && viewer !== 'readonly'} />
              </div>
            </details>
          )}
          </div>
        </div>,
        `${canStudent ? '' : `${i.company} · `}${i.subject} · ${formatDate(i.startDate)} → ${formatDate(i.endDate)}`,
      )}

      {problemOpen && (
        <ProblemDialog
          internshipId={i.id}
          sendsBack={INTERNSHIP_REVIEW_STATUSES.includes(i.status)}
          onCancel={() => setProblemOpen(false)}
          onSent={() => { setProblemOpen(false); void changed(); }}
        />
      )}
      {ask && (
        <ReasonDialog
          ask={ask}
          hint={ask.status === 'cancelled' && canStaff ? t('The student is told by a notification and an e-mail, with your reason.') : undefined}
          label={t(ACTION_LABEL[ask.status])}
          busy={busy === ask.status}
          isAdmin={isAdmin}
          startDate={i.startDate}
          endDate={i.endDate}
          onCancel={() => setAsk(null)}
          onConfirm={(reason, o) => move(ask.status, { reason: reason || undefined, override: o.override, shiftDates: o.shiftDates || undefined })}
        />
      )}
      {panel === 'edit' && <InternshipModal internship={i} reviewOnly={reviewOnly} onClose={() => setPanel(null)} onSaved={() => { setPanel(null); void changed(); }} />}
      {panel === 'supervisor' && (
        <TeacherModal direct title={t('Assign the academic supervisor')} onClose={() => setPanel(null)}
          onPick={(id) => apiUpdateInternship(i.id, { supervisorTeacherId: id }).then(() => { setPanel(null); toast(t('Supervisor assigned'), 'success'); void changed(); }).catch((e) => toast(explainInternshipError(t, (e as Error).message), 'error'))} />
      )}
      {panel === 'evaluate' && <EvaluateModal internship={i} onClose={() => setPanel(null)} onSaved={() => { setPanel(null); void changed(); }} />}
      {panel === 'documents' && <DocumentsModal internship={i} student={canStudent} reviewOnly={reviewOnly} withSpecs={!!ov?.requirements.requirements.some((r) => r.key === 'document:cahier-charges')} onClose={() => { setPanel(null); void changed(); }} onError={(m) => toast(m, 'error')} />}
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

/** The documents the student filed (current versions), each openable in one click. */
/** A requirement that is a document to file (the agreement, a required or an end-of-internship document). */
const isDocRequirement = (key: string) => key === 'convention' || /^(completion_)?document:/.test(key);
const docKindOf = (key: string) => (key === 'convention' ? 'convention' : key.replace(/^(completion_)?document:/, ''));

/**
 * Every document of the student in ONE list, at the top of the file, for the office (feedback #665):
 * the required ones first, missing ones included, then anything else filed. Each line says where it
 * stands, opens in one click, and a file awaiting review is validated or rejected right there.
 */
function StudentDocuments({ internshipId, required, docs, canReview, onAdd, onChanged }: {
  internshipId: string;
  required: InternshipRequirement[];
  /** Current versions only. */
  docs: InternshipDocument[];
  canReview: boolean;
  /** Opens the upload dialog (the office files a paper for the student); absent when nothing may be added. */
  onAdd?: () => void;
  onChanged: () => void;
}) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<InternshipDocument | null>(null);
  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try {
      await fn();
      if (ok) toast(ok, 'success');
      onChanged();
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setBusy(null);
    }
  };
  const latest = (kind: string) => docs.filter((d) => d.kind === kind).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const requiredKinds = [...new Set(required.map((r) => docKindOf(r.key)))];
  const rows: Array<{ kind: string; doc?: InternshipDocument; required: boolean }> = [
    ...requiredKinds.map((kind) => ({ kind, doc: latest(kind), required: true })),
    ...docs.filter((d) => !requiredKinds.includes(d.kind)).map((d) => ({ kind: d.kind, doc: d, required: false })),
  ];
  const missing = rows.filter((r) => !r.doc).length;
  const waiting = rows.filter((r) => r.doc?.reviewStatus === 'pending').length;
  return (
    <section aria-label={t('The student’s documents')} className="overflow-hidden rounded-xl border border-surface-200 dark:border-surface-800">
      <header className="flex flex-wrap items-center gap-2 border-b border-surface-100 bg-surface-50/70 px-4 py-3 dark:border-surface-800 dark:bg-surface-800/40">
        <FileText size={16} className="text-surface-500" aria-hidden />
        <h3 className="text-sm font-semibold">{t('The student’s documents')}</h3>
        {missing > 0 && <Badge tone="warning">{t('{n} missing', { n: missing })}</Badge>}
        {waiting > 0 && <Badge tone="info">{t('{n} to validate', { n: waiting })}</Badge>}
        {rows.length > 0 && missing === 0 && waiting === 0 && <Badge tone="success">{t('Complete')}</Badge>}
        {onAdd && (
          <button type="button" onClick={onAdd} className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-surface-300 px-3 py-1.5 text-xs font-semibold hover:bg-white dark:border-surface-700 dark:hover:bg-surface-800">
            <Upload size={13} aria-hidden /> {t('Add a document')}
          </button>
        )}
      </header>
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-sm text-surface-500">{t('No files uploaded yet.')}</p>
      ) : (
        <ul className="divide-y divide-surface-100 dark:divide-surface-800">
          {rows.map(({ kind, doc }) => (
            <li key={doc?.id ?? `missing-${kind}`} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5 text-sm">
              <FileText size={15} className={'shrink-0 ' + (doc ? 'text-surface-400' : 'text-surface-300')} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className={'block font-medium ' + (doc ? '' : 'text-surface-500')}>{documentKindText(t, kind)}</span>
                {doc
                  ? <span className="block truncate text-xs text-surface-500" title={doc.filename}>{doc.filename} · {formatDate(doc.createdAt)}</span>
                  : <span className="block text-xs text-surface-500">{t('Not filed yet')}</span>}
                {doc?.reviewStatus === 'rejected' && doc.reviewReason && (
                  <span className="block text-xs text-red-700 dark:text-red-300">{t('Reason')} : {doc.reviewReason}</span>
                )}
              </span>
              {!doc ? <Badge tone="warning">{t('Missing')}</Badge>
                : doc.reviewStatus === 'validated' ? <Badge tone="success">{t('Validated')}</Badge>
                  : doc.reviewStatus === 'rejected' ? <Badge tone="danger">{t('Rejected')}</Badge>
                    : <Badge tone="info">{t('Awaiting validation')}</Badge>}
              {doc && (
                <button type="button" onClick={() => { setBusy(`open-${doc.id}`); void apiOpenInternshipDocumentLink(doc).catch((e) => toast(explainInternshipError(t, (e as Error).message), 'error')).finally(() => setBusy(null)); }} disabled={busy === `open-${doc.id}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-surface-300 px-3 py-1.5 text-xs font-semibold hover:bg-surface-50 disabled:opacity-50 dark:border-surface-700 dark:hover:bg-surface-800">
                  {busy === `open-${doc.id}` ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Eye size={13} aria-hidden />} {t('action::Open')}
                </button>
              )}
              {doc && canReview && doc.reviewStatus === 'pending' && (
                <>
                  <button type="button" disabled={busy !== null} className="btn-primary px-3 py-1.5 text-xs"
                    onClick={() => void run(`v-${doc.id}`, () => apiReviewInternshipDocument(internshipId, doc.id, 'validated'), t('Document validated'))}>
                    {busy === `v-${doc.id}` ? <Loader2 size={13} className="animate-spin" aria-hidden /> : t('Validate')}
                  </button>
                  <button type="button" disabled={busy !== null} className="btn-danger px-3 py-1.5 text-xs" onClick={() => setRejecting(doc)}>{t('Reject')}</button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {rejecting && (
        <ReasonModal title={t('Why is this document rejected?')} onClose={() => setRejecting(null)}
          onSubmit={(reason) => { const d = rejecting; setRejecting(null); void run(`r-${d.id}`, () => apiReviewInternshipDocument(internshipId, d.id, 'rejected', reason), t('Document rejected')); }} />
      )}
    </section>
  );
}

function ToolButton({ icon, onClick, children, badge }: { icon: React.ReactNode; onClick: () => void; children: React.ReactNode; badge?: { warn: boolean; text: string } }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center gap-1.5 rounded-xl border border-brand-100 bg-brand-50/60 px-3 py-1.5 text-sm font-medium text-brand-800 transition hover:-translate-y-0.5 hover:border-brand-200 hover:bg-brand-100 hover:shadow-sm dark:border-brand-500/20 dark:bg-brand-500/10 dark:text-brand-200 dark:hover:bg-brand-500/20">
      {icon} {children}
      {badge && (
        <span className={'ml-1 rounded-full px-2 py-0.5 text-xs font-semibold ' + (badge.warn
          ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200'
          : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200')}>{badge.text}</span>
      )}
    </button>
  );
}

/** Working days (Mon–Fri) from the start up to today (or the end) that no weekly entry covers. */
function missingWorkingDays(start: string, end: string, entries: Array<{ startDate: string; endDate: string }>): number {
  const today = new Date().toISOString().slice(0, 10);
  const last = end < today ? end : today;
  let missing = 0;
  for (let d = Date.parse(`${start}T00:00:00Z`); d <= Date.parse(`${last}T00:00:00Z`); d += 86_400_000) {
    const day = new Date(d);
    if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
    const iso = day.toISOString().slice(0, 10);
    if (!entries.some((e) => e.startDate <= iso && iso <= e.endDate)) missing += 1;
  }
  return missing;
}

/**
 * The lifecycle as a browsable six-step stepper (feedback #616): each step groups
 * the statuses that belong together, any other step can be clicked to read what
 * it is about, who acts and what it needs (the current one is already explained
 * by « where it stands », so it opens no second box). Looking at a step changes
 * nothing: only the real status says which steps are done.
 * Side states (suspended / rejected / cancelled) mark where it stopped.
 */
function Timeline({ status, requirements, events }: { status: InternshipStatus; requirements: InternshipRequirement[]; events: InternshipEvent[] }) {
  const { t, formatDate } = useI18n();
  const index = lifecycleStepIndex(status);
  const total = LIFECYCLE_STEPS.length;
  const stopped = status === 'suspended' || status === 'rejected' || status === 'cancelled';
  const [viewed, setViewed] = useState(Math.max(0, index));
  const step = LIFECYCLE_STEPS[viewed];
  const state = index >= 0 && viewed < index ? 'done' : viewed === index ? 'current' : 'later';
  const reached = events.find((e) => step.statuses.includes(e.toStatus as InternshipStatus));
  const needs = requirements.filter((r) => r.requiredFor.some((s) => step.statuses.includes(s as InternshipStatus)));
  return (
    <section aria-label={t('Internship progress')} className="space-y-3">
      {/* One line, joined by a rail: passed steps are green with a check, the current one is the
          filled brand dot, the next ones are outlined. The state in words is for screen readers only: the header badge already
          shows it, and five « Upcoming » pills were noise (feedback #647). */}
      <ol className="flex items-start overflow-x-auto pb-1">
        {LIFECYCLE_STEPS.map((s, n) => {
          const done = index >= 0 && n < index;
          const current = n === index;
          const rail = n === 0 ? null
            : index >= 0 && n < index ? 'bg-accent-500'
              : n === index ? (stopped ? 'bg-gradient-to-r from-accent-500 to-rose-500' : 'bg-gradient-to-r from-accent-500 to-brand-600')
                : 'bg-surface-200 dark:bg-surface-700';
          return (
            <li key={s.key} aria-current={current ? 'step' : undefined} className="relative flex min-w-[6.5rem] flex-1">
              {rail && <span aria-hidden className={`absolute right-1/2 top-[26px] h-[3px] w-full rounded-full ${rail}`} />}
              <button type="button" onClick={() => setViewed(n)} aria-pressed={viewed === n}
                className={'relative flex w-full flex-col items-center gap-1.5 rounded-xl px-1.5 py-2 text-center transition hover:bg-white/80 dark:hover:bg-surface-800/70 ' + (viewed === n ? 'bg-white shadow-sm ring-1 ring-brand-200 dark:bg-surface-800 dark:ring-brand-500/30' : '')}>
                {current && !stopped && <span aria-hidden className="absolute left-1/2 top-2 z-0 h-9 w-9 -translate-x-1/2 animate-ping rounded-full bg-brand-400/40" />}
                <span
                  className={
                    'relative z-10 grid h-9 w-9 place-items-center rounded-full text-sm font-bold transition ' +
                    (current ? (stopped ? 'bg-gradient-to-br from-rose-500 to-red-600 text-white shadow-lg shadow-rose-500/40 ring-4 ring-rose-200 dark:ring-rose-500/30' : 'bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-lg shadow-brand-500/40 ring-4 ring-brand-200 dark:ring-brand-500/30')
                      : done ? 'bg-gradient-to-br from-accent-400 to-accent-600 text-white shadow-md shadow-accent-500/30'
                        : 'border-2 border-surface-200 bg-white text-surface-400 dark:border-surface-600 dark:bg-surface-900 dark:text-surface-400')
                  }
                >
                  {done ? <Check size={18} strokeWidth={3} aria-hidden /> : n + 1}
                </span>
                <span className={'text-[13px] leading-tight ' + (current ? (stopped ? 'font-bold text-rose-700 dark:text-rose-300' : 'font-bold text-brand-700 dark:text-brand-300') : done ? 'font-semibold text-accent-700 dark:text-accent-300' : 'font-medium text-surface-400 dark:text-surface-400')}>{t(s.label)}</span>
                <span className="sr-only">{current ? statusText(t, status) : done ? t('Done') : t('Upcoming')}</span>
              </button>
            </li>
          );
        })}
      </ol>

      {/* The current phase is explained by the « where it stands » box below: this one opens only
          when another phase is clicked, to read what it is about (feedback #616). */}
      {viewed !== index && (
      <div className="rounded-xl border border-brand-100 bg-white p-4 shadow-sm dark:border-brand-500/20 dark:bg-surface-900" aria-live="polite">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex flex-wrap items-center gap-2 font-semibold">
            {t('Phase {n} of {total}: {name}', { n: viewed + 1, total, name: t(step.label) })}
            <Badge tone={state === 'done' ? 'success' : 'neutral'}>
              {state === 'done' ? t('Phase passed') : t('Not reached yet')}
            </Badge>
          </p>
          {index >= 0 && (
            <button type="button" onClick={() => setViewed(index)}
              className="inline-flex items-center gap-1 rounded-lg border border-surface-200 px-2.5 py-1 text-sm font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">
              <X size={14} aria-hidden /> {t('Close')}
            </button>
          )}
        </div>
        <p className="mt-2 text-sm text-surface-700 dark:text-surface-200">{t(step.what)}</p>
        <p className="mt-1 text-xs text-surface-500">{t('Who acts')}: {t(step.who)}</p>
        {state === 'done' && reached && <p className="mt-1 text-xs text-surface-500">{t('Phase reached on {date}', { date: formatDate(reached.createdAt) })}</p>}
        {needs.length > 0 && (
          <div className="mt-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-surface-500">{t('Needed to reach this phase')}</p>
            <ul className="mt-1 space-y-1 text-sm">
              {needs.map((r) => (
                <li key={r.key} className="flex items-start gap-2">
                  {r.met ? <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-accent-600" aria-label={t('Done')} /> : <Circle size={15} className="mt-0.5 shrink-0 text-surface-300" aria-label={t('To do')} />}
                  {requirementText(t, r)}
                </li>
              ))}
            </ul>
          </div>
        )}
        {state === 'later' && <p className="mt-3 text-xs italic text-surface-500">{t('Preview only: this phase starts when the file actually gets there.')}</p>}
      </div>
      )}
    </section>
  );
}

/** The office sent the request back: what to change, in the office's words (QA M1). */
function ReturnReason({ events }: { events: InternshipEvent[] }) {
  const { t, formatDate } = useI18n();
  const last = events.find((e) => e.toStatus !== null);
  // `returned` since the QA report (L16); a file sent back earlier went to `draft`.
  if (!last || (last.toStatus !== 'returned' && last.toStatus !== 'draft') || !last.fromStatus || !INTERNSHIP_REVIEW_STATUSES.includes(last.fromStatus)) return null;
  return (
    <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm dark:border-amber-500/30 dark:bg-amber-500/10">
      <Undo2 size={16} className="mt-0.5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden />
      <div>
        <p className="font-semibold text-amber-900 dark:text-amber-100">{t('Sent back for changes on {date}', { date: formatDate(last.createdAt.slice(0, 10)) })}</p>
        <p className="text-amber-800 dark:text-amber-200">{last.reason || t('No reason was recorded.')}</p>
      </div>
    </div>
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
  r, filed, busy, canUpload, viewer, reviewOnly, reportAllowed = true, onUpload, onOpen,
}: {
  r: InternshipRequirement;
  /** The final report may be filed now (PFE: after the company's authorization). */
  reportAllowed?: boolean;
  /** A file of this kind is on record but the requirement is still open: waiting for the office, or rejected. */
  filed?: 'pending' | 'rejected';
  busy: boolean;
  canUpload: boolean;
  /** Staff on a request under validation: they review, the student corrects. */
  reviewOnly: boolean;
  viewer: Viewer;
  onUpload: (kind: string, file: File | undefined) => void;
  onOpen: (what: 'edit' | 'supervisor' | 'logbook' | 'report' | 'request') => void;
}) {
  const { t } = useI18n();
  const docKind = r.key === 'convention' ? 'convention' : r.key.replace(/^(completion_)?document:/, '');
  const isDoc = r.key === 'convention' || r.key.startsWith('document:') || r.key.startsWith('completion_document:');
  return (
    <li className="flex items-start gap-2 px-3 py-2 text-sm">
      {r.met ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-accent-600" aria-label={t('Done')} /> : <Circle size={16} className="mt-0.5 shrink-0 text-surface-300" aria-label={t('To do')} />}
      <span className={'min-w-0 flex-1 ' + (r.met ? 'text-surface-500' : '')}>
        {requirementText(t, r)}
        {!r.met && isDoc && filed === 'pending' && <span className="mt-0.5 block text-xs font-semibold text-amber-700 dark:text-amber-300">{t('File received — awaiting validation by the office')}</span>}
        {!r.met && isDoc && filed === 'rejected' && <span className="mt-0.5 block text-xs font-semibold text-red-600 dark:text-red-400">{t('File rejected — please upload a new one')}</span>}
      </span>
      {!r.met && isDoc && canUpload && (
        <label className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-xs font-semibold text-brand-600 hover:underline">
          {busy ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />} {filed === 'pending' ? t('Replace') : t('Upload')}
          <input type="file" className="hidden" accept={uploadAccept(docKind)} onChange={(e) => { onUpload(docKind, e.target.files?.[0]); e.target.value = ''; }} />
        </label>
      )}
      {!r.met && r.key === 'academic_supervisor' && viewer === 'staff' && <button type="button" onClick={() => onOpen('supervisor')} className="shrink-0 text-xs font-semibold text-brand-600 hover:underline">{t('Assign')}</button>}
      {!r.met && r.key === 'company_supervisor' && ((viewer === 'staff' && !reviewOnly) || viewer === 'student') && <button type="button" onClick={() => onOpen(viewer === 'staff' ? 'edit' : 'request')} className="shrink-0 text-xs font-semibold text-brand-600 hover:underline">{t('Add')}</button>}
      {!r.met && r.key === 'min_weeks' && viewer === 'staff' && !reviewOnly && <button type="button" onClick={() => onOpen('edit')} className="shrink-0 text-xs font-semibold text-brand-600 hover:underline">{t('Change dates')}</button>}
      {!r.met && (r.key === 'logbook' || r.key === 'min_hours') && <button type="button" onClick={() => onOpen('logbook')} className="shrink-0 text-xs font-semibold text-brand-600 hover:underline">{t('Open logbook')}</button>}
      {!r.met && r.key === 'report' && reportAllowed && ((viewer === 'staff' && !reviewOnly) || viewer === 'student') && <button type="button" onClick={() => onOpen('report')} className="shrink-0 text-xs font-semibold text-brand-600 hover:underline">{t('Upload')}</button>}
    </li>
  );
}

/** Reason for a move that must be justified, or for proceeding despite unmet requirements (recorded). */
function ReasonDialog({
  ask, hint, label, busy, isAdmin, startDate, endDate, onCancel, onConfirm,
}: {
  ask: { status: InternshipStatus; override: boolean; missing: string[] };
  /** One line above the reason: who reads it. */
  hint?: string;
  label: string;
  busy: boolean;
  /** May proceed despite missing requirements (a recorded override). */
  isAdmin: boolean;
  startDate: string;
  endDate: string;
  onCancel: () => void;
  onConfirm: (reason: string, opts: { shiftDates: boolean; override: boolean }) => void;
}) {
  const { t, formatDate } = useI18n();
  const [reason, setReason] = useState('');
  // Starting before the start date (QA C4): move the dates (same length) or start early with a reason.
  const early = ask.missing.includes('start_date');
  const others = ask.missing.filter((k) => k !== 'start_date');
  const [shift, setShift] = useState(true);
  const today = new Date().toISOString().slice(0, 10);
  const shiftDays = early ? Math.round((Date.parse(`${startDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) : 0;
  const newEnd = early ? new Date(Date.parse(`${endDate}T00:00:00Z`) - shiftDays * 86_400_000).toISOString().slice(0, 10) : endDate;
  // Still an override when other items are missing, or when the dates are kept.
  const override = others.length > 0 || (early && !shift) || (!early && ask.override);
  const short = reason.trim().length >= (override ? 5 : early ? 0 : 1);
  const allowed = !override || isAdmin;
  const missingShown = early && shift ? others : ask.missing;
  return (
    <Modal
      onClose={onCancel}
      size="md"
      title={early ? t('Start the internship before its start date?') : ask.override ? t('Proceed despite missing requirements?') : label}
      onSubmit={() => { if (short && allowed) onConfirm(reason.trim(), { shiftDates: early && shift, override }); }}
      footer={(
        <>
          <button type="button" onClick={onCancel} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="submit" disabled={!short || busy || !allowed} className="btn-primary">{busy && <Loader2 size={14} className="mr-1.5 animate-spin" />}{override ? t('Proceed anyway') : label}</button>
        </>
      )}
    >
      {early && (
        <fieldset className="mb-3 space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
          <legend className="sr-only">{t('Start date')}</legend>
          <p>{t('This internship is planned to start on {date}.', { date: formatDate(startDate) })}</p>
          <label className="flex items-start gap-2">
            <input type="radio" name="early-start" className="mt-1" checked={shift} onChange={() => setShift(true)} />
            <span>{t('Start today and move the dates: {start} → {end} (same length)', { start: formatDate(today), end: formatDate(newEnd) })}</span>
          </label>
          <label className="flex items-start gap-2">
            <input type="radio" name="early-start" className="mt-1" checked={!shift} onChange={() => setShift(false)} disabled={!isAdmin} />
            <span>{t('Keep the dates and start early (recorded in the history with your reason)')}</span>
          </label>
        </fieldset>
      )}
      {override && missingShown.length > 0 && (
        <p className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          {t('Still missing: {list}. Going ahead is recorded in the history with your reason.', { list: missingShown.map((k) => requirementShort(t, k)).join(', ') })}
        </p>
      )}
      {!allowed && <p className="mb-3 text-sm text-red-700 dark:text-red-300">{t('Only a user allowed to override requirements can go ahead.')}</p>}
      {hint && <p className="mb-3 text-sm text-surface-600 dark:text-surface-300">{hint}</p>}
      <label className="block text-sm font-medium">
        {t('Reason')}{!override && early && <span className="font-normal text-surface-500"> ({t('optional')})</span>}
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} required={override || !early} autoFocus className="mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800" />
      </label>
    </Modal>
  );
}

/** The office tells the student what is wrong with the file: a notification and an e-mail with these words. */
function ProblemDialog({ internshipId, sendsBack, onCancel, onSent }: { internshipId: string; sendsBack: boolean; onCancel: () => void; onSent: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  async function send() {
    if (!message.trim()) return;
    setSaving(true);
    try {
      const res = await apiReportInternshipProblem(internshipId, message.trim());
      toast(res.sentBack ? t('Message sent: the request is back with the student for changes') : t('Message sent to the student'), 'success');
      onSent();
    } catch (e) {
      toast(explainInternshipError(t, (e as Error).message), 'error');
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal
      onClose={onCancel}
      size="md"
      title={t('Report a problem')}
      onSubmit={() => { void send(); }}
      footer={(
        <>
          <button type="button" onClick={onCancel} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="submit" disabled={saving || !message.trim()} className="btn-primary">{saving && <Loader2 size={14} className="mr-1.5 animate-spin" />}{t('Send to the student')}</button>
        </>
      )}
    >
      <p className="mb-3 text-sm text-surface-600 dark:text-surface-300">
        {sendsBack
          ? t('The student receives your message by notification and e-mail, and the request goes back to them for changes.')
          : t('The student receives your message by notification and e-mail. The internship stays where it is.')}
      </p>
      <label className="block text-sm font-medium">
        {t('What is the problem?')}
        <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={4} maxLength={2000} required autoFocus className="mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800" />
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
              {showActor && typeof e.details?.actedByAdmin === 'string' && <> {t('(done by {admin} while viewing as this user)', { admin: e.details.actedByAdmin })}</>}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}
