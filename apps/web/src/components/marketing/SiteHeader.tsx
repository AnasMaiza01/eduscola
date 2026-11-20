import { useCallback, useEffect, useRef, useState } from 'react';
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
 * WHY GROUPED MENUS RATHER THAN A "MORE" BUCKET. The first fix put five pages
 * behind a link labelled "Plus". That fits, but it tells a visitor nothing: you
 * cannot decide whether to open "More", so either you open everything or you miss
 * pages. Naming the groups — Solution, Ressources, À propos — means each label
 * predicts what is inside it, which is the only job a navigation label has.
 *
 * The bar was sized at `max-w-6xl` (1152 px; it is `max-w-7xl` since the 2026-11 redesign): the logo takes ~140 px and the right-hand
 * cluster ~410 px, leaving roughly 540 px. Five top-level items at ~84 px each
 * (label + gap) fit with room to spare, where the earlier flat list of six plus
 * "Plus" used all of it.
 *
 * ACCUEIL IS THE LOGO. A separate "Accueil" link beside a logo that already goes
 * home is the redundancy this header exists to remove. The mobile drawer keeps an
 * explicit one, because there the logo is less obviously a control.
 */

interface NavLeaf {
  to: string;
  label: TranslationKey;
  end?: boolean;
}
interface NavGroup {
  /** The trigger label. Must predict its contents — that is the whole point. */
  label: TranslationKey;
  items: NavLeaf[];
}
type NavEntry = NavLeaf | NavGroup;
const isGroup = (e: NavEntry): e is NavGroup => 'items' in e;

/**
 * The desktop bar, in the CDC §6 reading order. Five top-level entries; the three
 * groups carry the nine public pages between them.
 */
const NAV: NavEntry[] = [
  {
    label: msg('Solution'),
    items: [
      { to: '/solution', label: msg('Overview') },
      { to: '/explorer', label: msg('Explore the platform') },
      { to: '/intelligence-qualite-competences', label: msg('Intelligence, quality & competencies') },
      { to: '/migration', label: msg('Migration & integration') },
    ],
  },
  { to: '/modules', label: msg('Modules') },
  { to: '/offres', label: msg('Offers') },
  {
    label: msg('Resources'),
    items: [
      { to: '/ressources', label: msg('Resources') },
      { to: '/blog', label: msg('Blog') },
    ],
  },
  {
    label: msg('About'),
    items: [
      { to: '/a-propos', label: msg('About Neivos') },
      { to: '/partenaires', label: msg('Partners & references') },
      { to: '/contact', label: msg('Contact') },
    ],
  },
];

/** Flattened, for the mobile drawer and the footer — both of which have room. */
export const ALL_PUBLIC_PAGES: NavLeaf[] = NAV.flatMap((e) => (isGroup(e) ? e.items : [e]));

const leafClass = ({ isActive }: { isActive: boolean }) =>
  'whitespace-nowrap text-sm font-medium transition ' +
  (isActive
    ? 'text-brand-700 dark:text-brand-300'
    : 'text-surface-600 hover:text-surface-900 dark:text-surface-300 dark:hover:text-white');

export function SiteHeader() {
  const { t } = useI18n();
  const [mobileOpen, setMobileOpen] = useState(false);
  /** Label of the open group, or null. One at a time — two open panels overlap. */
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  const { pathname } = useLocation();

  const closeAll = useCallback(() => {
    setOpenGroup(null);
    setMobileOpen(false);
  }, []);

  // Navigating must close everything. Without this, following a link inside a
  // panel leaves it hanging over the page you just asked for.
  useEffect(() => {
    closeAll();
  }, [pathname, closeAll]);

  // A menu that only closes via its own trigger is a trap on touch, and one that
  // ignores Escape is a trap for the keyboard.
  useEffect(() => {
    if (!openGroup) return;
    const onPointer = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) setOpenGroup(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenGroup(null);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [openGroup]);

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
    const desktop = window.matchMedia('(min-width: 1280px)');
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

        {/* Desktop navigation appears at `xl` (1280 px), not `lg`. Measured: the
            French bar needs 1253 px, so at 1024 px it pushed the demonstration
            button off-screen and made the whole page scroll sideways. Narrower
            gets the drawer, which is the honest answer for a tablet. Every
            `xl:` in this file is that one breakpoint — move them together. */}
        <nav ref={navRef} className="hidden items-center gap-5 xl:flex" aria-label={t('Main')}>
          {NAV.map((entry) =>
            isGroup(entry) ? (
              <NavGroupMenu
                key={entry.label}
                group={entry}
                open={openGroup === entry.label}
                onToggle={() => setOpenGroup((cur) => (cur === entry.label ? null : entry.label))}
                pathname={pathname}
              />
            ) : (
              <NavLink key={entry.to} to={entry.to} end={entry.end} className={leafClass}>
                {t(entry.label)}
              </NavLink>
            ),
          )}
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
            className="-me-2 grid h-11 w-11 place-items-center rounded-lg text-surface-600 hover:bg-surface-100 xl:hidden dark:text-surface-300 dark:hover:bg-surface-800"
          >
            {mobileOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div id="site-menu" className="border-t border-surface-200 bg-white xl:hidden dark:border-surface-800 dark:bg-surface-900">
          {/* The drawer stays FLAT. Collapsible sections in a drawer add a tap
              before every destination to save vertical space that a scrolling
              panel already has. */}
          <nav
            className="mx-auto max-h-[calc(100dvh-4rem)] max-w-7xl overflow-y-auto overscroll-contain px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3 lg:max-h-[calc(100dvh-4.5rem)] lg:px-8"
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

/**
 * One named group: a trigger plus its panel.
 *
 * The trigger is a BUTTON, not a link. A control that both navigates on click and
 * opens a menu on click cannot do either predictably, and on touch it does the
 * wrong one. The group's own landing page is the first item in the panel instead
 * ("Overview" under Solution), which is reachable in exactly two taps and is
 * never ambiguous.
 */
function NavGroupMenu({
  group,
  open,
  onToggle,
  pathname,
}: {
  group: NavGroup;
  open: boolean;
  onToggle: () => void;
  pathname: string;
}) {
  const { t } = useI18n();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  // The trigger reads as active when the current page is one of its children —
  // otherwise a visitor deep in a group loses all sense of where they are.
  const active = group.items.some((i) => pathname === i.to || pathname.startsWith(`${i.to}/`));

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={onToggle}
        onKeyDown={(e) => {
          // Escape returns focus to the trigger rather than dropping it to the
          // top of the document, which is where an unmanaged close leaves it.
          if (e.key === 'Escape' && open) triggerRef.current?.focus();
        }}
        aria-expanded={open}
        aria-haspopup="true"
        className={
          'inline-flex items-center gap-1 whitespace-nowrap text-sm font-medium transition ' +
          (active || open
            ? 'text-brand-700 dark:text-brand-300'
            : 'text-surface-600 hover:text-surface-900 dark:text-surface-300 dark:hover:text-white')
        }
      >
        {t(group.label)}
        <ChevronDown size={14} className={'transition ' + (open ? 'rotate-180' : '')} />
      </button>

      {open && (
        <div className="absolute start-0 top-full z-50 mt-2.5 w-72 overflow-hidden rounded-xl border border-surface-200 bg-white py-1.5 shadow-elevated dark:border-surface-800 dark:bg-surface-900">
          {group.items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                'block px-4 py-2.5 text-sm transition ' +
                (isActive
                  ? 'bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300'
                  : 'text-surface-600 hover:bg-surface-50 hover:text-surface-900 dark:text-surface-300 dark:hover:bg-surface-800 dark:hover:text-white')
              }
            >
              {t(item.label)}
            </NavLink>
          ))}
        </div>
      )}
    </div>
  );
}
