import { z } from 'zod';

/**
 * Course materials contracts — teacher-uploaded files attached to a course.
 *
 * Files are stored as BYTEA inside the tenant schema (`materials__material`,
 * `data` column) exactly like the documents plugin's `documents__student_document`,
 * and cross the bus as base64 (the outbox is JSONB — no binary). The 5 MB cap
 * mirrors the documents plugin.
 */
export const MAX_MATERIAL_BYTES = 5 * 1024 * 1024;

export interface MaterialResponse {
  id: string;
  courseId: string;
  title: string;
  description: string | null;
  originalName: string;
  mimeType: string | null;
  sizeBytes: number;
  /** Login email of the uploading teacher (resolved by the gateway). */
  uploadedBy: string | null;
  createdAt: string;
}

export const UploadMaterialSchema = z.object({
  courseId: z.string().min(1),
  title: z.string().min(1).max(200),
  description: z.string().max(2000).optional(),
  originalName: z.string().min(1),
  mimeType: z.string().optional(),
  /** Raw file bytes as base64 (same convention as documents). */
  data: z.string().min(1),
});
export type UploadMaterialDto = z.infer<typeof UploadMaterialSchema>;

export interface MaterialListResponse {
  materials: MaterialResponse[];
}
