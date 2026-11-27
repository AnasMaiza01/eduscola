import { Fragment, ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Check, ChevronDown, Loader2 } from 'lucide-react';
import { LANGUAGES, Lang, Surface, languagesFor } from './i18n/config';
import {
  Params, PluralForms, changeLanguage, formatCurrency, formatDate, formatDateTime, formatNumber, getContentVersion,
  getLanguage, getLastError, getPendingLanguage, getStatusVersion, msg, plural, subscribe, translate,
} from './i18n/runtime';
import type { TranslationKey } from './i18n/locales/keys';

/**
 * React binding of the i18n runtime (`./i18n/runtime.ts`) — the ONE translation system of the web
 * app, dashboard and public site alike.
 *
 *   const { t, plural, rich, formatDate } = useI18n();
 *   t('Add Student')                                   → « Ajouter un étudiant »
 *   t('Showing {shown} of {total}', { shown, total })  → « {shown} sur {total} affichés »
 *   plural(n, { one: '{count} student', other: '{count} students' })
 *   rich('Read the <terms>terms</terms>.', { terms: (c) => <Link to="/cgu">{c}</Link> })
 *
 * `t()` takes interface text the code wrote, never a record: a student's name, a course title or
 * an API message is rendered as it is. A known enum is translated through a `msg()` table.
 * Switching language re-renders translated text in place — no reload, no refetch, no DOM rewrite.
 */

export type { Lang, Surface } from './i18n/config';
export type { TranslationKey } from './i18n/locales/keys';
export { msg };

export type RichValues = Record<string, ReactNode | ((chunk: ReactNode) => ReactNode)>;

const RICH = /<(\w+)>([\s\S]*?)<\/\1>|\{(\w+)\}/g;

/** Render a translated string whose `<tag>…</tag>` and `{name}` slots are filled with React content. */
export function renderRich(text: string, values: RichValues): ReactNode {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(RICH)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    if (m[1] !== undefined) {
      const slot = values[m[1]];
      const inner = renderRich(m[2], values);
      out.push(<Fragment key={i++}>{typeof slot === 'function' ? slot(inner) : inner}</Fragment>);
    } else {
      const v = values[m[3]];
      out.push(v === undefined ? m[0] : <Fragment key={i++}>{typeof v === 'function' ? v(null) : v}</Fragment>);
    }
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out.length === 1 ? out[0] : out;
}

export interface I18n {
  lang: Lang;
  /** Switch language (validates, loads the catalogues, then flips; never reloads the page). */
  setLang: (lang: Lang) => void;
  t: (key: TranslationKey, params?: Params) => string;
  plural: (count: number, forms: PluralForms, params?: Params) => string;
  rich: (key: TranslationKey, values: RichValues) => ReactNode;
  formatDate: (value: Date | string | number | null | undefined, opts?: Intl.DateTimeFormatOptions) => string;
  formatDateTime: (value: Date | string | number | null | undefined) => string;
  formatNumber: (value: number | null | undefined, opts?: Intl.NumberFormatOptions) => string;
  formatCurrency: (value: number | null | undefined, currency?: string) => string;
}

const setLang = (lang: Lang): void => {
  // A failed switch leaves the language as it was; the switcher shows the error.
  changeLanguage(lang).catch(() => undefined);
};

/**
 * The current language and its translators. Re-renders only when what `t()` returns changes —
 * `t` keeps its identity otherwise, so it is safe in effect and memo dependencies.
 */
export function useI18n(): I18n {
  const version = useSyncExternalStore(subscribe, getContentVersion, getContentVersion);
  return useMemo(() => {
    const lang = getLanguage();
    return {
      lang,
      setLang,
      t: (key, params) => translate(key, params, lang),
      plural: (count, forms, params) => plural(count, forms, params, lang),
      rich: (key, values) => renderRich(translate(key, undefined, lang), values),
      formatDate: (value, opts) => formatDate(value, opts, lang),
      formatDateTime: (value) => formatDateTime(value, lang),
      formatNumber: (value, opts) => formatNumber(value, opts, lang),
      formatCurrency: (value, currency) => formatCurrency(value, currency, lang),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` IS the dependency: it changes with the language/catalogues
  }, [version]);
}

/**
 * Kept as the place the app tree declares i18n (App.tsx). The state lives in the runtime store,
 * initialised before the first render by `initI18n()` in main.tsx, so there is nothing to provide.
 */
export function I18nProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

/** The language switcher — the dashboard header (`surface="app"`) and the public site header (`surface="site"`). */
export function LanguageSwitcher({ surface = 'app', className = '' }: { surface?: Surface; className?: string }) {
  const { lang, t } = useI18n();
  useSyncExternalStore(subscribe, getStatusVersion, getStatusVersion);
  const pending = getPendingLanguage();
  const error = getLastError();
  const offered = languagesFor(surface);
  if (offered.length < 2) return null;
  return (
    <div
      role="group"
      aria-label={t('Language')}
      title={error ? t('That language could not be loaded. Check your connection and try again.') : undefined}
      className={`flex items-center overflow-hidden rounded-lg border text-xs font-bold ${
        error ? 'border-red-300 dark:border-red-500/40' : 'border-surface-200 dark:border-surface-700'
      } ${className}`}
    >
      {offered.map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          // The visible code first, then the language's own name: a voice-control user
          // says what they see ("FR"), a screen-reader user hears which language it is.
          aria-label={`${l.toUpperCase()} · ${LANGUAGES[l].nativeName}`}
          aria-pressed={lang === l}
          disabled={pending !== null}
          onClick={() => setLang(l)}
          className={
            'flex items-center gap-1 px-2 py-1.5 uppercase transition disabled:cursor-wait ' +
            (lang === l ? 'bg-brand-600 text-white' : 'text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800')
          }
        >
          {pending === l && <Loader2 size={11} className="animate-spin" aria-hidden="true" />}
          {surface === 'site' && <span className="text-sm leading-none" aria-hidden="true">{LANGUAGES[l].flag}</span>}
          {l}
        </button>
      ))}
    </div>
  );
}

/**
 * The public header's language menu: the current language as flag + code, opening a list of
 * flag + native name. A menu rather than the segmented control because it stays the same width
 * however many languages the site offers, which is what lets it sit in the header's first row
 * at 1024 px. `compact` drops the code from the trigger (flag + chevron) where even that is tight.
 */
export function LanguageMenu({
  className = '',
  compactBelowXl = false,
  compact = false,
}: {
  className?: string;
  compactBelowXl?: boolean;
  /** The flag alone at every width (the public header of the 2026-11-27 design has no room for the code). */
  compact?: boolean;
}) {
  const { lang, t } = useI18n();
  useSyncExternalStore(subscribe, getStatusVersion, getStatusVersion);
  const pending = getPendingLanguage();
  const error = getLastError();
  const offered = languagesFor('site');
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (offered.length < 2) return null;
  const shown = pending ?? lang;
  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={`${t('Language')} · ${LANGUAGES[lang].nativeName}`}
        title={error ? t('That language could not be loaded. Check your connection and try again.') : undefined}
        className={
          'inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-bold uppercase text-surface-700 transition hover:border-brand-400 dark:text-surface-200 dark:hover:border-brand-500 ' +
          (error ? 'border-red-300 dark:border-red-500/40' : 'border-surface-300 dark:border-surface-700')
        }
      >
        {pending ? (
          <Loader2 size={14} className="animate-spin" aria-hidden="true" />
        ) : (
          <span className="text-base leading-none" aria-hidden="true">{LANGUAGES[shown].flag}</span>
        )}
        <span className={compact ? 'hidden' : compactBelowXl ? 'hidden xl:inline' : ''}>{shown}</span>
        <ChevronDown size={13} className={'text-surface-400 transition ' + (open ? 'rotate-180' : '')} aria-hidden="true" />
      </button>

      {open && (
        <div className="absolute end-0 top-full z-50 mt-2 min-w-[11rem] overflow-hidden rounded-xl border border-surface-200 bg-white p-1 shadow-elevated dark:border-surface-800 dark:bg-surface-900">
          {offered.map((l) => (
            <button
              key={l}
              type="button"
              lang={l}
              aria-pressed={lang === l}
              disabled={pending !== null}
              onClick={() => {
                setLang(l);
                setOpen(false);
              }}
              className={
                'flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-start text-sm transition disabled:cursor-wait ' +
                (lang === l
                  ? 'bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300'
                  : 'text-surface-700 hover:bg-surface-50 dark:text-surface-200 dark:hover:bg-surface-800')
              }
            >
              <span className="text-lg leading-none" aria-hidden="true">{LANGUAGES[l].flag}</span>
              <span className="flex-1">{LANGUAGES[l].nativeName}</span>
              <span className="text-xs font-bold uppercase text-surface-400">{l}</span>
              {lang === l && <Check size={14} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
