import { z } from 'zod';
import { blankToUndefined } from './zod-optional-id';

/**
 * Module (Unité d'Enseignement) contracts — a group of courses inside a program
 * (e.g. "Semester 1 Core" groups Math 101 / CS 101 / Physics 101). It structures
 * the curriculum: Program → Modules → Courses → Classes.
 *
 * `programId` is a REQUIRED reference to a program. It is NOT a DB foreign key:
 * programs live in a separate plugin, so the id is stored as-is (a bigserial
 * rendered as a string) and its existence is validated over the bus at write
 * time (modules → programs.getById). `programName` and `courseCount` are resolved
 * at read time over the bus. `code` is unique per tenant.
 *
 * A module sits in a STUDY YEAR (`studyYear`: 1 = 1ère année) and in one of
 * that year's TWO semesters (`semester`: 1 | 2). Semesters used to be numbered
 * cumulatively across the programme (S1…S6) — feedback #381: "there is no
 * semester 5 or 6, always 2 semesters for every filière" — so the pair is
 * now the position, and the migration split the old number into it.
 */

export const CreateModuleSchema = blankToUndefined(
  z.object({
  programId: z.string().min(1),
  name: z.string().min(1),
  code: z.string().min(1),
  /** Année d'études, 1-based (1ère année = 1). Defaults to 1. */
  studyYear: z.number().int().positive().optional(),
  /** Semester WITHIN the study year: 1 or 2. */
  semester: z.number().int().min(1).max(2),
  credits: z.number().nonnegative().default(0),
  /** The teaching unit (UE) this module belongs to within its semester, e.g. "Sciences Fondamentales I". */
  unit: z.string().min(1).nullish(),
  description: z.string().min(1).optional(),
  coefficient: z.number().nonnegative().optional(),
  heuresCours: z.number().nonnegative().optional(),
  heuresTd: z.number().nonnegative().optional(),
  heuresTp: z.number().nonnegative().optional(),
  regime: z.string().min(1).optional(), // 'normal' | 'special' | …
  prerequisites: z.array(z.string().min(1)).optional(), // prerequisite module ids
  /**
   * scheduling__academic_year id. Three states: a string pins the module to
   * that year; OMITTED defaults to the active year; an explicit NULL makes it
   * PERMANENT — listed under every year until it is changed (feedback #394:
   * a study plan is standing, not re-entered each September).
   */
  academicYearId: z.string().min(1).nullable().optional(),
  /**
   * The full set of years the module is valid for (feedback #417). Wins over
   * `academicYearId` when both are sent; [] or null = permanent.
   */
  academicYearIds: z.array(z.string().min(1)).max(50).nullable().optional(),
}),
);
export type CreateModuleDto = z.infer<typeof CreateModuleSchema>;

/** Partial update — at least one field; nullable fields may be nulled to clear. */
export const UpdateModuleSchema = z
  .object({
    programId: z.string().min(1).optional(),
    name: z.string().min(1).optional(),
    code: z.string().min(1).optional(),
    studyYear: z.number().int().positive().optional(),
    semester: z.number().int().min(1).max(2).optional(),
    credits: z.number().nonnegative().optional(),
    /** The teaching unit (UE) this module belongs to within its semester; null clears it. */
    unit: z.string().min(1).nullable().optional(),
    description: z.string().min(1).nullable().optional(),
    coefficient: z.number().nonnegative().nullable().optional(),
    heuresCours: z.number().nonnegative().nullable().optional(),
    heuresTd: z.number().nonnegative().nullable().optional(),
    heuresTp: z.number().nonnegative().nullable().optional(),
    regime: z.string().min(1).nullable().optional(),
    prerequisites: z.array(z.string().min(1)).nullable().optional(),
    /** A string re-pins the module to that year; null makes it permanent (every year). */
    academicYearId: z.string().min(1).nullable().optional(),
    /**
     * The full set of years the module is valid for (feedback #417). Wins over
     * `academicYearId` when both are sent; [] or null = permanent.
     */
    academicYearIds: z.array(z.string().min(1)).max(50).nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'at least one field is required',
  });
export type UpdateModuleDto = z.infer<typeof UpdateModuleSchema>;

/** List filter — optional search over name/code + program/semester filter + pagination + academic year. */
export const GetModulesSchema = z.object({
  search: z.string().min(1).optional(),
  programId: z.string().min(1).optional(),
  studyYear: z.number().int().positive().optional(),
  semester: z.number().int().min(1).max(2).optional(),
  academicYearId: z.string().min(1).optional(),
  limit: z.number().int().positive().max(500).optional(),
  offset: z.number().int().nonnegative().optional(),
});
export type GetModulesDto = z.infer<typeof GetModulesSchema>;

/** All modules belonging to one program. */
export const GetModulesByProgramSchema = z.object({
  programId: z.string().min(1),
});
export type GetModulesByProgramDto = z.infer<typeof GetModulesByProgramSchema>;

/** A module as returned by the plugin, with program name + course count resolved over the bus. */
export interface ModuleResponse {
  id: string;
  programId: string;
  programName: string | null;
  name: string;
  code: string;
  /** Année d'études, 1-based. */
  studyYear: number;
  /** Semester within the study year: 1 | 2. */
  semester: number;
  credits: number;
  /** The teaching unit (UE) this module belongs to within its semester (null = unassigned). */
  unit: string | null;
  description: string | null;
  /** Weight of this module in the program's curriculum (null when unset). */
  coefficient: number | null;
  /** Lecture / tutorial / practical-work hours (null when unset). */
  heuresCours: number | null;
  heuresTd: number | null;
  heuresTp: number | null;
  /** 'normal' | 'special' | custom (null when unset). */
  regime: string | null;
  /** Ids of prerequisite modules (empty when none). */
  prerequisites: string[];
  courseCount: number;
  /** The scheduling__academic_year this module belongs to (null when un-scoped). */
  academicYearId: string | null;
  /** Every year the module is valid for (empty = permanent, listed under every year). */
  academicYearIds: string[];
  createdAt: string;
  updatedAt: string;
}

/** Curriculum read model for one program (the Academics study plan). */
export const GetCurriculumSchema = z.object({
  programId: z.string().min(1),
});
export type GetCurriculumDto = z.infer<typeof GetCurriculumSchema>;

/** One module inside the curriculum grouping. */
export interface CurriculumModule {
  id: string;
  code: string;
  name: string;
  /** Total teaching hours (CM + TD + TP); 0 when unset. */
  hours: number;
  credits: number;
  coefficient: number | null;
  regime: string | null;
  studyYear: number;
  semester: number;
  /** The teaching unit (UE) label; null when unassigned. */
  unit: string | null;
  academicYearId: string | null;
  academicYearIds: string[];
}

/** A teaching unit (UE) inside a semester. */
export interface CurriculumUnit {
  /** Free-text UE label; 'Uncategorized' when the modules have none. */
  name: string;
  /** Sum of the unit's module credits. */
  credits: number;
  modules: CurriculumModule[];
}

/** One semester of the study plan. */
export interface CurriculumSemester {
  /** Année d'études, 1-based; the array is ordered by (studyYear, semester). */
  studyYear: number;
  /** Semester within the study year: 1 | 2. */
  semester: number;
  /** Total credits across the semester's modules. */
  credits: number;
  /** Sorted alphabetically; a unit-less module lands in the 'Uncategorized' unit, kept last. */
  units: CurriculumUnit[];
}

/** The full grouped study plan for a program (Semester → Unit → Module). */
export interface CurriculumResponse {
  program: { id: string; name: string | null; code: string | null };
  semesters: CurriculumSemester[];
}
