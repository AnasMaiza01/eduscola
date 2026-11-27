/**
 * THE language configuration of the web app — the dashboard and the public site alike.
 *
 * Keys of every catalogue are the ENGLISH interface text as written in the source (gettext
 * style): `t('Add Student')`. English therefore needs no catalogue; every other language has
 * one per namespace under `locales/<lang>/`, checked for completeness by `npm run i18n:check`
 * and, for French, by the type of `t()` itself (an unknown key does not compile).
 *
 * Only interface text goes through these catalogues. Records — names, course and module titles,
 * marks, comments, anything an API returns or a user typed — are rendered as stored, in every
 * language. Known enum values (statuses, roles, kinds) are translated through explicit
 * `msg()` mapping tables, never by passing an API string to `t()`.
 */

/** `flag` is drawn by the self-hosted Twemoji flag font (index.css), so it renders on Windows too. */
export const LANGUAGES = {
  fr: { nativeName: 'Français', flag: '🇫🇷', dir: 'ltr', intl: 'fr-FR', surfaces: ['app', 'site'] },
  en: { nativeName: 'English', flag: '🇬🇧', dir: 'ltr', intl: 'en-GB', surfaces: ['app', 'site'] },
  // §12 of the cahier des charges: the ARCHITECTURE must allow Arabic (right-to-left). The
  // public-site copy exists only as a partial catalogue awaiting native review, so it is
  // offered nowhere unless VITE_LANG_AR=true, and never in the dashboard.
  ar: { nativeName: 'العربية', flag: '🇹🇳', dir: 'rtl', intl: 'ar-TN', surfaces: ['site'] },
} as const satisfies Record<string, { nativeName: string; flag: string; dir: 'ltr' | 'rtl'; intl: string; surfaces: readonly Surface[] }>;

/** `app` = the authenticated dashboard (`/dashboard/*`), `site` = every public route. */
export type Surface = 'app' | 'site';
export type Lang = keyof typeof LANGUAGES;

/** The language the interface is written in — the catalogue keys. */
export const SOURCE_LANG: Lang = 'en';
/** «La première version devra être disponible au minimum en français.» — the default for a first visit. */
export const DEFAULT_LANG: Lang = 'fr';

/**
 * The one stored preference, shared by the dashboard and the public site. It used to be two
 * keys (`eduscola.site.lang` for the site) because the dashboard key also switched on the LLM
 * page translator; with that gone, two keys only meant the site and the app could disagree.
 */
export const LANG_STORAGE_KEY = 'eduscola.lang';
const LEGACY_SITE_KEY = 'eduscola.site.lang';

const arabicEnabled = (): boolean => {
  try {
    return import.meta.env?.VITE_LANG_AR === 'true';
  } catch {
    return false;
  }
};

export function isLang(value: unknown): value is Lang {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(LANGUAGES, value);
}

/** Languages offered on a surface, in switcher order. */
export function languagesFor(surface: Surface): Lang[] {
  return (Object.keys(LANGUAGES) as Lang[]).filter(
    (l) => (LANGUAGES[l].surfaces as readonly Surface[]).includes(surface) && (l !== 'ar' || arabicEnabled()),
  );
}

/** Whether `lang` can be shown on `surface`; anything else falls back to the default. */
export function isOffered(lang: Lang, surface: Surface): boolean {
  return languagesFor(surface).includes(lang);
}

/** `lang` if the surface offers it, else the default — a site visitor in Arabic opens the dashboard in French. */
export function resolveFor(lang: Lang, surface: Surface): Lang {
  return isOffered(lang, surface) ? lang : DEFAULT_LANG;
}

/**
 * The public address of `pathname` in `lang`: the default language (French) owns the clean URL,
 * every other language is the same page with `?lang=xx` (which the runtime honours on load).
 * ONE rule for the canonical link, og:url and the hreflang alternates: a canonical that pointed
 * the English page at the French URL (as it did) told search engines the English version was a
 * duplicate, so it was never indexed, and hreflang alternates pointing at non-canonical URLs are
 * ignored altogether.
 */
export function localizedPath(pathname: string, lang: Lang): string {
  return lang === DEFAULT_LANG ? pathname : `${pathname}?lang=${lang}`;
}

export const dirOf = (lang: Lang): 'ltr' | 'rtl' => LANGUAGES[lang].dir;
export const intlLocaleOf = (lang: Lang): string => LANGUAGES[lang].intl;

/** The stored preference (migrating the old site-only key once), or the default. Never throws. */
export function readStoredLang(): Lang {
  try {
    const stored = localStorage.getItem(LANG_STORAGE_KEY);
    if (isLang(stored)) return stored;
    const legacy = localStorage.getItem(LEGACY_SITE_KEY);
    if (isLang(legacy)) {
      localStorage.setItem(LANG_STORAGE_KEY, legacy);
      localStorage.removeItem(LEGACY_SITE_KEY);
      return legacy;
    }
  } catch {
    // Private mode / blocked storage: the default is the right answer.
  }
  return DEFAULT_LANG;
}

export function storeLang(lang: Lang): void {
  try {
    localStorage.setItem(LANG_STORAGE_KEY, lang);
    localStorage.removeItem(LEGACY_SITE_KEY);
  } catch {
    // Not persisting is acceptable; the choice still applies to this tab.
  }
}
