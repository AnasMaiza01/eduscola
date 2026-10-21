import { z } from 'zod';

/**
 * Deliberation contracts — jury deliberation over a class (iteam/Audexy
 * parity): per-student averages by grade CATEGORY combined with the program's
 * grade formula ('CC_40_EX_60'), rattrapage replacing the exam component when
 * better, pass/fail decisions and French mentions, stored as a JSONB snapshot
 * with a PV validation flag. Module debts = students whose per-module average
 * is below 10. Isolation is by SCHEMA: rows live in
 * t_<tenant>.deliberation__deliberation.
 */

/**
 * `studyYear` + `semester` pick the semester of the class's programme the PV breaks down by UE /
 * module; both omitted = the latest semester that has marks. They only shape the DISPLAY: the
 * decision keeps coming from `finalAverage`.
 */
/** `studyYear` = which year of the class's programme the PV covers (both of its semesters). */
export const ComputeDeliberationSchema = z.object({
  classId: z.string().min(1),
  studyYear: z.number().int().min(1).optional(),
});
export type ComputeDeliberationDto = z.infer<typeof ComputeDeliberationSchema>;

/**
 * PV workflow status. Sequential — each transition must move to the very next
 * stage, EXCEPT resetting back to 'draft' (a correction), which is allowed
 * from any stage. 'validated' still flips the legacy `pvValidated` flag for
 * back-compat with the pre-workflow single-boolean UI.
 */
export const PV_STATUSES = ['draft', 'submitted', 'reviewed', 'validated', 'published'] as const;
export type PvStatus = (typeof PV_STATUSES)[number];
export const UpdatePvStatusSchema = z.object({ status: z.enum(PV_STATUSES) });
export type UpdatePvStatusDto = z.infer<typeof UpdatePvStatusSchema>;

export type DeliberationDecision = 'admis' | 'rattrapage' | 'ajourne';
export type DeliberationMention = 'Très Bien' | 'Bien' | 'Assez Bien' | 'Passable' | null;

export interface DeliberationStudentResult {
  studentId: string;
  studentName: string | null;
  gradeFormula: string;
  ccAverage: number | null;
  examAverage: number | null;
  rattrapageAverage: number | null;
  finalAverage: number | null;
  decision: DeliberationDecision | null; // null when the student has no grades at all
  mention: DeliberationMention;
  /** Final average of each module of the study year, by module id (null = no mark). Absent on older snapshots. */
  moduleAverages?: Record<string, number | null>;
  /** Per semester of the study year: each UE's average (by UE name) and the semester's, weighted by coefficient. */
  semesters?: DeliberationStudentSemester[];
  /** The year's average over every graded module, weighted by coefficient — the PV's "Moyenne"; when set it is also `finalAverage`. */
  yearAverage?: number | null;
  /** Older (single-semester) snapshots only. */
  unitAverages?: Record<string, number | null>;
  semesterAverage?: number | null;
}

export interface DeliberationStudentSemester {
  semester: number;
  unitAverages: Record<string, number | null>;
  average: number | null;
}

/** A module column of the PV — the curriculum's own coefficient / ECTS, as on the programme page. */
export interface DeliberationModuleColumn {
  moduleId: string;
  code: string;
  name: string;
  /** null = not set on the module (it then weighs 1 in the UE average). */
  coefficient: number | null;
  credits: number;
  regime: string | null;
}

/** A UE of the chosen semester and its modules. */
export interface DeliberationUnitColumn {
  name: string;
  /** Sum of its modules' coefficients. */
  coefficient: number;
  /** Sum of its modules' ECTS. */
  credits: number;
  modules: DeliberationModuleColumn[];
}

/** One semester of the year the PV covers. */
export interface DeliberationSemester {
  semester: number;
  /** Sum of the semester's ECTS (30 on the iTeam programme). */
  credits: number;
  units: DeliberationUnitColumn[];
}

/** The study year the PV is broken down by (every semester of it), plus every year the programme offers. */
export interface DeliberationYear {
  studyYear: number;
  credits: number;
  semesters: DeliberationSemester[];
  available: number[];
}

export interface DeliberationData {
  classId: string;
  className: string | null;
  results: DeliberationStudentResult[];
  summary: {
    total: number;
    admis: number;
    rattrapage: number;
    ajourne: number;
    ungraded: number;
    classAverage: number | null;
  };
  /** Absent when the class has no programme or the programme has no modules, and on older snapshots. */
  year?: DeliberationYear;
  /** Older (single-semester) snapshots only. */
  semester?: { studyYear: number; semester: number };
}

export interface DeliberationResponse {
  id: string;
  classId: string;
  data: DeliberationData;
  pvValidated: boolean;
  status: PvStatus;
  createdAt: string;
}

export interface ModuleDebt {
  studentId: string;
  studentName: string | null;
  moduleId: string;
  moduleName: string | null;
  average: number;
}

/** Decision from a final /20 average: >=10 admis, >=8 rattrapage, else ajourné. */
export function deliberationDecision(avg: number): DeliberationDecision {
  if (avg >= 10) return 'admis';
  if (avg >= 8) return 'rattrapage';
  return 'ajourne';
}

/** French mention for a passing average. */
export function deliberationMention(avg: number): DeliberationMention {
  if (avg >= 16) return 'Très Bien';
  if (avg >= 14) return 'Bien';
  if (avg >= 12) return 'Assez Bien';
  if (avg >= 10) return 'Passable';
  return null;
}
