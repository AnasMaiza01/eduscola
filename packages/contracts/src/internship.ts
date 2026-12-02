import { z } from 'zod';
import { optionalId, optionalText } from './zod-optional-id';

/**
 * Internships (stages) — rebuilt from zero on 2026-11-30.
 *
 * One file of contracts for the whole module: the school-configured internship TYPES (which
 * cycle and year of study each opens to, its period and duration, whether it needs an academic
 * supervisor and a defence), the INTERNSHIP itself and its small status graph, the journal, and
 * the company supervisor's link. Everything the old module had beyond that (offers, PFE phases
 * and PV, document types, the stages.* permission matrix, company-supervisor accounts) was
 * removed on purpose; see docs/claude-spec.md "Internships (rebuilt)". The companies directory
 * came back on 2026-12-02 (feedback #718) in a new, smaller form: see the end of this file.
 */

// --- types (configuration) --------------------------------------------------------

export const STAGE_PERIODS = ['summer', 's1', 's2', 'year'] as const;
export type StagePeriod = (typeof STAGE_PERIODS)[number];

/** The ready-made type sets a school may apply, then edit like any type. */
export const STAGE_TYPE_PRESETS = ['tn-university'] as const;
export type StageTypePreset = (typeof STAGE_TYPE_PRESETS)[number];

const months = z.number().int().min(0).max(36);

const StageTypeFields = z.object({
  /** Stable slug the preset keys on (`lic-pfe`); unique per school. */
  code: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,39}$/, 'code must be 2–40 lowercase letters, digits or dashes'),
  label: z.string().trim().min(1).max(120),
  /** Matched against the student's programme level, accent- and case-insensitively. Null = every cycle. */
  cycle: z.string().trim().max(60).nullable().optional(),
  /** Year of study the type opens in. Null = open in every year. */
  studyYear: z.number().int().min(1).max(8).nullable().optional(),
  period: z.enum(STAGE_PERIODS).nullable().optional(),
  minMonths: months.nullable().optional(),
  maxMonths: months.nullable().optional(),
  requiresAcademic: z.boolean().optional(),
  /** PFE-like: a defence (date, room, jury) and a final grade before completion. */
  hasDefence: z.boolean().optional(),
  active: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(9999).optional(),
});

const monthsInOrder = (v: { minMonths?: number | null; maxMonths?: number | null }) =>
  v.minMonths == null || v.maxMonths == null || v.minMonths <= v.maxMonths;

export const CreateStageTypeSchema = StageTypeFields.refine(monthsInOrder, 'the minimum duration is longer than the maximum');
export type CreateStageTypeDto = z.infer<typeof CreateStageTypeSchema>;
export const UpdateStageTypeSchema = StageTypeFields.partial().refine(monthsInOrder, 'the minimum duration is longer than the maximum');
export type UpdateStageTypeDto = z.infer<typeof UpdateStageTypeSchema>;

export interface StageTypeResponse {
  id: string;
  code: string;
  label: string;
  cycle: string | null;
  studyYear: number | null;
  period: StagePeriod | null;
  minMonths: number | null;
  maxMonths: number | null;
  requiresAcademic: boolean;
  hasDefence: boolean;
  active: boolean;
  sortOrder: number;
  /** How many internships use the type (a used type can be deactivated, not deleted). */
  usage: number;
}

/**
 * Where a student stands on the study path. Each part is null when the records do not say;
 * a null part never locks anything.
 */
export interface StageStanding {
  cycle: string | null;
  studyYear: number | null;
  /** The raw class/cohort level the year was read from ("L2", "2A"). */
  level: string | null;
  programId: string | null;
  programName: string | null;
}

// --- internships ------------------------------------------------------------------

export const STAGE_STATUSES = ['draft', 'submitted', 'returned', 'validated', 'completed', 'rejected', 'cancelled'] as const;
export type StageStatus = (typeof STAGE_STATUSES)[number];

/** A request still in the student's hands: they may edit it. */
export const STAGE_STUDENT_EDITABLE: readonly StageStatus[] = ['draft', 'returned'];
/** A stage that holds the student's place on the path (blocks a second request of the same type). */
export const STAGE_LIVE: readonly StageStatus[] = ['draft', 'submitted', 'returned', 'validated', 'completed'];

export const STAGE_ACTIONS = ['submit', 'withdraw', 'validate', 'return', 'reject', 'cancel', 'complete', 'reopen'] as const;
export type StageAction = (typeof STAGE_ACTIONS)[number];

/**
 * The whole status graph. Anything not listed is refused. The office may validate a draft
 * directly: that is how an internship it files for a student goes live.
 */
/** Largest file a student or the office may attach, in MB: the signed agreement, then the final report and the defence slides (feedback #705: 30 MB). */
export const STAGE_AGREEMENT_MAX_MB = 10;
export const STAGE_DELIVERABLE_MAX_MB = 30;

export const STAGE_TRANSITIONS: Record<StageStatus, Partial<Record<StageAction, StageStatus>>> = {
  draft: { submit: 'submitted', validate: 'validated', withdraw: 'cancelled', cancel: 'cancelled' },
  submitted: { validate: 'validated', return: 'returned', reject: 'rejected', withdraw: 'cancelled', cancel: 'cancelled' },
  returned: { submit: 'submitted', withdraw: 'cancelled', cancel: 'cancelled' },
  validated: { complete: 'completed', cancel: 'cancelled' },
  completed: { reopen: 'validated' },
  rejected: {},
  cancelled: {},
};

/** Who may take an action: the student who owns the internship, or the school office. */
export const STAGE_ACTION_ACTOR: Record<StageAction, 'student' | 'staff'> = {
  submit: 'student',
  withdraw: 'student',
  validate: 'staff',
  return: 'staff',
  reject: 'staff',
  cancel: 'staff',
  complete: 'staff',
  reopen: 'staff',
};

/** Actions that must say why (the student reads the reason). */
export const STAGE_REASON_REQUIRED: readonly StageAction[] = ['return', 'reject', 'cancel'];

export function stageNextStatus(from: StageStatus, action: StageAction): StageStatus | null {
  return STAGE_TRANSITIONS[from]?.[action] ?? null;
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'dates are YYYY-MM-DD');

export const SUPERVISOR_EMAIL = z.string().trim().toLowerCase().max(200).email('the company supervisor e-mail is invalid');
export const SUPERVISOR_PHONE = z.string().trim().max(40)
  .regex(/^\+?[0-9 ().\-]+$/, 'the company supervisor phone is invalid')
  .refine((v) => v.replace(/\D/g, '').length >= 6, 'the company supervisor phone is invalid');

/** The student's request (step 1 of the form) — or staff filing one for a student (`studentId`). */
export const CreateStageSchema = z.object({
  typeId: z.string().min(1),
  /** Staff only: the gateway takes a student's own id from the session and ignores this. */
  studentId: optionalId(),
  company: z.string().trim().min(1).max(200),
  companyCity: optionalText(),
  subject: z.string().trim().min(1).max(300),
  startDate: isoDate,
  endDate: isoDate,
}).refine((v) => v.endDate >= v.startDate, 'the end date is before the start date');
export type CreateStageDto = z.infer<typeof CreateStageSchema>;

export const UpdateStageSchema = z.object({
  typeId: z.string().min(1).optional(),
  company: z.string().trim().min(1).max(200).optional(),
  companyCity: z.string().trim().max(120).nullable().optional(),
  subject: z.string().trim().min(1).max(300).optional(),
  startDate: isoDate.optional(),
  endDate: isoDate.optional(),
});
export type UpdateStageDto = z.infer<typeof UpdateStageSchema>;

/** Step 2: the supervisors. The academic one is a proposal from a student; staff confirm it by validating. */
export const SetStageSupervisorsSchema = z.object({
  companySupervisor: z.object({
    name: z.string().trim().min(1).max(160),
    email: SUPERVISOR_EMAIL,
    phone: z.preprocess((v) => (v === '' || v === null ? undefined : v), SUPERVISOR_PHONE.optional()),
    jobTitle: optionalText(),
  }),
  academicTeacherId: z.string().min(1).nullable().optional(),
});
export type SetStageSupervisorsDto = z.infer<typeof SetStageSupervisorsSchema>;

/** The files of an internship: the agreement (with the request), then the final report and the defence slides. */
export const STAGE_FILE_KINDS = ['agreement', 'report', 'slides'] as const;
export type StageFileKind = (typeof STAGE_FILE_KINDS)[number];

export const UploadStageAgreementSchema = z.object({
  filename: z.string().trim().min(1).max(200),
  base64: z.string().min(1),
});
export type UploadStageAgreementDto = z.infer<typeof UploadStageAgreementSchema>;

export const StageActionSchema = z.object({
  action: z.enum(STAGE_ACTIONS),
  reason: z.string().trim().max(2000).optional(),
});
export type StageActionDto = z.infer<typeof StageActionSchema>;

/** Staff: the defence and the final grade of a type with `hasDefence`. */
export const SetStageDefenceSchema = z.object({
  defenceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/, 'the defence date is invalid').nullable().optional(),
  defenceRoom: z.string().trim().max(120).nullable().optional(),
  juryTeacherIds: z.array(z.string().min(1)).max(8).optional(),
  finalGrade: z.number().min(0).max(20).nullable().optional(),
  gradeComment: z.string().trim().max(2000).nullable().optional(),
});
export type SetStageDefenceDto = z.infer<typeof SetStageDefenceSchema>;

export interface StageCompanySupervisor {
  name: string;
  email: string;
  phone: string | null;
  jobTitle: string | null;
}

export interface StageResponse {
  id: string;
  studentId: string;
  studentName: string | null;
  typeId: string;
  typeCode: string | null;
  typeLabel: string | null;
  requiresAcademic: boolean;
  hasDefence: boolean;
  status: StageStatus;
  company: string;
  companyCity: string | null;
  subject: string;
  startDate: string;
  endDate: string;
  companySupervisor: StageCompanySupervisor | null;
  academicTeacherId: string | null;
  academicTeacherName: string | null;
  /** The office's last reason (return / reject / cancel) — the student reads it. */
  staffNote: string | null;
  agreement: { filename: string; size: number; uploadedAt: string } | null;
  /** The final report, handed in while the internship is validated. */
  report: { filename: string; size: number; uploadedAt: string } | null;
  /** The defence slides (types with a defence), optional. */
  slides: { filename: string; size: number; uploadedAt: string } | null;
  defenceDate: string | null;
  defenceRoom: string | null;
  juryTeacherIds: string[];
  juryNames: string[];
  finalGrade: number | null;
  gradeComment: string | null;
  companyLinkSentAt: string | null;
  companyConfirmedAt: string | null;
  companyGrade: number | null;
  companyComment: string | null;
  companyEvaluatedAt: string | null;
  submittedAt: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StageLogResponse {
  id: string;
  fromStatus: StageStatus | null;
  toStatus: StageStatus | null;
  action: string;
  actorName: string | null;
  reason: string | null;
  createdAt: string;
}

export interface StageStatsResponse {
  total: number;
  byStatus: Record<StageStatus, number>;
}

// --- journal ----------------------------------------------------------------------

export const CreateJournalEntrySchema = z.object({
  weekStart: isoDate,
  body: z.string().trim().min(1).max(5000),
});
export type CreateJournalEntryDto = z.infer<typeof CreateJournalEntrySchema>;
export const UpdateJournalEntrySchema = CreateJournalEntrySchema.partial();
export type UpdateJournalEntryDto = z.infer<typeof UpdateJournalEntrySchema>;

export const CreateJournalNoteSchema = z.object({ body: z.string().trim().min(1).max(2000) });
export type CreateJournalNoteDto = z.infer<typeof CreateJournalNoteSchema>;

export interface JournalNoteResponse {
  id: string;
  authorName: string | null;
  body: string;
  createdAt: string;
}

export interface JournalEntryResponse {
  id: string;
  stageId: string;
  weekStart: string;
  body: string;
  notes: JournalNoteResponse[];
  createdAt: string;
  updatedAt: string;
}

// --- company supervisor link --------------------------------------------------------

/** What the public link shows: the internship, never the student's other records. */
export interface StageCompanyView {
  studentName: string | null;
  schoolName: string | null;
  typeLabel: string | null;
  company: string;
  subject: string;
  startDate: string;
  endDate: string;
  supervisorName: string;
  confirmedAt: string | null;
  evaluatedAt: string | null;
  /** The evaluation opens once the internship is validated; it is single-use. */
  canEvaluate: boolean;
}

export const CompanyEvaluationSchema = z.object({
  grade: z.number().min(0).max(20),
  comment: z.string().trim().min(1).max(3000),
});
export type CompanyEvaluationDto = z.infer<typeof CompanyEvaluationSchema>;

/**
 * The office notifies a chosen set of students about internships: an in-app notification and an
 * e-mail each (feedback #693). The title becomes the e-mail subject, so it is one line.
 */
export const INTERNSHIP_ANNOUNCE_MAX_STUDENTS = 3000;
export const InternshipAnnounceSchema = z.object({
  studentIds: z.array(z.string().trim().regex(/^\d+$/)).min(1).max(INTERNSHIP_ANNOUNCE_MAX_STUDENTS),
  title: z.string().trim().min(1).max(200).refine((v) => !/[\u0000-\u001f\u007f]/.test(v), 'title must be a single line'),
  message: z.string().trim().min(1).max(2000),
});
export type InternshipAnnounceDto = z.infer<typeof InternshipAnnounceSchema>;

// --- companies directory (feedback #718) ----------------------------------------------

/**
 * How an internship came to point at its company: the same name (`exact`), a different spelling
 * the AI recognised (`ai`), a company created from the internship (`new`), or the office's own
 * decision (`office`: a merge, or an internship set apart).
 */
export const STAGE_COMPANY_MATCHES = ['exact', 'ai', 'new', 'office'] as const;
export type StageCompanyMatch = (typeof STAGE_COMPANY_MATCHES)[number];

const companyText = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(max).nullable().optional());

/** The office completes or corrects a company. Saving marks it as checked. */
export const UpdateStageCompanySchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  city: companyText(120),
  sector: companyText(120),
  address: companyText(300),
  website: companyText(200),
  phone: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), SUPERVISOR_PHONE.nullable().optional()),
  email: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), SUPERVISOR_EMAIL.nullable().optional()),
  notes: companyText(2000),
});
export type UpdateStageCompanyDto = z.infer<typeof UpdateStageCompanySchema>;

export interface StageCompanyContact {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  jobTitle: string | null;
}

export interface StageCompanyResponse {
  id: string;
  name: string;
  city: string | null;
  sector: string | null;
  address: string | null;
  website: string | null;
  phone: string | null;
  email: string | null;
  notes: string | null;
  /** False until the office has saved, merged or confirmed it: built from students' requests only. */
  reviewed: boolean;
  /** Internships that name the company, every year. */
  stageCount: number;
  contactCount: number;
  /** Other spellings students used for it. */
  otherNames: string[];
  createdAt: string;
  updatedAt: string;
}

export interface StageCompanyDetail extends StageCompanyResponse {
  /** The company supervisors students named, one per e-mail address. */
  contacts: StageCompanyContact[];
  stages: Array<StageResponse & { companyMatch: StageCompanyMatch }>;
}

// --- rules shared by the plugin and (hand-mirrored) the web app ----------------------

function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(d, last));
  return dt.toISOString().slice(0, 10);
}

function addDays(iso: string, n: number): string {
  const dt = new Date(`${iso}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

/**
 * Whether a period fits a type's duration, in whole calendar months with one day of slack on
 * each side: "1 month" accepts 1 Jul → 31 Jul and 1 Jul → 1 Aug, refuses 1 Jul → 2 Aug.
 */
export function stagePeriodIssue(startDate: string, endDate: string, minMonths: number | null, maxMonths: number | null): { tooShort: number } | { tooLong: number } | null {
  if (!startDate || !endDate || endDate < startDate) return null;
  if (minMonths != null && minMonths > 0 && endDate < addDays(addMonths(startDate, minMonths), -1)) return { tooShort: minMonths };
  if (maxMonths != null && maxMonths > 0 && endDate > addMonths(startDate, maxMonths)) return { tooLong: maxMonths };
  return null;
}
