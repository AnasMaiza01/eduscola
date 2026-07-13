import { ReactNode, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { GraduationCap, Menu, X } from 'lucide-react';

/**
 * Public marketing chrome — a sticky header + footer wrapping the public pages
 * (Programs, Blog, Contact, About). The homepage (LandingPage) keeps its own
 * bespoke hero header but links to the same routes, so navigation is consistent.
 */

const NAV = [
  { to: '/', label: 'Home', end: true },
  { to: '/programs', label: 'Programs' },
  { to: '/blog', label: 'Blog' },
  { to: '/contact', label: 'Contact' },
  { to: '/apply', label: 'Apply' },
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

        <div className="hidden items-center gap-3 md:flex">
          <Link to="/login" className="text-sm font-medium text-surface-600 hover:text-surface-900 dark:text-surface-300">
            Login
          </Link>
          <Link to="/register" className="btn-primary">
            Sign Up
          </Link>
        </div>

        <button className="grid h-10 w-10 place-items-center rounded-lg md:hidden" onClick={() => setOpen((v) => !v)} aria-label="Menu">
          {open ? <X size={20} /> : <Menu size={20} />}
        </button>
      </div>

      {open && (
        <div className="border-t border-surface-200 bg-white px-4 py-3 md:hidden dark:border-surface-800 dark:bg-surface-900">
          <div className="flex flex-col gap-3">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} className={linkClass} onClick={() => setOpen(false)}>
                {n.label}
              </NavLink>
            ))}
            <div className="flex gap-3 pt-2">
              <Link to="/login" className="text-sm font-medium text-surface-600" onClick={() => setOpen(false)}>
                Login
              </Link>
              <Link to="/register" className="btn-primary" onClick={() => setOpen(false)}>
                Sign Up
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
          <p className="mt-3 max-w-xs text-sm text-surface-500">The modern operating system for schools — admissions, academics, and administration in one place.</p>
        </div>
        <div>
          <h3 className="text-sm font-semibold">Explore</h3>
          <ul className="mt-3 space-y-2 text-sm text-surface-500">
            <li><Link to="/programs" className="hover:text-surface-900 dark:hover:text-white">Programs</Link></li>
            <li><Link to="/blog" className="hover:text-surface-900 dark:hover:text-white">Blog</Link></li>
            <li><Link to="/about" className="hover:text-surface-900 dark:hover:text-white">About</Link></li>
          </ul>
        </div>
        <div>
          <h3 className="text-sm font-semibold">Get started</h3>
          <ul className="mt-3 space-y-2 text-sm text-surface-500">
            <li><Link to="/apply" className="hover:text-surface-900 dark:hover:text-white">Apply now</Link></li>
            <li><Link to="/contact" className="hover:text-surface-900 dark:hover:text-white">Contact us</Link></li>
            <li><Link to="/register" className="hover:text-surface-900 dark:hover:text-white">Create account</Link></li>
          </ul>
        </div>
        <div>
          <h3 className="text-sm font-semibold">Account</h3>
          <ul className="mt-3 space-y-2 text-sm text-surface-500">
            <li><Link to="/login" className="hover:text-surface-900 dark:hover:text-white">Login</Link></li>
            <li><Link to="/register" className="hover:text-surface-900 dark:hover:text-white">Sign up</Link></li>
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
      <PublicHeader />
      <main className="flex-1">{children}</main>
      <PublicFooter />
    </div>
  );
}
