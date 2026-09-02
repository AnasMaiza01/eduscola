/**
 * Canonical Monday-based weekday indexing, shared by the `scheduling` plugin
 * (timetable slots, `dayOfWeek` 0 = Monday … 6 = Sunday) and the `planning`
 * plugin (séances, `dayOfWeek` 1 = Monday … 7 = Sunday).
 *
 * Both plugins independently derive a weekday from a date with the identical
 * "rotate JS's Sunday-based getUTCDay() so Monday is first" formula and then
 * diverge only in their base — 0-indexed vs 1-indexed. Hand-rolling that
 * conversion (`+1`/`-1`) at each call site is exactly the trap that produced
 * a day-late timetable→séances migration once (see CLAUDE.md's "day base is
 * NEVER guessed" note on `scripts/migrate-timetable-to-seances.mjs`) — route
 * every date→weekday computation and every cross-system conversion through
 * here instead of re-deriving it locally.
 *
 * The two tables still share no rows and nothing copies a `day_of_week`
 * between them automatically — this only removes the duplicated arithmetic,
 * it does not unify the two numbering schemes themselves (that would be a
 * schema change, not a helper).
 */

/** Monday = 0 … Sunday = 6, computed from a 'YYYY-MM-DD' date. */
export function isoWeekdayMondayZero(date: string): number {
  // Date#getUTCDay() is Sunday=0..Saturday=6; +6 mod 7 rotates it to Monday=0.
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
}

/** `scheduling__timetable_slot.day_of_week`: 0 = Monday … 6 = Sunday. */
export const TIMETABLE_DAY_BASE = 0;

/** `planning__seance.day_of_week`: 1 = Monday … 7 = Sunday. */
export const SEANCE_DAY_BASE = 1;

/** The timetable's `dayOfWeek` (0-6) for a given date. */
export function timetableDayOfWeek(date: string): number {
  return isoWeekdayMondayZero(date) + TIMETABLE_DAY_BASE;
}

/** A séance's `dayOfWeek` (1-7) for a given date. */
export function seanceDayOfWeek(date: string): number {
  return isoWeekdayMondayZero(date) + SEANCE_DAY_BASE;
}

/** Convert a timetable-numbered weekday (0-6) to a séance-numbered one (1-7). */
export function timetableToSeanceDay(day: number): number {
  return day + (SEANCE_DAY_BASE - TIMETABLE_DAY_BASE);
}

/** Convert a séance-numbered weekday (1-7) to a timetable-numbered one (0-6). */
export function seanceToTimetableDay(day: number): number {
  return day - (SEANCE_DAY_BASE - TIMETABLE_DAY_BASE);
}
