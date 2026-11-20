/**
 * Shared text matching for the search pickers (EntityPicker, StudentPicker).
 *
 * Feedback #634 ("the app isn't searching in the right way"): matching used to
 * be a plain lower-case substring test, so « helene » missed « Hélène » and
 * « ben salah » missed « Ben-Salah » / « M'barek » needed the exact apostrophe.
 * Both sides are now folded the same way: accents dropped, case ignored,
 * apostrophes removed (« mbarek » finds « M'barek »), and hyphens, dots,
 * underscores, slashes and commas treated as spaces. Every
 * word typed must appear somewhere, in any order.
 */
export function foldSearchText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’‘`]/g, '')
    .replace(/[-.,_/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Words of a query, folded; empty when there is nothing to filter on. */
export function searchWords(query: string): string[] {
  const q = foldSearchText(query);
  return q ? q.split(' ') : [];
}

/** True when every query word occurs in the (unfolded) haystack. */
export function matchesSearch(haystack: string, words: string[]): boolean {
  if (!words.length) return true;
  const hay = foldSearchText(haystack);
  return words.every((w) => hay.includes(w));
}
