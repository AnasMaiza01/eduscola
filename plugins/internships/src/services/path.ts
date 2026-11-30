import { levelNumber, type CreateInternshipTypeDto, type InternshipPathPreset, type InternshipStanding } from '@eduscola/contracts';

/**
 * The study path: which internship type opens to a student in which year of which cycle.
 *
 * The rules are the school's CONFIGURATION (cycle / studyYear on each internship type); this
 * file only decides how a type is matched against a student's records. The Tunisian set below
 * is a PRESET an administrator applies on purpose and then edits like any type — never a rule
 * the platform imposes.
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
  programId: string | null;
}

/** The type belongs to the student's path: same cycle (or none set on either side) and programme (when the type names one). */
export function typeFitsStudent(type: PathType, s: Pick<InternshipStanding, 'cycle' | 'programId'>): boolean {
  if (type.programId && s.programId && String(type.programId) !== String(s.programId)) return false;
  if (type.cycle && s.cycle && normalizeCycle(type.cycle) !== normalizeCycle(s.cycle)) return false;
  return true;
}

/**
 * Why a student may not request this type now, or null. Only a type ON the path (with a year)
 * can be locked, and only when the student's year is known: missing records never block.
 */
export function pathLock(type: PathType, s: Pick<InternshipStanding, 'cycle' | 'programId' | 'studyYear'>): { opensInYear: number } | { otherCycle: string } | null {
  if (type.studyYear == null) return null;
  if (type.cycle && s.cycle && normalizeCycle(type.cycle) !== normalizeCycle(s.cycle)) return { otherCycle: type.cycle };
  if (s.studyYear == null) return null;
  return type.studyYear === s.studyYear ? null : { opensInYear: type.studyYear };
}

// --- presets ------------------------------------------------------------------------

type PresetType = Omit<CreateInternshipTypeDto, 'requiredDocuments' | 'completionDocuments'> & {
  requiredDocuments: string[];
  completionDocuments: string[];
};

const stage = (p: Partial<PresetType> & Pick<PresetType, 'code' | 'label' | 'cycle' | 'studyYear' | 'period' | 'sortOrder'>): PresetType => ({
  description: null,
  isDiploma: false,
  requiresConvention: true,
  requiresAcademicSupervisor: false,
  requiresCompanySupervisor: true,
  requiresLogbook: false,
  requiresReport: false,
  requiresDefense: false,
  minWeeks: null,
  minHours: null,
  requiredDocuments: [],
  completionDocuments: [],
  pfeWorkflow: false,
  nature: 'mandatory',
  minMonths: null,
  maxMonths: null,
  legalReference: null,
  isActive: true,
  ...p,
});

const pfe = (p: Pick<PresetType, 'code' | 'label' | 'cycle' | 'minMonths' | 'maxMonths' | 'sortOrder'>): PresetType => stage({
  ...p,
  studyYear: 3,
  period: 's2',
  isDiploma: true,
  requiresAcademicSupervisor: true,
  requiresLogbook: true,
  requiresReport: true,
  requiresDefense: true,
  pfeWorkflow: true,
  nature: 'pfe',
  // The same documents as the starter PFE type; any the school switched off are dropped on apply.
  requiredDocuments: ['demande', 'convention', 'cahier-charges'],
  completionDocuments: ['fiche-eval-scan'],
});

/**
 * Tunisian university path (Licence and Ingénieur cycles), as given by the school owner on
 * 2026-11-30. Codes are prefixed by cycle so the set sits beside a school's existing types.
 * Durations are whole months, day-exact (1 Jul → 31 Jul is one month): a school that wants
 * slack raises the maximum after applying.
 */
const TN_UNIVERSITY: PresetType[] = [
  stage({ code: 'lic-initiation', label: 'Stage d’initiation', cycle: 'Licence', studyYear: 1, period: 'summer', minMonths: 1, maxMonths: 1, sortOrder: 11 }),
  stage({ code: 'lic-perfectionnement', label: 'Stage de perfectionnement', cycle: 'Licence', studyYear: 2, period: 'summer', minMonths: 1, maxMonths: 1, sortOrder: 12 }),
  pfe({ code: 'lic-pfe', label: 'Stage PFE (Licence)', cycle: 'Licence', minMonths: 4, maxMonths: 4, sortOrder: 13 }),
  stage({ code: 'ing-initiation', label: 'Stage d’initiation / ouvrier', cycle: 'Ingénieur', studyYear: 1, period: 'summer', minMonths: 1, maxMonths: 1, sortOrder: 21 }),
  stage({ code: 'ing-technicien', label: 'Stage ingénieur / technicien', cycle: 'Ingénieur', studyYear: 2, period: 'summer', minMonths: 1, sortOrder: 22 }),
  pfe({ code: 'ing-pfe', label: 'Stage PFE (Ingénieur)', cycle: 'Ingénieur', minMonths: 4, maxMonths: 6, sortOrder: 23 }),
];

export const PATH_PRESETS: Record<InternshipPathPreset, PresetType[]> = { 'tn-university': TN_UNIVERSITY };
