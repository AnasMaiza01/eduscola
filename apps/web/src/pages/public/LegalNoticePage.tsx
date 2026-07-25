import { Link } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import { MarketingLayout } from '../../components/MarketingLayout';
import { Seo } from '../../components/Seo';
import { LEGAL, legalComplete, legalValue } from '../../legal-entity';

/**
 * PUBLIC /mentions-legales — the publisher's legal notice (cahier des charges §11).
 *
 * WRITTEN IN FRENCH, AND MARKED `data-no-translate`.
 *
 * Every other page on this site is authored in English and machine-translated
 * into French at runtime by autotranslate.ts. That is fine for marketing copy
 * and completely unacceptable here: a legal notice is a binding statement about
 * a real company, and running it through an LLM on every page load would mean
 * the published wording is whatever the model returned that day. So this page
 * carries the authoritative French text as literals, and `data-no-translate`
 * tells the translator to leave the whole subtree alone (autotranslate.ts
 * rejects any node under `[data-no-translate]`).
 *
 * The consequence — this page stays French even with the site switched to
 * English — is intended. A legal notice is jurisdiction-bound, and the note at
 * the foot of the page says so.
 *
 * The company's registration details come from legal-entity.ts, where the ones
 * Neivos has not supplied are `null` rather than invented; those render a
 * visible "[à compléter]" and trigger the banner below.
 */
export function LegalNoticePage() {
  const complete = legalComplete();
  return (
    <MarketingLayout>
      <Seo
        title="Mentions légales"
        description="Mentions légales du site EduScola — éditeur, hébergeur, propriété intellectuelle et responsabilité."
        url="/mentions-legales"
      />
      <div className="mx-auto max-w-3xl px-4 py-16" data-no-translate lang="fr">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Mentions légales</h1>
        <p className="mt-3 text-surface-500 dark:text-surface-400">
          Informations relatives à l'éditeur et à l'hébergeur du site EduScola, conformément à la réglementation en
          vigueur.
        </p>

        {!complete && (
          <div className="mt-8 flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
            <AlertTriangle size={18} className="mt-0.5 shrink-0" />
            <p>
              Certaines informations d'immatriculation ne sont pas encore renseignées et apparaissent ci-dessous sous la
              mention <strong>[à compléter]</strong>. Elles seront publiées dès leur transmission par l'éditeur ; aucune
              valeur n'est indiquée à titre provisoire.
            </p>
          </div>
        )}

        <Section title="1. Éditeur du site">
          <Dl
            rows={[
              ['Dénomination sociale', LEGAL.companyName],
              ['Forme juridique', legalValue(LEGAL.legalForm)],
              ['Capital social', legalValue(LEGAL.capital)],
              ["Numéro d'immatriculation (registre du commerce / RNE)", legalValue(LEGAL.registration)],
              ['Identifiant fiscal / TVA', legalValue(LEGAL.vatNumber)],
              ['Siège social', legalValue(LEGAL.address)],
              ['Adresse électronique', LEGAL.email],
              ['Téléphone', legalValue(LEGAL.phone)],
              ['Directeur de la publication', legalValue(LEGAL.publicationDirector)],
            ]}
          />
        </Section>

        <Section title="2. Hébergement">
          <p>Le site est hébergé par&nbsp;:</p>
          <Dl
            rows={[
              ['Hébergeur', legalValue(LEGAL.host.name)],
              ['Adresse', legalValue(LEGAL.host.address)],
              ['Téléphone', legalValue(LEGAL.host.phone)],
              ['Site web', legalValue(LEGAL.host.website)],
            ]}
          />
        </Section>

        <Section title="3. Propriété intellectuelle">
          <p>
            L'ensemble des éléments composant le site EduScola — structure, textes, interfaces, code source, marques,
            logos et éléments graphiques — est la propriété de {LEGAL.companyName} ou fait l'objet d'une autorisation
            d'utilisation. Toute reproduction, représentation, adaptation ou exploitation, totale ou partielle, par
            quelque procédé que ce soit et sur quelque support que ce soit, est interdite sans autorisation écrite
            préalable de l'éditeur.
          </p>
          <p className="mt-3">
            Les marques et logos des établissements clients affichés sur leurs espaces respectifs demeurent la propriété
            de ces établissements.
          </p>
        </Section>

        <Section title="4. Responsabilité">
          <p>
            L'éditeur met en œuvre les moyens raisonnables à sa disposition pour assurer l'exactitude et la mise à jour
            des informations publiées sur ce site, dont il se réserve le droit de corriger le contenu à tout moment. Les
            informations présentées à titre de description fonctionnelle ne constituent pas un engagement contractuel ;
            seules les conditions convenues dans un contrat signé engagent les parties.
          </p>
          <p className="mt-3">
            Le site peut contenir des liens vers des sites tiers. L'éditeur n'exerce aucun contrôle sur ces sites et
            décline toute responsabilité quant à leur contenu.
          </p>
        </Section>

        <Section title="5. Données personnelles et cookies">
          <p>
            Le traitement des données à caractère personnel et l'usage des cookies sont décrits dans la{' '}
            <Link to="/confidentialite" className="text-brand-600 underline hover:text-brand-700">
              politique de confidentialité
            </Link>
            , qui précise notamment les finalités de la collecte, les destinataires, les durées de conservation et les
            modalités d'exercice de vos droits.
          </p>
        </Section>

        <Section title="6. Contact">
          <p>
            Pour toute question relative au présent site&nbsp;:{' '}
            <a href={`mailto:${LEGAL.email}`} className="text-brand-600 underline hover:text-brand-700">
              {LEGAL.email}
            </a>
            .
          </p>
        </Section>

        <p className="mt-12 border-t border-surface-200 pt-6 text-xs text-surface-400 dark:border-surface-800">
          Cette page est publiée en français, langue de référence des présentes mentions légales, et n'est pas traduite
          automatiquement.
        </p>
      </div>
    </MarketingLayout>
  );
}

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
      <div className="mt-3 text-sm leading-relaxed text-surface-600 dark:text-surface-300">{children}</div>
    </section>
  );
}

function Dl({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-[minmax(0,18rem)_1fr]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-surface-400">{k}</dt>
          <dd className={v === '[à compléter]' ? 'font-medium text-amber-600 dark:text-amber-400' : 'font-medium'}>
            {v}
          </dd>
        </div>
      ))}
    </dl>
  );
}
