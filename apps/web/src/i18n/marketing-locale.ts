/**
 * Language support for the PUBLIC site (cahier des charges §12).
 *
 * WHAT §12 ACTUALLY ASKS FOR
 *   «La première version devra être disponible au minimum en français.
 *    L'architecture devra permettre l'ajout ultérieur de l'arabe, avec affichage
 *    de droite à gauche, et de l'anglais. Chaque langue devra disposer de
 *    contenus et de métadonnées SEO propres. Aucune traduction automatique brute
 *    ne devra être publiée sans validation.»
 *
 * Three requirements, and the last one is the one that shapes this file.
 *
 * WHY A CATALOGUE AND NOT THE EXISTING AUTO-TRANSLATOR
 * ---------------------------------------------------
 * `autotranslate.ts` sends the page's text to an LLM and swaps the result in.
 * That is *precisely* what §12 forbids publishing — raw machine translation,
 * unvalidated, different on any day the model changes its mind. It is also only
 * wired into the authenticated dashboard shell, never the public site, so the
 * marketing pages have simply been English-only.
 *
 * So the public site translates from a STATIC, HUMAN-AUTHORED catalogue. A
 * string that is in the catalogue is rendered in the target language; a string
 * that is not stays in the source language. Nothing is ever machine-translated
 * at runtime, and what is published is exactly what somebody wrote.
 *
 * WHY COVERAGE IS MEASURED RATHER THAN ASSUMED
 * --------------------------------------------
 * Partial translation is the real failure mode here: a page that is 60 % French
 * reads as broken software, and nobody notices because each individual string
 * looks fine. `coverageFor()` reports the fraction of the visible page a
 * catalogue actually covers, `isPublishable()` gates a language on it, and the
 * e2e suite asserts the critical surface — navigation, page titles, calls to
 * action — is complete. A language is offered to visitors only when it is
 * genuinely usable.
 */

export const MARKETING_LOCALES = ['fr', 'en', 'ar'] as const;
export type MarketingLocale = (typeof MARKETING_LOCALES)[number];

/** The language the pages are AUTHORED in — the catalogue's lookup key. */
export const SOURCE_LOCALE: MarketingLocale = 'en';

/** Locales written right-to-left (§12: «avec affichage de droite à gauche»). */
const RTL: readonly MarketingLocale[] = ['ar'];
export const isRtl = (l: string): boolean => (RTL as readonly string[]).includes(l);

/**
 * Minimum share of the visible page a catalogue must cover before the language
 * is offered in the switcher.
 *
 * 0.85, not 1.0: insisting on every last string would mean an all-or-nothing
 * launch, and a page whose body is French with two English captions is far more
 * useful to a French reader than an English page. Below this, though, the
 * mixture is worse than either language on its own — so the locale stays hidden
 * rather than shipping something that reads as a bug.
 */
export const PUBLISHABLE_COVERAGE = 0.85;

export type Catalogue = Record<string, string>;

/**
 * Registered catalogues. `en` is the source and needs none. Loaded eagerly
 * rather than dynamically imported: the whole point is that these are small,
 * static, reviewable text files, and a network round trip to translate a page
 * reintroduces the flicker the catalogue exists to avoid.
 */
const catalogues: Partial<Record<MarketingLocale, Catalogue>> = {};

export function registerCatalogue(locale: MarketingLocale, entries: Catalogue): void {
  catalogues[locale] = { ...(catalogues[locale] ?? {}), ...entries };
}

export function catalogueFor(locale: string): Catalogue | null {
  if (locale === SOURCE_LOCALE) return null;
  return catalogues[locale as MarketingLocale] ?? null;
}

/**
 * Translate one source string, or return it unchanged.
 *
 * Whitespace around the string is PRESERVED: text nodes in JSX routinely carry
 * leading or trailing spaces that hold words apart, and trimming them on the way
 * through would glue sentences together in the translated page only — a bug that
 * appears in exactly one language and is therefore invisible in review.
 */
export function translate(raw: string, locale: string): string {
  const cat = catalogueFor(locale);
  if (!cat) return raw;
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw);
  if (!match) return raw;
  const [, lead, core, trail] = match;
  const hit = cat[core];
  return hit === undefined ? raw : `${lead}${hit}${trail}`;
}

/** How much of a set of visible strings a locale's catalogue covers, 0…1. */
export function coverageFor(locale: string, strings: string[]): number {
  const cat = catalogueFor(locale);
  if (!cat) return 1;
  const meaningful = strings.map((s) => s.trim()).filter((s) => s.length > 1 && /\p{L}/u.test(s));
  if (meaningful.length === 0) return 1;
  const covered = meaningful.filter((s) => cat[s] !== undefined).length;
  return covered / meaningful.length;
}

/** Whether a locale is complete enough to offer. The source locale always is. */
export function isPublishable(locale: string, strings: string[]): boolean {
  if (locale === SOURCE_LOCALE) return true;
  if (!catalogueFor(locale)) return false;
  return coverageFor(locale, strings) >= PUBLISHABLE_COVERAGE;
}

/**
 * Apply `lang` and `dir` to the document.
 *
 * `dir` on <html> is what actually mirrors the layout — Tailwind's logical
 * properties, flex direction and text alignment all follow it — so RTL support
 * is this line plus the CSS already written against logical properties, not a
 * separate stylesheet.
 */
export function applyDocumentLocale(locale: string): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('lang', locale);
  document.documentElement.setAttribute('dir', isRtl(locale) ? 'rtl' : 'ltr');
}
