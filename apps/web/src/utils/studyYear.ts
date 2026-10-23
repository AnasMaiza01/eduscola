import { isLang } from '../i18n/config';
import { translate } from '../i18n/runtime';

/**
 * Labels for a module's position in a programme: (année d'études, semestre).
 *
 * Feedback #381: every filière has two semesters per year, 1 and 2 — there is
 * no "Semestre 5". The pair is what the API carries (`studyYear`, `semester`);
 * these helpers render it the way the school says it: "2ème année · Semestre 1".
 * The words come from the catalogue; only the French ordinal ("1ère", "2ème") is
 * formatted here.
 */
export function studyYearLabel(year: number, lang: string): string {
  const ordinal = lang === 'fr' ? (year === 1 ? '1ère' : `${year}ème`) : String(year);
  return translate('studyYear::Year {year}', { year: ordinal }, isLang(lang) ? lang : undefined);
}

export function semesterLabel(year: number, semester: number, lang: string): string {
  return translate('{year} · Semester {semester}', { year: studyYearLabel(year, lang), semester }, isLang(lang) ? lang : undefined);
}

/**
 * A class's level as it is STORED — « 2ème année », the form every existing class carries — in
 * any interface language. Data, not interface text: never derived from a catalogue (which may not
 * be loaded for French in an English session) and never translated on its way to the API.
 */
export function storedStudyYear(year: number): string {
  return `${year === 1 ? '1ère' : `${year}ème`} année`; // i18n-ignore: stored data format
}

/** Stable key for grouping/collapsing by (year, semester). */
export const semesterKey = (year: number, semester: number): string => `${year}-${semester}`;
