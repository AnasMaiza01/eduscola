import type { Course, Module } from '../api';

/**
 * Names compared the way a person reads them. The study plan (modules) and the course
 * sheets were imported from different files, so the same subject came in as
 * "Mathématiques pour l’ingénieur" (typographic apostrophe) and "Mathématiques pour
 * l'ingénieur" (straight one) — and an exact comparison called them two subjects
 * (feedback #507). Case, spacing, apostrophes, dashes and accents are ignored.
 */
export function normName(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’‛ʼ`´]/g, "'")
    .replace(/[‐-―−]/g, '-')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export type UnmatchedModule = { key: string; name: string; code: string; ambiguous: boolean };

/**
 * The subjects of a class taken from the filière's study plan when its course sheets are not
 * linked to the plan (feedback #415): each module of the class's year stands in as a subject,
 * matched to a course sheet by name — and only when exactly ONE sheet carries that name. A
 * module with no sheet, or with several same-name sheets, is returned as `unmatched`; nothing
 * is guessed.
 */
export function matchPlanToCourses(
  modules: Module[],
  courses: Course[],
  studyYear: number | null,
): { matched: Course[]; unmatched: UnmatchedModule[] } {
  const byName = new Map<string, Course[]>();
  for (const c of courses) {
    const k = normName(c.name ?? '');
    if (k) byName.set(k, [...(byName.get(k) ?? []), c]);
  }
  const mods = modules
    .filter((m) => studyYear == null || m.studyYear === studyYear)
    .sort((a, b) => a.studyYear - b.studyYear || a.semester - b.semester || a.code.localeCompare(b.code));
  const matched: Course[] = [];
  const seen = new Set<string>();
  const unmatched: UnmatchedModule[] = [];
  for (const m of mods) {
    const hits = byName.get(normName(m.name)) ?? [];
    if (hits.length === 1) {
      if (!seen.has(String(hits[0].id))) { seen.add(String(hits[0].id)); matched.push(hits[0]); }
    } else {
      unmatched.push({ key: String(m.id), name: m.name, code: m.code, ambiguous: hits.length > 1 });
    }
  }
  return { matched, unmatched };
}
