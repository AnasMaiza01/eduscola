import { Link } from 'react-router-dom';
import { MarketingLayout } from '../../components/MarketingLayout';
import { Seo } from '../../components/Seo';
import { Section } from './LegalNoticePage';
import { LEGAL, legalValue } from '../../legal-entity';
import { COOKIE_CONSENT_KEY, resetCookieConsent, readCookieConsent } from '../../cookie-consent';

/**
 * PUBLIC /confidentialite — the privacy policy (cahier des charges §11), which
 * requires five disclosures. They are the five numbered sections below:
 *
 *   1. Finalité de la collecte
 *   2. Données collectées
 *   3. Destinataires
 *   4. Durée de conservation
 *   5. Procédure d'exercice des droits
 *
 * FRENCH AND `data-no-translate`, for the same reason as the legal notice: this
 * text is a commitment about what happens to a person's data, and it must not be
 * whatever a translation model produced on that page load. See LegalNoticePage.tsx.
 *
 * Everything stated here is checked against what the code actually does — the
 * lead pipeline (packages/contracts/src/lead.ts), the registration wizard
 * (registration.ts), field encryption at rest (security/field-cipher.ts) and the
 * cookie inventory in cookie-consent.ts. If one of those changes, this page is
 * part of the change.
 */
export function PrivacyPolicyPage() {
  const consent = readCookieConsent();
  return (
    <MarketingLayout>
      <Seo
        title="Politique de confidentialité"
        description="Politique de confidentialité EduScola : finalités, données collectées, destinataires, durées de conservation et exercice de vos droits."
        url="/confidentialite"
      />
      <div className="mx-auto max-w-3xl px-4 py-16" data-no-translate lang="fr">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Politique de confidentialité</h1>
        <p className="mt-3 text-surface-500 dark:text-surface-400">
          {LEGAL.companyName}, éditeur de la plateforme EduScola, accorde une attention particulière à la protection des
          données à caractère personnel. La présente politique décrit les traitements réalisés dans le cadre du site
          vitrine et de la plateforme.
        </p>

        <Section title="1. Finalité de la collecte">
          <p>Les données recueillies sur ce site sont traitées pour les finalités suivantes, et pour elles seules&nbsp;:</p>
          <ul className="mt-3 list-disc space-y-1.5 pl-5">
            <li>
              <strong>Répondre à une demande&nbsp;:</strong> traiter les messages envoyés via le formulaire de contact et les
              demandes de démonstration, puis assurer le suivi commercial correspondant.
            </li>
            <li>
              <strong>Créer et gérer un compte&nbsp;:</strong> permettre à un établissement de créer son espace, authentifier
              ses utilisateurs et administrer leurs droits d'accès.
            </li>
            <li>
              <strong>Fournir le service&nbsp;:</strong> exploiter les fonctionnalités souscrites par l'établissement client,
              dont il reste responsable de traitement pour les données de ses propres élèves, parents et personnels.
            </li>
            <li>
              <strong>Assurer la sécurité&nbsp;:</strong> journaliser les accès et les actions sensibles afin de détecter les
              usages abusifs et de respecter nos obligations de traçabilité.
            </li>
          </ul>
          <p className="mt-3">
            Aucune donnée n'est collectée à des fins de publicité ciblée, de profilage commercial ou de revente à des
            tiers.
          </p>
        </Section>

        <Section title="2. Données collectées">
          <p>
            <strong>Formulaires de contact et de démonstration&nbsp;:</strong> nom, adresse électronique, et, lorsque
            vous les renseignez, téléphone, établissement, fonction, pays, ainsi que les éléments de qualification de
            votre projet (nombre d'étudiants, nombre de sites, système actuel, modules recherchés, besoin de migration,
            échéance) et le message libre. Seuls le nom et l'adresse électronique sont obligatoires.
          </p>
          <p className="mt-3">
            <strong>Création de compte&nbsp;:</strong> adresse électronique, mot de passe (conservé sous forme
            d'empreinte cryptographique, jamais en clair), nom, téléphone facultatif, et les informations relatives à
            l'établissement (dénomination, type, pays, langue, personne de contact).
          </p>
          <p className="mt-3">
            <strong>Données techniques&nbsp;:</strong> adresse IP et horodatage des tentatives de connexion et des
            actions sensibles, conservés à des fins de sécurité. L'adresse IP des visiteurs du site vitrine est utilisée
            de manière transitoire pour la limitation anti-abus des formulaires et n'est pas conservée avec les
            messages.
          </p>
          <p className="mt-3">
            <strong>Attribution&nbsp;:</strong> lorsque vous arrivez depuis un lien de campagne, les paramètres{' '}
            <code>utm_*</code> présents dans l'adresse sont conservés le temps de votre visite et joints à votre demande
            afin d'identifier son origine. Ils ne contiennent aucune donnée personnelle.
          </p>
          <p className="mt-3">
            Les données identifiantes les plus sensibles (nom, téléphone, personne de contact) sont chiffrées au repos
            dans nos bases lorsque le chiffrement applicatif est activé sur l'environnement concerné.
          </p>
        </Section>

        <Section title="3. Destinataires">
          <p>Les données ne sont accessibles qu'aux destinataires suivants&nbsp;:</p>
          <ul className="mt-3 list-disc space-y-1.5 pl-5">
            <li>
              les équipes internes de {LEGAL.companyName} habilitées (commercial, support, administration technique),
              dans la limite de ce que leur mission exige&nbsp;;
            </li>
            <li>
              l'établissement client concerné, pour les données de ses propres utilisateurs, chaque établissement étant
              cloisonné dans un espace de données distinct&nbsp;;
            </li>
            <li>
              nos sous-traitants techniques, strictement pour l'exécution du service&nbsp;: l'hébergeur du site et de la
              plateforme ({legalValue(LEGAL.host.name)}) et notre prestataire d'envoi d'e-mails transactionnels
              (Brevo)&nbsp;;
            </li>
            <li>
              les autorités administratives ou judiciaires, sur réquisition et dans les cas prévus par la loi.
            </li>
          </ul>
          <p className="mt-3">Les données ne sont ni vendues, ni louées, ni cédées à des tiers à des fins commerciales.</p>
        </Section>

        <Section title="4. Durée de conservation">
          <ul className="mt-1 list-disc space-y-1.5 pl-5">
            <li>
              <strong>Demandes de contact et de démonstration&nbsp;:</strong> trois ans à compter du dernier échange
              avec vous, puis suppression.
            </li>
            <li>
              <strong>Comptes utilisateurs et données d'établissement&nbsp;:</strong> pendant toute la durée du contrat,
              puis pendant la durée de conservation légale applicable aux documents contractuels et comptables.
            </li>
            <li>
              <strong>Journaux de sécurité et d'audit&nbsp;:</strong> douze mois.
            </li>
            <li>
              <strong>Préférence relative aux cookies&nbsp;:</strong> conservée dans votre navigateur jusqu'à ce que
              vous la modifiiez ou effaciez les données du site.
            </li>
          </ul>
        </Section>

        <Section title="5. Exercice de vos droits">
          <p>
            Vous disposez d'un droit d'accès, de rectification, d'effacement et d'opposition sur les données vous
            concernant, ainsi que d'un droit à la limitation du traitement et à la portabilité lorsque le Règlement
            général sur la protection des données (RGPD) vous est applicable.
          </p>
          <p className="mt-3">
            <strong>Comment les exercer&nbsp;:</strong> adressez votre demande à{' '}
            <a href={`mailto:${LEGAL.email}`} className="text-brand-600 underline hover:text-brand-700">
              {LEGAL.email}
            </a>
            , en précisant l'objet de votre demande. Une pièce justificative d'identité pourra vous être demandée
            uniquement en cas de doute raisonnable sur votre identité. Une réponse vous sera apportée dans un délai
            maximal d'un mois à compter de la réception de la demande.
          </p>
          <p className="mt-3">
            Si vous êtes un élève, un parent ou un membre du personnel d'un établissement utilisant EduScola, votre
            demande relève d'abord de cet établissement, qui est responsable du traitement de ces données&nbsp;; nous
            agissons pour son compte en qualité de sous-traitant et transmettrons votre demande le cas échéant.
          </p>
          <p className="mt-3">
            Vous pouvez également introduire une réclamation auprès de l'autorité de contrôle compétente&nbsp;: en
            Tunisie, l'Instance Nationale de Protection des Données Personnelles (INPDP)&nbsp;; dans l'Union européenne,
            l'autorité de protection des données de votre pays de résidence.
          </p>
        </Section>

        <Section title="6. Cookies et stockage local">
          <p>
            Ce site n'utilise <strong>aucun cookie publicitaire ni traceur tiers</strong>. Seul un stockage local
            strictement nécessaire est employé&nbsp;:
          </p>
          <ul className="mt-3 list-disc space-y-1.5 pl-5">
            <li>
              <code>{COOKIE_CONSENT_KEY}</code>&nbsp;: mémorise votre choix concernant le présent bandeau&nbsp;;
            </li>
            <li>
              <code>eduscola.lang</code>&nbsp;: mémorise la langue d'affichage&nbsp;;
            </li>
            <li>
              un jeton de session, uniquement après connexion à un espace, pour vous maintenir authentifié&nbsp;;
            </li>
            <li>
              <code>eduscola.utm</code>&nbsp;: conservé le temps de votre visite uniquement (stockage de session), pour
              rattacher une demande à la campagne dont elle provient.
            </li>
          </ul>
          <p className="mt-3">
            Refuser le bandeau n'empêche pas la consultation du site&nbsp;: les éléments ci-dessus sont nécessaires à
            son fonctionnement ou à la mémorisation de votre refus. Aucune mesure d'audience n'est activée tant que vous
            n'y avez pas consenti.
          </p>
          <p className="mt-4">
            Votre choix actuel&nbsp;:{' '}
            <strong>
              {consent === 'accepted' ? 'accepté' : consent === 'refused' ? 'refusé' : 'non exprimé'}
            </strong>
            .{' '}
            <button
              type="button"
              onClick={resetCookieConsent}
              className="text-brand-600 underline hover:text-brand-700"
            >
              Modifier mon choix
            </button>
          </p>
        </Section>

        <Section title="7. Sécurité">
          <p>
            Les échanges avec le site sont chiffrés (HTTPS). Les mots de passe sont stockés sous forme d'empreinte
            Argon2id, les données identifiantes sensibles peuvent être chiffrées au repos, l'accès aux espaces
            d'administration est restreint et peut être soumis à une double authentification, et chaque établissement
            est isolé dans son propre espace de données.
          </p>
        </Section>

        <Section title="8. Modifications">
          <p>
            La présente politique peut être mise à jour pour tenir compte d'évolutions légales ou fonctionnelles. Toute
            modification substantielle sera signalée sur cette page. Voir également les{' '}
            <Link to="/mentions-legales" className="text-brand-600 underline hover:text-brand-700">
              mentions légales
            </Link>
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
