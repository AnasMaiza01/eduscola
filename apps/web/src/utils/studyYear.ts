/**
 * Labels for a module's position in a programme: (année d'études, semestre).
 *
 * Feedback #381: every filière has two semesters per year, 1 and 2 — there is
 * no "Semestre 5". The pair is what the API carries (`studyYear`, `semester`);
 * these helpers render it the way the school says it: "2ème année · Semestre 1".
 */
export function studyYearLabel(year: number, lang: string): string {
  if (lang === 'fr') return year === 1 ? '1ère année' : `${year}ème année`;
  return `Year ${year}`;
}

export function semesterLabel(year: number, semester: number, lang: string): string {
  return `${studyYearLabel(year, lang)} · ${lang === 'fr' ? 'Semestre' : 'Semester'} ${semester}`;
}

/** Stable key for grouping/collapsing by (year, semester). */
export const semesterKey = (year: number, semester: number): string => `${year}-${semester}`;
