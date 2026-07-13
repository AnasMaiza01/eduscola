import { z } from 'zod';

/**
 * Documents contracts — administrative document types, student document
 * requests with a delivery workflow (requested → ready → delivered, or
 * rejected), optional parent e-signature, and server-side PDF generation
 * (rendered by the GATEWAY with pdfkit from plugin data — the plugin itself
 * stores only the workflow). studentId is a required cross-plugin ref
 * validated over the bus. Isolation is by SCHEMA: rows live in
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
  'attendance-report',
] as const;
export type DocumentPdfKind = (typeof DOCUMENT_PDF_KINDS)[number];

export const CreateDocumentTypeSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  requiresSignature: z.boolean().default(false),
  pdfKind: z.enum(DOCUMENT_PDF_KINDS).optional(),
});
export type CreateDocumentTypeDto = z.infer<typeof CreateDocumentTypeSchema>;

export const UpdateDocumentTypeSchema = z
  .object({
    name: z.string().min(1).optional(),
    description: z.string().nullable().optional(),
    requiresSignature: z.boolean().optional(),
    pdfKind: z.enum(DOCUMENT_PDF_KINDS).nullable().optional(),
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

export interface DocumentTypeResponse {
  id: string;
  name: string;
  description: string | null;
  requiresSignature: boolean;
  pdfKind: DocumentPdfKind | null;
  createdAt: string;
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
  createdAt: string;
  updatedAt: string;
}
