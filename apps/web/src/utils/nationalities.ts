/**
 * Nationalities, written the way the school's records already hold them:
 * French, feminine form ("Tunisienne", "Congolaise" — `nationalité tunisienne`).
 * Offering COUNTRY names instead (the first version of the student-record
 * dropdown did) wrote "Tunisie" into a nationality field and made every
 * existing value look unknown. Order: this school's population first, then
 * alphabetical.
 */
export const NATIONALITIES: string[] = [
  'Tunisienne', 'Congolaise', 'Djiboutienne', 'Tchadienne', 'Gabonaise', 'Camerounaise',
  'Libyenne', 'Centrafricaine', 'Ivoirienne', 'Malienne', 'Guinéenne', 'Comorienne',
  'Mauritanienne', 'Nigérienne', 'Éthiopienne', 'Burkinabè', 'Somalienne', 'Angolaise',
  'Algérienne', 'Togolaise',
  ...[
    'Allemande', 'Américaine', 'Béninoise', 'Belge', 'Britannique', 'Burundaise', 'Canadienne',
    'Chinoise', 'Égyptienne', 'Équato-guinéenne', 'Érythréenne', 'Espagnole', 'Française',
    'Ghanéenne', 'Indienne', 'Irakienne', 'Italienne', 'Jordanienne', 'Kényane', 'Libanaise',
    'Malgache', 'Marocaine', 'Mauricienne', 'Nigériane', 'Ougandaise', 'Pakistanaise',
    'Palestinienne', 'Rwandaise', 'Saoudienne', 'Sénégalaise', 'Soudanaise', 'Sud-africaine',
    'Suisse', 'Syrienne', 'Tanzanienne', 'Turque', 'Yéménite',
  ].sort((a, b) => a.localeCompare(b, 'fr')),
];

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

/** Stored spellings that are not a list entry but plainly mean one (imports, typing). */
const ALIASES: Record<string, string> = {
  somali: 'Somalienne', burkinabe: 'Burkinabè',
  // A country typed where a nationality belongs.
  tunisie: 'Tunisienne', djibouti: 'Djiboutienne', niger: 'Nigérienne', mali: 'Malienne',
  tchad: 'Tchadienne', congo: 'Congolaise', cameroun: 'Camerounaise', gabon: 'Gabonaise',
  libye: 'Libyenne', algerie: 'Algérienne', maroc: 'Marocaine', senegal: 'Sénégalaise',
};

const BY_FOLD = new Map(NATIONALITIES.map((n) => [fold(n), n]));

/**
 * The list entry a stored value means, ignoring case and accents
 * ("TCHADIENNE", "Guineenne", "Tunisie"), or null when it matches none.
 */
export function canonicalNationality(value: string | null | undefined): string | null {
  if (!value) return null;
  const f = fold(value);
  return BY_FOLD.get(f) ?? ALIASES[f] ?? null;
}

export const NATIONALITY_OPTIONS = NATIONALITIES.map((n) => ({ value: n, label: n }));
