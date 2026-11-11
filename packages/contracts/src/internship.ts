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

export const INTERNSHIP_STATUSES = ['planned', 'in-progress', 'completed', 'cancelled'] as const;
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
 * Store an uploaded internship paperwork file (the signed convention etc.).
 * Files travel base64 over the bus and are stored as bytea in the plugin.
 */
export const AttachInternshipDocumentSchema = z.object({
  internshipId: z.string().min(1),
  kind: z.enum(INTERNSHIP_DOCUMENT_KINDS),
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
  kind: InternshipDocumentKind;
  filename: string;
  fileSize: number;
  signedBy: string | null;
  signedAt: string | null;
  createdAt: string;
}

export const CreateInternshipSchema = blankToUndefined(
  z.object({
    studentId: z.string().min(1),
    supervisorTeacherId: optionalId(),
    professionalSupervisorName: z.string().min(1).optional(),
    professionalSupervisorEmail: z.string().min(1).optional(),
    professionalSupervisorPhone: z.string().min(1).optional(),
    company: z.string().min(1),
    companyId: optionalId(),
    subject: z.string().min(1),
    description: z.string().optional(),
    /** The skills (compétences) the internship covers, one entry each — not free text in `description` (feedback #513). */
    skills: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    compensation: z.number().nonnegative().optional(),
    status: z.enum(INTERNSHIP_STATUSES).default('planned'),
  }),
);
export type CreateInternshipDto = z.infer<typeof CreateInternshipSchema>;

export const UpdateInternshipSchema = z
  .object({
    supervisorTeacherId: z.string().min(1).nullable().optional(),
    professionalSupervisorName: z.string().min(1).nullable().optional(),
    professionalSupervisorEmail: z.string().min(1).nullable().optional(),
    professionalSupervisorPhone: z.string().min(1).nullable().optional(),
    company: z.string().min(1).optional(),
    subject: z.string().min(1).optional(),
    description: z.string().nullable().optional(),
    skills: z.array(z.string().trim().min(1).max(60)).max(30).nullable().optional(),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    compensation: z.number().nonnegative().nullable().optional(),
    status: z.enum(INTERNSHIP_STATUSES).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdateInternshipDto = z.infer<typeof UpdateInternshipSchema>;

export const EvaluateInternshipSchema = z.object({
  evaluationGrade: z.number().min(0).max(20),
  validated: z.boolean().default(true),
});
export type EvaluateInternshipDto = z.infer<typeof EvaluateInternshipSchema>;

export interface InternshipResponse {
  id: string;
  studentId: string;
  studentName: string | null;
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
  tasksSummary: z.string().trim().min(1),
  skillsUsed: z.string().trim().min(1),
  hoursLogged: z.number().nonnegative(),
});
export type CreateLogbookEntryDto = z.infer<typeof CreateLogbookEntrySchema>;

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
  action: z.enum(['preview', 'sign_convention', 'review_logbook', 'final_evaluation']),
  /** Required for sign_convention. */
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
    byStatus: { planned: number; inProgress: number; completed: number; cancelled: number };
    validated: number;
  };
  companies: number;
  offers: { total: number; published: number };
  applications: { total: number; submitted: number; underReview: number; accepted: number; rejected: number };
  topCompanies: Array<{ companyId: string | null; companyName: string; internshipCount: number }>;
}
