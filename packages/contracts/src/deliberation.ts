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

export const ComputeDeliberationSchema = z.object({ classId: z.string().min(1) });
export type ComputeDeliberationDto = z.infer<typeof ComputeDeliberationSchema>;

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
}

export interface DeliberationResponse {
  id: string;
  classId: string;
  data: DeliberationData;
  pvValidated: boolean;
  createdAt: string;
}

export interface ModuleDebt {
  studentId: string;
  studentName: string | null;
  moduleId: string;
  moduleName: string | null;
  average: number;
}

/** Parse 'CC_40_EX_60' → weights; falls back to 40/60 on anything malformed. */
export function parseGradeFormula(formula: string | null | undefined): { cc: number; exam: number } {
  const m = /^CC_(\d{1,2})_EX_(\d{1,2})$/.exec(formula ?? '');
  if (!m) return { cc: 40, exam: 60 };
  const cc = Number(m[1]);
  const exam = Number(m[2]);
  if (cc + exam !== 100) return { cc: 40, exam: 60 };
  return { cc, exam };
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
