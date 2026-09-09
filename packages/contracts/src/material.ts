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

/** A course's "Fichiers" feed carries two kinds of row: an uploaded file, or a text POST (an announcement with no attachment). */
export type MaterialKind = 'file' | 'post';

export interface MaterialResponse {
  id: string;
  courseId: string;
  /**
   * The CLASS this row was created for, when it was created from a class's
   * subject (`classes__class_course_teacher`). The same course is taught to
   * several classes by different teachers, each with their own handouts and
   * announcements, so a row belongs to a (class, course) pair — not to the
   * course alone. NULL means course-wide: every row created before this
   * column existed, and anything created from the course page itself. Those
   * stay visible to every class taking that course, which is what they
   * already were.
   */
  classId: string | null;
  kind: MaterialKind;
  title: string;
  description: string | null;
  /** The post body, when kind === 'post'; null for files. */
  content: string | null;
  /** null for a post — it has no attached file. */
  originalName: string | null;
  mimeType: string | null;
  sizeBytes: number;
  /** Login email of the uploading/posting teacher (resolved by the gateway). */
  uploadedBy: string | null;
  createdAt: string;
}

export const UploadMaterialSchema = z.object({
  courseId: z.string().min(1),
  /** Scopes the file to one class's subject; omitted = course-wide (see MaterialResponse). */
  classId: z.string().min(1).optional(),
  title: z.string().min(1).max(200),
  description: z.string().max(2000).optional(),
  originalName: z.string().min(1),
  mimeType: z.string().optional(),
  /** Raw file bytes as base64 (same convention as documents). */
  data: z.string().min(1),
});
export type UploadMaterialDto = z.infer<typeof UploadMaterialSchema>;

/** A text announcement posted to a course — no attachment, unlike UploadMaterialSchema. */
export const CreateMaterialPostSchema = z.object({
  courseId: z.string().min(1),
  classId: z.string().min(1).optional(),
  title: z.string().min(1).max(200),
  content: z.string().min(1).max(5000),
});
export type CreateMaterialPostDto = z.infer<typeof CreateMaterialPostSchema>;

export interface MaterialListResponse {
  materials: MaterialResponse[];
}
