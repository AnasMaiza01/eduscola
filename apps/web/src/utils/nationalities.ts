/**
 * Nationalities, written the way the school's records already hold them:
 * French, feminine form ("Tunisienne", "Congolaise" — `nationalité tunisienne`).
 * Offering COUNTRY names instead (the first version of the student-record
 * dropdown did) wrote "Tunisie" into a nationality field and made every
 * existing value look unknown. Order: this school's population first, then
 * every other nationality alphabetically.
 */
/** Every nationality (UN member states + Palestine, Kosovo, Taïwan) — feedback #425. */
const ALL_NATIONALITIES: string[] = [
   'Afghane', 'Albanaise', 'Algérienne', 'Allemande', 'Américaine', 'Andorrane', 'Angolaise',
   'Antiguaise-et-Barbudienne', 'Argentine', 'Arménienne', 'Australienne', 'Autrichienne',
   'Azerbaïdjanaise', 'Bahaméenne', 'Bahreïnienne', 'Bangladaise', 'Barbadienne', 'Belge',
   'Bélizienne', 'Béninoise', 'Bhoutanaise', 'Biélorusse', 'Birmane', 'Bissau-guinéenne',
   'Bolivienne', 'Bosnienne', 'Botswanaise', 'Brésilienne', 'Britannique', 'Brunéienne', 'Bulgare',
   'Burkinabè', 'Burundaise', 'Cambodgienne', 'Camerounaise', 'Canadienne', 'Cap-verdienne',
   'Centrafricaine', 'Chilienne', 'Chinoise', 'Chypriote', 'Colombienne', 'Comorienne',
   'Congolaise', 'Congolaise (RDC)', 'Costaricienne', 'Croate', 'Cubaine', 'Danoise',
   'Djiboutienne', 'Dominicaine', 'Dominiquaise', 'Égyptienne', 'Émirienne', 'Équato-guinéenne',
   'Équatorienne', 'Érythréenne', 'Espagnole', 'Estonienne', 'Eswatinienne', 'Éthiopienne',
   'Fidjienne', 'Finlandaise', 'Française', 'Gabonaise', 'Gambienne', 'Géorgienne', 'Ghanéenne',
   'Grecque', 'Grenadienne', 'Guatémaltèque', 'Guinéenne', 'Guyanienne', 'Haïtienne', 'Hondurienne',
   'Hongroise', 'Indienne', 'Indonésienne', 'Irakienne', 'Iranienne', 'Irlandaise', 'Islandaise',
   'Israélienne', 'Italienne', 'Ivoirienne', 'Jamaïcaine', 'Japonaise', 'Jordanienne', 'Kazakhe',
   'Kényane', 'Kirghize', 'Kiribatienne', 'Kosovare', 'Koweïtienne', 'Laotienne', 'Lesothane',
   'Lettone', 'Libanaise', 'Libérienne', 'Libyenne', 'Liechtensteinoise', 'Lituanienne',
   'Luxembourgeoise', 'Macédonienne', 'Malaisienne', 'Malawite', 'Maldivienne', 'Malgache',
   'Malienne', 'Maltaise', 'Marocaine', 'Marshallaise', 'Mauricienne', 'Mauritanienne', 'Mexicaine',
   'Micronésienne', 'Moldave', 'Monégasque', 'Mongole', 'Monténégrine', 'Mozambicaine',
   'Namibienne', 'Nauruane', 'Néerlandaise', 'Néo-zélandaise', 'Népalaise', 'Nicaraguayenne',
   'Nigériane', 'Nigérienne', 'Nord-coréenne', 'Norvégienne', 'Omanaise', 'Ougandaise', 'Ouzbèke',
   'Pakistanaise', 'Palaosienne', 'Palestinienne', 'Panaméenne', 'Papouasienne', 'Paraguayenne',
   'Péruvienne', 'Philippine', 'Polonaise', 'Portugaise', 'Qatarienne', 'Roumaine', 'Russe',
   'Rwandaise', 'Saint-Lucienne', 'Saint-Marinaise', 'Saint-Vincentaise', 'Christophienne',
   'Salomonaise', 'Salvadorienne', 'Samoane', 'Santoméenne', 'Saoudienne', 'Sénégalaise', 'Serbe',
   'Seychelloise', 'Sierra-léonaise', 'Singapourienne', 'Slovaque', 'Slovène', 'Somalienne',
   'Soudanaise', 'Sud-africaine', 'Sud-coréenne', 'Sud-soudanaise', 'Sri-lankaise', 'Suédoise',
   'Suisse', 'Surinamaise', 'Syrienne', 'Tadjike', 'Taïwanaise', 'Tanzanienne', 'Tchadienne',
   'Tchèque', 'Thaïlandaise', 'Timoraise', 'Togolaise', 'Tonguienne', 'Trinidadienne', 'Tunisienne',
   'Turkmène', 'Turque', 'Tuvaluane', 'Ukrainienne', 'Uruguayenne', 'Vanuatuane', 'Vénézuélienne',
   'Vietnamienne', 'Yéménite', 'Zambienne', 'Zimbabwéenne',
];

/** This school's most frequent nationalities, offered first. */
const FREQUENT = [
   'Tunisienne', 'Congolaise', 'Djiboutienne', 'Tchadienne', 'Gabonaise', 'Camerounaise',
   'Libyenne', 'Centrafricaine', 'Ivoirienne', 'Malienne', 'Guinéenne', 'Comorienne',
   'Mauritanienne', 'Nigérienne', 'Éthiopienne', 'Burkinabè', 'Somalienne', 'Angolaise',
   'Algérienne', 'Togolaise',
];

export const NATIONALITIES: string[] = [
  ...FREQUENT,
  ...ALL_NATIONALITIES.filter((n) => !FREQUENT.includes(n)).sort((a, b) => a.localeCompare(b, 'fr')),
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
