import { z } from 'zod';
import { blankToUndefined } from './zod-optional-id';

/**
 * Grade categories (iteam parity): continuous control, practical work, supervised test (DS —
 * devoir surveillé, feedback #511), final exam, makeup, project — and 'final', the subject's
 * average as a jury PV prints it, for results carried over from a PV that gives no CC/DS/exam
 * breakdown (the iTeam PV import): it IS the subject's main-session average, nothing is recomputed
 * from it; a retake mark beside it is the subject's average after the retake, and wins when higher.
 */
export const GRADE_CATEGORIES = ['cc', 'tp', 'ds', 'exam', 'rattrapage', 'project', 'final'] as const;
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
 * Weighted grade formula, e.g. 'CC_40_EX_60' (continuous control 40%, exam 60%),
 * 'CC_30_TP_30_EX_40' (CC 30%, TP 30%, exam 40%) or 'CC_20_DS_20_EX_60' (CC 20%, DS 20%,
 * exam 60% — feedback #511). Weights are the numbers after each component and must sum to 100.
 * The pedagogical service sets it per filière.
 */
export const GRADE_FORMULA_RE = /^CC_(\d{1,2})(?:_TP_(\d{1,2}))?(?:_DS_(\d{1,2}))?_EX_(\d{1,2})$/;

export interface GradeFormulaWeights {
  cc: number;
  tp: number;
  ds: number;
  exam: number;
}

/** 'CC_20_DS_20_EX_60' from weights; a zero TP/DS weight is left out so existing formulas keep their text. */
export function formatGradeFormula(w: { cc: number; tp?: number; ds?: number; exam: number }): string {
  return `CC_${w.cc}${w.tp ? `_TP_${w.tp}` : ''}${w.ds ? `_DS_${w.ds}` : ''}_EX_${w.exam}`;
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
  if (!m) return { cc: 40, tp: 0, ds: 0, exam: 60 };
  const cc = Number(m[1]);
  const tp = m[2] !== undefined ? Number(m[2]) : 0;
  const ds = m[3] !== undefined ? Number(m[3]) : 0;
  const exam = Number(m[4]);
  if (cc + tp + ds + exam !== 100) return { cc: 40, tp: 0, ds: 0, exam: 60 };
  return { cc, tp, ds, exam };
}

export interface GradeMark {
  value: number;
  coefficient: number;
  category: string;
}

/** What one student's marks of one class (or of one subject) come to. */
export interface GradeAverages {
  /** Average of the CC marks (a teacher enters several: only their average counts — feedback #511). */
  cc: number | null;
  tp: number | null;
  ds: number | null;
  exam: number | null;
  rattrapage: number | null;
  /** The formula over CC / TP / DS / exam, before any retake ("Moyenne principale"). */
  principale: number | null;
  /** The formula once the retake has replaced the exam mark when it is better ("Moyenne finale"). */
  final: number | null;
}

const markAverage = (marks: GradeMark[]): number | null => {
  const totalCoef = marks.reduce((s, g) => s + g.coefficient, 0);
  return totalCoef === 0 ? null : marks.reduce((s, g) => s + g.value * g.coefficient, 0) / totalCoef;
};

/**
 * THE computation of a student's averages — shared by the grades plugin (averages, subject sheet)
 * and the deliberation plugin (PV), so the two can never disagree. Every component the formula
 * weighs counts: a missing mark counts as 0 (feedback #550 — a lone CC of 10 under CC 30 % /
 * Examen 70 % is 3, not 10; the weights of the present marks used to be renormalised). An average
 * is null only when the student has no mark at all in the weighted components. A retake replaces
 * the exam component when it is better, or when there is no exam.
 */
export function computeGradeAverages(marks: GradeMark[], weights: GradeFormulaWeights): GradeAverages {
  const cc = markAverage(marks.filter((g) => g.category === 'cc' || g.category === 'project'));
  const tp = markAverage(marks.filter((g) => g.category === 'tp'));
  const ds = markAverage(marks.filter((g) => g.category === 'ds'));
  const exam = markAverage(marks.filter((g) => g.category === 'exam'));
  const rattrapage = markAverage(marks.filter((g) => g.category === 'rattrapage'));
  // A PV mark is the jury's main-session average for the subject, taken as-is. A retake PV gives
  // the subject's average after the retake, recorded as the retake mark: the better one stands.
  const pv = markAverage(marks.filter((g) => g.category === 'final'));
  if (pv !== null) return { cc, tp, ds, exam, rattrapage, principale: pv, final: rattrapage !== null ? Math.max(pv, rattrapage) : pv };

  const blend = (examComponent: number | null): number | null => {
    const parts = [
      { value: cc, weight: weights.cc },
      { value: tp, weight: weights.tp },
      { value: ds, weight: weights.ds },
      { value: examComponent, weight: weights.exam },
    ].filter((p) => p.weight > 0);
    if (!parts.some((p) => p.value !== null)) return null;
    const weightSum = parts.reduce((s, p) => s + p.weight, 0);
    return parts.reduce((s, p) => s + (p.value ?? 0) * p.weight, 0) / weightSum;
  };
  const principale = blend(exam);
  const final = blend(rattrapage !== null ? Math.max(exam ?? 0, rattrapage) : exam);
  return { cc, tp, ds, exam, rattrapage, principale, final };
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

export const GetSubjectSheetSchema = z.object({
  classId: z.string().min(1),
  courseId: z.string().min(1).optional(),
  academicYearId: z.string().min(1).optional(),
});

/** One row of the complete grade sheet (feedback #511): the six columns, per student. */
export interface SubjectSheetRow {
  studentId: string;
  studentName: string | null;
  /** Average of the CC marks. */
  cc: number | null;
  ds: number | null;
  exam: number | null;
  /** Moyenne principale — the formula over CC/DS/exam, before the retake. */
  principale: number | null;
  rattrapage: number | null;
  /** Moyenne finale — after the retake replaced the exam when better. */
  final: number | null;
}

/** One student's marks, subject by subject (feedback #700: the printed « Relevé de notes » grid). */
export const GetStudentSubjectMarksSchema = z.object({
  studentId: z.string().min(1),
  /** Only the marks of these classes; omitted = every class. */
  classIds: z.array(z.string().min(1)).optional(),
});

/**
 * What one student's marks of ONE subject come to — the same six figures as their row of the
 * subject sheet (same formula, same weights), plus where the subject sits in the programme.
 */
export interface StudentSubjectMarks {
  classId: string;
  courseId: string | null;
  courseName: string | null;
  /** The subject's weight: its module's coefficient, else the course's own (null = not set). */
  coefficient: number | null;
  /** Semester within the study year (the module's, else the course's or the marks' own label). */
  semester: string | null;
  /** The teaching unit (UE) the subject's module belongs to (null = none). */
  unit: string | null;
  /** The module's code — the programme's own order (U1.1.1, U1.1.2, …). */
  moduleCode: string | null;
  cc: number | null;
  ds: number | null;
  exam: number | null;
  principale: number | null;
  rattrapage: number | null;
  final: number | null;
}

/** The complete grade sheet of one class, for one subject (or every subject when none is given). */
export interface SubjectSheetResponse {
  classId: string;
  className: string | null;
  courseId: string | null;
  courseName: string | null;
  formula: string;
  weights: { cc: number; tp: number; ds: number; exam: number };
  /**
   * The subject's régime: 'CC' (Contrôle Continu — CC and DS marks only, no exam, no retake;
   * feedback #549), 'MX' (Mixte), 'P' (Projet — one mark at 100 %), or null when the subject has
   * no module / régime.
   */
  regime: 'MX' | 'CC' | 'P' | null;
  students: SubjectSheetRow[];
  /** Mean of the non-null Moyenne finale of the students. */
  classAverage: number | null;
}

/** Publication state of a class's results. */
export interface PublicationResponse {
  classId: string;
  published: boolean;
  publishedAt: string | null;
  updatedAt: string;
}
