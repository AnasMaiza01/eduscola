import { z } from 'zod';
import { blankToUndefined } from './zod-optional-id';

/** Grade categories (iteam parity): continuous control, final exam, makeup, project. */
export const GRADE_CATEGORIES = ['cc', 'tp', 'exam', 'rattrapage', 'project'] as const;
export type GradeCategory = (typeof GRADE_CATEGORIES)[number];

export const GRADE_SEMESTERS = ['S1', 'S2'] as const;
export type GradeSemester = (typeof GRADE_SEMESTERS)[number];

/**
 * The scale every mark in this app is on — every printable (deliberation PV,
 * evaluation grids, transcripts) prints "/20", so a value outside it is not a
 * different-but-valid scale, it's bad data (a typo, or a raw /100 percentage
 * pasted into a bulk import). Shared so entry, bulk entry and import all
 * refuse the same way instead of drifting.
 */
export const gradeValueSchema = z.number().min(0, 'grade must be at least 0').max(20, 'grade must be at most 20 (this platform grades on /20)');

/**
 * Grade contracts — a grade is a numeric mark for one student in one class.
 *
 * class_id / student_id / teacher_id are cross-plugin references stored as plain
 * strings (no DB FK). Their display names — plus the class's course name — are
 * resolved at read time over the bus (grades → classes/teachers/students).
 */

/**
 * Weighted grade formula, e.g. 'CC_40_EX_60' (continuous control 40%, exam 60%)
 * or 'CC_30_TP_30_EX_40' (CC 30%, TP 30%, exam 40%). Weights are the numbers
 * after each component and must sum to 100.
 */
export const GRADE_FORMULA_RE = /^CC_(\d{1,2})(?:_TP_(\d{1,2}))?_EX_(\d{1,2})$/;

export interface GradeFormulaWeights {
  cc: number;
  tp: number;
  exam: number;
}

/** The formula used when nothing else is configured (program/class). */
export const DEFAULT_GRADE_FORMULA = 'CC_40_EX_60';

/**
 * Parse a grade formula string into component weights. Understands the two
 * supported shapes (CC_EX and CC_TP_EX); anything malformed, or whose weights
 * do not sum to 100, falls back to 40/0/60 (the platform default).
 */
export function parseGradeFormula(formula: string | null | undefined): GradeFormulaWeights {
  const m = GRADE_FORMULA_RE.exec(formula ?? '');
  if (!m) return { cc: 40, tp: 0, exam: 60 };
  const cc = Number(m[1]);
  const tp = m[2] !== undefined ? Number(m[2]) : 0;
  const exam = Number(m[3]);
  if (cc + tp + exam !== 100) return { cc: 40, tp: 0, exam: 60 };
  return { cc, tp, exam };
}

export const CreateGradeSchema = blankToUndefined(
  z.object({
  classId: z.string().min(1),
  studentId: z.string().min(1),
  value: gradeValueSchema,
  type: z.string().min(1).optional(),
  category: z.enum(GRADE_CATEGORIES).optional(),
  coefficient: z.number().positive().optional(),
  date: z.string().min(1).optional(),
  teacherId: z.string().min(1).optional(),
  // iteam fidelity — additive and optional.
  courseId: z.string().min(1).optional(), // resolved from the class when omitted
  semester: z.enum(GRADE_SEMESTERS).optional(),
  ccDetails: z.record(z.string(), z.union([z.number(), z.string()])).optional(), // individual CC scores
  examAbsent: z.boolean().optional(),
  examAbsenceReason: z.string().min(1).optional(),
  dsAbsent: z.boolean().optional(),
  dsAbsenceReason: z.string().min(1).optional(),
  validated: z.boolean().optional(),
}),
);
export type CreateGradeDto = z.infer<typeof CreateGradeSchema>;

export const UpdateGradeSchema = z
  .object({
    classId: z.string().min(1).optional(),
    studentId: z.string().min(1).optional(),
    value: gradeValueSchema.optional(),
    type: z.string().min(1).nullable().optional(),
    category: z.enum(GRADE_CATEGORIES).optional(),
    coefficient: z.number().positive().optional(),
    date: z.string().min(1).optional(),
    teacherId: z.string().min(1).nullable().optional(),
    semester: z.enum(GRADE_SEMESTERS).nullable().optional(),
    ccDetails: z.record(z.string(), z.union([z.number(), z.string()])).nullable().optional(),
    examAbsent: z.boolean().optional(),
    examAbsenceReason: z.string().min(1).nullable().optional(),
    dsAbsent: z.boolean().optional(),
    dsAbsenceReason: z.string().min(1).nullable().optional(),
    validated: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'at least one field is required',
  });
export type UpdateGradeDto = z.infer<typeof UpdateGradeSchema>;

/** Bulk entry: one class, many student/value pairs (the essential teacher flow). */
export const BulkGradeSchema = z.object({
  classId: z.string().min(1),
  /**
   * The SUBJECT (course) being graded (feedback #439). A class takes many
   * subjects, so the class alone cannot say which matière a mark is for; omitted
   * it still falls back to the class's own (legacy, single) course.
   */
  courseId: z.string().min(1).optional(),
  type: z.string().min(1).optional(),
  category: z.enum(GRADE_CATEGORIES).optional(),
  teacherId: z.string().min(1).optional(),
  semester: z.enum(GRADE_SEMESTERS).optional(),
  examAbsent: z.boolean().optional(),
  dsAbsent: z.boolean().optional(),
  grades: z
    .array(
      z.object({
        studentId: z.string().min(1),
        value: gradeValueSchema,
        coefficient: z.number().positive().optional(),
      }),
    )
    .min(1),
});
export type BulkGradeDto = z.infer<typeof BulkGradeSchema>;

export const GetGradesByClassSchema = z.object({ classId: z.string().min(1) });
export type GetGradesByClassDto = z.infer<typeof GetGradesByClassSchema>;

export const GetGradesByStudentSchema = z.object({
  studentId: z.string().min(1),
  /** When true, only classes whose results have been published are returned. */
  publishedOnly: z.boolean().optional(),
});
export type GetGradesByStudentDto = z.infer<typeof GetGradesByStudentSchema>;

/** Full list filter set — all optional AND-filters. */
export const GetGradesSchema = z.object({
  studentId: z.string().min(1).optional(),
  courseId: z.string().min(1).optional(),
  classId: z.string().min(1).optional(),
  type: z.string().min(1).optional(),
  category: z.enum(GRADE_CATEGORIES).optional(),
  semester: z.enum(GRADE_SEMESTERS).optional(),
  academicYearId: z.string().min(1).optional(),
});
export type GetGradesDto = z.infer<typeof GetGradesSchema>;

/** Compute a student's averages (per course, semester, year). */
export const CalculateAveragesSchema = z.object({
  studentId: z.string().min(1),
  academicYearId: z.string().min(1).optional(),
  semester: z.enum(GRADE_SEMESTERS).optional(),
});
export type CalculateAveragesDto = z.infer<typeof CalculateAveragesSchema>;

/** Compute per-student averages + the class average for one class. */
export const CalculateClassAverageSchema = z.object({
  classId: z.string().min(1),
  academicYearId: z.string().min(1).optional(),
});
export type CalculateClassAverageDto = z.infer<typeof CalculateClassAverageSchema>;

/** Publish / unpublish a class's results (student-facing visibility). */
export const PublishResultsSchema = z.object({
  classId: z.string().min(1),
  published: z.boolean(),
});
export type PublishResultsDto = z.infer<typeof PublishResultsSchema>;

export const GetPublicationSchema = z.object({
  classId: z.string().min(1).optional(),
});
export type GetPublicationDto = z.infer<typeof GetPublicationSchema>;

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
  course_id: string | null;
  semester: string | null;
  cc_details: Record<string, number | string> | null;
  exam_absent: boolean;
  exam_absence_reason: string | null;
  ds_absent: boolean;
  ds_absence_reason: string | null;
  validated: boolean;
  created_at: string;
  updated_at: string;
}

/** One course/class row in a student's computed averages. */
export interface AverageEntry {
  classId: string;
  className: string | null;
  courseId: string | null;
  courseName: string | null;
  semester: string | null;
  ccAverage: number | null;
  tpAverage: number | null;
  examAverage: number | null;
  rattrapageAverage: number | null;
  finalAverage: number | null;
  formula: string;
  grades: number; // raw grade rows used
}

export interface StudentAveragesResponse {
  studentId: string;
  studentName: string | null;
  academicYearId: string | null;
  perClass: AverageEntry[];
  semesterAverage: number | null; // mean of final averages when a semester filter was given
  overallAverage: number | null; // mean of final averages across all classes
}

export interface ClassAverageRow {
  studentId: string;
  studentName: string | null;
  finalAverage: number | null;
}

export interface ClassAverageResponse {
  classId: string;
  className: string | null;
  courseName: string | null;
  formula: string;
  students: ClassAverageRow[];
  classAverage: number | null; // mean of non-null student final averages
}

/** Publication state of a class's results. */
export interface PublicationResponse {
  classId: string;
  published: boolean;
  publishedAt: string | null;
  updatedAt: string;
}
