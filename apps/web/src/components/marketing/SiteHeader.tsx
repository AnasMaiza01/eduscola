import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { ChevronDown, LogIn, Menu, X } from 'lucide-react';
import { Logo } from '../Logo';
import { Button } from '../ui/Button';
import { LocaleSwitcher } from '../../i18n/MarketingLocaleProvider';

/**
 * THE public site header. One component, used by every public page including the
 * homepage.
 *
 * WHY ONE COMPONENT. There used to be two — `MarketingNav` inside LandingPage
 * and `PublicHeader` inside MarketingLayout — and they drifted, exactly as two
 * copies of the same thing do. When the CDC §6 pages were added, they were
 * appended to the homepage's existing anchor list instead of replacing it, which
 * left the header carrying BOTH `#solutions` (a section of the homepage) and
 * `/solution` (a page). A visitor saw "Solutions" and "Solution" side by side and
 * could not tell them apart, because there is no difference worth telling.
 *
 * NAVIGATION BUDGET. The bar is `max-w-6xl` (1152 px). The logo takes ~140 px and
 * the right-hand cluster — language, sign-in, the demonstration button — takes
 * ~410 px, which leaves roughly 540 px. At `text-sm` a French label averages
 * ~60 px plus a 24 px gap, so **six items is the honest maximum**; a seventh
 * wraps the bar onto two lines. Hence six direct links and a "More" menu, rather
 * than cramming and hoping.
 *
 * WHAT IS IN "MORE". The four pages a visitor reaches deliberately rather than
 * while browsing — the publisher, the differentiators, migration, references —
 * plus the blog. They are not less important; they are less frequently the next
 * click, which is the only thing a navigation bar should be ordered by.
 *
 * ANCHORS ARE GONE FROM THE HEADER. `#features`, `#solutions` and `#how` pointed
 * at sections of the homepage. Those sections still exist and still scroll, but a
 * fragment cannot be linked to from elsewhere, indexed separately, or given its
 * own description — and the real pages now cover the same ground.
 */

interface NavItem {
  to: string;
  label: string;
  end?: boolean;
}

/** The six links that earn a place in the bar, in the CDC §6 reading order. */
const PRIMARY: NavItem[] = [
  { to: '/', label: 'Home', end: true },
  { to: '/solution', label: 'Solution' },
  { to: '/modules', label: 'Modules' },
  { to: '/offres', label: 'Offers' },
  { to: '/ressources', label: 'Resources' },
  { to: '/contact', label: 'Contact' },
];

/** Reached deliberately rather than while browsing. Also listed in the footer. */
const SECONDARY: NavItem[] = [
  { to: '/a-propos', label: 'About Neivos' },
  { to: '/intelligence-qualite-competences', label: 'Intelligence, quality & competencies' },
  { to: '/migration', label: 'Migration & integration' },
  { to: '/partenaires', label: 'Partners & references' },
  { to: '/blog', label: 'Blog' },
];

/** Every public page, for the mobile drawer — which has room to be flat. */
export const ALL_PUBLIC_PAGES: NavItem[] = [...PRIMARY.slice(1), ...SECONDARY];

const linkClass = ({ isActive }: { isActive: boolean }) =>
  'text-sm font-medium transition ' +
  (isActive
    ? 'text-brand-700 dark:text-brand-300'
    : 'text-surface-600 hover:text-surface-900 dark:text-surface-300 dark:hover:text-white');

export function SiteHeader() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement | null>(null);
  const { pathname } = useLocation();

  // Navigating must close both menus. Without this, following a link inside the
  // dropdown leaves it hanging open over the page you just asked for.
  useEffect(() => {
    setMobileOpen(false);
    setMoreOpen(false);
  }, [pathname]);

  // A dropdown that only closes by clicking its own trigger is a trap on touch.
  useEffect(() => {
    if (!moreOpen) return;
    const onPointer = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [moreOpen]);

  const moreIsActive = SECONDARY.some((s) => pathname.startsWith(s.to));

  return (
    <header className="sticky top-0 z-40 border-b border-surface-200 bg-white/85 backdrop-blur dark:border-surface-800 dark:bg-surface-900/85">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 lg:px-6">
        {/* shrink-0: flex children shrink by default, and with `w-auto` the
            wordmark was compressed to zero width at 1024 px — the header lost
            its logo entirely before anything else gave way. */}
        <div className="shrink-0">
          <Logo />
        </div>

        {/* Desktop navigation appears at `xl` (1280 px), not `lg`. Measured:
            at 1024 px the six labels, the More menu and the right-hand cluster
            fit only by crushing something — the first casualty was the logo.
            Everything narrower gets the drawer, which is the honest answer for
            a tablet rather than a bar that technically fits. */}
        <nav className="hidden items-center gap-6 xl:flex" aria-label="Main">
          {PRIMARY.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={linkClass}>
              {n.label}
            </NavLink>
          ))}

          <div className="relative" ref={moreRef}>
            <button
              type="button"
              onClick={() => setMoreOpen((v) => !v)}
              aria-expanded={moreOpen}
              aria-haspopup="true"
              className={
                'inline-flex items-center gap-1 text-sm font-medium transition ' +
                (moreIsActive
                  ? 'text-brand-700 dark:text-brand-300'
                  : 'text-surface-600 hover:text-surface-900 dark:text-surface-300 dark:hover:text-white')
              }
            >
              More
              <ChevronDown size={14} className={'transition ' + (moreOpen ? 'rotate-180' : '')} />
            </button>
            {moreOpen && (
              <div className="absolute right-0 top-full z-50 mt-2 w-72 overflow-hidden rounded-xl border border-surface-200 bg-white py-1.5 shadow-elevated dark:border-surface-800 dark:bg-surface-900">
                {SECONDARY.map((s) => (
                  <NavLink
                    key={s.to}
                    to={s.to}
                    className={({ isActive }) =>
                      'block px-4 py-2.5 text-sm transition ' +
                      (isActive
                        ? 'bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300'
                        : 'text-surface-600 hover:bg-surface-50 hover:text-surface-900 dark:text-surface-300 dark:hover:bg-surface-800 dark:hover:text-white')
                    }
                  >
                    {s.label}
                  </NavLink>
                ))}
              </div>
            )}
          </div>
        </nav>

        <div className="flex shrink-0 items-center gap-3">
          {/* A separator before the language toggle. Without it the last nav
              label sat flush against the switcher and read as one word — the
              reported "Contact@FR", where the @ was the switcher's globe icon. */}
          <span className="hidden h-5 w-px bg-surface-200 xl:block dark:bg-surface-700" aria-hidden="true" />
          <LocaleSwitcher className="hidden xl:flex" />
          <Link
            to="/acceder"
            className="hidden items-center gap-1.5 whitespace-nowrap text-sm font-medium text-surface-600 transition hover:text-surface-900 xl:inline-flex dark:text-surface-300 dark:hover:text-white"
          >
            <LogIn size={16} />
            Sign in
          </Link>
          {/* §6: the demonstration button must be more prominent than any other
              access. It is the only filled button in the bar, and it survives
              down to the smallest width. */}
          <Link to="/demo" className="hidden sm:block">
            <Button size="sm" className="whitespace-nowrap">
              Request a demonstration
            </Button>
          </Link>

          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label="Menu"
            aria-expanded={mobileOpen}
            className="grid h-10 w-10 place-items-center rounded-lg text-surface-600 hover:bg-surface-100 xl:hidden dark:text-surface-300 dark:hover:bg-surface-800"
          >
            {mobileOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="border-t border-surface-200 bg-white xl:hidden dark:border-surface-800 dark:bg-surface-900">
          <nav className="mx-auto max-w-6xl px-4 py-3" aria-label="Main">
            <NavLink to="/" end className="block rounded-lg px-3 py-2.5 text-sm font-medium text-surface-700 hover:bg-surface-100 dark:text-surface-200 dark:hover:bg-surface-800">
              Home
            </NavLink>
            {ALL_PUBLIC_PAGES.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                className="block rounded-lg px-3 py-2.5 text-sm font-medium text-surface-700 hover:bg-surface-100 dark:text-surface-200 dark:hover:bg-surface-800"
              >
                {n.label}
              </NavLink>
            ))}
            <div className="my-2 h-px bg-surface-200 dark:bg-surface-700" />
            <NavLink to="/acceder" className="block rounded-lg px-3 py-2.5 text-sm font-medium text-surface-700 hover:bg-surface-100 dark:text-surface-200 dark:hover:bg-surface-800">
              Sign in
            </NavLink>
            <div className="flex items-center justify-between gap-3 px-3 pt-3">
              <LocaleSwitcher />
              <Link to="/demo" className="sm:hidden">
                <Button size="sm" className="whitespace-nowrap">
                  Request a demonstration
                </Button>
              </Link>
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}
