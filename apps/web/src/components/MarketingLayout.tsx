import { ReactNode, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { GraduationCap, LogIn, Menu, X } from 'lucide-react';
import { SiteStructuredData } from './StructuredData';
import { LocaleSwitcher } from '../i18n/MarketingLocaleProvider';

/**
 * Public marketing chrome — a sticky header + footer wrapping the public pages
 * (Programs, Blog, Contact, About). The homepage (LandingPage) keeps its own
 * bespoke hero header but links to the same routes, so navigation is consistent.
 */

/**
 * The main menu of cahier des charges §6 — nine pages plus Contact, in the
 * order the CDC lists them. Only the first five fit a header at this width, so
 * the rest live in the footer; the ordering here IS the CDC's, so a page added
 * later goes in its numbered position rather than at the end.
 */
const NAV = [
  { to: '/', label: 'Home', end: true },
  { to: '/solution', label: 'Solution' },
  { to: '/modules', label: 'Modules' },
  { to: '/offres', label: 'Offers' },
  { to: '/ressources', label: 'Resources' },
  { to: '/contact', label: 'Contact' },
];

/** The full §6 menu, for the mobile drawer and the footer. */
const ALL_PAGES = [
  { to: '/solution', label: 'Solution' },
  { to: '/modules', label: 'Modules' },
  { to: '/intelligence-qualite-competences', label: 'Intelligence, quality & competencies' },
  { to: '/migration', label: 'Migration & integration' },
  { to: '/partenaires', label: 'Partners & references' },
  { to: '/offres', label: 'Offers' },
  { to: '/ressources', label: 'Resources' },
  { to: '/a-propos', label: 'About Neivos' },
  { to: '/contact', label: 'Contact' },
];

export function PublicHeader() {
  const [open, setOpen] = useState(false);
  const linkClass = ({ isActive }: { isActive: boolean }) =>
    'text-sm font-medium transition ' + (isActive ? 'text-brand-700 dark:text-brand-300' : 'text-surface-600 hover:text-surface-900 dark:text-surface-300 dark:hover:text-white');

  return (
    <header className="sticky top-0 z-40 border-b border-surface-200 bg-white/80 backdrop-blur dark:border-surface-800 dark:bg-surface-900/80">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
        <Link to="/" className="flex items-center gap-2">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-brand-600 text-white">
            <GraduationCap size={20} />
          </div>
          <span className="text-lg font-bold tracking-tight">eduscola</span>
        </Link>

        <nav className="hidden items-center gap-6 md:flex">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={linkClass}>
              {n.label}
            </NavLink>
          ))}
        </nav>

        {/* "Sign in" goes to /acceder, NOT /login: eduscola (the platform) has no
            sign-in of its own — members sign in on their institution's own
            subdomain, where the page is white-labelled. /acceder is the entry
            point that asks which institution and takes them there. */}
        <div className="hidden items-center gap-3 md:flex">
          <LocaleSwitcher />
          <Link
            to="/acceder"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-surface-600 transition hover:text-surface-900 dark:text-surface-300 dark:hover:text-white"
          >
            <LogIn size={16} />
            Sign in
          </Link>
          <Link to="/demo" className="btn-primary">
            Request a demonstration
          </Link>
        </div>

        <button className="grid h-10 w-10 place-items-center rounded-lg md:hidden" onClick={() => setOpen((v) => !v)} aria-label="Menu">
          {open ? <X size={20} /> : <Menu size={20} />}
        </button>
      </div>

      {open && (
        <div className="border-t border-surface-200 bg-white px-4 py-3 md:hidden dark:border-surface-800 dark:bg-surface-900">
          <div className="flex flex-col gap-3">
            <NavLink to="/" end className={linkClass} onClick={() => setOpen(false)}>
              Home
            </NavLink>
            {ALL_PAGES.map((n) => (
              <NavLink key={n.to} to={n.to} className={linkClass} onClick={() => setOpen(false)}>
                {n.label}
              </NavLink>
            ))}
            <NavLink to="/acceder" className={linkClass} onClick={() => setOpen(false)}>
              Sign in
            </NavLink>
            <div className="flex gap-3 pt-2">
              <Link to="/demo" className="btn-primary" onClick={() => setOpen(false)}>
                Request a demonstration
              </Link>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}

export function PublicFooter() {
  const year = new Date().getFullYear();
  return (
    <footer className="border-t border-surface-200 bg-surface-50 dark:border-surface-800 dark:bg-surface-900/50">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 sm:grid-cols-2 md:grid-cols-4">
        <div className="sm:col-span-2 md:col-span-1">
          <div className="flex items-center gap-2">
            <div className="grid h-8 w-8 place-items-center rounded-lg bg-brand-600 text-white">
              <GraduationCap size={18} />
            </div>
            <span className="font-bold tracking-tight">eduscola</span>
          </div>
          <p className="mt-3 max-w-xs text-sm text-surface-500">
            Educational ERP for higher education and vocational training — academic, administrative, financial and
            decision-making management in one place.
          </p>
        </div>
        <div>
          <h3 className="text-sm font-semibold">Explore</h3>
          <ul className="mt-3 space-y-2 text-sm text-surface-500">
            {ALL_PAGES.map((p) => (
              <li key={p.to}>
                <Link to={p.to} className="hover:text-surface-900 dark:hover:text-white">{p.label}</Link>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="text-sm font-semibold">Get started</h3>
          <ul className="mt-3 space-y-2 text-sm text-surface-500">
            <li><Link to="/demo" className="hover:text-surface-900 dark:hover:text-white">Request a demonstration</Link></li>
            <li><Link to="/contact" className="hover:text-surface-900 dark:hover:text-white">Contact us</Link></li>
            <li><Link to="/acceder" className="hover:text-surface-900 dark:hover:text-white">Sign in</Link></li>
            <li><Link to="/register" className="hover:text-surface-900 dark:hover:text-white">Create your organization</Link></li>
          </ul>
        </div>
        {/* Legal links are a §11 requirement and must be reachable from EVERY
            page — which is what putting them in the shared footer guarantees. */}
        <div>
          <h3 className="text-sm font-semibold">Legal</h3>
          <ul className="mt-3 space-y-2 text-sm text-surface-500">
            <li><Link to="/mentions-legales" className="hover:text-surface-900 dark:hover:text-white">Mentions légales</Link></li>
            <li><Link to="/confidentialite" className="hover:text-surface-900 dark:hover:text-white">Politique de confidentialité</Link></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-surface-200 py-6 text-center text-xs text-surface-400 dark:border-surface-800">
        © {year} eduscola. All rights reserved.
      </div>
    </footer>
  );
}

export function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-col bg-white dark:bg-surface-950">
      {/* §15 structured data: Organization + SoftwareApplication, once per page,
          from the one layout every public page uses. */}
      <SiteStructuredData />
      <PublicHeader />
      <main className="flex-1">{children}</main>
      <PublicFooter />
    </div>
  );
}
