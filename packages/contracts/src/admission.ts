import { z } from 'zod';
import { blankToUndefined } from './zod-optional-id';

/**
 * Admissions contracts — the applicant lifecycle: public application submission,
 * admin review, document verification, and conversion to an enrolled Student.
 *
 * `programId` is a cross-plugin reference stored as a plain string (NO DB FK);
 * programName is resolved at read time over the bus. Dates are 'YYYY-MM-DD'.
 * Documents are stored as a JSONB array of { name, url, status }.
 *
 * Isolation is by SCHEMA: rows live in t_<tenant>.admissions__applicant.
 */

/** Applicant lifecycle. Transitions: submitted → under_review → accepted/rejected. */
export const APPLICANT_STATUSES = ['submitted', 'under_review', 'accepted', 'rejected'] as const;
export type ApplicantStatus = (typeof APPLICANT_STATUSES)[number];

export const DOCUMENT_STATUSES = ['pending', 'verified', 'rejected'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export interface ApplicantDocument {
  name: string;
  url: string;
  status: DocumentStatus;
}

/** A document supplied on application — status defaults to 'pending' server-side. */
export const ApplicantDocumentInputSchema = z.object({
  name: z.string().min(1),
  url: z.string().min(1),
  status: z.enum(DOCUMENT_STATUSES).optional(),
});

export const CreateApplicantSchema = blankToUndefined(
  z.object({
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  email: z.string().email(),
  phone: z.string().min(1).optional(),
  programId: z.string().min(1),
  preferredStartDate: z.string().min(1).optional(),
  documents: z.array(ApplicantDocumentInputSchema).optional(),
  notes: z.string().min(1).optional(),
}),
);
export type CreateApplicantDto = z.infer<typeof CreateApplicantSchema>;

/** Partial update — plus status (validated transition) and verifiedDocuments. */
export const UpdateApplicantSchema = z
  .object({
    firstName: z.string().min(1).optional(),
    lastName: z.string().min(1).optional(),
    email: z.string().email().optional(),
    phone: z.string().min(1).nullable().optional(),
    programId: z.string().min(1).optional(),
    preferredStartDate: z.string().min(1).nullable().optional(),
    documents: z.array(ApplicantDocumentInputSchema).optional(),
    notes: z.string().min(1).nullable().optional(),
    status: z.enum(APPLICANT_STATUSES).optional(),
    verifiedDocuments: z.array(z.string()).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdateApplicantDto = z.infer<typeof UpdateApplicantSchema>;

export const VerifyDocumentSchema = z.object({
  applicantId: z.string().min(1),
  documentName: z.string().min(1),
  status: z.enum(DOCUMENT_STATUSES),
});
export type VerifyDocumentDto = z.infer<typeof VerifyDocumentSchema>;

/** Convert an accepted applicant into a Student. */
export const ConvertApplicantSchema = z.object({
  applicantId: z.string().min(1),
  studentData: z.object({ studentId: z.string().min(1).optional() }).optional(),
});
export type ConvertApplicantDto = z.infer<typeof ConvertApplicantSchema>;

export const GetApplicantsSchema = z.object({
  search: z.string().optional(),
  programId: z.string().optional(),
  status: z.enum(APPLICANT_STATUSES).optional(),
  limit: z.number().int().positive().optional(),
  offset: z.number().int().nonnegative().optional(),
});
export type GetApplicantsDto = z.infer<typeof GetApplicantsSchema>;

/** An applicant as returned by the plugin, with programName resolved via the bus. */
export interface ApplicantResponse {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  programId: string;
  programName: string | null;
  studentId: string | null;
  preferredStartDate: string | null;
  status: ApplicantStatus;
  documents: ApplicantDocument[];
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Admissions dashboard roll-up. */
export interface ApplicantStatsResponse {
  total: number;
  byStatus: {
    submitted: number;
    underReview: number;
    accepted: number;
    rejected: number;
  };
  byProgram: Array<{ programId: string; programName: string | null; count: number }>;
}

/**
 * Allowed status transitions. The lifecycle only moves forward:
 * submitted → under_review → accepted → rejected. Setting the same status is a
 * no-op (allowed); any other jump is rejected.
 */
export const APPLICANT_STATUS_TRANSITIONS: Record<ApplicantStatus, ApplicantStatus[]> = {
  submitted: ['under_review'],
  under_review: ['accepted', 'rejected'],
  accepted: ['rejected'],
  rejected: [],
};

/** True if moving `from` → `to` is a legal transition (same status is allowed). */
export function isValidApplicantTransition(from: ApplicantStatus, to: ApplicantStatus): boolean {
  return from === to || APPLICANT_STATUS_TRANSITIONS[from].includes(to);
}
