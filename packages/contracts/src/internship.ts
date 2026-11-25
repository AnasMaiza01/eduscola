import { z } from 'zod';
import { blankToUndefined } from './zod-optional-id';
import { optionalId } from './zod-optional-id';

/**
 * Internship contracts — student internships/stages (iteam/Audexy parity):
 * company + subject, optional supervising teacher, date range, optional
 * compensation, lifecycle status, report submission and final evaluation
 * (grade /20 + validated flag). studentId is a REQUIRED cross-plugin reference
 * (validated over the bus at write time); supervisorTeacherId is optional and
 * resolved best-effort. Isolation is by SCHEMA: rows live in
 * t_<tenant>.internships__internship.
 */

/**
 * Lifecycle (see internship-workflow.ts for the transition graph, which the
 * plugin enforces): draft → submitted → under_review → approved →
 * agreement_pending → ready → in-progress → completed → evaluated → closed,
 * plus rejected / cancelled / suspended. `planned` is the ORIGINAL "scheduled"
 * state pre-workflow rows still carry; it behaves like `ready` and stays so existing
 * data, stats and exports keep working.
 *
 * `returned` (« À corriger ») is a request the office sent back for changes: the
 * student edits and resubmits it — distinct from a draft never submitted (QA L16).
 * `withdrawn` (« Retiré ») is the student's own withdrawal, distinct from the
 * office's `cancelled` (QA L17). Both were added after the original list, at the end.
 */
export const INTERNSHIP_STATUSES = [
  'draft', 'submitted', 'under_review', 'approved', 'agreement_pending', 'ready',
  'planned', 'in-progress', 'suspended', 'completed', 'evaluated', 'closed',
  'rejected', 'cancelled', 'returned', 'withdrawn',
] as const;
export type InternshipStatus = (typeof INTERNSHIP_STATUSES)[number];

/**
 * The nine internship paperwork templates rendered server-side by the gateway's
 * PdfService (GET /internships/:id/documents/:kind). Official French-stage
 * documents: convention (tripartite agreement), demande (student request),
 * attestation-assurance (insurance certificate), livret (booklet), journal
 * (daily logbook), fiche-evaluation (evaluation form /20), autorisation-pfe
 * (final-project authorization), charte (rules charter), cahier-charges
 * (specifications).
 */
export const INTERNSHIP_DOCUMENT_KINDS = [
  'convention',
  'demande',
  'attestation-assurance',
  'livret',
  'journal',
  'fiche-evaluation',
  'autorisation-pfe',
  'charte',
  'cahier-charges',
] as const;
export type InternshipDocumentKind = (typeof INTERNSHIP_DOCUMENT_KINDS)[number];

/**
 * Paperwork that exists only as an UPLOAD (a scan, a signed copy, a certificate
 * issued by the company). The gateway renders no PDF for these, so they are NOT
 * in INTERNSHIP_DOCUMENT_KINDS (which drives GET /internships/:id/documents/:kind).
 */
export const INTERNSHIP_UPLOAD_ONLY_KINDS = [
  'feuille-presence',
  'avenant',
  'pv-soutenance',
  'attestation-stage',
  'accord-confidentialite',
  'declaration-accident',
  'autre',
] as const;
export const INTERNSHIP_ALL_DOCUMENT_KINDS = [...INTERNSHIP_DOCUMENT_KINDS, ...INTERNSHIP_UPLOAD_ONLY_KINDS] as const;
export type InternshipAnyDocumentKind = (typeof INTERNSHIP_ALL_DOCUMENT_KINDS)[number];

/**
 * Store an uploaded internship paperwork file (the signed convention etc.).
 * Files travel base64 over the bus and are stored as bytea in the plugin.
 */
export const AttachInternshipDocumentSchema = z.object({
  internshipId: z.string().min(1),
  /** A built-in kind or a code configured in internships__document_type (the plugin checks it exists). */
  kind: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,39}$/),
  filename: z.string().min(1).max(200),
  base64: z.string().min(1),
});
export type AttachInternshipDocumentDto = z.infer<typeof AttachInternshipDocumentSchema>;

/** Parent / student e-signature on an uploaded document (who + when). */
export const SignInternshipDocumentSchema = z.object({
  id: z.string().min(1),
  signedBy: z.string().min(1),
});
export type SignInternshipDocumentDto = z.infer<typeof SignInternshipDocumentSchema>;

export interface InternshipDocumentResponse {
  id: string;
  internshipId: string;
  /** A built-in kind (InternshipAnyDocumentKind) or a school-configured code. */
  kind: InternshipAnyDocumentKind | string;
  filename: string;
  fileSize: number;
  signedBy: string | null;
  signedAt: string | null;
  /** PFE document review: staff uploads are `validated` on arrival, a student's wait as `pending`. */
  reviewStatus: 'pending' | 'validated' | 'rejected';
  reviewReason: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  /** Generated once by the platform (assignment letter, jury PV) or validated: never deleted or replaced. */
  locked: boolean;
  /** SHA-256 of the stored bytes — the immutability check for generated documents. */
  sha256: string | null;
  /** The earlier version this upload replaces (a rejected document is never edited). */
  supersedesId: string | null;
  /** Set when a newer version replaced this one (it is kept, but no longer counts). */
  supersededAt: string | null;
  uploadedBy: string | null;
  createdAt: string;
}

/**
 * Staff only (the gateway strips them for anyone else): proceed although a date rule (period
 * outside the allowed window, QA L2/L22) or an overlap with another stage of the student (QA L3)
 * refuses the write. The reason is required and recorded with the actor in the file's history.
 */
export const INTERNSHIP_OVERRIDE_FIELDS = {
  override: z.boolean().optional(),
  overrideReason: z.string().trim().max(500).optional(),
};

/**
 * The company supervisor's contact: the e-mail receives an account (set-password link), so it must
 * be a real address; the phone must look like one (digits, spaces, + ( ) . -, at least 6 digits).
 * Checked server-side — the browser's own check is easily bypassed (QA C3).
 */
export const SUPERVISOR_EMAIL = z.string().trim().toLowerCase().max(200).email('professional supervisor e-mail is invalid');
export const SUPERVISOR_PHONE = z.string().trim().max(40)
  .regex(/^\+?[0-9 ().\-]+$/, 'professional supervisor phone is invalid')
  .refine((v) => v.replace(/\D/g, '').length >= 6, 'professional supervisor phone is invalid');
export const isValidSupervisorEmail = (v: string | null | undefined): boolean => !!v && SUPERVISOR_EMAIL.safeParse(v).success;

export const CreateInternshipSchema = blankToUndefined(
  z.object({
    studentId: z.string().min(1),
    supervisorTeacherId: optionalId(),
    professionalSupervisorName: z.string().min(1).optional(),
    professionalSupervisorEmail: SUPERVISOR_EMAIL.optional(),
    professionalSupervisorPhone: SUPERVISOR_PHONE.optional(),
    company: z.string().min(1),
    companyId: optionalId(),
    /** The configured internship type (internships__type). Optional: legacy / untyped stages carry no requirements. */
    typeId: optionalId(),
    subject: z.string().min(1),
    description: z.string().optional(),
    /** The skills (compétences) the internship covers, one entry each — not free text in `description` (feedback #513). */
    skills: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    compensation: z.number().nonnegative().optional(),
    /**
     * The gateway always sets it: a student's own request starts as `draft`; a staff-created file is
     * created as `draft` and moved to `submitted` at once, so it goes through validation like any
     * request (QA L6). `planned` stays the default only for legacy bus callers.
     */
    status: z.enum(INTERNSHIP_STATUSES).default('planned'),
    /** The company supervisor's name in two parts (QA T3): stored as such, and joined into the display name. */
    professionalSupervisorFirstName: z.string().trim().min(1).max(80).optional(),
    professionalSupervisorLastName: z.string().trim().min(1).max(80).optional(),
    ...INTERNSHIP_OVERRIDE_FIELDS,
  }),
);
export type CreateInternshipDto = z.infer<typeof CreateInternshipSchema>;

export const UpdateInternshipSchema = z
  .object({
    supervisorTeacherId: z.string().min(1).nullable().optional(),
    professionalSupervisorName: z.string().min(1).nullable().optional(),
    professionalSupervisorEmail: SUPERVISOR_EMAIL.nullable().optional(),
    professionalSupervisorPhone: SUPERVISOR_PHONE.nullable().optional(),
    company: z.string().min(1).optional(),
    subject: z.string().min(1).optional(),
    description: z.string().nullable().optional(),
    skills: z.array(z.string().trim().min(1).max(60)).max(30).nullable().optional(),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    compensation: z.number().nonnegative().nullable().optional(),
    typeId: z.string().min(1).nullable().optional(),
    companyId: z.string().min(1).nullable().optional(),
    /** Soutenance (defense) logistics — only meaningful when the type requires a defense. */
    defenseDate: z.string().min(8).nullable().optional(),
    defenseLocation: z.string().trim().max(200).nullable().optional(),
    defenseJury: z.string().trim().max(500).nullable().optional(),
    /** Why dates / supervisor changed (extension, replacement…) — recorded in the status history. */
    reason: z.string().trim().max(500).optional(),
    /** Routed through the transition engine, never written directly. */
    status: z.enum(INTERNSHIP_STATUSES).optional(),
    professionalSupervisorFirstName: z.string().trim().min(1).max(80).nullable().optional(),
    professionalSupervisorLastName: z.string().trim().min(1).max(80).nullable().optional(),
    ...INTERNSHIP_OVERRIDE_FIELDS,
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdateInternshipDto = z.infer<typeof UpdateInternshipSchema>;

export const EvaluateInternshipSchema = z.object({
  evaluationGrade: z.number().min(0).max(20),
  validated: z.boolean().default(true),
  /** Staff only: record the grade although the type's report / defense conditions are unmet. Needs `reason`. */
  override: z.boolean().optional(),
  reason: z.string().trim().max(500).optional(),
});
export type EvaluateInternshipDto = z.infer<typeof EvaluateInternshipSchema>;

export interface InternshipResponse {
  id: string;
  studentId: string;
  studentName: string | null;
  /** The student's filière (programme) and class / cohort, named over the bus; null when unknown. */
  programId: string | null;
  programName: string | null;
  classId: string | null;
  className: string | null;
  supervisorTeacherId: string | null;
  supervisorTeacherName: string | null;
  /** The company-side "maître de stage" — structured, unlike the free-text `company` field. */
  professionalSupervisorName: string | null;
  professionalSupervisorEmail: string | null;
  professionalSupervisorPhone: string | null;
  /** Admin sign-off on BOTH supervisor assignments (distinct from the final `validated` evaluation flag). */
  supervisorsValidated: boolean;
  company: string;
  /** Set only when this internship traces back to a Company row (e.g. via an accepted application). Legacy/manual internships keep company as free text with this null. */
  companyId: string | null;
  /** Set only when this internship was created by accepting an Offer application. */
  offerId: string | null;
  /** The configured type, null for legacy / untyped stages. */
  typeId: string | null;
  typeCode: string | null;
  typeLabel: string | null;
  subject: string;
  description: string | null;
  /** The skills the internship covers (empty when none were listed). */
  skills: string[];
  startDate: string;
  endDate: string;
  compensation: number | null;
  status: InternshipStatus;
  reportSubmitted: boolean;
  reportFilename: string | null;
  reportFileSize: number | null;
  reportUploadedAt: string | null;
  evaluationGrade: number | null;
  validated: boolean;
  defenseDate: string | null;
  defenseLocation: string | null;
  defenseJury: string | null;
  /** PFE workflow: copied from the student's academic record at submission, never typed in. */
  speciality: string | null;
  companySupervisorFirstName: string | null;
  companySupervisorLastName: string | null;
  companySupervisorPosition: string | null;
  /** The company allowed the mid-term defense and the final report to go ahead. */
  companyAuthorized: boolean;
  /**
   * The office verified the company of this file AND the supervisor's e-mail as one of its contacts
   * (QA L12). Until then the company supervisor only READS the file (each access is logged).
   */
  companySupervisorVerified: boolean;
  /** Statuses the lifecycle graph allows next (requirements are checked separately, by getRequirements). */
  nextStatuses: InternshipStatus[];
  /**
   * When the office archived the file (ISO), null while it is not. A housekeeping flag beside the
   * status, never a status: any file can be archived and restored, and its workflow stays as it was.
   */
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

// --- logbook ----------------------------------------------------------------

export const INTERNSHIP_LOGBOOK_STATUSES = ['submitted', 'approved', 'needs_revision'] as const;
export type InternshipLogbookStatus = (typeof INTERNSHIP_LOGBOOK_STATUSES)[number];

export const CreateLogbookEntrySchema = z.object({
  internshipId: z.string().min(1),
  /** Caller student id — enforced to own the internship. */
  studentId: z.string().min(1),
  weekNumber: z.number().int().positive(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  tasksSummary: z.string().trim().min(1).max(5000),
  skillsUsed: z.string().trim().min(1).max(2000),
  /** A week has 168 hours; anything above is a typo, not a long week. */
  hoursLogged: z.number().nonnegative().max(168),
});
export type CreateLogbookEntryDto = z.infer<typeof CreateLogbookEntrySchema>;

/**
 * The student corrects an entry the supervisor sent back (`needs_revision`);
 * saving resubmits it. An approved entry is never editable.
 */
export const UpdateLogbookEntrySchema = z
  .object({
    entryId: z.string().min(1),
    studentId: z.string().min(1),
    weekNumber: z.number().int().positive().optional(),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    tasksSummary: z.string().trim().min(1).max(5000).optional(),
    skillsUsed: z.string().trim().min(1).max(2000).optional(),
    hoursLogged: z.number().nonnegative().max(168).optional(),
  })
  .refine(
    (v) => [v.weekNumber, v.startDate, v.endDate, v.tasksSummary, v.skillsUsed, v.hoursLogged].some((x) => x !== undefined),
    { message: 'at least one field is required' },
  );
export type UpdateLogbookEntryDto = z.infer<typeof UpdateLogbookEntrySchema>;

export const ReviewLogbookEntrySchema = z.object({
  entryId: z.string().min(1),
  status: z.enum(['approved', 'needs_revision']),
  supervisorFeedback: z.string().trim().nullable().optional(),
});
export type ReviewLogbookEntryDto = z.infer<typeof ReviewLogbookEntrySchema>;

export interface LogbookEntryResponse {
  id: string;
  internshipId: string;
  weekNumber: number;
  startDate: string;
  endDate: string;
  tasksSummary: string;
  skillsUsed: string;
  hoursLogged: number;
  status: InternshipLogbookStatus;
  supervisorFeedback: string | null;
  /** Daily journal (PFE workflow) — null on a weekly logbook entry. */
  entryDate: string | null;
  difficulties: string | null;
  workMode: 'on_site' | 'remote' | null;
  milestoneIds: string[];
  createdAt: string;
  updatedAt: string;
}

// --- magic links / external supervisor tokens -------------------------------

export const EXTERNAL_TOKEN_PURPOSES = ['convention_sign', 'logbook_review', 'final_evaluation'] as const;
export type ExternalTokenPurpose = (typeof EXTERNAL_TOKEN_PURPOSES)[number];

export const GenerateMagicLinkSchema = z.object({
  internshipId: z.string().min(1),
  email: z.string().email(),
  purpose: z.enum(EXTERNAL_TOKEN_PURPOSES),
});
export type GenerateMagicLinkDto = z.infer<typeof GenerateMagicLinkSchema>;

export const VerifyExternalTokenSchema = z.object({
  token: z.string().min(1),
  action: z.enum(['preview', 'sign_convention', 'review_logbook', 'final_evaluation', 'download_document']),
  /** Required for sign_convention and download_document. */
  documentId: z.string().min(1).optional(),
  signedBy: z.string().trim().min(1).optional(),
  /** Required for review_logbook. */
  entryId: z.string().min(1).optional(),
  status: z.enum(['approved', 'needs_revision']).optional(),
  supervisorFeedback: z.string().trim().nullable().optional(),
  /** Required for final_evaluation. */
  evaluationGrade: z.number().min(0).max(20).optional(),
  validated: z.boolean().optional(),
});
export type VerifyExternalTokenDto = z.infer<typeof VerifyExternalTokenSchema>;

export interface ExternalTokenPreview {
  valid: boolean;
  purpose: ExternalTokenPurpose;
  internshipId: string;
  internship: Pick<InternshipResponse, 'id' | 'studentName' | 'company' | 'subject' | 'startDate' | 'endDate' | 'status' | 'evaluationGrade' | 'validated'> | null;
  /** Only for `logbook_review`: the entries the company supervisor may review. */
  entries?: Array<Pick<LogbookEntryResponse, 'id' | 'weekNumber' | 'startDate' | 'endDate' | 'tasksSummary' | 'skillsUsed' | 'hoursLogged' | 'status' | 'supervisorFeedback'>>;
  /** Only for `convention_sign`: the agreement(s) waiting for a signature. */
  documents?: Array<Pick<InternshipDocumentResponse, 'id' | 'filename' | 'signedBy' | 'signedAt'>>;
}

// --- companies --------------------------------------------------------------

export const CreateCompanySchema = blankToUndefined(
  z.object({
    name: z.string().min(1),
    address: z.string().min(1).optional(),
    phone: z.string().min(1).optional(),
    email: z.string().min(1).optional(),
    website: z.string().min(1).optional(),
    contactPerson: z.string().min(1).optional(),
    sector: z.string().min(1).optional(),
  }),
);
export type CreateCompanyDto = z.infer<typeof CreateCompanySchema>;

export const UpdateCompanySchema = z
  .object({
    name: z.string().min(1).optional(),
    address: z.string().min(1).nullable().optional(),
    phone: z.string().min(1).nullable().optional(),
    email: z.string().min(1).nullable().optional(),
    website: z.string().min(1).nullable().optional(),
    contactPerson: z.string().min(1).nullable().optional(),
    sector: z.string().min(1).nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdateCompanyDto = z.infer<typeof UpdateCompanySchema>;

export interface CompanyResponse {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  contactPerson: string | null;
  sector: string | null;
  createdAt: string;
  updatedAt: string;
}

// --- offers -------------------------------------------------------------------

export const OFFER_STATUSES = ['draft', 'published', 'closed'] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];

export const CreateOfferSchema = z.object({
  companyId: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  duration: z.string().min(1).optional(),
  location: z.string().min(1).optional(),
  skills: z.string().optional(),
  positions: z.number().int().positive().default(1),
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  status: z.enum(OFFER_STATUSES).default('draft'),
});
export type CreateOfferDto = z.infer<typeof CreateOfferSchema>;

export const UpdateOfferSchema = z
  .object({
    companyId: z.string().min(1).optional(),
    title: z.string().min(1).optional(),
    description: z.string().nullable().optional(),
    duration: z.string().min(1).nullable().optional(),
    location: z.string().min(1).nullable().optional(),
    skills: z.string().nullable().optional(),
    positions: z.number().int().positive().optional(),
    deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    status: z.enum(OFFER_STATUSES).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdateOfferDto = z.infer<typeof UpdateOfferSchema>;

export interface OfferResponse {
  id: string;
  companyId: string;
  companyName: string | null;
  title: string;
  description: string | null;
  duration: string | null;
  location: string | null;
  skills: string | null;
  positions: number;
  deadline: string | null;
  status: OfferStatus;
  applicationCount: number;
  createdAt: string;
  updatedAt: string;
}

// --- applications ---------------------------------------------------------------

export const APPLICATION_STATUSES = ['submitted', 'under_review', 'accepted', 'rejected', 'withdrawn'] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const CreateApplicationSchema = z.object({
  studentId: z.string().min(1),
  offerId: z.string().min(1),
  motivation: z.string().optional(),
  cvFilename: z.string().min(1).max(200).optional(),
  cvBase64: z.string().min(1).optional(),
});
export type CreateApplicationDto = z.infer<typeof CreateApplicationSchema>;

/**
 * Accepting an application PLACES the student: startDate/endDate are required
 * exactly when moving to 'accepted' (the new internship row needs them), and
 * ignored otherwise.
 */
export const UpdateApplicationStatusSchema = z.object({
  status: z.enum(APPLICATION_STATUSES),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
export type UpdateApplicationStatusDto = z.infer<typeof UpdateApplicationStatusSchema>;

export interface ApplicationResponse {
  id: string;
  studentId: string;
  studentName: string | null;
  offerId: string;
  offerTitle: string | null;
  companyName: string | null;
  cvFilename: string | null;
  cvFileSize: number | null;
  motivation: string | null;
  status: ApplicationStatus;
  /** Set once this application's acceptance placed the student — links to the created internship. */
  internshipId: string | null;
  appliedAt: string;
  createdAt: string;
  updatedAt: string;
}

// --- dashboard --------------------------------------------------------------

export interface InternshipDashboardResponse {
  internships: {
    total: number;
    /**
     * Legacy four-bucket view, kept for existing consumers. planned = every
     * not-yet-started state (approved / agreement pending / ready / planned),
     * inProgress = in-progress + suspended, completed = completed + evaluated +
     * closed, cancelled = cancelled + rejected. Requests still in the approval
     * pipeline (draft / submitted / under review) are in `pipeline`, not here.
     */
    byStatus: { planned: number; inProgress: number; completed: number; cancelled: number };
    /** Exact count per lifecycle status. */
    byStatusAll: Record<InternshipStatus, number>;
    /** draft + submitted + under_review. */
    pipeline: number;
    validated: number;
  };
  companies: number;
  offers: { total: number; published: number };
  applications: { total: number; submitted: number; underReview: number; accepted: number; rejected: number };
  topCompanies: Array<{ companyId: string | null; companyName: string; internshipCount: number }>;
}
