import { z } from 'zod';
import { blankToUndefined } from './zod-optional-id';

/**
 * Teacher contracts — the typed request/response surface for the Teachers plugin.
 *
 * These live in @eduscola/contracts so any TS consumer (the plugin, a test
 * harness) shares one definition of what a Teacher payload looks like. Runtime
 * validation uses the Zod schemas; the DTO/response types are inferred from them.
 *
 * Email is intentionally NOT format-validated here (matching the platform's
 * current posture — deferred), only required-non-empty.
 */


/** The contract types a teacher can hold — mirrors the `type` column values the UI offers. */
export const TEACHER_TYPES = ['permanent', 'vacataire', 'contractuel'] as const;
export type TeacherType = (typeof TEACHER_TYPES)[number];

export const CreateTeacherSchema = blankToUndefined(
  z.object({
  name: z.string().min(1),
  email: z.string().min(1),
  subject: z.string().min(1).optional(),
  /** Statut: permanent or vacataire (the form offers those two). */
  type: z.enum(TEACHER_TYPES).optional(),
  /** Year the teacher is on file for; omitted → the active year (none → no membership). */
  academicYearId: z.string().min(1).optional(),
}),
);
export type CreateTeacherDto = z.infer<typeof CreateTeacherSchema>;

/** Honorific prefixes offered on the teacher form (stored in `title`). */
export const TEACHER_TITLES = ['M.', 'Mme', 'Dr.', 'Prof.'] as const;
export type TeacherTitle = (typeof TEACHER_TITLES)[number];

/**
 * Server-side filters for the teacher LIST. The list stays narrow and is the op
 * scoped roles reach, so filtering on `type`/`specialization`/`is_active` must
 * not widen its returned columns — filters only narrow the WHERE clause.
 */
export const TeacherListQuerySchema = z.object({
  name: z.string().optional(),
  type: z.enum(TEACHER_TYPES).optional(),
  specialization: z.string().optional(),
  isActive: z.boolean().optional(),
  /** Only teachers on file for this academic year (membership in teachers__teacher_year). */
  academicYearId: z.string().min(1).optional(),
});
export type TeacherListQuery = z.infer<typeof TeacherListQuerySchema>;

/**
 * Teachers are ONE record across years (courses, séances, payments and the
 * scope resolver all key on the id); what changes per year is MEMBERSHIP.
 * Carrying a teacher into a year is a batch, like student re-enrolment.
 */
export const EnrollTeachersInYearSchema = z.object({
  teacherIds: z.array(z.string().min(1)).min(1),
  academicYearId: z.string().min(1),
});
export type EnrollTeachersInYearDto = z.infer<typeof EnrollTeachersInYearSchema>;

/** Partial update — at least one field; refined below. */
export const UpdateTeacherSchema = z
  .object({
    name: z.string().min(1).optional(),
    email: z.string().min(1).optional(),
    subject: z.string().min(1).nullable().optional(),
  })
  .refine((v) => v.name !== undefined || v.email !== undefined || v.subject !== undefined, {
    message: 'at least one field (name, email, subject) is required',
  });
export type UpdateTeacherDto = z.infer<typeof UpdateTeacherSchema>;

/** A teacher as returned by the plugin (one row of teachers__teacher). */
export interface TeacherResponse {
  id: string;
  name: string;
  email: string;
  subject: string | null;
  created_at: string;
  updated_at: string;
  /** Academic years the teacher is on file for (present on `list`). */
  academic_year_ids?: string[];
  /** Full-record fields — present on single-record reads, absent from `list`. */
  first_name?: string | null;
  last_name?: string | null;
  phone?: string | null;
  specialization?: string | null;
  photo?: string | null;
  is_active?: boolean | null;
  type?: string | null;
  title?: string | null;
  email_pro?: string | null;
  qualification?: string | null;
  program_id?: string | null;
  deleted_at?: string | null;
}
