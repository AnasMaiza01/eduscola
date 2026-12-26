/**
 * A student's sex as records hold it: 'M'/'F' (office form), 'male'/'female'
 * (public pre-enrolment) or an imported label. Null when the value says neither,
 * which statistics count as "not specified" (feedback #784).
 */
export function recordedSex(value: unknown): 'male' | 'female' | null {
  const v = String(value ?? '').trim().toLowerCase();
  if (['m', 'male', 'h', 'homme', 'masculin', 'garçon', 'garcon'].includes(v)) return 'male';
  if (['f', 'female', 'femme', 'féminin', 'feminin', 'fille'].includes(v)) return 'female';
  return null;
}
