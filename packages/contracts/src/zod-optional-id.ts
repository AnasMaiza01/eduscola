import { z } from 'zod';

/**
 * An OPTIONAL cross-plugin reference (teacherId, programId, roomId, …).
 *
 * These are "no DB FK, just an id string" links, and in the UI they are always
 * a `<select>` with an "All programs" / "No room" / "Unassigned" first option.
 * That option's value is the empty string, and every form in the app maps it to
 * `null` on the way out (`programId: form.programId || null`).
 *
 * The CREATE schemas spelled these `z.string().min(1).optional()`, which accepts
 * `undefined` but rejects BOTH `""` and `null` — so leaving the optional field
 * blank, the ordinary case, failed validation. Their UPDATE twins had already
 * been written `.nullable().optional()`, so editing a record worked while
 * creating the same record did not, and the two never got compared.
 *
 * The failure was invisible from the message: a plugin reports a parse failure
 * with one generic sentence naming its REQUIRED fields ("name, code and credits
 * are required"), so a rejected `programId: null` surfaced as a complaint about
 * three fields that were present and correct.
 *
 * This normalises all three spellings of "not set" to `undefined`, which is what
 * the insert paths already expect (`p.programId ?? null`).
 */
export const optionalId = () =>
  z.preprocess(
    (v) => (v === null || v === '' ? undefined : v),
    z.string().min(1).optional(),
  ) as z.ZodType<string | undefined, z.ZodTypeDef, unknown>;

/** Same, for an optional free-text field a form may submit as "" or null. */
export const optionalText = () =>
  z.preprocess(
    (v) => (v === null || v === '' ? undefined : v),
    z.string().min(1).optional(),
  ) as z.ZodType<string | undefined, z.ZodTypeDef, unknown>;

/**
 * Same, for an optional number. A blank `<input type="number">` yields `""`,
 * and `Number('')` is 0 — so a form that coerces before sending turns "left
 * blank" into a real zero. Accepting `""`/`null` here lets the caller pass the
 * raw value through unchanged instead.
 */
export const optionalNumber = (schema: z.ZodNumber) =>
  z.preprocess(
    (v) => (v === null || v === '' ? undefined : v),
    schema.optional(),
  ) as z.ZodType<number | undefined, z.ZodTypeDef, unknown>;

/**
 * Turn a zod failure into a message naming the field that actually failed.
 *
 * Plugins reported every parse failure with one hardcoded sentence listing
 * their REQUIRED fields, so a rejected optional field ("programId: null")
 * surfaced as "name and a positive amount are required" — naming two fields
 * that were present and correct, and pointing whoever hit it at the wrong
 * place entirely. Falls back to that sentence when the failure genuinely is a
 * missing required field, which is what it was written for.
 */
export function zodMessage(error: z.ZodError, fallback: string): string {
  const issue = error.issues.find((i) => i.message !== 'Required') ?? error.issues[0];
  if (!issue) return fallback;
  const path = issue.path.join('.');
  // A plain missing-required-field failure: the original sentence says it better.
  if (issue.message === 'Required') return fallback;
  return path ? `${path}: ${issue.message}` : issue.message;
}

/**
 * Treat `null` and `""` as "this field was left blank" for a CREATE payload.
 *
 * Every create form in the app maps an untouched control to `null` or `""` —
 * `reference: form.reference.trim() || null`, `programId: form.programId || null`,
 * a `<select>`'s placeholder option, a blank `<input>`. But the create schemas
 * spell their optional fields `z.string().min(1).optional()`, and `.optional()`
 * accepts only `undefined`. So the ordinary case — not filling in an optional
 * field — failed validation, on ~20 schemas across 27 field names.
 *
 * Their UPDATE twins were written `.nullable().optional()` and worked fine,
 * which is why this survived: editing a record succeeded while creating the
 * same record did not, and nobody compared the two.
 *
 * Applied at the OBJECT level rather than per field because that is the actual
 * rule — for a create, a blank value means "not supplied" whatever the field.
 * It must NOT be applied to update schemas, where `null` is meaningful and
 * means "clear this field".
 *
 * Required fields are unaffected: dropping a blank key leaves them missing, so
 * they still fail with "Required". Fields with `.default()` now correctly fall
 * back to their default instead of rejecting the payload.
 *
 * `keepNull` lists the fields where a create's `null` is a real answer distinct
 * from "omitted" (a module's `academicYearIds: null` = every year, omitted = the
 * active year): their `null` is passed through. Dropping it silently filed new
 * modules under the active year instead of every year (feedback #672).
 */
export function blankToUndefined<T extends z.ZodTypeAny>(
  schema: T,
  keepNull: readonly string[] = [],
): z.ZodEffects<T, z.output<T>, unknown> {
  return z.preprocess((v) => {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return v;
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (val === null && keepNull.includes(k)) {
        out[k] = val;
        continue;
      }
      if (val === null || val === '') continue; // omit → `.optional()`/`.default()` apply
      out[k] = val;
    }
    return out;
  }, schema) as z.ZodEffects<T, z.output<T>, unknown>;
}
