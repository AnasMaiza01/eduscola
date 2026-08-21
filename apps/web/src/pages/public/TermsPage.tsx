import { Link } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import { MarketingLayout } from '../../components/MarketingLayout';
import { Seo } from '../../components/Seo';
import { Section } from './LegalNoticePage';
import { LEGAL } from '../../legal-entity';

/**
 * PUBLIC /conditions-generales — general terms of use and of sale.
 *
 * THIS PAGE IS A STRUCTURE, NOT YET A CONTRACT, AND IT SAYS SO.
 *
 * Terms of sale are binding commitments about price, duration, liability,
 * availability and jurisdiction. Those are commercial and legal decisions that
 * belong to Neivos and to its counsel — a developer inventing plausible-looking
 * clauses would be publishing a contract nobody agreed to, which is a worse
 * failure than an unfinished page. So every article that requires a decision
 * carries a visible «[à compléter]» marker, exactly like the registration
 * details in legal-entity.ts, and the banner at the top states plainly that the
 * signed contract is what governs a subscription today.
 *
 * FRENCH AND `data-no-translate`, like the other legal pages — see
 * LegalNoticePage.tsx for why these are not machine-translated.
 *
 * To publish: replace each <Todo> with the agreed wording. No other file is
 * involved, and the banner disappears on its own once none is left.
 */

/** A clause Neivos has not settled yet. Visible on purpose. */
function Todo({ children }: { children: React.ReactNode }) {
  return (
    <span className="font-medium text-amber-600 dark:text-amber-400">
      [à compléter&nbsp;: {children}]
    </span>
  );
}

export function TermsPage() {
  return (
    <MarketingLayout>
      <Seo
        title="Conditions générales"
        description="Conditions générales d'utilisation et de vente d'EduScola — objet, accès au service, obligations des parties, données, responsabilité et durée."
        url="/conditions-generales"
      />
      <div className="mx-auto max-w-3xl px-4 py-16" data-no-translate lang="fr">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Conditions générales</h1>
        <p className="mt-3 text-surface-500 dark:text-surface-400">
          Conditions générales d'utilisation du site et du service EduScola, et conditions générales de vente des
          abonnements.
        </p>

        <div className="mt-8 flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" />
          <p>
            <strong>Document en cours d'établissement.</strong> Les articles ci-dessous fixent la structure des
            conditions générales&nbsp;; les stipulations qui restent à arrêter apparaissent sous la mention{' '}
            <strong>[à compléter]</strong> et ne sont pas publiées à titre provisoire. À ce jour, les conditions
            applicables à un abonnement sont exclusivement celles du contrat signé entre l'établissement et l'éditeur.
          </p>
        </div>

        <Section title="1. Objet et champ d'application">
          <p>
            Les présentes conditions régissent, d'une part, l'utilisation du site public EduScola et, d'autre part, la
            fourniture du service EduScola aux établissements qui y souscrivent. L'éditeur du site et fournisseur du
            service est {LEGAL.companyName}, dont les coordonnées figurent dans les{' '}
            <Link to="/mentions-legales" className="text-brand-600 underline hover:text-brand-700">
              mentions légales
            </Link>
            .
          </p>
          <p className="mt-3">
            La souscription d'un abonnement emporte acceptation des présentes, sous réserve des stipulations
            particulières convenues au contrat, qui prévalent en cas de contradiction.
          </p>
        </Section>

        <Section title="2. Définitions">
          <ul className="mt-3 list-disc space-y-1.5 pl-5">
            <li>
              <strong>Service</strong>&nbsp;: la plateforme EduScola, accessible en ligne, ainsi que les prestations
              d'accompagnement associées.
            </li>
            <li>
              <strong>Établissement</strong>&nbsp;: la personne morale qui souscrit un abonnement et pour le compte de
              laquelle les données sont traitées.
            </li>
            <li>
              <strong>Utilisateur</strong>&nbsp;: toute personne à qui l'établissement ouvre un accès (personnel,
              enseignant, étudiant, parent).
            </li>
            <li>
              <strong>Espace</strong>&nbsp;: l'environnement isolé attribué à un établissement, accessible sur son
              sous-domaine dédié.
            </li>
          </ul>
        </Section>

        <Section title="3. Accès au service">
          <p>
            L'accès au service suppose une connexion internet et un navigateur à jour. Les accès sont nominatifs&nbsp;:
            l'établissement est responsable de l'attribution des comptes, des rôles et des permissions qu'il accorde à
            ses utilisateurs, ainsi que de leur retrait.
          </p>
          <p className="mt-3">
            Niveau de service et fenêtres de maintenance&nbsp;: <Todo>engagement de disponibilité et modalités de maintenance</Todo>.
            Aucun taux de disponibilité n'est annoncé tant qu'il n'est pas mesuré et contractualisé.
          </p>
        </Section>

        <Section title="4. Obligations de l'établissement">
          <ul className="mt-3 list-disc space-y-1.5 pl-5">
            <li>fournir des informations exactes lors de la souscription et les tenir à jour&nbsp;;</li>
            <li>préserver la confidentialité des identifiants et signaler sans délai tout usage non autorisé&nbsp;;</li>
            <li>
              n'utiliser le service que dans le respect des lois applicables, notamment en matière de protection des
              données personnelles des élèves et du personnel&nbsp;;
            </li>
            <li>
              s'assurer de la licéité des données qu'il importe ou saisit, dont il demeure responsable de traitement.
            </li>
          </ul>
        </Section>

        <Section title="5. Obligations de l'éditeur">
          <p>
            L'éditeur fournit le service conformément aux présentes, met en œuvre les mesures techniques et
            organisationnelles décrites dans la{' '}
            <Link to="/confidentialite" className="text-brand-600 underline hover:text-brand-700">
              politique de confidentialité
            </Link>
            , et traite les données de chaque établissement dans un espace isolé, pour le seul compte de celui-ci.
          </p>
          <p className="mt-3">
            Support et assistance&nbsp;: <Todo>périmètre, canaux et délais de prise en charge</Todo>.
          </p>
        </Section>

        <Section title="6. Données personnelles">
          <p>
            Dans l'usage du service, l'établissement agit en qualité de responsable de traitement et l'éditeur en
            qualité de sous-traitant, dans les conditions détaillées par la politique de confidentialité et, le cas
            échéant, par l'accord de sous-traitance annexé au contrat. Les demandes d'exercice de droits émanant des
            utilisateurs sont adressées en premier lieu à l'établissement.
          </p>
        </Section>

        <Section title="7. Propriété intellectuelle">
          <p>
            L'éditeur conserve l'ensemble des droits de propriété intellectuelle sur la plateforme, ses composants et
            sa documentation. L'abonnement confère un droit d'usage personnel, non exclusif et non cessible, pour la
            durée de l'abonnement. Les données saisies par l'établissement demeurent sa propriété.
          </p>
        </Section>

        <Section title="8. Tarifs, commande et facturation">
          <p>
            Les tarifs sont établis sur devis, en fonction de la taille de l'établissement et du périmètre retenu — voir
            la page{' '}
            <Link to="/offres" className="text-brand-600 underline hover:text-brand-700">
              Offres
            </Link>
            . Modalités de règlement, périodicité de facturation, révision tarifaire et pénalités de retard&nbsp;:{' '}
            <Todo>conditions financières</Todo>.
          </p>
        </Section>

        <Section title="9. Durée, résiliation et réversibilité">
          <p>
            Durée de l'abonnement, reconduction et préavis de résiliation&nbsp;: <Todo>durée et conditions de résiliation</Todo>.
          </p>
          <p className="mt-3">
            <strong>Réversibilité</strong>&nbsp;: à l'issue du contrat, l'établissement peut demander l'export de ses
            données dans un format exploitable. Délai de mise à disposition et durée de conservation avant
            suppression&nbsp;: <Todo>modalités de restitution et d'effacement</Todo>.
          </p>
        </Section>

        <Section title="10. Responsabilité">
          <p>
            L'éditeur est tenu d'une obligation de moyens dans la fourniture du service. Limitations et plafonds de
            responsabilité, exclusions et cas de force majeure&nbsp;: <Todo>régime de responsabilité</Todo>.
          </p>
        </Section>

        <Section title="11. Modification des conditions">
          <p>
            L'éditeur peut faire évoluer les présentes conditions. Les établissements abonnés en sont informés avant
            l'entrée en vigueur des modifications, selon les modalités prévues au contrat.
          </p>
        </Section>

        <Section title="12. Droit applicable et juridiction compétente">
          <p>
            Droit applicable et tribunal compétent&nbsp;: <Todo>droit applicable et juridiction</Todo>. À défaut de
            règlement amiable, le litige est porté devant la juridiction ainsi désignée.
          </p>
          <p className="mt-3">
            Contact&nbsp;:{' '}
            <a href={`mailto:${LEGAL.email}`} className="text-brand-600 underline hover:text-brand-700">
              {LEGAL.email}
            </a>
            .
          </p>
        </Section>

        <p className="mt-12 border-t border-surface-200 pt-6 text-xs text-surface-400 dark:border-surface-800">
          Cette page est publiée en français, langue de référence des présentes conditions, et n'est pas traduite
          automatiquement.
        </p>
      </div>
    </MarketingLayout>
  );
}
