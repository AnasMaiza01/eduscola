import { Link } from 'react-router-dom';
import { Logo } from '../Logo';
import { NEIVOS_URL } from '../NeivosLogo';
import { CONTACT_EMAIL } from '../ContactSection';
import { LocaleSwitcher } from '../../i18n/MarketingLocaleProvider';
import { msg, useI18n, type TranslationKey } from '../../i18n';

/**
 * THE public site footer — one component for the home page and every other public
 * page (two copies drifted once; same lesson as SiteHeader).
 *
 * THE DESIGN'S FOOTER (new_design, 2026-11-27): one navy bar — the logo for dark
 * surfaces, its five links plus Partners, and « © année EduScola — Par Neivos Groupe ». Under it, a
 * thin second row carries what every public page must still reach: the four legal
 * notices (cahier des charges §11), the self-service sign-up, the contact address
 * and the language switch. The legal titles are French in every language (the
 * legal pages are published in French only — see LegalNoticePage.tsx).
 */
const NAV: { label: TranslationKey; to: string }[] = [
  { label: msg('Solution'), to: '/solution' },
  { label: msg('Modules'), to: '/modules' },
  { label: msg('Offers'), to: '/offres' },
  { label: msg('Resources'), to: '/ressources' },
  // Not in the mock-up's five: §6 wants every menu page reachable from every page,
  // and Partners has no place in the header.
  { label: msg('Partners'), to: '/partenaires' },
  { label: msg('Contact'), to: '/contact' },
];

const LEGAL: { text: string; to: string }[] = [
  { text: 'Mentions légales', to: '/mentions-legales' },
  { text: 'Politique de confidentialité', to: '/confidentialite' },
  { text: 'Conditions générales', to: '/conditions-generales' },
  { text: 'Politique de cookies', to: '/politique-cookies' },
];

export function SiteFooter() {
  const { t, rich } = useI18n();
  return (
    <footer className="site-dark cv-auto mt-1.5 bg-navy-900 text-xs text-[#b8c4dc]">
      <div className="mx-auto flex max-w-[1320px] flex-wrap items-center justify-between gap-4 px-4 py-[22px] sm:px-7">
        <Logo lockup tone="dark" className="h-10 w-auto" />
        <nav aria-label={t('Explore')} className="flex flex-wrap gap-x-[18px] gap-y-2">
          {NAV.map((l) => (
            <Link key={l.to} to={l.to} className="transition hover:text-white">
              {t(l.label)}
            </Link>
          ))}
        </nav>
        <p>
          {rich('© {year} EduScola — By <link>Neivos Groupe</link>', {
            // The build's year, not the clock's: a prerendered page is hydrated only
            // if its first client render matches the captured HTML (scripts/prerender.mjs).
            year: __BUILD_YEAR__,
            link: (c) => (
              <a href={NEIVOS_URL} target="_blank" rel="noreferrer noopener" className="transition hover:text-white">
                {c}
              </a>
            ),
          })}
        </p>
      </div>
      <div className="border-t border-white/10">
        <div className="mx-auto flex max-w-[1320px] flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3 text-[0.72rem] sm:px-7">
          <nav aria-label={t('Legal')} className="flex flex-wrap gap-x-4 gap-y-1.5">
            {LEGAL.map((l) => (
              <Link key={l.to} to={l.to} className="transition hover:text-white" translate="no" lang="fr">
                {l.text}
              </Link>
            ))}
          </nav>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Link to="/register" className="transition hover:text-white">
              {t('Create your institution')}
            </Link>
            <Link to="/demo" className="transition hover:text-white">
              {t('Request a demonstration')}
            </Link>
            <a href={`mailto:${CONTACT_EMAIL}`} className="transition hover:text-white" translate="no">
              {CONTACT_EMAIL}
            </a>
            {/* The switcher is drawn for a light bar; a white chip gives it one. */}
            <LocaleSwitcher className="bg-white" />
          </div>
        </div>
      </div>
    </footer>
  );
}
