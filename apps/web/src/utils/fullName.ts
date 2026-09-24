/**
 * Split a full name into Prénom / Nom. Words written in CAPITALS beside words
 * that are not are the Nom ("Eya JOUINI", "RAHMOUNI Sawsen"); otherwise the
 * FIRST word is the Nom — the order these records are written in
 * ("Rahmouni Sawsen" → Nom Rahmouni, Prénom Sawsen; feedback #427). Used by
 * the student and teacher records when a row carries only the full name.
 */
export function splitFullName(full: string): { first: string; last: string } {
  const words = full.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return { first: words[0] ?? '', last: '' };
  const isCaps = (w: string) => /\p{L}/u.test(w) && w === w.toUpperCase();
  const caps = words.filter(isCaps);
  if (caps.length > 0 && caps.length < words.length) {
    return { first: words.filter((w) => !isCaps(w)).join(' '), last: caps.join(' ') };
  }
  return { first: words.slice(1).join(' '), last: words[0] };
}

/**
 * Whether a Prénom + Nom pair is just the full name's own words re-ordered.
 * Both plugins rebuild `name` as "Prénom Nom" when either part is saved, so a
 * surname-first name ("ZAIRI SAJEH") would silently flip in every list; the
 * record pages send the ORIGINAL `name` alongside a guessed split this matches.
 */
export function sameWords(full: string, first: string, last: string): boolean {
  const norm = (s: string) => s.trim().split(/\s+/).filter(Boolean).map((w) => w.toLowerCase()).sort().join(' ');
  return norm(full) === norm(`${first} ${last}`);
}
