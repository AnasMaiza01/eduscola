import { z } from 'zod';

/**
 * Re-enrolment (Scolarité › Réinscriptions, feedback #677): moving students
 * from one academic year into the next, at the right filière and niveau.
 *
 * A student's level is not a column of the student: it is the level of the
 * class (or cohort) they sat in, e.g. "ING TC 1ère année G1" → `1A`. Schools
 * write it their own way (`L1`, `1A`, `1`), so the next level is the same
 * text with its number raised by one (`L1`→`L2`, `1A`→`2A`, `1`→`2`), bounded
 * by the programme's length (`duration_years`). Anything the rule cannot
 * read is reported, never guessed, and every move is previewed before it runs.
 */

/** next = one level up · same = repeat the year · custom = the level typed by the operator. */
export const REENROLL_LEVEL_MODES = ['next', 'same', 'custom'] as const;
export type ReEnrollLevelMode = (typeof REENROLL_LEVEL_MODES)[number];

const idString = z.string().trim().min(1).max(40);

export const ReEnrollSchema = z
  .object({
    studentIds: z.array(idString).min(1).max(2000),
    targetAcademicYearId: idString,
    /** Target filière; omitted = each student keeps their own. */
    programId: idString.optional(),
    levelMode: z.enum(REENROLL_LEVEL_MODES).default('next'),
    /** Required when levelMode is `custom`. */
    level: z.string().trim().min(1).max(20).optional(),
    /** One class for every selected student; omitted = matched per student. */
    classId: idString.optional(),
  })
  .refine((b) => b.levelMode !== 'custom' || !!b.level, { message: 'level is required when levelMode is custom', path: ['level'] });
export type ReEnrollDto = z.infer<typeof ReEnrollSchema>;

/**
 * ready = will be re-enrolled · final_year = already in the programme's last
 * year · unknown_level = no level to step up from · already_enrolled = has a
 * row in the target year · not_found = no such student.
 */
export type ReEnrollPlanStatus = 'ready' | 'final_year' | 'unknown_level' | 'already_enrolled' | 'not_found';

export interface ReEnrollPlanItem {
  studentId: string;
  name: string | null;
  status: ReEnrollPlanStatus;
  from: {
    programId: string | null;
    programName: string | null;
    level: string | null;
    classId: string | null;
    className: string | null;
  };
  /** Null unless `status` is `ready`. */
  to: {
    programId: string | null;
    programName: string | null;
    level: string | null;
    /** Set only when exactly one class of the target year has this filière and level. */
    classId: string | null;
    className: string | null;
    /** How many target-year classes match (0 or 2+ = placed later, in Affectation aux classes). */
    matchingClasses: number;
    isRedoublant: boolean;
  } | null;
}

export interface ReEnrollPlan {
  targetAcademicYearId: string;
  items: ReEnrollPlanItem[];
}

const LEVEL_PATTERN = /^(\D*?)(\d{1,2})(\D*)$/;

/** The year number inside a level label (`L2` → 2, `3A` → 3, `1` → 1), or null when there is not exactly one. */
export function levelNumber(level: string | null | undefined): number | null {
  const m = LEVEL_PATTERN.exec(String(level ?? '').trim());
  if (!m) return null;
  const n = Number(m[2]);
  return n >= 1 ? n : null;
}

/** The same label one year up or down, in the school's own format (`L1`→`L2`, `1A`→`2A`). */
export function shiftLevel(level: string | null | undefined, by: number): string | null {
  const m = LEVEL_PATTERN.exec(String(level ?? '').trim());
  if (!m) return null;
  const n = Number(m[2]) + by;
  return n >= 1 ? `${m[1]}${n}${m[3]}` : null;
}
