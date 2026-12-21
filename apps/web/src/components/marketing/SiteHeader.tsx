import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { Building2, LogIn, Menu, X } from 'lucide-react';
import { Logo } from '../Logo';
import { LocaleMenu, LocaleSwitcher } from '../../i18n/MarketingLocaleProvider';
import { msg, useI18n, type TranslationKey } from '../../i18n';

/**
 * THE public site header. One component, used by every public page including the
 * homepage.
 *
 * WHY ONE COMPONENT. There used to be two — `MarketingNav` inside LandingPage
 * and `PublicHeader` inside MarketingLayout — and they drifted, exactly as two
 * copies of the same thing do.
 *
 * THE DESIGN'S MENU (new_design, 2026-11-27 — owner request "make the landing page
 * more similar to the design", which supersedes the 2026-11-20 "three links +
 * More" bar): logo, the eight sections of the site inline with the active one
 * underlined, then "Se connecter" (outlined) and the demonstration (filled — §6:
 * it must be the most visible access). The design's menu points at anchors of a
 * one-page mock-up; here each entry is the real page for that section.
 *
 * The full row needs ~1220 px in French, so it shows from `xl`; from `md` to `xl`
 * the same entries are a second row under the bar, and on a phone the burger
 * opens a drawer with every page. The sign-in label shows from 1320 px
 * (the design's own breakpoint), its icon alone below.
 */

interface NavLeaf {
  to: string;
  label: TranslationKey;
}

/** The design's menu, in its order. */
const MENU: NavLeaf[] = [
  { to: '/', label: msg('Home') },
  { to: '/solution', label: msg('Solution') },
  { to: '/modules', label: msg('Modules') },
  { to: '/intelligence-qualite-competences', label: msg('AI & Quality') },
  { to: '/migration', label: msg('Migration') },
  { to: '/offres', label: msg('Offers') },
  { to: '/ressources', label: msg('Resources') },
  { to: '/a-propos', label: msg('About') },
];

/** Pages outside the menu: in the drawer, the home page's site map and the footer. */
const MORE: NavLeaf[] = [
  { to: '/explorer', label: msg('Explore the platform') },
  { to: '/partenaires', label: msg('Partners & references') },
  { to: '/blog', label: msg('Blog') },
  { to: '/contact', label: msg('Contact') },
  { to: '/demo', label: msg('Request a demonstration') },
];

/** Every page but the home page, for the mobile drawer. */
export const ALL_PUBLIC_PAGES: NavLeaf[] = [...MENU.slice(1), ...MORE];

const menuClass = ({ isActive }: { isActive: boolean }) =>
  'relative flex items-center whitespace-nowrap px-[7px] py-2 text-[0.8125rem] transition min-[1320px]:px-[11px] ' +
  (isActive
    ? "font-semibold text-brand-600 after:absolute after:inset-x-[7px] after:-bottom-[14px] after:h-[2.5px] after:rounded-sm after:bg-brand-600 after:content-[''] min-[1320px]:after:inset-x-[11px] dark:text-brand-300"
    : 'font-medium text-navy-900 hover:text-brand-600 dark:text-surface-300 dark:hover:text-white');

/** The md–xl bar under the header: the desktop entry, underline on the bar's bottom edge. */
const subnavClass = ({ isActive }: { isActive: boolean }) =>
  'relative flex h-full shrink-0 items-center whitespace-nowrap px-[7px] text-[0.8125rem] transition lg:px-[9px] ' +
  (isActive
    ? "font-semibold text-brand-600 after:absolute after:inset-x-[7px] after:bottom-0 after:h-[2.5px] after:rounded-sm after:bg-brand-600 after:content-[''] lg:after:inset-x-[9px] dark:text-brand-300"
    : 'font-medium text-navy-900 hover:text-brand-600 dark:text-surface-300 dark:hover:text-white');

export function SiteHeader() {
  const { t } = useI18n();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { pathname } = useLocation();

  // Navigating must close the drawer, or it hangs over the page just asked for.
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  // The open drawer covers the page, so the page must not scroll behind it (a
  // swipe moved the content under the menu), Escape must close it, and it must
  // not survive a rotation into the width where the menu is a bar (md).
  useEffect(() => {
    if (!mobileOpen) return;
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    const wide = window.matchMedia('(min-width: 768px)');
    const onWide = () => {
      if (wide.matches) setMobileOpen(false);
    };
    document.addEventListener('keydown', onKey);
    wide.addEventListener('change', onWide);
    return () => {
      root.style.overflow = previous;
      document.removeEventListener('keydown', onKey);
      wide.removeEventListener('change', onWide);
    };
  }, [mobileOpen]);

  return (
    <header className="site-ui sticky top-0 z-40 border-b border-navy-100 bg-white dark:border-surface-800 dark:bg-surface-900">
      {/* First focusable element of every public page: jump past the navigation. */}
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-3 focus:z-50 focus:rounded-full focus:bg-navy-950 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        {t('Skip to content')}
      </a>
      <div className="mx-auto flex h-16 max-w-[1320px] items-center gap-4 px-5 lg:px-7">
        {/* shrink-0 (kept from the wrapper this replaced): with `w-auto` the wordmark
            was compressed to zero width at 1024 px. Compact lockup, no tagline: at
            this height the tagline would be 5px tall. The design's header carries the
            logo alone — Neivos is credited in the footer. */}
        <Logo priority className="h-9 w-auto shrink-0 lg:h-10" />

        <nav className="ms-auto hidden items-center xl:flex" aria-label={t('Main')}>
          {MENU.map((p) => (
            <NavLink key={p.to} to={p.to} end={p.to === '/'} className={menuClass}>
              {t(p.label)}
            </NavLink>
          ))}
        </nav>

        <div className="ms-auto flex shrink-0 items-center gap-2.5 xl:ms-0">
          {/* The language menu is in the first row from 380 px (narrower
              phones keep it in the drawer only); its trigger is the flag alone. The full French row at 1280 px leaves ~40 px to spare:
              re-measure before adding to it. */}
          <LocaleMenu className="hidden min-[380px]:block" compact />
          {/* The sign-in button is in the bar at EVERY width — it used to exist
              only from xl, so a laptop or a phone had to open the menu to find
              it. Below 1320 px it is its icon alone, as in the design; it stays outlined so the registration button remains
              the only filled one (§6). */}
          <Link
            to="/acceder"
            aria-label={t('Sign in')}
            className="inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[9px] border-[1.5px] border-navy-900 px-2.5 font-display text-[0.8125rem] font-semibold text-navy-900 transition hover:bg-brand-50 min-[1320px]:px-3.5 dark:border-surface-600 dark:text-surface-100 dark:hover:bg-surface-800"
          >
            <LogIn size={16} />
            <span className="hidden min-[1320px]:inline">{t('Sign in')}</span>
          </Link>
          {/* The one filled button in the bar: buying online is the primary path.
              The demonstration stays in the drawer, the footer and the pages. */}
          <Link
            to="/register"
            className="hidden h-10 items-center gap-2 whitespace-nowrap rounded-[9px] bg-brand-600 px-4 font-display text-[0.8125rem] font-semibold text-white shadow-[0_4px_12px_rgb(var(--brand-600)/0.28)] transition hover:bg-brand-700 sm:inline-flex"
          >
            <Building2 size={15} aria-hidden="true" /> {t('Create your institution')}
          </Link>

          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label={t('Menu')}
            aria-expanded={mobileOpen}
            aria-controls="site-menu"
            className="-me-2 grid h-11 w-11 place-items-center rounded-lg text-surface-600 hover:bg-surface-100 md:hidden dark:text-surface-300 dark:hover:bg-surface-800"
          >
            {mobileOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>

      {/* From `md` to `xl` the menu does not fit beside the logo, so it is a
          second row under the bar, always visible: the same eight entries as
          the desktop row, no burger and no panel over the page (a full-width
          sheet, then a dropdown, both hid the page on a laptop). It scrolls
          sideways if a longer translation ever overflows. The header is taller
          here, so index.css adds scroll padding for anchors (#site-subnav). */}
      <nav
        id="site-subnav"
        className="hidden border-t border-navy-100 md:block xl:hidden dark:border-surface-800"
        aria-label={t('Main')}
      >
        <div className="mx-auto flex h-11 max-w-[1320px] items-center overflow-x-auto px-[13px] [scrollbar-width:none] lg:px-[19px]">
          {MENU.map((p) => (
            <NavLink key={p.to} to={p.to} end={p.to === '/'} className={subnavClass}>
              {t(p.label)}
            </NavLink>
          ))}
        </div>
      </nav>

      {mobileOpen && (
        <div id="site-menu" className="border-t border-surface-200 bg-white md:hidden dark:border-surface-800 dark:bg-surface-900">
          {/* The drawer stays FLAT. Collapsible sections in a drawer add a tap
              before every destination to save vertical space that a scrolling
              panel already has. */}
          <nav
            className="mx-auto max-h-[calc(100dvh-4rem)] max-w-7xl overflow-y-auto overscroll-contain px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3"
            aria-label={t('Main')}>
            <NavLink to="/" end className={mobileLink}>
              {t('Home')}
            </NavLink>
            {ALL_PUBLIC_PAGES.map((n) => (
              <NavLink key={n.to} to={n.to} className={mobileLink}>
                {t(n.label)}
              </NavLink>
            ))}
            <div className="my-2 h-px bg-surface-200 dark:bg-surface-700" />
            <NavLink to="/acceder" className={mobileLink}>
              {t('Sign in')}
            </NavLink>
            <div className="flex flex-wrap items-center justify-between gap-3 px-3 pt-3">
              <LocaleSwitcher />
              <Link
                to="/register"
                className="inline-flex h-10 items-center whitespace-nowrap rounded-[9px] bg-brand-600 px-4 font-display text-[0.8125rem] font-semibold text-white transition hover:bg-brand-700 sm:hidden"
              >
                {t('Create your institution')}
              </Link>
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}

const mobileLink =
  'block rounded-lg px-3 py-2.5 text-sm font-medium text-surface-700 hover:bg-surface-100 dark:text-surface-200 dark:hover:bg-surface-800';
