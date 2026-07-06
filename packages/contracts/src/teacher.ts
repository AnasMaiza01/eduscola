import { z } from 'zod';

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

export const CreateTeacherSchema = z.object({
  name: z.string().min(1),
  email: z.string().min(1),
  subject: z.string().min(1).optional(),
});
export type CreateTeacherDto = z.infer<typeof CreateTeacherSchema>;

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
}
