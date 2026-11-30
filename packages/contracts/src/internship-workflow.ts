import { z } from 'zod';
import { blankToUndefined, optionalId } from './zod-optional-id';
import { INTERNSHIP_STATUSES, InternshipStatus } from './internship';
import { internshipDocumentCode } from './internship-pfe';

/**
 * Internship workflow contracts: the lifecycle graph, configurable internship
 * TYPES, the requirement checklist, the status history and the "needs attention"
 * view.
 *
 * Nothing here encodes a legal obligation. Which documents, durations and
 * supervisors a given kind of stage needs is CONFIGURATION on an internship type
 * (per institution, optionally per programme); the defaults seeded for a new
 * tenant are deliberately permissive and only name the document set most
 * institutions ask for, to be confirmed by the school. The graph below is the one
 * thing that is fixed: which status may follow which.
 */

// --- lifecycle graph ---------------------------------------------------------

/**
 * status → the statuses that may follow it. The plugin enforces this on every
 * write (an arbitrary `status` is never stored); the requirements for entering a
 * status are checked on top, by getRequirements().
 *
 * `planned` is the legacy "scheduled" state and behaves like `ready`.
 * `closed`, `cancelled` (the office stopped the file) and `withdrawn` (the student
 * withdrew it) are terminal; `rejected` may be re-opened to `draft` so the student
 * can correct and resubmit. A request the office sends back for changes goes to
 * `returned` (« À corriger »), never back to `draft` (QA L16).
 */
export const INTERNSHIP_TRANSITIONS: Record<InternshipStatus, readonly InternshipStatus[]> = {
  draft: ['submitted', 'withdrawn', 'cancelled'],
  submitted: ['under_review', 'approved', 'rejected', 'returned', 'withdrawn', 'cancelled'],
  under_review: ['approved', 'rejected', 'returned', 'withdrawn', 'cancelled'],
  returned: ['submitted', 'withdrawn', 'cancelled'],
  approved: ['agreement_pending', 'ready', 'in-progress', 'cancelled'],
  agreement_pending: ['ready', 'in-progress', 'suspended', 'cancelled'],
  ready: ['in-progress', 'agreement_pending', 'suspended', 'cancelled'],
  planned: ['agreement_pending', 'ready', 'in-progress', 'suspended', 'cancelled'],
  'in-progress': ['suspended', 'completed', 'cancelled'],
  suspended: ['in-progress', 'ready', 'cancelled'],
  completed: ['evaluated', 'in-progress', 'closed', 'cancelled'],
  evaluated: ['closed', 'completed'],
  closed: [],
  rejected: ['draft'],
  cancelled: [],
  withdrawn: [],
};

export function internshipNextStatuses(status: InternshipStatus): InternshipStatus[] {
  return [...(INTERNSHIP_TRANSITIONS[status] ?? [])];
}
export function isInternshipTransitionAllowed(from: InternshipStatus, to: InternshipStatus): boolean {
  return (INTERNSHIP_TRANSITIONS[from] ?? []).includes(to);
}

/** No further progression is possible. */
export const INTERNSHIP_TERMINAL_STATUSES: readonly InternshipStatus[] = ['closed', 'cancelled', 'withdrawn'];
/**
 * A stage in one of these does not occupy the student's calendar: every OTHER status — a draft
 * included — blocks an overlapping stage of the same student (QA L3, product decision Q4).
 */
export const INTERNSHIP_NON_BLOCKING_STATUSES: readonly InternshipStatus[] = ['cancelled', 'rejected', 'closed', 'withdrawn'];
/** Not yet part of the real calendar: a request or an approved-but-not-started stage. */
export const INTERNSHIP_PRESTART_STATUSES: readonly InternshipStatus[] = [
  'draft', 'returned', 'submitted', 'under_review', 'approved', 'agreement_pending', 'ready', 'planned',
];
/** The request is still in the approval pipeline (staff must decide). */
export const INTERNSHIP_PIPELINE_STATUSES: readonly InternshipStatus[] = ['draft', 'returned', 'submitted', 'under_review'];

/**
 * What a STUDENT may do to their own request. Everything else is staff work.
 * (A teacher records feedback / evaluations but never moves a status.) The student
 * WITHDRAWS (`withdrawn`); only the office CANCELS (`cancelled`) — QA L17.
 */
export const STUDENT_INTERNSHIP_TRANSITIONS: Record<string, readonly InternshipStatus[]> = {
  draft: ['submitted', 'withdrawn'],
  returned: ['submitted', 'withdrawn'],
  submitted: ['withdrawn'],
  under_review: ['withdrawn'],
  rejected: ['draft'],
};
/** Statuses only the student reaches (the office never moves a file there). */
export const STUDENT_ONLY_STATUSES: readonly InternshipStatus[] = ['withdrawn'];
/** Fields a student may edit on their own request, and only while it is in one of these statuses. */
export const STUDENT_EDITABLE_STATUSES: readonly InternshipStatus[] = ['draft', 'returned', 'rejected'];
/**
 * The request awaits the office's decision. Staff only REVIEW it here: they may not
 * change what the student declared nor upload / delete documents on the student's
 * behalf — a correction goes back to the student ("send back for changes"). Naming
 * the academic supervisor stays a staff act (feedback #644).
 */
export const INTERNSHIP_REVIEW_STATUSES: readonly InternshipStatus[] = ['submitted', 'under_review'];

export const TransitionInternshipSchema = z.object({
  status: z.enum(INTERNSHIP_STATUSES),
  /** Free-text justification; required for reject / cancel / suspend and for any override. */
  reason: z.string().trim().max(500).optional(),
  /**
   * Staff only: proceed although mandatory requirements are missing. Needs a
   * `reason`, and the override is recorded in the history so it is never silent.
   */
  override: z.boolean().optional(),
  /**
   * Staff starting a stage before its start date: begin it today and move the end date by the
   * same number of days (same length), instead of overriding the calendar. Recorded as a date change.
   */
  shiftDates: z.boolean().optional(),
});
export type TransitionInternshipDto = z.infer<typeof TransitionInternshipSchema>;

/** Statuses whose entry must always be justified in writing. */
export const INTERNSHIP_REASON_REQUIRED_STATUSES: readonly InternshipStatus[] = ['rejected', 'cancelled', 'suspended', 'returned'];
/**
 * Sending a submitted request back to the student for changes (→ `returned`) must say what to change:
 * the student reads that reason (QA M1). A student re-opening their own rejected request is not this.
 */
export const INTERNSHIP_RETURN_STATUSES: readonly InternshipStatus[] = ['submitted', 'under_review'];
export const isReturnForCorrection = (from: InternshipStatus, to: InternshipStatus): boolean =>
  to === 'returned' && (INTERNSHIP_RETURN_STATUSES as readonly string[]).includes(from);

// --- internship types (configuration) -----------------------------------------

const TYPE_CODE = /^[a-z0-9][a-z0-9_-]{1,39}$/;

/**
 * The legal category of a type (spec "Stages & PFE": STAGE_NORMAL vs PFE, the
 * normal one split into compulsory / optional). It decides category rules such
 * as "a cahier des charges is required for a PFE only"; `pfeWorkflow` remains
 * the switch for the five-phase workflow itself.
 */
export const INTERNSHIP_NATURES = ['mandatory', 'optional', 'pfe'] as const;
export type InternshipNature = (typeof INTERNSHIP_NATURES)[number];

/** When in the academic calendar a stage of the type usually takes place (informational, shown to students). */
export const INTERNSHIP_PERIODS = ['summer', 's1', 's2', 'year'] as const;
export type InternshipPeriod = (typeof INTERNSHIP_PERIODS)[number];

export const InternshipTypeFieldsSchema = z.object({
  code: z.string().trim().toLowerCase().regex(TYPE_CODE, 'code must be 2-40 chars: a-z, 0-9, - or _'),
  label: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).nullable().optional(),
  /** Counts toward the diploma (PFE, compulsory stages) as opposed to a voluntary one. */
  isDiploma: z.boolean().default(false),
  requiresConvention: z.boolean().default(true),
  requiresAcademicSupervisor: z.boolean().default(true),
  requiresCompanySupervisor: z.boolean().default(true),
  requiresLogbook: z.boolean().default(false),
  requiresReport: z.boolean().default(false),
  requiresDefense: z.boolean().default(false),
  /** Null = no minimum. Never defaulted: a duration is the institution's rule, not ours. */
  minWeeks: z.number().int().positive().max(104).nullable().optional(),
  minHours: z.number().positive().max(10000).nullable().optional(),
  /** Documents that must be on file before the stage may start. */
  requiredDocuments: z.array(internshipDocumentCode()).max(20).default([]),
  /** Documents that must be on file before the stage may be marked completed. */
  completionDocuments: z.array(internshipDocumentCode()).max(20).default([]),
  /** Stages of this type follow the five-phase PFE workflow (internship-pfe.ts). */
  pfeWorkflow: z.boolean().default(false),
  /** Omitted on create = `pfe` for a PFE-workflow type, else `mandatory`. */
  nature: z.enum(INTERNSHIP_NATURES).optional(),
  /** Allowed length in calendar months; null = the school's default (`durationMonths`, 4-6). Applies to every type. */
  minMonths: z.number().int().min(0).max(36).nullable().optional(),
  maxMonths: z.number().int().min(1).max(36).nullable().optional(),
  /** Free-text citation the school chooses to attach (e.g. the decree it follows). Informational only. */
  legalReference: z.string().trim().max(300).nullable().optional(),
  /** Restrict the type to one programme (plain id, resolved over the bus); null = institution-wide. */
  programId: z.string().min(1).nullable().optional(),
  /**
   * The study path (plugin migration 0025). `cycle` is matched against the student's programme
   * LEVEL (Licence, Ingénieur, Master… compared without case or accents), `studyYear` against the
   * year in their class/cohort level (L2, 2A, « 2ème année » → 2). A type with a year opens to a
   * student of that year only; null = not part of the path (any student may request it).
   */
  cycle: z.string().trim().max(60).nullable().optional(),
  studyYear: z.number().int().min(1).max(8).nullable().optional(),
  period: z.enum(INTERNSHIP_PERIODS).nullable().optional(),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(10000).default(100),
});

export const CreateInternshipTypeSchema = blankToUndefined(InternshipTypeFieldsSchema.extend({ programId: optionalId() }));
export type CreateInternshipTypeDto = z.infer<typeof CreateInternshipTypeSchema>;

export const UpdateInternshipTypeSchema = InternshipTypeFieldsSchema.partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdateInternshipTypeDto = z.infer<typeof UpdateInternshipTypeSchema>;

export interface InternshipTypeResponse {
  id: string;
  code: string;
  label: string;
  description: string | null;
  isDiploma: boolean;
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
  pfeWorkflow: boolean;
  nature: InternshipNature;
  minMonths: number | null;
  maxMonths: number | null;
  /** PFE-workflow types only: the bounds actually enforced (own bounds, else the school's setting) so the form can warn before saving. */
  periodMonths?: { min: number; max: number } | null;
  legalReference: string | null;
  programId: string | null;
  cycle: string | null;
  studyYear: number | null;
  period: InternshipPeriod | null;
  isActive: boolean;
  sortOrder: number;
  /** How many internships reference this type (a type in use is deactivated, not deleted). */
  internshipCount: number;
  createdAt: string;
  updatedAt: string;
}

// --- study path ------------------------------------------------------------------

/**
 * Where a student stands on the study path, read from their records (never typed in):
 * the cycle is their programme's level, the year the number in their class/cohort level.
 * Each part is null when the records do not say; a null part never locks anything.
 */
export interface InternshipStanding {
  cycle: string | null;
  studyYear: number | null;
  /** The raw class/cohort level the year was read from (e.g. "L2", "2A"). */
  level: string | null;
  programId: string | null;
  programName: string | null;
}

/** The ready-made type sets a school may apply (then edit like any type). */
export const INTERNSHIP_PATH_PRESETS = ['tn-university'] as const;
export type InternshipPathPreset = (typeof INTERNSHIP_PATH_PRESETS)[number];

// --- requirements --------------------------------------------------------------

/**
 * One line of the checklist. `key` is a stable code the UI maps to wording (the
 * API never returns display strings): academic_supervisor, company_supervisor,
 * convention, document:<kind>, completion_document:<kind>, min_weeks, min_hours,
 * logbook, report, defense_held, evaluation.
 */
export interface InternshipRequirement {
  key: string;
  met: boolean;
  /** Statuses that cannot be entered while this is unmet. */
  requiredFor: InternshipStatus[];
  /** Raw figures for the wording ("32 / 140 h"). */
  params?: Record<string, string | number | null>;
}

export interface InternshipTransitionOption {
  status: InternshipStatus;
  /** Requirement keys blocking this move right now (empty = ready to go). */
  missing: string[];
}

export interface InternshipRequirementsResponse {
  internshipId: string;
  status: InternshipStatus;
  type: Pick<InternshipTypeResponse, 'id' | 'code' | 'label'> | null;
  requirements: InternshipRequirement[];
  transitions: InternshipTransitionOption[];
}

// --- history -----------------------------------------------------------------

export const INTERNSHIP_EVENT_KINDS = [
  'created', 'status_changed', 'override', 'dates_changed', 'supervisor_changed', 'type_changed',
  'document_added', 'document_removed', 'report_submitted', 'evaluated', 'supervisors_validated',
  'defense_scheduled', 'reminder', 'note',
  // PFE workflow (internship-pfe.ts)
  'document_reviewed', 'letter_issued', 'pfe_form_saved', 'company_account', 'supervision_requested',
  'supervision_decided', 'quota_refused', 'company_authorization', 'milestone_changed', 'journal_entry',
  'defense_requested', 'defense_decided', 'pv_jury_set', 'pv_row_saved', 'pv_locked',
  // Specification rules (0013): task validation, journal lock/unlock + comments, letter versions, PV reopening.
  'task_validated', 'journal_locked', 'journal_unlocked', 'journal_comment', 'letter_regeneration', 'pv_row_submitted', 'pv_reopened',
  // Archive flag (0017): the office files a dossier away or brings it back; the status is not touched.
  'archived', 'unarchived',
  // The office tells the student about a problem on the file; the status is not touched.
  'problem_reported',
  // QA report 2026-11-25: the office verified the company and its supervisor (L12); a date / overlap rule was overridden (L2/L3/L22).
  'company_verified', 'calendar_override',
] as const;
export type InternshipEventKind = (typeof INTERNSHIP_EVENT_KINDS)[number];

export interface InternshipEventResponse {
  id: string;
  internshipId: string;
  kind: InternshipEventKind;
  fromStatus: InternshipStatus | null;
  toStatus: InternshipStatus | null;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  reason: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
}

/** Who is acting, as stamped by the gateway from the verified session. Never taken from the request body. */
export interface InternshipActor {
  id: string | null;
  name: string | null;
  role: string | null;
  /** The admin's e-mail while they view the app as this user (impersonation); recorded with every event. */
  impersonator?: string | null;
}

// --- needs-attention view -------------------------------------------------------

export const INTERNSHIP_ATTENTION_FLAGS = [
  'pending_review',      // in the approval pipeline and waiting on staff
  'missing_requirements', // a mandatory requirement for the NEXT step is unmet
  'start_overdue',      // start date passed but the stage has not started
  'starting_soon',      // starts within 14 days
  'ending_soon',        // ends within 14 days
  'end_overdue',        // end date passed and the stage is still running
  'report_missing',     // finished, the type needs a report, none filed
  'logbook_to_review',  // logbook entries waiting for the supervisor
  'supervisor_missing', // the type needs an academic supervisor, none assigned
] as const;
export type InternshipAttentionFlag = (typeof INTERNSHIP_ATTENTION_FLAGS)[number];

export interface InternshipAttentionItem {
  internshipId: string;
  studentId: string;
  studentName: string | null;
  company: string;
  status: InternshipStatus;
  typeLabel: string | null;
  startDate: string;
  endDate: string;
  flags: InternshipAttentionFlag[];
  /** Requirement keys unmet for the next forward step. */
  missing: string[];
}

export interface InternshipAttentionResponse {
  counts: Record<InternshipAttentionFlag, number>;
  items: InternshipAttentionItem[];
}

// --- student "what do I do next" -----------------------------------------------

/**
 * Language-neutral next step for the student's banner. `code` is mapped to
 * wording by the SPA (never a server string); `params` carry the figures.
 */
export const INTERNSHIP_NEXT_ACTION_CODES = [
  'submit_request', 'await_review', 'fix_request', 'upload_convention', 'upload_documents',
  'assign_supervisor', 'await_start', 'fill_logbook', 'fix_logbook', 'upload_report',
  'await_defense', 'await_evaluation', 'view_result', 'none',
] as const;
export type InternshipNextActionCode = (typeof INTERNSHIP_NEXT_ACTION_CODES)[number];

export interface InternshipNextAction {
  code: InternshipNextActionCode;
  params?: Record<string, string | number | null>;
}

export interface InternshipOverviewResponse {
  internship: import('./internship').InternshipResponse;
  requirements: InternshipRequirementsResponse;
  nextAction: InternshipNextAction;
  events: InternshipEventResponse[];
  logbook: { entries: number; approved: number; pending: number; needsRevision: number; hoursApproved: number; hoursLogged: number };
  /** The file keeps the PFE DAILY journal: the weekly logbook is not offered beside it (QA M2). */
  dailyJournal?: boolean;
  /** The final report may be filed (PFE: once the company has authorized it, when the school requires it). */
  reportAllowed?: boolean;
}
