import { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { GraduationCap } from 'lucide-react';
import { SiteStructuredData } from './StructuredData';
import { SiteHeader, ALL_PUBLIC_PAGES } from './marketing/SiteHeader';

/**
 * Public marketing chrome — a sticky header + footer wrapping the public pages
 * (Programs, Blog, Contact, About). The homepage (LandingPage) keeps its own
 * bespoke hero header but links to the same routes, so navigation is consistent.
 */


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
            {ALL_PUBLIC_PAGES.map((p) => (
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
      <SiteHeader />
      <main className="flex-1">{children}</main>
      <PublicFooter />
    </div>
  );
}
