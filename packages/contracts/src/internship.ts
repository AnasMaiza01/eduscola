import { z } from 'zod';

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

export const CreateInternshipSchema = z.object({
  studentId: z.string().min(1),
  supervisorTeacherId: z.string().min(1).optional(),
  company: z.string().min(1),
  subject: z.string().min(1),
  description: z.string().optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  compensation: z.number().nonnegative().optional(),
  status: z.enum(INTERNSHIP_STATUSES).default('planned'),
});
export type CreateInternshipDto = z.infer<typeof CreateInternshipSchema>;

export const UpdateInternshipSchema = z
  .object({
    supervisorTeacherId: z.string().min(1).nullable().optional(),
    company: z.string().min(1).optional(),
    subject: z.string().min(1).optional(),
    description: z.string().nullable().optional(),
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
  company: string;
  subject: string;
  description: string | null;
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
