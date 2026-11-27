import { ReactNode, useEffect } from 'react';
import { Helmet } from 'react-helmet-async';
import { useLocation } from 'react-router-dom';
import { DEFAULT_LANG, Lang, dirOf, languagesFor, localizedPath } from './config';
import { enterSurface } from './runtime';
import { LanguageMenu, LanguageSwitcher, useI18n } from '../i18n';

/**
 * The public site's language concerns (cahier des charges §12) on top of the shared i18n
 * runtime — it no longer translates anything itself.
 *
 * - Tells the runtime which SURFACE is on screen, so a language the dashboard does not offer
 *   (Arabic, site-only behind VITE_LANG_AR) falls back to French there instead of rendering
 *   untranslated.
 * - Emits the per-language SEO metadata §12 requires: `hreflang` alternates (each points at
 *   `localizedPath()`: the clean URL for French, `?lang=xx` for the others) and `og:locale`.
 *
 * Translation itself is `t()` against the validated catalogues in `locales/<lang>/marketing.ts`.
 * The old DOM-rewriting catalogue translator also rewrote records (a programme or blog title
 * that happened to equal a catalogue key), which is why it is gone.
 */

const OG_LOCALE: Record<Lang, string> = { fr: 'fr_FR', en: 'en_US', ar: 'ar_TN' };

/** `{ locale, setLocale, available }` — the language state, for public pages that send it with a form. */
export function useMarketingLocale() {
  const { lang, setLang } = useI18n();
  return { locale: lang, setLocale: setLang, available: languagesFor('site') };
}

export function MarketingLocaleProvider({ children }: { children: ReactNode }) {
  const { lang } = useI18n();
  const { pathname } = useLocation();
  const isDashboard = pathname.startsWith('/dashboard');

  useEffect(() => {
    enterSurface(isDashboard ? 'app' : 'site');
  }, [isDashboard]);

  const available = languagesFor('site');
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return (
    <>
      {!isDashboard && (
        <Helmet>
          <html lang={lang} dir={dirOf(lang)} />
          <meta property="og:locale" content={OG_LOCALE[lang]} />
          {available
            .filter((l) => l !== lang)
            .map((l) => (
              <meta key={`og-${l}`} property="og:locale:alternate" content={OG_LOCALE[l]} />
            ))}
          {available.map((l) => (
            <link key={l} rel="alternate" hrefLang={l} href={`${origin}${localizedPath(pathname, l)}`} />
          ))}
          <link rel="alternate" hrefLang="x-default" href={`${origin}${localizedPath(pathname, DEFAULT_LANG)}`} />
        </Helmet>
      )}
      {/*
       * `h-full` is load-bearing, not cosmetic. index.css gives html/body/#root `height: 100%`, and
       * AppShell's root is `flex h-full`. This div sits BETWEEN them; unstyled, its height resolved
       * to `auto`, every `h-full`/`flex-1` below it lost its definite height, and the dashboard's
       * `<main className="flex-1 overflow-auto">` never became its own scroll region.
       */}
      <div className="h-full">{children}</div>
    </>
  );
}

/** The language switcher shown in the public header. */
export function LocaleSwitcher({ className = '' }: { className?: string }) {
  return <LanguageSwitcher surface="site" className={className} />;
}

/** The header's own, flag-led language menu (see `LanguageMenu`). */
export function LocaleMenu(props: { className?: string; compactBelowXl?: boolean; compact?: boolean }) {
  return <LanguageMenu {...props} />;
}
