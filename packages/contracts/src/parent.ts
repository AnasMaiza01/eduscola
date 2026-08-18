import { z } from 'zod';
import { blankToUndefined } from './zod-optional-id';

/**
 * Parent contracts — parents/guardians linked to students (many-to-many). A
 * parent is matched to a login by email (like teachers/students) so the Parent
 * Portal can show only that parent's children. studentId is a cross-plugin
 * reference stored as a plain string (NO DB FK); child names are resolved over
 * the bus. Isolation is by SCHEMA: rows live in t_<tenant>.parents__*.
 */

/**
 * `studentIds` is REQUIRED with at least one entry: a parent exists in order to
 * see a child, so one with no children is not a lesser record — it is a login
 * that can reach nothing, and every screen it lands on is empty. Creating the
 * parent and the first link together also makes the two atomic, instead of a
 * create that succeeds followed by a link that fails.
 *
 * Further children are added afterwards via POST /parents/:id/students.
 */
export const CreateParentSchema = blankToUndefined(
  z.object({
  name: z.string().min(1),
  email: z.string().email(),
  phone: z.string().min(1).optional(),
  studentIds: z.array(z.string().min(1)).min(1, 'a parent must be linked to at least one student'),
}),
);
export type CreateParentDto = z.infer<typeof CreateParentSchema>;

export const UpdateParentSchema = z
  .object({
    name: z.string().min(1).optional(),
    email: z.string().email().optional(),
    phone: z.string().min(1).nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdateParentDto = z.infer<typeof UpdateParentSchema>;

export interface ParentResponse {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  studentCount: number;
  createdAt: string;
  updatedAt: string;
}

export const LinkParentStudentSchema = z.object({ studentId: z.string().min(1) });
export type LinkParentStudentDto = z.infer<typeof LinkParentStudentSchema>;

/** A child (student) as seen from a parent — name/email resolved over the bus. */
export interface ParentChild {
  id: string;
  name: string | null;
  email: string | null;
}
