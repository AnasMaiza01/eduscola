import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, ReactNode } from 'react';
import { Helmet } from 'react-helmet-async';
import { useLocation } from 'react-router-dom';
import { Globe } from 'lucide-react';
import {
  MARKETING_LOCALES, MarketingLocale, PUBLISHABLE_COVERAGE, applyDocumentLocale, isRtl, registerCatalogue,
} from './marketing-locale';
import { startCatalogueTranslate, measureCoverage } from './catalogue-translate';

/**
 * Language handling for the public site (cahier des charges §12).
 *
 * Registers the validated catalogues, applies the chosen locale to the page and
 * to `<html lang>`/`<html dir>`, and emits the per-language SEO metadata §12
 * requires («Chaque langue devra disposer de contenus et de métadonnées SEO
 * propres»): `hreflang` alternates plus `og:locale`.
 *
 * A LOCALE IS ONLY OFFERED WHEN IT IS GOOD ENOUGH. `measureCoverage` reads the
 * live page and the switcher hides any language below the publishable
 * threshold. Arabic ships with the mechanism, the RTL layout and a shell
 * catalogue, and is therefore currently hidden — which is the honest state: §12
 * asks the ARCHITECTURE to permit Arabic, and it does, but publishing a 20 %
 * Arabic page would breach the same section's rule about unvalidated content.
 * Set VITE_LANG_AR=true to expose it once the copy has been written and reviewed
 * by a native speaker.
 *
 * The stored preference is separate from `eduscola.lang` (the DASHBOARD's
 * language, which drives the LLM auto-translator). They are different mechanisms
 * for different surfaces, and sharing one key would make a visitor's marketing
 * choice silently switch the authenticated app to machine translation.
 */

const STORAGE_KEY = 'eduscola.site.lang';
/** §12: «La première version devra être disponible au minimum en français.» */
const DEFAULT_LOCALE: MarketingLocale = 'fr';

/**
 * The catalogues (marketing-fr is ~130 kB of source) load ON DEMAND, not in the entry chunk:
 * the dashboard never uses them (this provider is inert under /dashboard), so a signed-in user
 * no longer downloads the whole public-site French copy on every visit. Public routes wait for
 * them before rendering (App.tsx `publicPage`), so a page still lands already in French — no
 * English flash, and the prerendered HTML is unchanged. A failed load is forgotten so the next
 * navigation retries.
 */
let cataloguesLoading: Promise<void> | null = null;
export function loadMarketingCatalogues(): Promise<void> {
  if (!cataloguesLoading) {
    cataloguesLoading = Promise.all([import('./marketing-fr'), import('./marketing-ar')]).then(([fr, ar]) => {
      registerCatalogue('fr', fr.FR);
      registerCatalogue('ar', ar.AR);
    });
    cataloguesLoading.catch(() => { cataloguesLoading = null; });
  }
  return cataloguesLoading;
}

interface Ctx {
  locale: MarketingLocale;
  setLocale: (l: MarketingLocale) => void;
  /** Locales complete enough to offer, always including the source. */
  available: MarketingLocale[];
  /** Live coverage of the current page, 0…1. Exposed for the e2e gate. */
  coverage: number;
}

const LocaleCtx = createContext<Ctx>({
  locale: DEFAULT_LOCALE,
  setLocale: () => undefined,
  available: ['en', 'fr'],
  coverage: 1,
});

export const useMarketingLocale = () => useContext(LocaleCtx);

function readStored(): MarketingLocale {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v && (MARKETING_LOCALES as readonly string[]).includes(v)) return v as MarketingLocale;
  } catch {
    /* storage blocked */
  }
  return DEFAULT_LOCALE;
}

export function MarketingLocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<MarketingLocale>(readStored);
  const [coverage, setCoverage] = useState(1);
  const rootRef = useRef<HTMLDivElement | null>(null);
  /**
   * This provider wraps the WHOLE app, dashboard included, but everything it
   * does is about the public marketing site. Inside /dashboard it was actively
   * harmful:
   *  - `applyDocumentLocale` + the Helmet `<html lang>` below re-asserted the
   *    MARKETING locale on every Helmet commit, so switching the dashboard to
   *    English flipped `lang` back to `fr` a moment later (i18n.tsx sets it too,
   *    and lost the race).
   *  - `startCatalogueTranslate` ran a MutationObserver + full-tree walk over
   *    the dashboard, re-scanning on every React commit — on a 2 000-row student
   *    list that is a real cost — and any dashboard string that collided with a
   *    marketing catalogue key got rewritten by the wrong translator. The
   *    dashboard has its OWN translator (`startAutoTranslate`, AppShell).
   */
  const { pathname } = useLocation();
  const isDashboard = pathname.startsWith('/dashboard');
  // Flips once the catalogues are registered, so the translation pass below re-runs over
  // anything already on screen (the cookie banner, a header rendered before the page chunk).
  const [catalogueReady, setCatalogueReady] = useState(false);
  useEffect(() => {
    if (isDashboard || catalogueReady) return;
    let live = true;
    loadMarketingCatalogues().then(() => { if (live) setCatalogueReady(true); }).catch(() => undefined);
    return () => { live = false; };
  }, [isDashboard, catalogueReady]);

  const setLocale = useCallback((l: MarketingLocale) => {
    setLocaleState(l);
    try {
      localStorage.setItem(STORAGE_KEY, l);
    } catch {
      /* storage blocked — the choice still applies for this page view */
    }
  }, []);

  useEffect(() => {
    if (isDashboard) return;
    applyDocumentLocale(locale);
    // `startCatalogueTranslate` applies to the CURRENT dom synchronously before
    // returning, so re-running it per navigation (not just per locale change) is
    // what makes a route change land already-translated instead of visibly
    // flashing English for the ~60ms the MutationObserver inside it debounces
    // by. React Router swaps the page under `rootRef` without remounting this
    // provider, so `pathname` has to be a dependency here or a navigation would
    // only ever get caught by that debounced observer.
    const stop = startCatalogueTranslate(rootRef.current, locale);
    // Measure AFTER the pass, so coverage reflects the page as rendered rather
    // than a build-time guess.
    const t = setTimeout(() => setCoverage(measureCoverage(rootRef.current, locale)), 150);
    return () => {
      clearTimeout(t);
      stop();
    };
  }, [locale, isDashboard, pathname, catalogueReady]);

  const available = useMemo(() => {
    const list: MarketingLocale[] = ['fr', 'en'];
    if (import.meta.env.VITE_LANG_AR === 'true') list.push('ar');
    return list;
  }, []);

  const value = useMemo(() => ({ locale, setLocale, available, coverage }), [locale, setLocale, available, coverage]);

  return (
    <LocaleCtx.Provider value={value}>
      {/* §12 per-language SEO metadata. `hreflang` tells a search engine that
          these are the same page in different languages rather than duplicates,
          which is the difference between ranking both and ranking neither. */}
      {!isDashboard && (
        <Helmet>
          <html lang={locale} dir={isRtl(locale) ? 'rtl' : 'ltr'} />
          <meta property="og:locale" content={locale === 'ar' ? 'ar_TN' : locale === 'fr' ? 'fr_FR' : 'en_US'} />
          {available.map((l) => (
            <link
              key={l}
              rel="alternate"
              hrefLang={l}
              href={typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}?lang=${l}` : ''}
            />
          ))}
          <link
            rel="alternate"
            hrefLang="x-default"
            href={typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : ''}
          />
        </Helmet>
      )}
      {/**
       * `h-full` is load-bearing, not cosmetic. index.css gives html/body/#root
       * `height: 100%`, and AppShell's root is `flex h-full`. This div sits
       * BETWEEN them, so while it was unstyled its height resolved to `auto`,
       * every `h-full`/`flex-1` below it lost its definite height, and the
       * dashboard's `<main className="flex-1 overflow-auto">` never became its
       * own scroll region — the BODY scrolled instead, carrying the "sticky"
       * header and the sidebar off the top of every long list in the app.
       */}
      <div ref={rootRef} className="h-full">
        {children}
      </div>
    </LocaleCtx.Provider>
  );
}

/** The language switcher shown in the public header. */
export function LocaleSwitcher({ className = '' }: { className?: string }) {
  const { locale, setLocale, available, coverage } = useMarketingLocale();
  if (available.length < 2) return null;
  return (
    <div className={`flex items-center gap-1 ${className}`} data-no-translate>
      <Globe size={14} className="text-surface-400" aria-hidden="true" />
      {available.map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => setLocale(l)}
          aria-current={l === locale ? 'true' : undefined}
          title={
            l === locale && coverage < PUBLISHABLE_COVERAGE
              ? 'Some of this page is not translated yet.'
              : `Switch to ${l.toUpperCase()}`
          }
          className={`rounded px-1.5 py-0.5 text-xs font-semibold transition ${
            l === locale ? 'bg-brand-600 text-white' : 'text-surface-500 hover:text-surface-900'
          }`}
        >
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
