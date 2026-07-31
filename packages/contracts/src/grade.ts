import { z } from 'zod';

/** Grade categories (iteam parity): continuous control, final exam, makeup, project. */
export const GRADE_CATEGORIES = ['cc', 'exam', 'rattrapage', 'project'] as const;
export type GradeCategory = (typeof GRADE_CATEGORIES)[number];

/**
 * Grade contracts — a grade is a numeric mark for one student in one class.
 *
 * class_id / student_id / teacher_id are cross-plugin references stored as plain
 * strings (no DB FK). Their display names — plus the class's course name — are
 * resolved at read time over the bus (grades → classes/teachers/students).
 */

export const CreateGradeSchema = z.object({
  classId: z.string().min(1),
  studentId: z.string().min(1),
  value: z.number(),
  type: z.string().min(1).optional(),
  category: z.enum(GRADE_CATEGORIES).optional(),
  coefficient: z.number().positive().optional(),
  date: z.string().min(1).optional(),
  teacherId: z.string().min(1).optional(),
});
export type CreateGradeDto = z.infer<typeof CreateGradeSchema>;

export const UpdateGradeSchema = z
  .object({
    classId: z.string().min(1).optional(),
    studentId: z.string().min(1).optional(),
    value: z.number().optional(),
    type: z.string().min(1).nullable().optional(),
    category: z.enum(GRADE_CATEGORIES).optional(),
    coefficient: z.number().positive().optional(),
    date: z.string().min(1).optional(),
    teacherId: z.string().min(1).nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'at least one field is required',
  });
export type UpdateGradeDto = z.infer<typeof UpdateGradeSchema>;

/** Bulk entry: one class, many student/value pairs (the essential teacher flow). */
export const BulkGradeSchema = z.object({
  classId: z.string().min(1),
  type: z.string().min(1).optional(),
  category: z.enum(GRADE_CATEGORIES).optional(),
  teacherId: z.string().min(1).optional(),
  grades: z
    .array(
      z.object({
        studentId: z.string().min(1),
        value: z.number(),
        coefficient: z.number().positive().optional(),
      }),
    )
    .min(1),
});
export type BulkGradeDto = z.infer<typeof BulkGradeSchema>;

export const GetGradesByClassSchema = z.object({ classId: z.string().min(1) });
export type GetGradesByClassDto = z.infer<typeof GetGradesByClassSchema>;

export const GetGradesByStudentSchema = z.object({ studentId: z.string().min(1) });
export type GetGradesByStudentDto = z.infer<typeof GetGradesByStudentSchema>;

/** A grade as returned by the plugin, with cross-module names resolved via the bus. */
export interface GradeResponse {
  id: string;
  class_id: string;
  student_id: string;
  value: number;
  type: string | null;
  category: GradeCategory;
  coefficient: number;
  date: string;
  teacher_id: string | null;
  class_name: string | null;
  course_name: string | null;
  student_name: string | null;
  teacher_name: string | null;
  /** The scheduling__academic_year this grade belongs to (null when un-scoped). */
  academic_year_id: string | null;
  created_at: string;
  updated_at: string;
}
