import { Link } from 'react-router-dom';
import { MarketingLayout } from '../../components/MarketingLayout';
import { Seo } from '../../components/Seo';
import { Section } from './LegalNoticePage';
import { LEGAL } from '../../legal-entity';
import { COOKIE_CONSENT_KEY, readCookieConsent, resetCookieConsent } from '../../cookie-consent';

/**
 * PUBLIC /politique-cookies — the cookie policy.
 *
 * FRENCH AND `data-no-translate`, like the other legal pages: this is a
 * statement about what is written into a visitor's browser, and it must not be
 * whatever a translation model produced on that page load. See LegalNoticePage.tsx.
 *
 * WHAT IS AUTHORITATIVE, AND WHERE
 * --------------------------------
 * The inventory below must match `cookie-consent.ts` (the storage keys), the
 * privacy policy's section 6 (which keeps the same list, because the e2e gate
 * asserts the disclosure is reachable there) and `analytics.ts` (the only module
 * allowed to reach the audience-measurement endpoint, and only through
 * `analyticsAllowed()`). Adding client-side storage anywhere in the public site
 * means editing this page in the same change.
 *
 * The honest part of this page is what it does NOT list: there is no advertising
 * cookie, no third-party tag manager and no social pixel, so there is nothing
 * here to "manage" beyond a single yes/no that is default-deny.
 */
export function CookiePolicyPage() {
  const consent = readCookieConsent();
  return (
    <MarketingLayout>
      <Seo
        title="Politique de cookies"
        description="Politique de cookies EduScola — quels témoins et quels stockages locaux sont utilisés, à quelles fins, et comment modifier votre choix."
        url="/politique-cookies"
      />
      <div className="mx-auto max-w-3xl px-4 py-16" data-no-translate lang="fr">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Politique de cookies</h1>
        <p className="mt-3 text-surface-500 dark:text-surface-400">
          Ce que ce site enregistre dans votre navigateur, pourquoi, et comment revenir sur votre choix à tout moment.
        </p>

        <Section title="1. L'essentiel">
          <p>
            Ce site <strong>n'utilise aucun cookie publicitaire, aucun traceur tiers et aucun pixel de réseau social</strong>.
            Les seules informations enregistrées dans votre navigateur sont soit strictement nécessaires au
            fonctionnement du site, soit limitées à la durée de votre visite.
          </p>
          <p className="mt-3">
            Aucune mesure d'audience n'est activée tant que vous n'y avez pas consenti&nbsp;: le refus est la valeur par
            défaut, y compris si vous n'exprimez aucun choix.
          </p>
        </Section>

        <Section title="2. Ce qui est enregistré">
          <p>Ces éléments sont conservés par votre navigateur, et non transmis à des tiers&nbsp;:</p>
          <ul className="mt-3 list-disc space-y-1.5 pl-5">
            <li>
              <code>{COOKIE_CONSENT_KEY}</code> — mémorise votre choix concernant le bandeau. Conservé jusqu'à ce que
              vous le modifiiez ou effaciez les données du site. Nécessaire&nbsp;: sans lui, la question vous serait
              reposée à chaque page.
            </li>
            <li>
              <code>eduscola.lang</code> et <code>eduscola.site.lang</code> — mémorisent la langue d'affichage choisie.
            </li>
            <li>
              <code>eduscola.utm</code> — conservé uniquement le temps de votre visite (stockage de session), pour
              rattacher une demande que vous choisissez d'envoyer à la campagne dont elle provient. Effacé à la
              fermeture de l'onglet.
            </li>
            <li>
              un jeton de session, <strong>uniquement après connexion</strong> à un espace établissement, pour vous
              maintenir authentifié pendant la durée de la session.
            </li>
          </ul>
        </Section>

        <Section title="3. Mesure d'audience">
          <p>
            Si vous l'acceptez, une mesure d'audience interne enregistre des événements de navigation (pages consultées,
            formulaires ouverts et envoyés) afin de comprendre l'usage du site. Elle est hébergée par l'éditeur, sans
            recours à un service tiers.
          </p>
          <p className="mt-3">
            <strong>Aucune adresse IP n'est enregistrée et aucun cookie n'est déposé à cette fin.</strong> Une visite
            est identifiée par un numéro aléatoire conservé le temps de la session de navigation uniquement. Si vous
            refusez, aucun événement n'est envoyé&nbsp;: la mesure n'est pas anonymisée après coup, elle n'a simplement
            pas lieu.
          </p>
        </Section>

        <Section title="4. Votre choix">
          <p>
            Refuser n'empêche en rien la consultation du site. Les éléments listés au point 2 restent nécessaires à son
            fonctionnement ou à la mémorisation de votre refus.
          </p>
          <p className="mt-4">
            Votre choix actuel&nbsp;:{' '}
            <strong>{consent === 'accepted' ? 'accepté' : consent === 'refused' ? 'refusé' : 'non exprimé'}</strong>.{' '}
            <button type="button" onClick={resetCookieConsent} className="text-brand-600 underline hover:text-brand-700">
              Modifier mon choix
            </button>
          </p>
          <p className="mt-3">
            Vous pouvez également effacer ces données à tout moment depuis les réglages de votre navigateur, ainsi que
            paramétrer celui-ci pour refuser les cookies de manière générale.
          </p>
        </Section>

        <Section title="5. Pour aller plus loin">
          <p>
            Le traitement des données à caractère personnel — finalités, destinataires, durées de conservation et
            exercice de vos droits — est décrit dans la{' '}
            <Link to="/confidentialite" className="text-brand-600 underline hover:text-brand-700">
              politique de confidentialité
            </Link>
            . L'identité de l'éditeur figure dans les{' '}
            <Link to="/mentions-legales" className="text-brand-600 underline hover:text-brand-700">
              mentions légales
            </Link>
            .
          </p>
          <p className="mt-3">
            Pour toute question&nbsp;:{' '}
            <a href={`mailto:${LEGAL.email}`} className="text-brand-600 underline hover:text-brand-700">
              {LEGAL.email}
            </a>
            .
          </p>
        </Section>

        <p className="mt-12 border-t border-surface-200 pt-6 text-xs text-surface-400 dark:border-surface-800">
          Cette page est publiée en français, langue de référence de la présente politique, et n'est pas traduite
          automatiquement.
        </p>
      </div>
    </MarketingLayout>
  );
}
