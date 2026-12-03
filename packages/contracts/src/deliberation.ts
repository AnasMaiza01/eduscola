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
 * module; `studyYear` alone or a session alone covers the full study year. With neither, the PV
 * defaults to the latest semester that has marks.
 */
/**
 * The jury session. Only the engineering cycle (programme level 'Ingénieur') follows it — principale
 * = the first-session marks, rattrapage = CC and DS kept with the better of the two exams (SP / SR);
 * every other programme keeps its one rule and ignores it. Omitted = principale.
 */
export const DELIBERATION_SESSIONS = ['principale', 'rattrapage'] as const;
export type DeliberationSession = (typeof DELIBERATION_SESSIONS)[number];

/**
 * `studyYear` + `semester` = the semester of the class's programme the PV covers (what the page's
 * Semester selector sends). `studyYear` alone or a session alone = the whole year, both semesters
 * side by side; neither = the latest semester that has marks.
 */
export const ComputeDeliberationSchema = z.object({
  classId: z.string().min(1),
  studyYear: z.number().int().min(1).optional(),
  semester: z.number().int().min(1).optional(),
  session: z.enum(DELIBERATION_SESSIONS).optional(),
});
export type ComputeDeliberationDto = z.infer<typeof ComputeDeliberationSchema>;
/**
 * `compute` for ONE student of the class (a relevé's jury decision): only that student's line comes
 * back, read from the student's own marks instead of every subject sheet of the class. The decision
 * and averages are the PV's; rank, class average and summary then cover that student alone.
 */
export const ComputeStudentDeliberationSchema = ComputeDeliberationSchema.extend({ studentId: z.string().min(1).optional() });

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

/**
 * Decisions now computed: `admis` and `ajourne` (2026-12-02). `rattrapage` (the old 8–10 band),
 * `admis_credit` and `redoublant` (the old engineering resit outcomes) only appear in older PV snapshots.
 */
export type DeliberationDecision = 'admis' | 'rattrapage' | 'ajourne' | 'admis_credit' | 'redoublant';
export type DeliberationMention = 'Très Bien' | 'Bien' | 'Assez Bien' | 'Passable' | null;

export interface DeliberationStudentResult {
  studentId: string;
  studentName: string | null;
  /** Competition rank by final average; tied students share a rank. Absent on older snapshots. */
  rank?: number | null;
  /** The student's name parts, so a reader can order / write the name the school's way. Absent on older snapshots. */
  firstName?: string | null;
  lastName?: string | null;
  gradeFormula: string;
  ccAverage: number | null;
  examAverage: number | null;
  rattrapageAverage: number | null;
  finalAverage: number | null;
  decision: DeliberationDecision | null; // null when the student has no grades at all
  mention: DeliberationMention;
  /**
   * The student sat the resit and the decision that includes it is still « ajourne »: they failed BOTH
   * sessions, so their progression status is « redoublant » (read it through `deliberationStatus`).
   * Never set where the decision is the main session's alone (engineering PV, session principale), where
   * a failure only sends the student to the resit. Absent on older snapshots.
   */
  failedResit?: boolean;
  /** Final average of each module of the study year, by module id (null = no mark). Absent on older snapshots. */
  moduleAverages?: Record<string, number | null>;
  /** Per semester of the study year: each UE's average (by UE name) and the semester's, weighted by coefficient. */
  semesters?: DeliberationStudentSemester[];
  /** The year's average over every graded module, weighted by coefficient — the PV's "Moyenne"; when set it is also `finalAverage`. */
  yearAverage?: number | null;
  /** Engineering rules only: the UEs whose average is below the 8/20 floor. */
  ueBelowFloor?: string[];
  /** Engineering rules only: ECTS of the graded modules below 10. */
  creditsOwed?: number;
  /** ECTS of graded modules at or above 10. */
  creditsCapitalized?: number;
  /** ECTS of groups (UEs) whose weighted average is at or above 10. */
  creditsValidated?: number;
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

/** What the PV is broken down by (one semester, or every semester of a study year), plus everything the programme offers. */
export interface DeliberationYear {
  studyYear: number;
  credits: number;
  semesters: DeliberationSemester[];
  available: number[];
  /** Every semester of the programme that has modules — the Semester selector's options. Absent on older snapshots. */
  options?: Array<{ studyYear: number; semester: number }>;
  /** Set when the PV covers ONE semester of `studyYear`; absent = the whole year. */
  semester?: number;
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
    /** Older engineering snapshots only (no longer decided since 2026-12-02). */
    admisCredit?: number;
    redoublant?: number;
    ungraded: number;
    classAverage: number | null;
  };
  /** 'ingenieur' when the class's programme is an engineering cycle and its jury rules were applied. */
  rules?: 'ingenieur';
  /** The session the engineering rules were computed for. */
  session?: DeliberationSession;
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

/**
 * A debt is owed per UE — the school's "module" (feedback #726) — or per module when the module sits
 * in no UE. For a UE line `moduleId` is a key naming the UE (programme, year, semester, name),
 * `moduleName` and `unit` its name, `average` its coefficient-weighted average.
 */
export interface ModuleDebt {
  studentId: string;
  studentName: string | null;
  moduleId: string;
  moduleName: string | null;
  /** The UE owed; null when the line is a module that sits in no UE. */
  unit: string | null;
  average: number;
}

/**
 * Decision from a final /20 average (Licence, Master and every programme that is not an engineering
 * cycle — user decision 2026-12-02): ≥ 10 admis, otherwise ajourné, and an ajourné sits the resit.
 * There is no 8–10 « rattrapage » band any more; that decision only survives in older PV snapshots.
 */
export function deliberationDecision(avg: number): DeliberationDecision {
  return avg >= 10 ? 'admis' : 'ajourne';
}

/**
 * The progression status a student's line READS (rules of 2026-12-03): admitted in the main session or
 * the resit → « admis »; failed BOTH sessions → « redoublant », not « ajourné »; failed the main session
 * with the resit still to sit → « ajourne » (the examination result). `decision` itself is never changed —
 * it drives the resit list and the counts; `failedResit` says the resit was sat and failed.
 */
export function deliberationStatus(decision: DeliberationDecision | null | undefined, failedResit: boolean | null | undefined): DeliberationDecision | null {
  if (!decision) return null;
  return decision === 'ajourne' && failedResit === true ? 'redoublant' : decision;
}

/** Engineering cycle: no UE (group of modules) may average below this. */
export const ENGINEERING_UE_FLOOR = 8;

/**
 * Engineering-cycle decision of the MAIN session (user decision 2026-12-02, replacing feedback #559's resit
 * outcomes): admis when the year average is ≥ 10/20 AND no UE averages below 8/20, otherwise ajourné (and
 * the student sits the resit — the school's PV reads « Ajourné(e) G.Mod non validé »). A UE with no mark
 * does not trip the floor. The RESIT session decides with `engineeringResitDecision`.
 */
export function engineeringDecision(average: number, ueAverages: Array<number | null>): DeliberationDecision {
  const belowFloor = ueAverages.some((v) => v !== null && v < ENGINEERING_UE_FLOOR);
  return average >= 10 && !belowFloor ? 'admis' : 'ajourne';
}

/**
 * Engineering-cycle decision of the RESIT session (feedback #728; the school's five « PV ING TC 1-x RATT »
 * give it): once the student has sat the resit the year average alone decides — ≥ 10 → admis (« Admis(e)
 * … avec N crédits » when a UE is still under 8: the credits are owed, the year is not repeated), below 10 →
 * ajourné (read « Redoublant » by `deliberationStatus`). The UE floor only holds back the MAIN session. A
 * student who has not sat the resit yet stays ajourné: the floor is what sent them to it.
 */
export function engineeringResitDecision(average: number, satResit: boolean): DeliberationDecision {
  return average >= 10 && satResit ? 'admis' : 'ajourne';
}

/** French mention for a passing average. */
export function deliberationMention(avg: number): DeliberationMention {
  if (avg >= 16) return 'Très Bien';
  if (avg >= 14) return 'Bien';
  if (avg >= 12) return 'Assez Bien';
  if (avg >= 10) return 'Passable';
  return null;
}
