import { z } from 'zod';
import { blankToUndefined } from './zod-optional-id';
import { optionalId } from './zod-optional-id';

/**
 * Course contracts — typed request/response surface for the Courses plugin.
 *
 * `teacherId` is an OPTIONAL reference to a teacher. It is NOT a DB foreign key:
 * teachers live in a separate plugin, so the id is stored as-is and the teacher's
 * name is resolved at read time over the bus (courses → teachers.getById). The id
 * is the teacher's own primary key (a bigserial rendered as a string), hence a
 * plain string here rather than a uuid.
 */

/** Common course session types (CM = lecture, TD = tutorial, TP = practical). */
export const COURSE_TYPES = ['CM', 'TD', 'TP'] as const;

export const CreateCourseSchema = blankToUndefined(
  z.object({
  name: z.string().min(1),
  code: z.string().min(1),
  description: z.string().min(1).optional(),
  credits: z.number().nonnegative(),
  teacherId: optionalId(),
  programId: optionalId(), // optional link to a program (no DB FK)
  moduleId: optionalId(), // optional link to a module/UE (no DB FK)
  hoursPerWeek: z.number().nonnegative().optional(),
  type: z.string().min(1).optional(), // 'CM' | 'TD' | 'TP' | …
  coefficient: z.number().nonnegative().optional(),
  academicYearId: optionalId(), // scheduling__academic_year id
  // iteam fidelity columns, already present in the DB (Prisma template) but
  // never exposed by this plugin until now — NOT a schema change.
  semester: z.string().min(1).optional(),
  level: z.string().min(1).optional(),
  heuresCours: z.number().nonnegative().optional(),
  heuresTp: z.number().nonnegative().optional(),
  heuresProjet: z.number().nonnegative().optional(),
  heuresTravailPersonnel: z.number().nonnegative().optional(),
  regime: z.string().min(1).optional(), // 'MX' | 'CC' | 'P' | …
  // Fiche matière (Pédagogiques) — genuinely new columns.
  objectives: z.string().min(1).optional(),
  learningOutcomes: z.string().min(1).optional(),
  teachingMethods: z.string().min(1).optional(),
  bibliography: z.string().min(1).optional(),
}),
);
export type CreateCourseDto = z.infer<typeof CreateCourseSchema>;

/** Partial update — at least one field; nullable fields may be nulled to clear. */
export const UpdateCourseSchema = z
  .object({
    name: z.string().min(1).optional(),
    code: z.string().min(1).optional(),
    description: z.string().min(1).nullable().optional(),
    credits: z.number().nonnegative().optional(),
    teacherId: z.string().min(1).nullable().optional(),
    programId: z.string().min(1).nullable().optional(),
    moduleId: z.string().min(1).nullable().optional(),
    hoursPerWeek: z.number().nonnegative().nullable().optional(),
    type: z.string().min(1).nullable().optional(),
    coefficient: z.number().nonnegative().nullable().optional(),
    semester: z.string().min(1).nullable().optional(),
    level: z.string().min(1).nullable().optional(),
    heuresCours: z.number().nonnegative().nullable().optional(),
    heuresTp: z.number().nonnegative().nullable().optional(),
    heuresProjet: z.number().nonnegative().nullable().optional(),
    heuresTravailPersonnel: z.number().nonnegative().nullable().optional(),
    regime: z.string().min(1).nullable().optional(),
    objectives: z.string().min(1).nullable().optional(),
    learningOutcomes: z.string().min(1).nullable().optional(),
    teachingMethods: z.string().min(1).nullable().optional(),
    bibliography: z.string().min(1).nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'at least one field is required',
  });
export type UpdateCourseDto = z.infer<typeof UpdateCourseSchema>;

/** List filter — optional name/type/module/teacher + pagination + academic year. */
export const GetCoursesSchema = z.object({
  name: z.string().min(1).optional(), // partial match on name OR code
  type: z.string().min(1).optional(),
  moduleId: z.string().min(1).optional(),
  teacherId: z.string().min(1).optional(),
  academicYearId: z.string().min(1).optional(),
  limit: z.number().int().positive().max(500).optional(),
  offset: z.number().int().nonnegative().optional(),
});
export type GetCoursesDto = z.infer<typeof GetCoursesSchema>;

/** A course as returned by the plugin, with the teacher name resolved over the bus. */
export interface CourseResponse {
  id: string;
  name: string;
  code: string;
  description: string | null;
  credits: number;
  teacher_id: string | null;
  teacher_name: string | null;
  program_id: string | null;
  module_id: string | null;
  /** Module + program names resolved over the bus at read time (null when unlinked/unresolvable). */
  module_name: string | null;
  program_name: string | null;
  /** Session metadata: hours per week, type ('CM'|'TD'|'TP'|…), weight (null when unset). */
  hours_per_week: number | null;
  type: string | null;
  coefficient: number | null;
  /** The scheduling__academic_year this course belongs to (null when un-scoped). */
  academic_year_id: string | null;
  // iteam fidelity columns (already in the DB; exposed here for the first time).
  semester: string | null;
  level: string | null;
  heures_cours: number | null;
  heures_tp: number | null;
  heures_projet: number | null;
  heures_travail_personnel: number | null;
  regime: string | null;
  // Fiche matière (Pédagogiques).
  objectives: string | null;
  learning_outcomes: string | null;
  teaching_methods: string | null;
  bibliography: string | null;
  created_at: string;
  updated_at: string;
}
