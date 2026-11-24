import {
  INTERNSHIP_PIPELINE_STATUSES,
  INTERNSHIP_TERMINAL_STATUSES,
  InternshipAttentionFlag,
  InternshipNextAction,
  InternshipRequirement,
  InternshipStatus,
  InternshipTransitionOption,
  internshipNextStatuses,
} from '@eduscola/contracts';

/**
 * Pure workflow rules for internships — no I/O, so every branch is unit-testable
 * and the plugin only has to load the facts.
 *
 * Requirements come from the internship TYPE (configuration). A stage with no
 * type is a legacy / ad-hoc one and carries no requirements: the lifecycle graph
 * still applies to it, nothing more. Nothing here hardcodes a legal rule.
 */

/** The slice of an internship type the rules read. */
export interface WorkflowType {
  id: string;
  code: string;
  label: string;
  requiresConvention: boolean;
  requiresAcademicSupervisor: boolean;
  requiresCompanySupervisor: boolean;
  requiresLogbook: boolean;
  requiresReport: boolean;
  requiresDefense: boolean;
  minWeeks: number | null;
  minHours: number | null;
  requiredDocuments: string[];
  completionDocuments: string[];
}

export interface LogbookSummary {
  entries: number;
  approved: number;
  /** Entries not yet approved (submitted, or sent back for revision). */
  pending: number;
  /** Of those, the ones the supervisor sent back to the student. */
  needsRevision: number;
  hoursApproved: number;
  hoursLogged: number;
}

/** Everything the rules need to know about one internship, gathered by the plugin. */
export interface WorkflowFacts {
  status: InternshipStatus;
  startDate: string; // YYYY-MM-DD
  endDate: string;
  supervisorTeacherId: string | null;
  professionalSupervisorName: string | null;
  reportSubmitted: boolean;
  evaluationGrade: number | null;
  defenseDate: string | null; // ISO
  documentKinds: ReadonlySet<string>;
  logbook: LogbookSummary;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days from `a` to `b` (both YYYY-MM-DD, or ISO); negative when b is earlier. */
export function daysBetween(a: string, b: string): number {
  const ta = Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10));
  const tb = Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10));
  return Math.round((tb - ta) / DAY_MS);
}

/** Planned length in weeks, counting both end dates (1 Jun – 26 Jul is 56 days = 8 weeks). */
export function plannedWeeks(startDate: string, endDate: string): number {
  return (daysBetween(startDate, endDate) + 1) / 7;
}

const START_GATES: InternshipStatus[] = ['ready', 'in-progress'];
/** Not started yet: the statuses from which `in-progress` is a START (not a resume). */
const PRESTART: InternshipStatus[] = ['approved', 'agreement_pending', 'ready', 'planned'];

/**
 * The checklist for an internship of this type, in the order a person would work
 * through it. Each line names the statuses it blocks; a line that is unmet only
 * matters to a move INTO one of those statuses.
 */
export function computeRequirements(type: WorkflowType | null, f: WorkflowFacts, now: Date = new Date()): InternshipRequirement[] {
  // The calendar is a fact, not configuration: a stage that has not reached its start date is not
  // "in progress" (QA C4). Starting it early stays possible, as a recorded override (or by moving the dates).
  const startLine: InternshipRequirement[] = (PRESTART as readonly string[]).includes(f.status)
    ? [{ key: 'start_date', met: f.startDate <= now.toISOString().slice(0, 10), requiredFor: ['in-progress'], params: { date: f.startDate } }]
    : [];
  if (!type) return startLine;
  const out: InternshipRequirement[] = [];

  if (type.requiresAcademicSupervisor) {
    out.push({ key: 'academic_supervisor', met: !!f.supervisorTeacherId, requiredFor: START_GATES });
  }
  if (type.requiresCompanySupervisor) {
    out.push({ key: 'company_supervisor', met: !!(f.professionalSupervisorName ?? '').trim(), requiredFor: START_GATES });
  }
  if (type.requiresConvention) {
    out.push({ key: 'convention', met: f.documentKinds.has('convention'), requiredFor: START_GATES });
  }
  for (const kind of type.requiredDocuments) {
    if (kind === 'convention' && type.requiresConvention) continue; // already listed
    out.push({ key: `document:${kind}`, met: f.documentKinds.has(kind), requiredFor: START_GATES });
  }
  if (type.minWeeks) {
    const weeks = plannedWeeks(f.startDate, f.endDate);
    out.push({
      key: 'min_weeks',
      met: weeks >= type.minWeeks,
      requiredFor: START_GATES,
      params: { required: type.minWeeks, planned: Math.round(weeks * 10) / 10 },
    });
  }

  if (type.requiresLogbook) {
    out.push({
      key: 'logbook',
      met: f.logbook.approved >= 1 && f.logbook.pending === 0,
      requiredFor: ['completed'],
      params: { entries: f.logbook.entries, approved: f.logbook.approved, pending: f.logbook.pending },
    });
  }
  if (type.minHours) {
    out.push({
      key: 'min_hours',
      met: f.logbook.hoursApproved >= type.minHours,
      requiredFor: ['completed'],
      params: { required: type.minHours, done: f.logbook.hoursApproved },
    });
  }
  for (const kind of type.completionDocuments) {
    out.push({ key: `completion_document:${kind}`, met: f.documentKinds.has(kind), requiredFor: ['completed'] });
  }

  if (type.requiresReport) {
    out.push({ key: 'report', met: f.reportSubmitted, requiredFor: ['evaluated'] });
  }
  if (type.requiresDefense) {
    const held = !!f.defenseDate && new Date(f.defenseDate).getTime() <= now.getTime();
    out.push({ key: 'defense_held', met: held, requiredFor: ['evaluated'], params: { date: f.defenseDate } });
  }
  out.push({ key: 'evaluation', met: f.evaluationGrade !== null, requiredFor: ['evaluated', 'closed'] });

  return [...startLine, ...out];
}

/** Requirement keys that stop a move into `to` (empty = free to proceed). */
export function missingFor(requirements: InternshipRequirement[], to: InternshipStatus): string[] {
  return requirements.filter((r) => !r.met && r.requiredFor.includes(to)).map((r) => r.key);
}

/**
 * `evaluated` is entered BY recording the grade, so the grade itself cannot be a
 * precondition of that move: evaluation is checked for `closed` only there. This
 * variant drops it for the evaluated gate.
 */
export function missingForTransition(requirements: InternshipRequirement[], to: InternshipStatus): string[] {
  return missingFor(
    requirements.filter((r) => !(r.key === 'evaluation' && to === 'evaluated')),
    to,
  );
}

export function transitionOptions(status: InternshipStatus, requirements: InternshipRequirement[]): InternshipTransitionOption[] {
  return internshipNextStatuses(status).map((to) => ({ status: to, missing: missingForTransition(requirements, to) }));
}

/**
 * After `approved` (or any later event that may complete the paperwork), where
 * should a stage in `agreement_pending` / `approved` sit? Ready once nothing
 * mandatory is missing for the start; else waiting on the agreement.
 */
export function postApprovalStatus(requirements: InternshipRequirement[]): 'ready' | 'agreement_pending' {
  return missingFor(requirements, 'ready').length === 0 ? 'ready' : 'agreement_pending';
}

// --- the student's "what do I do next" ------------------------------------------

export function computeNextAction(type: WorkflowType | null, f: WorkflowFacts, requirements: InternshipRequirement[], now: Date = new Date()): InternshipNextAction {
  const today = now.toISOString().slice(0, 10);
  const missingStart = missingFor(requirements, 'ready');
  switch (f.status) {
    case 'draft':
      return { code: 'submit_request' };
    case 'submitted':
    case 'under_review':
      return { code: 'await_review' };
    case 'rejected':
      return { code: 'fix_request' };
    case 'approved':
    case 'agreement_pending': {
      if (missingStart.includes('convention')) return { code: 'upload_convention' };
      const docs = missingStart.filter((k) => k.startsWith('document:'));
      if (docs.length) return { code: 'upload_documents', params: { count: docs.length, first: docs[0].slice('document:'.length) } };
      if (missingStart.includes('academic_supervisor') || missingStart.includes('company_supervisor')) return { code: 'assign_supervisor' };
      return { code: 'await_start', params: { date: f.startDate } };
    }
    case 'ready':
    case 'planned':
      return { code: 'await_start', params: { date: f.startDate } };
    case 'suspended':
      return { code: 'none' };
    case 'in-progress': {
      if (f.logbook.needsRevision > 0) return { code: 'fix_logbook', params: { count: f.logbook.needsRevision } };
      if (type?.requiresLogbook || f.logbook.entries > 0) return { code: 'fill_logbook', params: { entries: f.logbook.entries, awaitingReview: f.logbook.pending } };
      if (f.endDate < today && type?.requiresReport && !f.reportSubmitted) return { code: 'upload_report' };
      return { code: 'none' };
    }
    case 'completed': {
      if (type?.requiresReport && !f.reportSubmitted) return { code: 'upload_report' };
      if (type?.requiresDefense) return { code: 'await_defense', params: { date: f.defenseDate } };
      return { code: 'await_evaluation' };
    }
    case 'evaluated':
    case 'closed':
      return { code: 'view_result', params: { grade: f.evaluationGrade } };
    case 'cancelled':
    default:
      return { code: 'none' };
  }
}

// --- staff "needs attention" ----------------------------------------------------

export interface AttentionInput {
  status: InternshipStatus;
  startDate: string;
  endDate: string;
  facts: WorkflowFacts;
  type: WorkflowType | null;
  requirements: InternshipRequirement[];
  logbookToReview: number;
}

const SOON_DAYS = 14;

export function computeAttentionFlags(a: AttentionInput, now: Date = new Date()): { flags: InternshipAttentionFlag[]; missing: string[] } {
  const flags: InternshipAttentionFlag[] = [];
  const today = now.toISOString().slice(0, 10);
  const status = a.status;
  if ((INTERNSHIP_TERMINAL_STATUSES as readonly string[]).includes(status) || status === 'rejected') return { flags, missing: [] };

  if (status === 'submitted' || status === 'under_review') flags.push('pending_review');

  // "Missing" is measured against the next FORWARD step that has a gate.
  let missing: string[] = [];
  if (status === 'approved' || status === 'agreement_pending' || status === 'ready' || status === 'planned') {
    missing = missingFor(a.requirements, 'ready');
  } else if (status === 'in-progress') {
    // End-of-internship items are not « missing » on day one: only once the end is near (QA L7).
    missing = daysBetween(today, a.endDate) <= SOON_DAYS ? missingFor(a.requirements, 'completed') : [];
  } else if (status === 'completed') {
    missing = missingForTransition(a.requirements, 'evaluated');
  }
  if (missing.length) flags.push('missing_requirements');

  if (a.type?.requiresAcademicSupervisor && !a.facts.supervisorTeacherId && !(INTERNSHIP_PIPELINE_STATUSES as readonly string[]).includes(status)) {
    flags.push('supervisor_missing');
  }

  const prestart = status === 'approved' || status === 'agreement_pending' || status === 'ready' || status === 'planned';
  if (prestart) {
    const toStart = daysBetween(today, a.startDate);
    if (toStart < 0) flags.push('start_overdue');
    else if (toStart <= SOON_DAYS) flags.push('starting_soon');
  }
  if (status === 'in-progress') {
    const toEnd = daysBetween(today, a.endDate);
    if (toEnd < 0) flags.push('end_overdue');
    else if (toEnd <= SOON_DAYS) flags.push('ending_soon');
  }
  if ((status === 'in-progress' || status === 'completed') && a.type?.requiresReport && !a.facts.reportSubmitted && a.endDate < today) {
    flags.push('report_missing');
  }
  if (a.logbookToReview > 0) flags.push('logbook_to_review');

  return { flags, missing };
}

/** Sort weight: the most urgent first (overdue before soon before pending). */
export function attentionWeight(flags: InternshipAttentionFlag[]): number {
  const w: Record<InternshipAttentionFlag, number> = {
    end_overdue: 100,
    start_overdue: 90,
    report_missing: 70,
    missing_requirements: 60,
    supervisor_missing: 55,
    pending_review: 50,
    logbook_to_review: 40,
    starting_soon: 30,
    ending_soon: 20,
  };
  return flags.reduce((max, f) => Math.max(max, w[f]), 0);
}
