import { z } from 'zod';

/**
 * Documents contracts — administrative document types, student document
 * requests with a delivery workflow (requested → ready → delivered, or
 * rejected), optional parent e-signature, and server-side PDF generation
 * (rendered by the GATEWAY with pdfkit from plugin data — the plugin itself
 * stores only the workflow, plus the uploaded template's bytes and its
 * extracted placeholder/field names). studentId is a required cross-plugin
 * ref validated over the bus. Isolation is by SCHEMA: rows live in
 * t_<tenant>.documents__*.
 */

export const DOCUMENT_REQUEST_STATUSES = ['requested', 'ready', 'delivered', 'rejected'] as const;
export type DocumentRequestStatus = (typeof DOCUMENT_REQUEST_STATUSES)[number];

/** Server-rendered PDF kinds (GET /documents/pdf/:kind). */
export const DOCUMENT_PDF_KINDS = [
  'enrollment-certificate',
  'success-attestation',
  'transcript',
  'payment-receipt',
  'payment-certificate',
  // The single-charge FACTURE. It is the leftmost action on a payments row, so
  // it is the one staff reach for first, yet it was the only payment kind a
  // school could not link a template to — the catalogue simply had no value to
  // express it, so `getTypeByPdfKind('invoice')` could never match anything and
  // the built-in layout always won. Reported as "the generated document isn't
  // like the template".
  'invoice',
  // Teacher payslip — a flat record (gross/deductions/net), so unlike
  // student-invoice (below) it fits the merge engine's flat token substitution.
  'teacher-payslip',
  'attendance-report',
  'student-card',
] as const;
export type DocumentPdfKind = (typeof DOCUMENT_PDF_KINDS)[number];

/**
 * The pdf_kinds a school can pick a preferred template for on the Finances page
 * (`documents__document_type.is_default_for_finance`). Deliberately excludes
 * `student-invoice`: it is a multi-line `payments__invoice` entity with a
 * variable number of line items, and the merge engine (`TemplateRenderer`) only
 * does flat `{{token}}` substitution — no repeating rows — so it stays on the
 * built-in layout rather than silently dropping line items. Not itself in
 * `DOCUMENT_PDF_KINDS` for that reason: linking a document type to it would be
 * a dead end.
 */
export const FINANCE_TEMPLATE_KINDS = ['payment-receipt', 'payment-certificate', 'invoice', 'teacher-payslip'] as const;
export type FinanceTemplateKind = (typeof FINANCE_TEMPLATE_KINDS)[number];

/** Groups a document type for the admin UI / template lookup by kind of document — informational only, no behaviour keys off it directly (the pdf_kind → renderer link does that). */
export const DOCUMENT_TEMPLATE_CATEGORIES = ['payment', 'certificate', 'internship', 'attendance', 'enrollment'] as const;
export type DocumentTemplateCategory = (typeof DOCUMENT_TEMPLATE_CATEGORIES)[number];

export const CreateDocumentTypeSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  requiresSignature: z.boolean().default(false),
  pdfKind: z.enum(DOCUMENT_PDF_KINDS).optional(),
  category: z.enum(DOCUMENT_TEMPLATE_CATEGORIES).optional(),
  isActive: z.boolean().optional(),
});
export type CreateDocumentTypeDto = z.infer<typeof CreateDocumentTypeSchema>;

export const UpdateDocumentTypeSchema = z
  .object({
    name: z.string().min(1).optional(),
    description: z.string().nullable().optional(),
    requiresSignature: z.boolean().optional(),
    pdfKind: z.enum(DOCUMENT_PDF_KINDS).nullable().optional(),
    category: z.enum(DOCUMENT_TEMPLATE_CATEGORIES).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdateDocumentTypeDto = z.infer<typeof UpdateDocumentTypeSchema>;

export const RequestDocumentSchema = z.object({
  studentId: z.string().min(1),
  typeId: z.string().min(1),
  notes: z.string().optional(),
});
export type RequestDocumentDto = z.infer<typeof RequestDocumentSchema>;

export const UpdateDocumentRequestStatusSchema = z.object({
  status: z.enum(DOCUMENT_REQUEST_STATUSES),
});
export type UpdateDocumentRequestStatusDto = z.infer<typeof UpdateDocumentRequestStatusSchema>;

/** Archive (or restore) a delivered/rejected document request — the archive hides it from active lists. */
export const ArchiveDocumentRequestSchema = z.object({ id: z.string().min(1) });
export type ArchiveDocumentRequestDto = z.infer<typeof ArchiveDocumentRequestSchema>;

/** Per-student file uploads stored by the documents plugin (photo, CIN/passport, BAC, ...). */
export const STUDENT_DOCUMENT_CATEGORIES = ['photo', 'cin', 'bac_certificate', 'transcript', 'certificate', 'other'] as const;
export type StudentDocumentCategory = (typeof STUDENT_DOCUMENT_CATEGORIES)[number];

export const UploadStudentDocumentSchema = z.object({
  studentId: z.string().min(1),
  category: z.enum(STUDENT_DOCUMENT_CATEGORIES),
  originalName: z.string().min(1),
  mimeType: z.string().optional(),
  /** Raw file bytes as base64 (the outbox is JSONB; no binary on the bus). */
  data: z.string().min(1),
});
export type UploadStudentDocumentDto = z.infer<typeof UploadStudentDocumentSchema>;

export interface StudentDocumentResponse {
  id: string;
  studentId: string;
  category: StudentDocumentCategory;
  originalName: string;
  mimeType: string | null;
  sizeBytes: number;
  createdAt: string;
  dataBase64?: string;
}

/**
 * A document type's own uploaded template file (e.g. the school's own
 * "attestation" letterhead) — separate from `pdfKind`, which points to a
 * fixed, code-generated layout. Store-and-attach, PLUS (since the merge
 * engine landed) an optional placeholder/form-field fill: `{{token}}` markers
 * in a `.docx` or named AcroForm fields in a `.pdf`, extracted server-side at
 * upload time (`placeholders` on the response) and substituted with real data
 * at render time when the type's `pdfKind` is requested — see
 * TemplateRenderer in the gateway. A template with none of either (true of
 * every template imported from `templates/` so far — none of those files
 * have fill points) is still stored and downloadable exactly as before; it
 * just never overrides the hardcoded renderer.
 */
export const UploadDocumentTypeTemplateSchema = z.object({
  originalName: z.string().min(1),
  mimeType: z.string().optional(),
  /** Raw file bytes as base64 (the outbox is JSONB; no binary on the bus). */
  data: z.string().min(1),
});
export type UploadDocumentTypeTemplateDto = z.infer<typeof UploadDocumentTypeTemplateSchema>;

export interface DocumentTypeResponse {
  id: string;
  name: string;
  description: string | null;
  requiresSignature: boolean;
  pdfKind: DocumentPdfKind | null;
  category: DocumentTemplateCategory | null;
  isActive: boolean;
  createdAt: string;
  templateFilename: string | null;
  templateMimeType: string | null;
  templateSizeBytes: number;
  templateUploadedAt: string | null;
  /** `{{token}}` names (docx) or AcroForm field names (pdf) found at upload time. Empty when the file has neither — honest, not an error. */
  placeholders: string[];
  /** Derived from `templateFilename`'s extension; null when no file is attached. */
  fileType: 'docx' | 'pdf' | null;
  /** Whether this type is the chosen template for its pdf_kind on the Finances page, when more than one type shares that kind. */
  isDefaultForFinance: boolean;
}

export interface DocumentRequestResponse {
  id: string;
  studentId: string;
  studentName: string | null;
  typeId: string;
  typeName: string;
  pdfKind: DocumentPdfKind | null;
  status: DocumentRequestStatus;
  notes: string | null;
  requiresSignature: boolean;
  signedBy: string | null;
  signedAt: string | null;
  /** Set when an Admin archived the request — archived rows are hidden from active lists. */
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
