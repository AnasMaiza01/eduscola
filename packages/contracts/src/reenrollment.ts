import { z } from 'zod';

/**
 * Re-enrolment (Scolarité › Réinscriptions): moving students from one academic
 * year into the next, at the right filière and niveau.
 *
 * A student's level is not a column of the student: it is the level text of
 * the class (or cohort) they sat in, e.g. "ING TC 1ère année G1" → `1A`, and
 * schools write the same year several ways (`1`, `1A`, `L1`).
 *
 * Where a student goes next is CONFIGURED, never read from that text
 * (2026-12-24, replaces the "+1" rule of feedback #677). The school keeps
 * academic LEVELS (`students__level`: one programme, a next level or "end of
 * curriculum") and says which class labels name each level
 * (`students__level_alias`, unique per programme). A label nobody attached to
 * a level has no rule, and two labels are the same level only once the school
 * says so. Levels are not tied to an academic year, so the rules serve every
 * year. Anything that cannot be resolved is reported, never guessed, and every
 * move is previewed before it runs.
 */

/** next = the configured next level · same = repeat the year (the operator's decision). */
export const REENROLL_LEVEL_MODES = ['next', 'same'] as const;
export type ReEnrollLevelMode = (typeof REENROLL_LEVEL_MODES)[number];

const idString = z.string().trim().min(1).max(40);

export const ReEnrollSchema = z.object({
  studentIds: z.array(idString).min(1).max(2000),
  targetAcademicYearId: idString,
  /**
   * Target filière. Omitted = the configured one. Given = that filière at the configured level,
   * accepted only when it has that level (common core → one of several specialisations).
   */
  programId: idString.optional(),
  levelMode: z.enum(REENROLL_LEVEL_MODES).default('next'),
  /** One class for every selected student; omitted = matched per student. */
  classId: idString.optional(),
});
export type ReEnrollDto = z.infer<typeof ReEnrollSchema>;

/**
 * ready = will be re-enrolled · final_year = the level is configured as the end
 * of the curriculum · unknown_level = no programme or level to start from ·
 * missing_rule = the level has no configured next level · invalid_rule = the
 * configured next level or its programme no longer exists · program_conflict =
 * the target filière (the chosen one, or the student's own when none is chosen)
 * does not have the configured level (or has it twice) · already_enrolled = has a row in the target year · not_found = no
 * such student. Only `ready` is ever enrolled.
 */
export type ReEnrollPlanStatus =
  | 'ready' | 'final_year' | 'unknown_level' | 'missing_rule' | 'invalid_rule' | 'program_conflict' | 'already_enrolled' | 'not_found';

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

/** How a level label is compared: spacing and letter case do not make two labels. Nothing else is read from it. */
export function levelKey(label: string | null | undefined): string {
  return String(label ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

const SUFFIXED_NUMBER = /\d{1,2}(\s*(ère|ere|er|ème|eme|éme)(?![a-zà-ÿ]))?/i;
/** Last year filled in: above it a number is a school grade, not a year of a degree. */
const MAX_CURRICULUM_YEAR = 5;

/**
 * The last year a programme goes to: its set duration (feedback #759), or its classes' highest year
 * when that is later. 0 when its classes name no year, or name school grades.
 */
export function curriculumYears(own: readonly string[], durationYears = 0): number {
  const top = Math.max(0, ...own.map((l) => levelNumber(l) ?? 0));
  if (!top || top > MAX_CURRICULUM_YEAR) return 0;
  return durationYears <= MAX_CURRICULUM_YEAR ? Math.max(top, durationYears) : top;
}

/**
 * A programme lists all its years, taught or not (feedbacks #758, #759): labels for the years up to
 * `curriculumYears` that neither a class nor `covered` names, each written as the school writes
 * that year, preferably like the programme's highest one.
 */
export function missingYearLabels(own: readonly string[], covered: readonly string[], school: readonly string[], durationYears = 0): string[] {
  const last = curriculumYears(own, durationYears);
  if (!last) return [];
  const top = Math.max(...own.map((l) => levelNumber(l) ?? 0));
  const template = own.find((l) => levelNumber(l) === top)!.trim();
  const shape = (label: string) => levelKey(label).replace(SUFFIXED_NUMBER, '#');
  const have = new Set([...own, ...covered].map(levelNumber));
  const out: string[] = [];
  for (let year = 1; year <= last; year += 1) {
    if (have.has(year)) continue;
    const written = school.filter((l) => levelNumber(l) === year);
    out.push(written.find((l) => shape(l) === shape(template)) ?? written[0]
      ?? template.replace(SUFFIXED_NUMBER, (_m, suffix) => `${year}${suffix ? (year === 1 ? 'ère' : 'ème') : ''}`));
  }
  return out;
}

// --- Level progression (configuration) ---------------------------------------

/** A level by its id, or a class label of a programme that has no level yet (saving creates it). */
const levelRef = z.union([
  z.object({ levelId: idString }).strict(),
  z.object({ programId: idString, label: z.string().trim().min(1).max(40) }).strict(),
]);
export type LevelRef = z.infer<typeof levelRef>;

/** `end` = end of curriculum · `target` = the next level · neither = the rule is removed. */
export const SaveLevelProgressionsSchema = z.object({
  rules: z
    .array(
      z
        .object({ source: levelRef, target: levelRef.nullable().optional(), end: z.boolean().optional() })
        .refine((r) => !(r.end && r.target), { message: 'a level is either the end of the curriculum or has a next level, not both' }),
    )
    .min(1)
    .max(500),
});
export type SaveLevelProgressionsDto = z.infer<typeof SaveLevelProgressionsSchema>;

/** Declares that a class label of a programme names an existing level of that programme. */
export const LevelAliasSchema = z.object({ programId: idString, label: z.string().trim().min(1).max(40), levelId: idString });
export const LevelAliasRemoveSchema = z.object({ programId: idString, label: z.string().trim().min(1).max(40) });

/** configured = has a usable next level · end = end of curriculum · unconfigured = no rule · unavailable = the rule or the level points at something deleted. */
export type LevelProgressionStatus = 'configured' | 'end' | 'unconfigured' | 'unavailable';

export interface LevelProgressionRow {
  /** Null for a class label that has no level yet. */
  id: string | null;
  programId: string;
  programName: string | null;
  /** The programme's cycle (Licence, Master…), as the school wrote it. */
  cycle: string | null;
  /** The class labels that name this level, oldest first. */
  labels: string[];
  /**
   * False for a level no class of the programme carries: it exists only as the next level of
   * another (a common core's last year leads to a year only the specialisations have).
   */
  hasClasses: boolean;
  /** A year of the programme without classes: listed and configurable all the same. */
  implied: boolean;
  nextLevelId: string | null;
  end: boolean;
  status: LevelProgressionStatus;
}

export interface LevelProgressionList {
  levels: LevelProgressionRow[];
}

// --- Level progression (resolution) -------------------------------------------

export interface ProgressionLevel {
  id: string;
  programId: string;
  nextLevelId: string | null;
  end: boolean;
  /** Class labels attached to the level, oldest first. */
  labels: string[];
}

export interface ProgressionData {
  levels: ProgressionLevel[];
  /** Programmes that exist and are not deleted. */
  activePrograms: ReadonlySet<string>;
  /** Labels written on classes (and on class-less students), per programme. */
  classLabels: ReadonlyMap<string, readonly string[]>;
}

/** Where a level leads: a level (or, for an override, a label that has no level yet) of one programme. */
export interface ProgressionTarget {
  programId: string;
  levelId: string | null;
  labels: string[];
}

export type ProgressionOutcome =
  | { status: 'ready'; target: ProgressionTarget }
  | { status: 'final_year' | 'unknown_level' | 'missing_rule' | 'invalid_rule' | 'program_conflict' };

/** The level a class label of a programme names, if the school attached it to one. */
export function levelOfLabel(levels: readonly ProgressionLevel[], programId: string | null, label: string | null): ProgressionLevel | null {
  const key = levelKey(label);
  if (!programId || !key) return null;
  return levels.find((l) => l.programId === programId && l.labels.some((x) => levelKey(x) === key)) ?? null;
}

/**
 * The configured destination of a student at (programme, level label). The ONLY place a next
 * level is decided: the preview and the run both go through it.
 *
 * `programOverride` (the operator's target filière) keeps the configured LEVEL and changes the
 * programme: it is accepted only when that programme has exactly one level, or one unattached
 * class label, written like the configured level.
 *
 * A rule may name a level its own programme has no class at (feedback #755: the next level is "3rd
 * year", not a filière). The programme is then the operator's to choose: without an override the
 * answer is `program_conflict`, never an enrolment into a year that programme does not teach.
 */
export function resolveProgression(
  from: { programId: string | null; level: string | null; programOverride?: string | null },
  data: ProgressionData,
): ProgressionOutcome {
  if (!from.programId || !levelKey(from.level)) return { status: 'unknown_level' };
  const source = levelOfLabel(data.levels, from.programId, from.level);
  if (!source) return { status: 'missing_rule' };
  if (source.end) return { status: 'final_year' };
  if (!source.nextLevelId) return { status: 'missing_rule' };
  const dest = data.levels.find((l) => l.id === source.nextLevelId);
  if (!dest || dest.id === source.id || !dest.labels.length || !data.activePrograms.has(dest.programId)) return { status: 'invalid_rule' };

  const override = from.programOverride || null;
  if (!override || override === dest.programId) {
    const taught = data.classLabels.get(dest.programId);
    if (dest.programId === from.programId && taught && !taught.some((x) => dest.labels.some((l) => levelKey(l) === levelKey(x)))) {
      return { status: 'program_conflict' };
    }
    return { status: 'ready', target: { programId: dest.programId, levelId: dest.id, labels: [...dest.labels] } };
  }
  if (!data.activePrograms.has(override)) return { status: 'program_conflict' };
  const keys = new Set(dest.labels.map(levelKey));
  const levels = data.levels.filter((l) => l.programId === override && l.labels.some((x) => keys.has(levelKey(x))));
  const attached = new Set(data.levels.filter((l) => l.programId === override).flatMap((l) => l.labels.map(levelKey)));
  const loose = new Map<string, string>();
  for (const label of data.classLabels.get(override) ?? []) {
    const key = levelKey(label);
    if (keys.has(key) && !attached.has(key) && !loose.has(key)) loose.set(key, label);
  }
  if (levels.length + loose.size !== 1) return { status: 'program_conflict' };
  return levels.length
    ? { status: 'ready', target: { programId: override, levelId: levels[0].id, labels: [...levels[0].labels] } }
    : { status: 'ready', target: { programId: override, levelId: null, labels: [...loose.values()] } };
}

/** The first loop in "level → next level", as the ids along it, or null when there is none. */
export function findProgressionCycle(next: ReadonlyMap<string, string | null>): string[] | null {
  const done = new Set<string>();
  for (const start of next.keys()) {
    const path: string[] = [];
    let at: string | null = start;
    while (at && !done.has(at)) {
      const i = path.indexOf(at);
      if (i >= 0) return path.slice(i);
      path.push(at);
      at = next.get(at) ?? null;
    }
    for (const id of path) done.add(id);
  }
  return null;
}
