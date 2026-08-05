import { z } from 'zod';

/**
 * Program (Filière) contracts — a major academic track (e.g. "Bachelor in CS").
 *
 * studentCount / courseCount are NOT stored: they are resolved at read time over
 * the bus (programs → students.getCountByProgram, programs → courses.getCountByProgram),
 * so Programs holds no DB FK to either. `code` is unique per tenant.
 */

/** Common academic levels (Licence/Master/Ingénieur…), free-form string otherwise. */
export const PROGRAM_LEVELS = ['Licence', 'Master', "Ingénieur"] as const;

export const CreateProgramSchema = z.object({
  name: z.string().min(1),
  code: z.string().min(1),
  description: z.string().min(1).optional(),
  durationYears: z.number().int().positive().default(3),
  gradeFormula: z.string().regex(/^CC_\d{1,2}_EX_\d{1,2}$/).optional(),
  level: z.string().min(1).optional(), // 'Licence' | 'Master' | 'Ingénieur' | …
  tuition: z.number().nonnegative().optional(),
  academicYearId: z.string().min(1).optional(), // scheduling__academic_year id
});
export type CreateProgramDto = z.infer<typeof CreateProgramSchema>;

export const UpdateProgramSchema = z
  .object({
    name: z.string().min(1).optional(),
    code: z.string().min(1).optional(),
    description: z.string().min(1).nullable().optional(),
    durationYears: z.number().int().positive().optional(),
    gradeFormula: z.string().regex(/^CC_\d{1,2}_EX_\d{1,2}$/).optional(),
    level: z.string().min(1).nullable().optional(),
    tuition: z.number().nonnegative().nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'at least one field is required',
  });
export type UpdateProgramDto = z.infer<typeof UpdateProgramSchema>;

/** List filter — optional search over name/code + level + pagination + academic year. */
export const GetProgramsSchema = z.object({
  search: z.string().min(1).optional(),
  level: z.string().min(1).optional(),
  limit: z.number().int().positive().max(500).optional(),
  offset: z.number().int().nonnegative().optional(),
  academicYearId: z.string().min(1).optional(),
});
export type GetProgramsDto = z.infer<typeof GetProgramsSchema>;

/** A program as returned by the plugin, with counts resolved over the bus. */
export interface ProgramResponse {
  id: string;
  name: string;
  code: string;
  description: string | null;
  durationYears: number;
  /** e.g. 'CC_40_EX_60' — continuous control 40%, final exam 60%. */
  gradeFormula: string;
  /** Academic level: 'Licence' | 'Master' | 'Ingénieur' | custom (null when unset). */
  level: string | null;
  /** Annual tuition in the tenant's currency (null when unset). */
  tuition: number | null;
  /** The scheduling__academic_year this program belongs to (null when un-scoped). */
  academicYearId: string | null;
  studentCount: number;
  courseCount: number;
  createdAt: string;
  updatedAt: string;
}
