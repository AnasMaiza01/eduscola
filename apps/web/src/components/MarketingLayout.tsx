import { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { SiteStructuredData } from './StructuredData';
import { SiteHeader, ALL_PUBLIC_PAGES } from './marketing/SiteHeader';
import { Logo } from './Logo';
import { NeivosLogo, NEIVOS_URL, NEIVOS_SERVICES_URL } from './NeivosLogo';
import { useI18n } from '../i18n';

/**
 * Public marketing chrome — a sticky header + footer wrapping the public pages
 * (Programs, Blog, Contact, About). The homepage (LandingPage) keeps its own
 * bespoke hero header but links to the same routes, so navigation is consistent.
 */


export function PublicFooter() {
  const { t, rich } = useI18n();
  const year = 2025;
  return (
    <footer className="border-t border-surface-200 bg-surface-50 dark:border-surface-800 dark:bg-surface-900/50">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 sm:grid-cols-2 md:grid-cols-4">
        <div className="sm:col-span-2 md:col-span-1">
          <Logo className="h-8 w-auto" to="/" />
          <p className="mt-3 max-w-xs text-sm text-surface-500">
            {t('Educational ERP for higher education and vocational training: academic, administrative, financial and decision-making management in one place.')}
          </p>
        </div>
        <div>
          <h3 className="text-sm font-semibold">{t('Explore')}</h3>
          <ul className="mt-3 space-y-2 text-sm text-surface-500">
            {ALL_PUBLIC_PAGES.map((p) => (
              <li key={p.to}>
                <Link to={p.to} className="hover:text-surface-900 dark:hover:text-white">{t(p.label)}</Link>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="text-sm font-semibold">{t('Get started')}</h3>
          <ul className="mt-3 space-y-2 text-sm text-surface-500">
            <li><Link to="/demo" className="hover:text-surface-900 dark:hover:text-white">{t('Request a demonstration')}</Link></li>
            <li><Link to="/contact" className="hover:text-surface-900 dark:hover:text-white">{t('Contact us')}</Link></li>
            <li><Link to="/acceder" className="hover:text-surface-900 dark:hover:text-white">{t('Sign in')}</Link></li>
            <li><Link to="/register" className="hover:text-surface-900 dark:hover:text-white">{t('Create your organization')}</Link></li>
          </ul>
        </div>
        {/* Legal links are a §11 requirement and must be reachable from EVERY
            page — which is what putting them in the shared footer guarantees. */}
        <div>
          <h3 className="text-sm font-semibold">{t('Legal')}</h3>
          <ul className="mt-3 space-y-2 text-sm text-surface-500">
            <li><Link to="/mentions-legales" className="hover:text-surface-900 dark:hover:text-white">{t('Legal notice')}</Link></li>
            <li><Link to="/confidentialite" className="hover:text-surface-900 dark:hover:text-white">{t('Privacy policy')}</Link></li>
          </ul>
        </div>
      </div>
      {/* Same declaration as the homepage footer (MarketingFooter,
          LandingPage.tsx) — these two footers already drifted once (only the
          homepage credited Neivos at all), so keep the wording IDENTICAL
          rather than each growing its own phrasing. */}
      <div className="border-t border-surface-200 dark:border-surface-800">
        <div className="mx-auto max-w-6xl px-4 pt-8">
          <div className="flex flex-col items-center gap-4 rounded-xl border border-surface-200 bg-white px-6 py-5 text-center dark:border-surface-800 dark:bg-surface-900 sm:flex-row sm:justify-between sm:text-start">
            <div className="flex items-center gap-3">
              <NeivosLogo wordmark={false} markClassName="h-8 w-8" />
              <p className="text-sm text-surface-500">
                {rich('EduScola is an enterprise product designed and engineered by <link>Neivos Groupe</link>.', {
                  link: (c) => (
                    <a
                      href={NEIVOS_URL}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="font-semibold text-surface-900 underline-offset-2 hover:text-brand-600 hover:underline dark:text-white"
                    >
                      {c}
                    </a>
                  ),
                })}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-4 text-sm font-medium">
              <a
                href={NEIVOS_URL}
                target="_blank"
                rel="noreferrer noopener"
                className="text-surface-500 transition hover:text-brand-600"
                translate="no"
              >
                neivos-group.com
              </a>
              <span aria-hidden="true" className="text-surface-300 dark:text-surface-700">
                ·
              </span>
              <a
                href={NEIVOS_SERVICES_URL}
                target="_blank"
                rel="noreferrer noopener"
                className="text-surface-500 transition hover:text-brand-600"
              >
                {t('Neivos services')}
              </a>
            </div>
          </div>
        </div>
        <div className="py-6 text-center text-xs text-surface-400">{t('© {year} eduscola. All rights reserved.', { year })}</div>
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
