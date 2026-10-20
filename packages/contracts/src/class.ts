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
  /**
   * OPTIONAL since the class became programme-shaped: a class is a GROUP of
   * students following a programme, and the subjects it takes — each with its
   * own teacher — live in `classes__class_course_teacher` (see
   * `assignCourseTeacher`). These two stay as a MIRROR of the first assigned
   * subject/teacher, never the authority, exactly like
   * `courses__course.teacher_id` since Phase 39: every legacy single-course
   * consumer (exams' resolveCourseId, teacher-payments, the timetable,
   * ScopeService.indexClasses) keeps resolving a real value.
   */
  courseId: z.string().min(1).optional(),
  teacherId: z.string().min(1).optional(),
  name: z.string().min(1),
  /**
   * OPTIONAL: the academic YEAR is what scopes a class now (the global header
   * selector), so the form no longer asks for a date range. The columns are
   * NOT NULL and stay — they are filled from the chosen year's own start/end
   * dates, so everything that reads them (the timetable palette's
   * `classMatchesYear` date-overlap fallback, hour totals over a range) keeps
   * working and keeps AGREEING with the year.
   */
  startDate: z.string().min(1).optional(),
  endDate: z.string().min(1).optional(),
  capacity: z.number().int().positive(),
  schedule: z.string().min(1).optional(),
  // Weekly teaching hours — drives teacher-payment calculation. Additive & optional (default 0).
  hoursPerWeek: z.number().nonnegative().default(0),
  // The programme (filière) + year level this class belongs to. A class's own
  // columns, independent of courseId — a class is not tied to a single
  // subject, so these are never derived from the course it references.
  programId: z.string().min(1).optional(),
  level: z.string().min(1).optional(),
  /** Defaults to the tenant's active year when omitted (like every other module). */
  academicYearId: z.string().min(1).optional(),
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
    capacity: z.number().int().positive().optional(),
    schedule: z.string().min(1).nullable().optional(),
    hoursPerWeek: z.number().nonnegative().optional(),
    programId: z.string().min(1).nullable().optional(),
    level: z.string().min(1).nullable().optional(),
    academicYearId: z.string().min(1).nullable().optional(),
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
  capacity: number;
  schedule: string | null;
  hours_per_week: number;
  course_name: string | null;
  teacher_name: string | null;
  student_count: number;
  // The academic year this group belongs to (a scheduling__academic_year id).
  // Cohorts carry their imported year; classes__class rows now carry one too
  // (classes/0008) — pre-0008 rows are NULL and are shown under EVERY year
  // rather than vanishing from all of them.
  academic_year_id: string | null;
  /**
   * How many SUBJECTS (matières) this class takes — one row per
   * (class, course) in `classes__class_course_teacher`, each with its own
   * assigned teacher. This is the real shape of a class; `course_id`/
   * `course_name` above are only the first of them, kept for legacy callers.
   */
  course_count: number;
  /**
   * The programme (filière/specialité) this class belongs to, and its year
   * level within it (e.g. "2ème année"). A classes__class row carries these
   * as its OWN columns, exactly like classes__cohort does — a class is a
   * course SECTION, but the programme/level it belongs to is independent of
   * WHICH course it happens to teach, so they are never derived from
   * courseId. Only the name needs a bus round-trip to the programs plugin.
   * Null when unset.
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
  /** The student's own name parts, for ordering by first or last name (feedback #551). */
  first_name?: string | null;
  last_name?: string | null;
}

/** How a school orders and writes student names in grade lists (feedback #551). */
export type StudentNameOrder = 'first' | 'last';

/**
 * A student's name as the school writes it: 'last' → "Nom Prénom" when both parts are known,
 * 'first' → the name as entered. Falls back to `name` whenever a part is missing.
 */
export function studentDisplayName(s: { name?: string | null; first_name?: string | null; last_name?: string | null }, order: StudentNameOrder): string | null {
  const first = s.first_name?.trim();
  const last = s.last_name?.trim();
  if (order === 'last' && first && last) return `${last} ${first}`;
  return s.name ?? ([first, last].filter(Boolean).join(' ') || null);
}

/** Alphabetical by last then first name ('last') or first then last ('first'), French collation, case/accent-insensitive. */
export function compareStudentNames(
  a: { name?: string | null; first_name?: string | null; last_name?: string | null },
  b: { name?: string | null; first_name?: string | null; last_name?: string | null },
  order: StudentNameOrder,
): number {
  const key = (s: typeof a) => {
    const first = s.first_name?.trim() ?? '';
    const last = s.last_name?.trim() ?? '';
    if (!first && !last) return [s.name ?? ''];
    return order === 'last' ? [last, first] : [first, last];
  };
  const ka = key(a);
  const kb = key(b);
  for (let i = 0; i < Math.max(ka.length, kb.length); i++) {
    const c = (ka[i] ?? '').localeCompare(kb[i] ?? '', 'fr', { sensitivity: 'base' });
    if (c) return c;
  }
  return 0;
}
