import { levelNumber, type CreateStageTypeDto, type StageStanding, type StageTypePreset } from '@eduscola/contracts';

/**
 * The study path: which internship type opens to a student in which year of which cycle.
 *
 * The rules are the school's CONFIGURATION (cycle / studyYear on each type); this file only
 * decides how a type is matched against a student's records. The Tunisian set below is a
 * PRESET an administrator applies on purpose and then edits like any type — never a rule the
 * platform imposes.
 */

/** "Ingénieur", "ingenieur", " INGÉNIEUR " → "ingenieur". */
export function normalizeCycle(s: string | null | undefined): string {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
}

/** The year number of a class/cohort level; a student's own `year` column only when it is a level (not "2024-2025"). */
export function studyYearOf(classLevel: string | null | undefined, studentYear: string | null | undefined): { level: string | null; year: number | null } {
  const cls = String(classLevel ?? '').trim();
  if (cls && levelNumber(cls) != null) return { level: cls, year: levelNumber(cls) };
  const own = String(studentYear ?? '').trim();
  if (own && levelNumber(own) != null) return { level: own, year: levelNumber(own) };
  return { level: cls || null, year: null };
}

export interface PathType {
  cycle: string | null;
  studyYear: number | null;
}

/** The type belongs to the student's cycle (or either side does not say). */
export function typeFitsCycle(type: PathType, s: Pick<StageStanding, 'cycle'>): boolean {
  return !type.cycle || !s.cycle || normalizeCycle(type.cycle) === normalizeCycle(s.cycle);
}

/**
 * Why a student may not request this type now, or null. Only a type ON the path (with a year)
 * can be locked by its year, and only when the student's year is known: missing records never
 * block.
 */
export function pathLock(type: PathType, s: Pick<StageStanding, 'cycle' | 'studyYear'>): { opensInYear: number } | { otherCycle: string } | null {
  if (!typeFitsCycle(type, s)) return { otherCycle: type.cycle! };
  if (type.studyYear == null || s.studyYear == null) return null;
  return type.studyYear === s.studyYear ? null : { opensInYear: type.studyYear };
}

// --- presets ------------------------------------------------------------------------

type PresetType = Required<Pick<CreateStageTypeDto, 'code' | 'label' | 'period' | 'requiresAcademic' | 'hasDefence' | 'sortOrder'>> & {
  cycle: string;
  studyYear: number;
  minMonths: number | null;
  maxMonths: number | null;
};

const summer = (code: string, label: string, cycle: string, studyYear: number, sortOrder: number, maxMonths: number | null): PresetType => ({
  code, label, cycle, studyYear, period: 'summer', minMonths: 1, maxMonths, requiresAcademic: false, hasDefence: false, sortOrder,
});

const pfe = (code: string, label: string, cycle: string, minMonths: number, maxMonths: number, sortOrder: number): PresetType => ({
  code, label, cycle, studyYear: 3, period: 's2', minMonths, maxMonths, requiresAcademic: true, hasDefence: true, sortOrder,
});

/**
 * Tunisian university path (Licence and Ingénieur cycles), as given by the school owner on
 * 2026-11-30. Codes are prefixed by cycle so the set sits beside a school's own types.
 * "1 mois" is a one-month stage (min = max = 1); "1 mois min" has no maximum.
 */
const TN_UNIVERSITY: PresetType[] = [
  summer('lic-initiation', 'Stage d’initiation', 'Licence', 1, 11, 1),
  summer('lic-perfectionnement', 'Stage de perfectionnement', 'Licence', 2, 12, 1),
  pfe('lic-pfe', 'Stage PFE', 'Licence', 4, 4, 13),
  summer('ing-initiation', 'Stage d’initiation / ouvrier', 'Ingénieur', 1, 21, 1),
  summer('ing-technicien', 'Stage ingénieur / technicien', 'Ingénieur', 2, 22, null),
  pfe('ing-pfe', 'Stage PFE', 'Ingénieur', 4, 6, 23),
];

export const PATH_PRESETS: Record<StageTypePreset, PresetType[]> = { 'tn-university': TN_UNIVERSITY };
