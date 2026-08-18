import { Link } from 'react-router-dom';
import { Check, Wrench, RefreshCw, LifeBuoy, Puzzle } from 'lucide-react';
import { MarketingPage, Section, CardGrid, InfoCard, CheckList } from '../../components/marketing/PageShell';
import { ALL_OFFER_CAPABILITIES, MARKETING_OFFERS, MarketingOffer } from '../../marketing/offers';

/**
 * PUBLIC /offres — "Page Offres et modèle économique" (cahier des charges §7).
 *
 * §7 requires two things of this page:
 *   • the four revenue streams — implementation fees, SaaS subscription, support
 *     services, and specific development/integration work;
 *   • the three offers of the CDC's own table, each with a «Demander une
 *     proposition» or «Planifier une démonstration» button.
 *
 * Prices are quoted rather than displayed («Les prix pourront être affichés ou
 * communiqués sur devis selon la politique commerciale de Neivos»). That is also
 * the only honest option today: no billing system exists in the product, so a
 * displayed monthly price would be a number nothing can charge — which is why
 * the invented "499 DT / month" was removed in Phase 0.
 *
 * The capability lists are NOT written here. They live in src/marketing/offers.ts
 * with the feature key backing each sentence, and `npm run e2e:offers` fails the
 * build if any of them claims something FEATURES_MAP does not put in that tier.
 * The lists in this file's previous version had drifted into advertising three
 * paid modules on tiers that cannot use them — hence the machinery.
 */

/** "Up to 200 students, 20 teachers and 50 classes" — or the unlimited form. */
function limitsSentence(o: MarketingOffer): string {
  const { students, teachers, classes } = o.limits;
  if (students === null && teachers === null && classes === null) {
    return 'Unlimited students, teachers and classes';
  }
  const n = (v: number | null) => (v === null ? 'unlimited' : v.toLocaleString('en-US').replace(/,/g, ' '));
  return `Up to ${n(students)} students, ${n(teachers)} teachers and ${n(classes)} classes`;
}

export function OffersPage() {
  return (
    <MarketingPage
      eyebrow="Offers"
      title="Offers and commercial model"
      intro="Three offers sized by the shape of the institution rather than by a feature count, and four things that make up the cost of a deployment. Pricing is established with you and communicated on quote."
      seoTitle="Offers and commercial model"
      seoDescription="The three EduScola offers — Essential, Professional and Institutional — and the four components of a deployment: implementation, SaaS subscription, support and specific developments."
      url="/offres"
    >
      <Section
        title="The three offers"
        lead="Module availability follows the offer. Everything listed is in production today; nothing on this page depends on a roadmap item."
      >
        <div className="grid gap-6 lg:grid-cols-3">
          {MARKETING_OFFERS.map((o) => (
            <div
              key={o.name}
              className={`flex flex-col rounded-2xl border p-6 ${
                o.highlight
                  ? 'border-brand-500 bg-brand-50/40 shadow-elevated dark:border-brand-500/60 dark:bg-brand-500/5'
                  : 'border-surface-200 dark:border-surface-800'
              }`}
            >
              {o.highlight && (
                <span className="mb-3 self-start rounded-full bg-brand-600 px-2.5 py-0.5 text-xs font-semibold text-white">
                  Most institutions
                </span>
              )}
              <h3 className="text-xl font-bold tracking-tight">{o.name}</h3>
              <p className="mt-0.5 text-xs font-medium uppercase tracking-wide text-surface-400">{o.audience}</p>
              <p className="mt-3 text-sm text-surface-500 dark:text-surface-400">{o.positioning}</p>
              <p className="mt-5 text-2xl font-bold tracking-tight">On quote</p>
              <p className="text-xs text-surface-400">Established with you, according to size and scope</p>
              <ul className="mt-5 flex-1 space-y-2">
                <li className="flex items-start gap-2 text-sm font-medium text-surface-700 dark:text-surface-200">
                  <Check size={15} className="mt-0.5 shrink-0 text-brand-600 dark:text-brand-400" />
                  {limitsSentence(o)}
                </li>
                {o.inheritsFrom && (
                  <li className="flex items-start gap-2 text-sm font-medium text-surface-700 dark:text-surface-200">
                    <Check size={15} className="mt-0.5 shrink-0 text-brand-600 dark:text-brand-400" />
                    {`Everything in ${o.inheritsFrom}`}
                  </li>
                )}
                {o.capabilities.map((c) => (
                  <li key={c.label} className="flex items-start gap-2 text-sm text-surface-600 dark:text-surface-300">
                    <Check size={15} className="mt-0.5 shrink-0 text-brand-600 dark:text-brand-400" />
                    {c.label}
                  </li>
                ))}
                {(o.inclusions ?? []).map((i) => (
                  <li key={i} className="flex items-start gap-2 text-sm text-surface-600 dark:text-surface-300">
                    <Check size={15} className="mt-0.5 shrink-0 text-brand-600 dark:text-brand-400" />
                    {i}
                  </li>
                ))}
                <li className="flex items-start gap-2 text-sm text-surface-600 dark:text-surface-300">
                  <Check size={15} className="mt-0.5 shrink-0 text-brand-600 dark:text-brand-400" />
                  {`${o.themes} predefined sign-in and dashboard themes`}
                </li>
              </ul>
              <Link to={o.cta.to} className="btn-primary mt-6 justify-center">
                {o.cta.label}
              </Link>
            </div>
          ))}
        </div>
      </Section>

      <Section
        title="Included in every offer"
        lead="These are not sold by tier. They carry no subscription gate in the product, so an Essential institution has exactly the same access to them as an Institutional one."
      >
        <CheckList items={ALL_OFFER_CAPABILITIES} />
      </Section>

      <Section
        title="What makes up the cost"
        lead="A deployment is not only a subscription. Being explicit about the four components avoids the conversation where a quote arrives larger than a price list implied."
      >
        <CardGrid cols={4}>
          <InfoCard
            icon={<Wrench size={18} />}
            title="Implementation"
            body="Set-up, configuration to the institution's programmes and rules, data migration from the existing systems, and validation before go-live. Sized by the state of the existing data more than by the number of students."
          />
          <InfoCard
            icon={<RefreshCw size={18} />}
            title="SaaS subscription"
            body="The recurring cost of running the platform: hosting, isolation, backups, security updates and every functional improvement released during the term."
          />
          <InfoCard
            icon={<LifeBuoy size={18} />}
            title="Support and accompaniment"
            body="Training for each role, assistance through the first full academic cycle, and ongoing support. The level is part of the offer and can be reinforced."
          />
          <InfoCard
            icon={<Puzzle size={18} />}
            title="Specific developments"
            body="Integrations with systems particular to the institution, bespoke documents and reports, and functional additions requested by the establishment. Quoted separately, per scope."
          />
        </CardGrid>
      </Section>

      <Section title="How pricing is established">
        <div className="card">
          <p className="text-sm text-surface-600 dark:text-surface-300">
            A quote depends on the number of students, the number of sites, the modules retained, the state of the data
            to migrate and the level of support required. Those five things vary enough between institutions that a
            single published price would be wrong for almost everyone — high for a small centre, low for a multi-site
            group, and misleading for both.
          </p>
          <p className="mt-3 text-sm text-surface-600 dark:text-surface-300">
            The demonstration request captures exactly those parameters, which is why a proposal usually follows the
            demonstration rather than preceding it.
          </p>
        </div>
      </Section>
    </MarketingPage>
  );
}
