import {
  DEFAULT_LANG, Lang, SOURCE_LANG, Surface, dirOf, intlLocaleOf, isLang, readStoredLang, resolveFor, storeLang,
} from './config';
import type { TranslationKey } from './locales/keys';

/**
 * The i18n runtime — ONE instance for the whole web app, framework-free (the React binding is
 * `../i18n.tsx`), so it is unit-tested without a browser (`npm run test:i18n`).
 *
 * Catalogues are static, reviewed files loaded per BUNDLE: `common` (shell, auth, generic
 * actions — always), `app` (the dashboard) and `marketing` (the public site). A bundle is fetched
 * once per language and cached; a failed fetch is forgotten so the next attempt retries.
 *
 * Nothing here ever talks to a translation service, and nothing ever rewrites the DOM: text is
 * translated when React renders it, from these catalogues, and only when the caller asked for it.
 */

export type Catalogue = Record<string, string>;
export type Bundle = 'common' | 'app' | 'marketing';

/** Bundles a surface renders from. */
export const BUNDLES_FOR: Record<Surface, Bundle[]> = { app: ['common', 'app'], site: ['common', 'marketing'] };

type Loader = () => Promise<{ default: Catalogue }>;
const LOADERS: Partial<Record<Lang, Partial<Record<Bundle, Loader>>>> = {
  fr: {
    common: () => import('./locales/fr/common'),
    app: () => import('./locales/fr/app'),
    marketing: () => import('./locales/fr/site'),
  },
  ar: {
    common: () => import('./locales/ar/common'),
    marketing: () => import('./locales/ar/marketing'),
  },
};

const loaded = new Map<string, Catalogue>(); // `${lang}:${bundle}` → entries
const inflight = new Map<string, Promise<void>>();
/**
 * Lookup tables per language AND surface. The public site and the dashboard are different texts
 * that sometimes share an English word with different meanings — "Apply" is « Candidater » on
 * the site and « Appliquer » on a dashboard filter, "Program" is « Programme » for a visitor and
 * « Filière » for staff — so a surface only ever reads common + its own bundle.
 */
let merged: Partial<Record<Lang, Record<Surface, Catalogue>>> = {};

let current: Lang = DEFAULT_LANG;
let surface: Surface = 'site';
let pending: Lang | null = null;
/**
 * initI18n() while it runs. main.tsx starts it together with the page preload, whose
 * requireBundles() would otherwise read `current` before initI18n has set it — the
 * DEFAULT (French) — and fetch the French catalogues (~50 kB) for an English visitor.
 */
let initializing: Promise<void> | null = null;
let lastError: Error | null = null;
const listeners = new Set<() => void>();

/** Bundles some mounted part of the app needs; a language change loads all of them first. */
const required = new Set<Bundle>(['common']);

function notify(): void {
  for (const fn of listeners) fn();
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Snapshots for `useSyncExternalStore`. `content` changes only when what `t()` returns changes (the
 * language, or a catalogue arriving) — that is what every translated component re-renders on.
 * `status` covers the switch in progress / its failure, which only the switcher reads, so a
 * switch re-renders the page once, not three times.
 */
let contentVersion = 0;
let statusVersion = 0;
export const getContentVersion = (): number => contentVersion;
export const getStatusVersion = (): number => statusVersion;
function bump(): void {
  contentVersion += 1;
  notify();
}
function bumpStatus(): void {
  statusVersion += 1;
  notify();
}

export const getLanguage = (): Lang => current;
export const getPendingLanguage = (): Lang | null => pending;
export const getLastError = (): Error | null => lastError;
export const getSurface = (): Surface => surface;

function remerge(lang: Lang): void {
  const bySurface = {} as Record<Surface, Catalogue>;
  for (const s of Object.keys(BUNDLES_FOR) as Surface[]) {
    bySurface[s] = Object.assign({}, ...BUNDLES_FOR[s].map((b) => loaded.get(`${lang}:${b}`) ?? {}));
  }
  merged = { ...merged, [lang]: bySurface };
}

/** Load one bundle of one language (no-op for the source language or a bundle it has no file for). */
export function loadBundle(lang: Lang, bundle: Bundle): Promise<void> {
  const loader = LOADERS[lang]?.[bundle];
  const key = `${lang}:${bundle}`;
  if (!loader || loaded.has(key)) return Promise.resolve();
  let p = inflight.get(key);
  if (!p) {
    p = loader()
      .then((mod) => {
        loaded.set(key, mod.default);
        remerge(lang);
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  return p;
}

const isLoaded = (lang: Lang, bundle: Bundle): boolean => !LOADERS[lang]?.[bundle] || loaded.has(`${lang}:${bundle}`);

/**
 * Declare that a part of the app renders from `bundles` and wait until the CURRENT language has
 * them. Route loaders call this before their component renders, so a page never paints its
 * English source and then flips (`App.tsx`: `publicPage` / `appPage`).
 */
export async function requireBundles(bundles: Bundle[]): Promise<void> {
  bundles.forEach((b) => required.add(b));
  if (initializing) await initializing;
  const lang = current;
  const missing = bundles.filter((b) => !isLoaded(lang, b));
  if (!missing.length) return;
  await Promise.all(missing.map((b) => loadBundle(lang, b)));
  if (lang === current) bump(); // a bundle that just arrived changes what t() returns
}

/** Make `s` the surface being rendered; a language it does not offer falls back to the default. */
export function enterSurface(next: Surface): void {
  if (next !== surface) {
    surface = next;
    bump(); // the same key can read differently on the other surface
  }
  const resolved = resolveFor(current, next);
  if (resolved !== current) void changeLanguage(resolved, { persist: false });
}

export function applyDocumentLanguage(lang: Lang): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('lang', lang);
  document.documentElement.setAttribute('dir', dirOf(lang));
}

/**
 * THE language switch. Validates the request, loads every bundle the mounted app needs, and only
 * then makes the language current — so the interface flips once, fully translated, with no
 * page reload and no data refetch (the records on screen do not depend on the language). If a
 * bundle cannot be loaded the language does NOT change and the error is kept for the switcher.
 */
export async function changeLanguage(requested: unknown, opts: { persist?: boolean } = {}): Promise<Lang> {
  if (!isLang(requested)) throw new Error(`unsupported language: ${String(requested)}`);
  const lang = resolveFor(requested, surface);
  if (lang === current && pending === null) {
    if (opts.persist !== false) storeLang(lang);
    return lang;
  }
  pending = lang;
  lastError = null;
  bumpStatus();
  try {
    await Promise.all([...required].map((b) => loadBundle(lang, b)));
  } catch (e) {
    if (pending === lang) {
      pending = null;
      lastError = e instanceof Error ? e : new Error(String(e));
      bumpStatus();
    }
    throw lastError ?? e;
  }
  // A later request superseded this one while it loaded: let that one win.
  if (pending !== lang) return current;
  pending = null;
  current = lang;
  applyDocumentLanguage(lang);
  if (opts.persist !== false) storeLang(lang);
  statusVersion += 1; // pending cleared — notified together with the content change below
  bump();
  return lang;
}

/**
 * Start-up: adopt the stored preference for `startSurface` and load its bundles BEFORE the first
 * render, so the first paint is already in the right language. A failed load starts the app in
 * the source language instead of blocking it.
 */
export function initI18n(startSurface: Surface): Promise<void> {
  surface = startSurface;
  const lang = resolveFor(urlLang() ?? readStoredLang(), startSurface);
  BUNDLES_FOR[startSurface].forEach((b) => required.add(b));
  initializing = (async () => {
    try {
      await Promise.all(BUNDLES_FOR[startSurface].map((b) => loadBundle(lang, b)));
      current = lang;
    } catch (e) {
      lastError = e instanceof Error ? e : new Error(String(e));
      current = SOURCE_LANG;
    }
    applyDocumentLanguage(current);
    bump();
  })().finally(() => {
    initializing = null;
  });
  return initializing;
}

/**
 * `?lang=xx` on a link selects that language for the visit without storing it — what the public
 * pages' `hreflang` alternates point at, so a search engine following one gets that language.
 */
function urlLang(): Lang | null {
  try {
    const v = new URLSearchParams(window.location.search).get('lang');
    return isLang(v) ? v : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ translation ---

export type Params = Record<string, string | number>;

/**
 * Keys that had no translation in the language they were asked for. DEV builds expose them as
 * `window.__i18nMissing` for whoever is looking at the page; the build-time guard is
 * `npm run i18n:check`, which fails on any key used in the code that a catalogue lacks.
 */
export const missingKeys = new Set<string>();
const isDev = (() => {
  try {
    return !!import.meta.env?.DEV;
  } catch {
    return false;
  }
})();
if (isDev && typeof window !== 'undefined') (window as unknown as { __i18nMissing: Set<string> }).__i18nMissing = missingKeys;

function interpolate(text: string, params?: Params): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}

/**
 * A key may carry a CONTEXT for when one English string needs two translations — French agrees in
 * gender where English does not: `t('gender::Not specified')` → « Non renseigné », but
 * `t('nationality::Not specified')` → « Non renseignée ». The prefix is never displayed.
 */
const CONTEXT = /^[a-zA-Z][a-zA-Z0-9_-]*::/;
export const sourceText = (key: string): string => key.replace(CONTEXT, '');

function lookup(key: string, lang: Lang): string {
  if (lang === SOURCE_LANG) return sourceText(key);
  const hit = merged[lang]?.[surface]?.[key];
  if (hit !== undefined) return hit;
  if (isDev) missingKeys.add(`${lang}:${key}`);
  return sourceText(key);
}

/** Translate interface text. `{name}` placeholders are filled from `params`. */
export function translate(key: TranslationKey, params?: Params, lang: Lang = current): string {
  return interpolate(lookup(key, lang), params);
}

/** The two English forms of a countable phrase; `{count}` is filled in. */
export interface PluralForms {
  one: TranslationKey;
  other: TranslationKey;
}
const pluralRules = new Map<Lang, Intl.PluralRules>();

/**
 * Plural by the TARGET language's rule, not English's: French treats 0 as singular ("0 étudiant"),
 * so the form is chosen with that language's `Intl.PluralRules` and then translated.
 */
export function plural(count: number, forms: PluralForms, params?: Params, lang: Lang = current): string {
  let rules = pluralRules.get(lang);
  if (!rules) {
    rules = new Intl.PluralRules(intlLocaleOf(lang));
    pluralRules.set(lang, rules);
  }
  const key = rules.select(count) === 'one' ? forms.one : forms.other;
  return translate(key, { count, ...params }, lang);
}

/**
 * Marks an interface string held in a constant (a tab list, a status → label table) so it is
 * type-checked as a key and found by `npm run i18n:check`; returns it unchanged. Translate it
 * where it is rendered: `t(STATUS_LABEL[status])`.
 */
export function msg<K extends TranslationKey>(key: K): K {
  return key;
}

// ------------------------------------------------------------------ formatting ---

const cache = new Map<string, Intl.DateTimeFormat | Intl.NumberFormat>();
function formatter<T extends Intl.DateTimeFormat | Intl.NumberFormat>(kind: 'd' | 'n', lang: Lang, opts: object, make: () => T): T {
  const key = `${kind}|${lang}|${JSON.stringify(opts)}`;
  let f = cache.get(key) as T | undefined;
  if (!f) {
    f = make();
    cache.set(key, f);
  }
  return f;
}

const toDate = (v: Date | string | number): Date | null => {
  // A bare 'YYYY-MM-DD' is a calendar date: parse it as local noon so no timezone shifts the day.
  const d = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T12:00:00`) : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** A date in the interface language (`dateStyle: 'medium'` unless told otherwise). Invalid → ''. */
export function formatDate(value: Date | string | number | null | undefined, opts: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }, lang: Lang = current): string {
  if (value === null || value === undefined || value === '') return '';
  const d = toDate(value);
  if (!d) return '';
  const options: Intl.DateTimeFormatOptions = {
    ...opts,
    ...(Object.prototype.hasOwnProperty.call(opts, 'timeStyle') || Object.prototype.hasOwnProperty.call(opts, 'hour') || Object.prototype.hasOwnProperty.call(opts, 'minute') ? { hour12: false } : {}),
  };
  return formatter('d', lang, options, () => new Intl.DateTimeFormat(intlLocaleOf(lang), options)).format(d);
}

export function formatDateTime(value: Date | string | number | null | undefined, lang: Lang = current): string {
  return formatDate(value, { dateStyle: 'medium', timeStyle: 'short', hour12: false }, lang);
}

export function formatNumber(value: number | null | undefined, opts: Intl.NumberFormatOptions = {}, lang: Lang = current): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '';
  return formatter('n', lang, opts, () => new Intl.NumberFormat(intlLocaleOf(lang), opts)).format(value);
}

/** An amount in `currency` (ISO 4217; the schools invoice in TND). */
export function formatCurrency(value: number | null | undefined, currency = 'TND', lang: Lang = current): string {
  return formatNumber(value, { style: 'currency', currency }, lang);
}

export { intlLocaleOf };

/** Test hook: replace one bundle's loader (e.g. with one that fails). Not used by the app. */
export function __setLoaderForTests(lang: Lang, bundle: Bundle, loader: Loader | undefined): void {
  LOADERS[lang] = { ...(LOADERS[lang] ?? {}), [bundle]: loader };
}

/** Test hook: forget loaded catalogues and state. Not used by the app. */
export function __resetForTests(): void {
  loaded.clear();
  inflight.clear();
  merged = {};
  current = DEFAULT_LANG;
  surface = 'site';
  pending = null;
  lastError = null;
  required.clear();
  required.add('common');
  missingKeys.clear();
  contentVersion = 0;
  statusVersion = 0;
}
