/**
 * How a person's name is written (feedback #771): the surname (Nom) in capitals, the first name
 * (Prénom) with a capital first letter and the rest small. A word is only re-cased when we know which
 * of the two it is; word order is never changed. Kept free of imports so data scripts can load it.
 */

const collapse = (s: string) => s.trim().replace(/\s+/g, ' ');
const fold = (s: string) => collapse(s).toLocaleLowerCase('fr');

export function formatLastName(value: string): string {
  return collapse(value).toLocaleUpperCase('fr');
}

/** "MOHAMED AZIZ" → "Mohamed Aziz", "jean-pierre" → "Jean-Pierre". */
export function formatFirstName(value: string): string {
  return fold(value).replace(/(^|[\s\-'’])(\p{L})/gu, (_, sep: string, letter: string) => sep + letter.toLocaleUpperCase('fr'));
}

// One letter ("A.") is an initial, not a surname in capitals.
const isCaps = (w: string) => (w.match(/\p{L}/gu)?.length ?? 0) > 1 && w === w.toLocaleUpperCase('fr');

/**
 * Whether the two parts are on file the wrong way round: "SMAALI Ahmed" with first name Smaali. The
 * capitals in the full name already say which is the surname, so such a row is left for a person.
 */
export function namePartsSwapped(full: string, first?: string | null, last?: string | null): boolean {
  const words = collapse(full).split(' ');
  if (!first || !last || words.every(isCaps)) return false;
  const caps = words.filter(isCaps).join(' ');
  return !!caps && fold(caps) === fold(first) && fold(caps) !== fold(last);
}

/**
 * The full name, re-cased. With `first` and `last` the full name must be those two, in either order.
 * Without them, only a name whose surname already stands out in capitals ("sawsen RAHMOUNI") is
 * touched: "JEBAL SALWA" does not say which word is which, so it stays.
 */
export function formatFullName(full: string, first?: string | null, last?: string | null): string {
  const name = collapse(full);
  const f = collapse(first ?? '');
  const l = collapse(last ?? '');
  if (namePartsSwapped(name, f, l)) return name;
  if (f && l) {
    if (fold(name) === fold(`${f} ${l}`)) return `${formatFirstName(f)} ${formatLastName(l)}`;
    if (fold(name) === fold(`${l} ${f}`)) return `${formatLastName(l)} ${formatFirstName(f)}`;
  }
  const words = name.split(' ');
  if (!words.some(isCaps) || words.every(isCaps)) return name;
  return words.map((w) => (isCaps(w) ? w : formatFirstName(w))).join(' ');
}
