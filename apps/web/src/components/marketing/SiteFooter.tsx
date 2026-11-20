import { Link } from 'react-router-dom';
import { Mail, MapPin } from 'lucide-react';
import { Logo } from '../Logo';
import { NeivosLogo, NEIVOS_URL, NEIVOS_SERVICES_URL } from '../NeivosLogo';
import { CONTACT_EMAIL, CONTACT_LOCATION } from '../ContactSection';
import { LocaleSwitcher } from '../../i18n/MarketingLocaleProvider';
import { msg, useI18n, type TranslationKey } from '../../i18n';

/**
 * THE public site footer — one component for the home page and every other public
 * page. There used to be two (MarketingFooter in LandingPage, PublicFooter in
 * MarketingLayout) and they drifted: only one credited Neivos, only one carried
 * all four legal links. Same lesson as SiteHeader.
 *
 * Every entry resolves to something real: a route, an anchor on the home page, or
 * a mailto. A link has a `label` (an i18n key) or a `text` shown exactly as written
 * in every language (the legal pages are published in French only, so their titles
 * stay French — see LegalNoticePage.tsx).
 */
const COLS: { title: TranslationKey; links: { label?: TranslationKey; text?: string; to: string }[] }[] = [
  {
    title: msg('Product'),
    links: [
      { label: msg('Solution'), to: '/solution' },
      { label: msg('Modules'), to: '/modules' },
      { label: msg('Explore the platform'), to: '/explorer' },
      { label: msg('Intelligence, quality & competencies'), to: '/intelligence-qualite-competences' },
      { label: msg('Migration & integration'), to: '/migration' },
      { label: msg('Offers'), to: '/offres' },
    ],
  },
  {
    title: msg('About us'),
    links: [
      { label: msg('About Neivos'), to: '/a-propos' },
      { label: msg('Partners & references'), to: '/partenaires' },
      { label: msg('Resources'), to: '/ressources' },
      { label: msg('Blog'), to: '/blog' },
      { label: msg('Contact'), to: '/contact' },
    ],
  },
  {
    title: msg('Get started'),
    links: [
      { label: msg('Request a demonstration'), to: '/demo' },
      { label: msg('Create your organization'), to: '/register' },
      { label: msg('Sign in'), to: '/acceder' },
    ],
  },
  // Legal notices are a §11 requirement and must be reachable from every page.
  {
    title: msg('Legal'),
    links: [
      { text: 'Mentions légales', to: '/mentions-legales' },
      { text: 'Politique de confidentialité', to: '/confidentialite' },
      { text: 'Conditions générales', to: '/conditions-generales' },
      { text: 'Politique de cookies', to: '/politique-cookies' },
    ],
  },
];

const link = 'inline-block py-1.5 text-sm text-navy-300 transition hover:text-white';

export function SiteFooter() {
  const { t, rich } = useI18n();
  return (
    <footer className="site-dark bg-navy-950 text-navy-300">
      <div className="mx-auto max-w-7xl px-5 pb-10 pt-16 lg:px-8">
        <div className="grid gap-12 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,2fr)]">
          <div>
            {/* The FULL lockup, tagline included — this is the one place on the site
                large enough to carry it legibly (see the size rules in Logo.tsx). */}
            <Logo lockup tone="dark" className="h-16 w-auto sm:h-[4.5rem]" />
            {/* Same positioning as <head>: ERP first. */}
            <p className="mt-6 max-w-sm text-sm leading-relaxed text-navy-300">
              {t('Educational ERP for higher education and vocational training: academic, administrative, financial and decision-making management in one place.')}
            </p>
            <ul className="mt-6 space-y-2.5 text-sm">
              <li>
                <a href={`mailto:${CONTACT_EMAIL}`} className="inline-flex items-center gap-2.5 text-white hover:text-brand-400" translate="no">
                  <Mail size={16} className="text-brand-400" aria-hidden="true" />
                  {CONTACT_EMAIL}
                </a>
              </li>
              <li className="flex items-center gap-2.5">
                <MapPin size={16} className="text-brand-400" aria-hidden="true" />
                {t(CONTACT_LOCATION)}
              </li>
            </ul>
          </div>
          <nav aria-label={t('Explore')} className="grid grid-cols-2 gap-x-6 gap-y-10 sm:grid-cols-4">
            {COLS.map((col) => (
              <div key={col.title}>
                <h2 className="text-sm font-semibold text-white">{t(col.title)}</h2>
                <ul className="mt-3">
                  {col.links.map((l) => (
                    <li key={l.to}>
                      <Link to={l.to} className={link} translate={l.label ? undefined : 'no'} lang={l.label ? undefined : 'fr'}>
                        {l.label ? t(l.label) : l.text}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>

        {/* The Neivos declaration, above the copyright bar rather than folded into
            it: it is the positioning statement the site exists to make. */}
        <div className="mt-14 flex flex-col gap-5 border-t border-white/10 pt-8 md:flex-row md:items-center md:justify-between">
          <p className="flex items-center gap-3 text-sm">
            <NeivosLogo wordmark={false} markClassName="h-7 w-7 shrink-0" />
            <span>
              {rich('EduScola is an enterprise product designed and engineered by <link>Neivos Groupe</link>.', {
                link: (c) => (
                  <a href={NEIVOS_URL} target="_blank" rel="noreferrer noopener" className="font-semibold text-white underline-offset-4 hover:underline">
                    {c}
                  </a>
                ),
              })}
            </span>
          </p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3 text-sm">
            <a href={NEIVOS_URL} target="_blank" rel="noreferrer noopener" className="text-navy-300 hover:text-white" translate="no">
              neivos-group.com
            </a>
            <a href={NEIVOS_SERVICES_URL} target="_blank" rel="noreferrer noopener" className="text-navy-300 hover:text-white">
              {t('Neivos services')}
            </a>
            {/* The switcher is drawn for a light bar; a white chip gives it one. */}
            <LocaleSwitcher className="bg-white" />
          </div>
        </div>
        <div className="mt-8 flex flex-col gap-2 text-xs text-navy-400 sm:flex-row sm:justify-between">
          <p>{t('© {year} EduScola. All rights reserved.', { year: new Date().getFullYear() })}</p>
          <p>{t('Engineered in Tunisia')}</p>
        </div>
      </div>
    </footer>
  );
}
