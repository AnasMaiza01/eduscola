import { z } from 'zod';
import { blankToUndefined } from './zod-optional-id';

/**
 * Class contracts — a class is a specific offering of a course, taught by a
 * teacher, with a student roster.
 *
 * `courseId` / `teacherId` are cross-plugin references stored as plain strings
 * (the referenced entity's own id) — no DB FK. Their display names are resolved
 * at read time over the bus. Dates are 'YYYY-MM-DD' strings.
 */

export const CreateClassSchema = blankToUndefined(
  z.object({
  courseId: z.string().min(1),
  teacherId: z.string().min(1),
  name: z.string().min(1),
  startDate: z.string().min(1),
  endDate: z.string().min(1),
  room: z.string().min(1),
  capacity: z.number().int().positive(),
  schedule: z.string().min(1).optional(),
  // Weekly teaching hours — drives teacher-payment calculation. Additive & optional (default 0).
  hoursPerWeek: z.number().nonnegative().default(0),
}),
);
export type CreateClassDto = z.infer<typeof CreateClassSchema>;

/** Partial update — at least one field. */
export const UpdateClassSchema = z
  .object({
    courseId: z.string().min(1).optional(),
    teacherId: z.string().min(1).optional(),
    name: z.string().min(1).optional(),
    startDate: z.string().min(1).optional(),
    endDate: z.string().min(1).optional(),
    room: z.string().min(1).optional(),
    capacity: z.number().int().positive().optional(),
    schedule: z.string().min(1).nullable().optional(),
    hoursPerWeek: z.number().nonnegative().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'at least one field is required',
  });
export type UpdateClassDto = z.infer<typeof UpdateClassSchema>;

/** Sum a teacher's teaching hours over a date range (used by Teacher Payments over the bus). */
export const GetTotalHoursByTeacherSchema = z.object({
  teacherId: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
});
export type GetTotalHoursByTeacherDto = z.infer<typeof GetTotalHoursByTeacherSchema>;

/** Enroll a student into a class. */
export const EnrollStudentSchema = z.object({
  studentId: z.string().min(1),
});
export type EnrollStudentDto = z.infer<typeof EnrollStudentSchema>;

/** A class as returned by the plugin (course + teacher names resolved via the bus). */
export interface ClassResponse {
  id: string;
  course_id: string;
  teacher_id: string;
  name: string;
  start_date: string;
  end_date: string;
  room: string;
  capacity: number;
  schedule: string | null;
  hours_per_week: number;
  course_name: string | null;
  teacher_name: string | null;
  student_count: number;
  // Set for cohorts (their imported academic year, matching a
  // scheduling__academic_year id); null for classes__class rows, which scope by
  // start_date/end_date instead. Lets callers narrow a list to one year.
  academic_year_id: string | null;
  /**
   * The programme (filière/specialité) this class belongs to, and its level
   * within it (e.g. "2ème année"). A classes__class row has no programme
   * column of its own — it is resolved from the COURSE it is a section of
   * (courses already carry an optional programId + level). A cohort carries
   * its own program_id + level directly (imported alongside the group), with
   * the name resolved the same way. Null when the underlying course/cohort
   * has no programme set.
   */
  program_id: string | null;
  program_name: string | null;
  level: string | null;
  created_at: string;
  updated_at: string;
}

/** One enrolled student in a class roster (name/email resolved via the bus). */
export interface EnrolledStudent {
  id: string;
  name: string | null;
  email: string | null;
  enrolled_at: string;
}
