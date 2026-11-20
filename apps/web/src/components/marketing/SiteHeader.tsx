import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { ChevronDown, LogIn, Menu, X } from 'lucide-react';
import { Logo } from '../Logo';
import { NeivosLogo, NEIVOS_URL } from '../NeivosLogo';
import { LocaleSwitcher } from '../../i18n/MarketingLocaleProvider';
import { msg, useI18n, type TranslationKey } from '../../i18n';

/**
 * THE public site header. One component, used by every public page including the
 * homepage.
 *
 * WHY ONE COMPONENT. There used to be two — `MarketingNav` inside LandingPage
 * and `PublicHeader` inside MarketingLayout — and they drifted, exactly as two
 * copies of the same thing do. When the CDC §6 pages were added, they were
 * appended to the homepage's existing anchor list instead of replacing it, which
 * left the header carrying BOTH `#solutions` (a section of the homepage) and
 * `/solution` (a page).
 *
 * THREE LINKS, THEN A SECOND BAR (owner request, 2026-11-20). The bar carries
 * the three pages a visitor needs first — Solution, Modules, Offers — and a
 * "More" toggle. The toggle does not open a dropdown: it unfolds a second bar
 * under the header holding every other page, and folds it again. That keeps the
 * first row short enough to appear from `lg` (1024 px) with the credit, the
 * sign-in button and the demonstration button all still in it.
 *
 * ACCUEIL IS THE LOGO. A separate "Accueil" link beside a logo that already goes
 * home is redundant. The mobile drawer keeps an explicit one, because there the
 * logo is less obviously a control.
 */

interface NavLeaf {
  to: string;
  label: TranslationKey;
}

/** The first row: the three pages that matter most. Keep it at three. */
const PRIMARY: NavLeaf[] = [
  { to: '/solution', label: msg('Solution') },
  { to: '/modules', label: msg('Modules') },
  { to: '/offres', label: msg('Offers') },
];

/** The second bar, unfolded by "More": everything else, in reading order. */
const SECONDARY: NavLeaf[] = [
  { to: '/explorer', label: msg('Explore the platform') },
  { to: '/intelligence-qualite-competences', label: msg('Intelligence, quality & competencies') },
  { to: '/migration', label: msg('Migration & integration') },
  { to: '/ressources', label: msg('Resources') },
  { to: '/blog', label: msg('Blog') },
  { to: '/a-propos', label: msg('About Neivos') },
  { to: '/partenaires', label: msg('Partners & references') },
  { to: '/contact', label: msg('Contact') },
];

/** Every page, for the mobile drawer and the footer — both of which have room. */
export const ALL_PUBLIC_PAGES: NavLeaf[] = [...PRIMARY, ...SECONDARY];

const onSecondaryPage = (pathname: string) =>
  SECONDARY.some((p) => pathname === p.to || pathname.startsWith(`${p.to}/`));

const leafClass = ({ isActive }: { isActive: boolean }) =>
  'whitespace-nowrap text-sm font-medium transition ' +
  (isActive
    ? 'text-brand-700 dark:text-brand-300'
    : 'text-surface-600 hover:text-surface-900 dark:text-surface-300 dark:hover:text-white');

export function SiteHeader() {
  const { t } = useI18n();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { pathname } = useLocation();
  // The second bar. It starts unfolded on one of ITS pages, or a visitor landing
  // there would see no trace of where they are; after that it is the visitor's
  // toggle, and navigating does not fold it back under their cursor.
  const [moreOpen, setMoreOpen] = useState(() => onSecondaryPage(pathname));

  // Navigating must close the drawer, or it hangs over the page just asked for.
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  // The open drawer covers the page, so the page must not scroll behind it (a
  // swipe moved the content under the menu), Escape must close it, and it must
  // not survive a rotation into the desktop bar's width.
  useEffect(() => {
    if (!mobileOpen) return;
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    const desktop = window.matchMedia('(min-width: 1024px)');
    const onWide = () => {
      if (desktop.matches) setMobileOpen(false);
    };
    document.addEventListener('keydown', onKey);
    desktop.addEventListener('change', onWide);
    return () => {
      root.style.overflow = previous;
      document.removeEventListener('keydown', onKey);
      desktop.removeEventListener('change', onWide);
    };
  }, [mobileOpen]);

  return (
    <header className="site-ui sticky top-0 z-40 border-b border-navy-100 bg-white/85 backdrop-blur-md dark:border-surface-800 dark:bg-surface-900/85">
      {/* First focusable element of every public page: jump past the navigation. */}
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-3 focus:z-50 focus:rounded-full focus:bg-navy-950 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        {t('Skip to content')}
      </a>
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-5 lg:h-[4.5rem] lg:px-8">
        {/* shrink-0: flex children shrink by default, and with `w-auto` the
            wordmark was compressed to zero width at 1024 px — the header lost
            its logo entirely before anything else gave way. */}
        <div className="flex shrink-0 items-center gap-2.5">
          {/* Compact lockup, no tagline: at this height the tagline would be 4px tall. */}
          <Logo priority className="h-8 w-auto lg:h-9" />
          {/* Combined brand header (EduScola + Neivos): EduScola stays the
              primary mark — this is a divider + a subtle credit, not a second
              logo competing for attention. Hidden below `sm` where the bar is
              already tight for the wordmark alone. */}
          <span className="hidden h-6 w-px bg-surface-200 md:block dark:bg-surface-700" aria-hidden="true" />
          <a
            href={NEIVOS_URL}
            target="_blank"
            rel="noreferrer noopener"
            className="hidden items-center gap-1.5 rounded-full border border-surface-200 px-2.5 py-1 text-xs font-medium text-surface-500 transition hover:border-brand-300 hover:text-surface-700 md:inline-flex dark:border-surface-700 dark:text-surface-400 dark:hover:text-surface-200"
          >
            <NeivosLogo wordmark={false} markClassName="h-3.5 w-3.5" />
            {t('by Neivos')}
          </a>
        </div>

        {/* Desktop navigation from `lg`. Three links and the toggle measure
            ~270 px in French, which leaves room at 1024 px for everything but
            the language switcher — that one moves to the end of the second bar
            below xl. */}
        <nav className="hidden items-center gap-5 lg:flex" aria-label={t('Main')}>
          {PRIMARY.map((p) => (
            <NavLink key={p.to} to={p.to} className={leafClass}>
              {t(p.label)}
            </NavLink>
          ))}
          {/* A BUTTON that folds/unfolds the second bar. It reads as active when
              the current page lives there, so a folded bar still says where
              you are. */}
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            aria-expanded={moreOpen}
            aria-controls="site-more"
            className={
              'inline-flex items-center gap-1 whitespace-nowrap text-sm font-medium transition ' +
              (moreOpen || onSecondaryPage(pathname)
                ? 'text-brand-700 dark:text-brand-300'
                : 'text-surface-600 hover:text-surface-900 dark:text-surface-300 dark:hover:text-white')
            }
          >
            {t('More')}
            <ChevronDown size={14} className={'transition ' + (moreOpen ? 'rotate-180' : '')} />
          </button>
        </nav>

        <div className="flex shrink-0 items-center gap-2.5">
          {/* A separator before the language toggle. Without it the last nav
              label sat flush against the switcher and read as one word — the
              reported "Contact@FR", where the @ was the switcher's globe icon. */}
          <span className="hidden h-5 w-px bg-surface-200 xl:block dark:bg-surface-700" aria-hidden="true" />
          <LocaleSwitcher className="hidden xl:flex" />
          {/* The sign-in button is in the bar at EVERY width — it used to exist
              only from xl, so a laptop or a phone had to open the menu to find
              it. Below md it is its icon alone (the bar has ~50 px to spare on
              a phone); it stays outlined so the demonstration button remains
              the only filled one (§6). */}
          <Link
            to="/acceder"
            aria-label={t('Sign in')}
            className="inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-surface-300 px-2.5 text-sm font-medium text-surface-700 transition hover:border-brand-400 hover:text-brand-700 md:px-3.5 dark:border-surface-700 dark:text-surface-200 dark:hover:border-brand-500 dark:hover:text-brand-300"
          >
            <LogIn size={16} />
            <span className="hidden md:inline">{t('Sign in')}</span>
          </Link>
          {/* §6: the demonstration button must be more prominent than any other
              access. It is the only filled button in the bar. */}
          <Link
            to="/demo"
            className="hidden h-10 items-center whitespace-nowrap rounded-full bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700 sm:inline-flex"
          >
            {t('Request a demonstration')}
          </Link>

          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label={t('Menu')}
            aria-expanded={mobileOpen}
            aria-controls="site-menu"
            className="-me-2 grid h-11 w-11 place-items-center rounded-lg text-surface-600 hover:bg-surface-100 lg:hidden dark:text-surface-300 dark:hover:bg-surface-800"
          >
            {mobileOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>

      {/* The second bar. Desktop only (the drawer already lists every page),
          wraps onto a second line rather than scroll sideways. */}
      {moreOpen && (
        <nav
          id="site-more"
          aria-label={t('More')}
          className="hidden border-t border-surface-200/80 lg:block dark:border-surface-800"
        >
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-6 gap-y-1 px-8 py-2.5">
            {SECONDARY.map((p) => (
              <NavLink key={p.to} to={p.to} className={leafClass}>
                {t(p.label)}
              </NavLink>
            ))}
            <LocaleSwitcher className="xl:hidden" />
          </div>
        </nav>
      )}

      {mobileOpen && (
        <div id="site-menu" className="border-t border-surface-200 bg-white lg:hidden dark:border-surface-800 dark:bg-surface-900">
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
                to="/demo"
                className="inline-flex h-10 items-center whitespace-nowrap rounded-full bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700 sm:hidden"
              >
                {t('Request a demonstration')}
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
