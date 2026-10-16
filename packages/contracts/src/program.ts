import { z } from 'zod';
import { blankToUndefined } from './zod-optional-id';
import { GRADE_FORMULA_RE, formatGradeFormula, parseGradeFormula } from './grade';

/**
 * Program (Filière) contracts — a major academic track (e.g. "Bachelor in CS").
 *
 * studentCount / courseCount are NOT stored: they are resolved at read time over
 * the bus (programs → students.getCountByProgram, programs → courses.getCountByProgram),
 * so Programs holds no DB FK to either. `code` is unique per tenant.
 */

/** Common academic levels (Licence/Master/Ingénieur…), free-form string otherwise. */
export const PROGRAM_LEVELS = ['Licence', 'Master', "Ingénieur"] as const;

/**
 * `regime` is the EXAM regime the programme runs under ('LMD' | 'Ingénieur' |
 * 'Mastère' …) and is orthogonal to `level`: it selects WHICH grading rule
 * applies, not what diploma you end up with. `ccGradeFormula` is the rule for
 * CC-regime (continuous-control-only) modules and is deliberately free-form
 * rather than the `CC_x_EX_y` shape `gradeFormula` enforces — a real CC rule
 * can be "50% mark 1 + 50% mark 2", which names no exam at all.
 * `priceEur`/`registrationFee` are quoted amounts, not derived from `tuition`.
 * All optional, so existing callers are unaffected.
 */
/** CC_x_EX_y, CC_x_TP_y_EX_z or CC_x_DS_y_EX_z (feedback #511); the weights must total 100. */
const gradeFormulaSchema = z
  .string()
  .regex(GRADE_FORMULA_RE)
  .refine((f) => {
    const w = parseGradeFormula(f);
    return formatGradeFormula(w) === f;
  }, 'the weights of a grade formula must total 100');

export const CreateProgramSchema = blankToUndefined(
  z.object({
  name: z.string().min(1),
  code: z.string().min(1),
  description: z.string().min(1).optional(),
  durationYears: z.number().int().positive().default(3),
  gradeFormula: gradeFormulaSchema.optional(),
  level: z.string().min(1).optional(), // 'Licence' | 'Master' | 'Ingénieur' | …
  tuition: z.number().nonnegative().optional(),
  academicYearId: z.string().min(1).optional(), // scheduling__academic_year id
  regime: z.string().min(1).optional(),
  ccGradeFormula: z.string().min(1).optional(),
  priceEur: z.number().nonnegative().optional(),
  registrationFee: z.number().nonnegative().optional(),
  /** Weekly teaching load; classes of the filière inherit it (feedback #388). */
  hoursPerWeek: z.number().nonnegative().max(168).optional(),
}),
);
export type CreateProgramDto = z.infer<typeof CreateProgramSchema>;

export const UpdateProgramSchema = z
  .object({
    name: z.string().min(1).optional(),
    code: z.string().min(1).optional(),
    description: z.string().min(1).nullable().optional(),
    durationYears: z.number().int().positive().optional(),
    gradeFormula: gradeFormulaSchema.optional(),
    level: z.string().min(1).nullable().optional(),
    tuition: z.number().nonnegative().nullable().optional(),
    regime: z.string().min(1).nullable().optional(),
    ccGradeFormula: z.string().min(1).nullable().optional(),
    priceEur: z.number().nonnegative().nullable().optional(),
    registrationFee: z.number().nonnegative().nullable().optional(),
    /** `null` clears it — classes then derive their hours from the subjects. */
    hoursPerWeek: z.number().nonnegative().max(168).nullable().optional(),
    /**
     * Move a programme to another academic year. Create already accepts this;
     * update did not, so a programme pinned to the wrong year could not be
     * corrected from anywhere in the app. `null` un-scopes it (= every year),
     * which is what most rows already are.
     */
    academicYearId: z.string().min(1).nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'at least one field is required',
  });
export type UpdateProgramDto = z.infer<typeof UpdateProgramSchema>;

/** List filter — optional search over name/code + level + pagination + academic year. */
export const GetProgramsSchema = z.object({
  search: z.string().min(1).optional(),
  level: z.string().min(1).optional(),
  limit: z.number().int().positive().max(500).optional(),
  offset: z.number().int().nonnegative().optional(),
  academicYearId: z.string().min(1).optional(),
});
export type GetProgramsDto = z.infer<typeof GetProgramsSchema>;

/** A program as returned by the plugin, with counts resolved over the bus. */
export interface ProgramResponse {
  id: string;
  name: string;
  code: string;
  description: string | null;
  durationYears: number;
  /** e.g. 'CC_40_EX_60' — continuous control 40%, final exam 60%. */
  gradeFormula: string;
  /** Academic level: 'Licence' | 'Master' | 'Ingénieur' | custom (null when unset). */
  level: string | null;
  /** Annual tuition in the tenant's currency (null when unset). */
  tuition: number | null;
  /** Exam regime ('LMD' | 'Ingénieur' | 'Mastère' | …) — which grading rule applies. */
  regime: string | null;
  /** Rule for CC-regime modules; free-form (e.g. "50% mark 1 + 50% mark 2"), not CC_x_EX_y. */
  ccGradeFormula: string | null;
  /** Separately QUOTED euro price for international students — not a conversion of `tuition`. */
  priceEur: number | null;
  /** One-off registration fee, charged on top of tuition. */
  registrationFee: number | null;
  /** Weekly teaching load of the filière, inherited by its classes (null = derive from subjects). */
  hoursPerWeek: number | null;
  /** The scheduling__academic_year this program belongs to (null when un-scoped). */
  academicYearId: string | null;
  studentCount: number;
  courseCount: number;
  createdAt: string;
  updatedAt: string;
}
