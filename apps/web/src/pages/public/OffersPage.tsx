import { Link } from 'react-router-dom';
import { Check, Wrench, RefreshCw, LifeBuoy, Puzzle } from 'lucide-react';
import { MarketingPage, Section, CardGrid, InfoCard, CheckList } from '../../components/marketing/PageShell';
import { ALL_OFFER_CAPABILITIES, MARKETING_OFFERS } from '../../marketing/offers';
import { IntervalToggle, PlanPrice, registerPath, usePublicPricing } from '../../components/marketing/Pricing';
import { msg, useI18n, type TranslationKey } from '../../i18n';

/**
 * PUBLIC /offres — "Page Offres et modèle économique" (cahier des charges §7).
 *
 * §7 requires two things of this page:
 *   • the four revenue streams — implementation fees, SaaS subscription, support
 *     services, and specific development/integration work;
 *   • the three offers of the CDC's own table, each with a «Demander une
 *     proposition» or «Planifier une démonstration» button.
 *
 * Prices are displayed (§7 allows it): the amounts are the Stripe prices read by
 * the server, never a figure written in this app.
 *
 * The capability lists are NOT written here. They live in src/marketing/offers.ts
 * with the feature key backing each sentence, and `npm run e2e:offers` fails the
 * build if any of them claims something FEATURES_MAP does not put in that tier.
 * The lists in this file's previous version had drifted into advertising three
 * paid modules on tiers that cannot use them — hence the machinery.
 */

type Offer = (typeof MARKETING_OFFERS)[number];

/** The "Everything in …" line, per inherited offer: the French inflects the offer's name. */
const INHERITS_LABEL: Record<NonNullable<Offer['inheritsFrom']>, TranslationKey> = {
  Starter: msg('Everything in Starter'),
  Professional: msg('Everything in Professional'),
};

export function OffersPage() {
  const i18n = useI18n();
  const { t, formatNumber } = i18n;
  const { plans, interval, setInterval } = usePublicPricing();
  return (
    <MarketingPage
      eyebrow={t('Offers')}
      title={t('Offers and commercial model')}
      intro={t('Three offers sized by the shape of the institution rather than by a feature count, and four things that make up the cost of a deployment. Each one is a monthly or annual subscription, paid online.')}
      seoTitle={t('Offers and commercial model')}
      seoDescription={t('The three EduScola offers (Starter, Professional and Enterprise) and the four components of a deployment: implementation, SaaS subscription, support and specific developments.')}
      url="/offres"
    >
      <Section
        title={t('The three offers')}
        lead={t('Module availability follows the offer. Everything listed is in production today; nothing on this page depends on a roadmap item.')}
      >
        <div className="mb-6 flex justify-center">
          <IntervalToggle value={interval} onChange={setInterval} />
        </div>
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
                  {t('Most institutions')}
                </span>
              )}
              <h3 className="text-xl font-bold tracking-tight">{t(o.name)}</h3>
              <p className="mt-0.5 text-xs font-medium uppercase tracking-wide text-surface-400">{t(o.audience)}</p>
              <p className="mt-3 text-sm text-surface-500 dark:text-surface-400">{t(o.positioning)}</p>
              <PlanPrice plans={plans} tier={o.tier} interval={interval} className="mt-5 text-2xl font-bold tracking-tight" />
              <ul className="mt-5 flex-1 space-y-2">
                <li className="flex items-start gap-2 text-sm font-medium text-surface-700 dark:text-surface-200">
                  <Check size={15} className="mt-0.5 shrink-0 text-brand-600 dark:text-brand-400" />
                  {o.limits.students === null
                    ? t('Unlimited students')
                    : t('Up to {count} students', { count: formatNumber(o.limits.students) })}
                </li>
                <li className="flex items-start gap-2 text-sm font-medium text-surface-700 dark:text-surface-200">
                  <Check size={15} className="mt-0.5 shrink-0 text-brand-600 dark:text-brand-400" />
                  {t('Unlimited teachers and classes')}
                </li>
                {o.inheritsFrom && (
                  <li className="flex items-start gap-2 text-sm font-medium text-surface-700 dark:text-surface-200">
                    <Check size={15} className="mt-0.5 shrink-0 text-brand-600 dark:text-brand-400" />
                    {t(INHERITS_LABEL[o.inheritsFrom])}
                  </li>
                )}
                {o.capabilities.map((c) => (
                  <li key={c.label} className="flex items-start gap-2 text-sm text-surface-600 dark:text-surface-300">
                    <Check size={15} className="mt-0.5 shrink-0 text-brand-600 dark:text-brand-400" />
                    {t(c.label)}
                  </li>
                ))}
                {(o.inclusions ?? []).map((i) => (
                  <li key={i} className="flex items-start gap-2 text-sm text-surface-600 dark:text-surface-300">
                    <Check size={15} className="mt-0.5 shrink-0 text-brand-600 dark:text-brand-400" />
                    {t(i)}
                  </li>
                ))}
                <li className="flex items-start gap-2 text-sm text-surface-600 dark:text-surface-300">
                  <Check size={15} className="mt-0.5 shrink-0 text-brand-600 dark:text-brand-400" />
                  {t('{count} predefined sign-in and dashboard themes', { count: o.themes })}
                </li>
              </ul>
              <Link to={registerPath(o.tier, interval)} className="btn-primary mt-6 justify-center">
                {t(o.cta.label)}
              </Link>
            </div>
          ))}
        </div>
      </Section>

      <Section
        title={t('Included in every offer')}
        lead={t('These are not sold by tier. They carry no subscription gate in the product, so a Starter institution has exactly the same access to them as an Enterprise one.')}
      >
        <CheckList items={ALL_OFFER_CAPABILITIES.map((c) => t(c))} />
      </Section>

      <Section
        title={t('What makes up the cost')}
        lead={t('A deployment is not only a subscription. These are the four components; the price above is the SaaS subscription.')}
      >
        <CardGrid cols={4}>
          <InfoCard
            icon={<Wrench size={18} />}
            title={t('Implementation')}
            body={t("Set-up, configuration to the institution's programmes and rules, data migration from the existing systems, and validation before go-live. Sized by the state of the existing data more than by the number of students.")}
          />
          <InfoCard
            icon={<RefreshCw size={18} />}
            title={t('SaaS subscription')}
            body={t('The recurring cost of running the platform: hosting, isolation, backups, security updates and every functional improvement released during the term.')}
          />
          <InfoCard
            icon={<LifeBuoy size={18} />}
            title={t('Support and accompaniment')}
            body={t('Training for each role, assistance through the first full academic cycle, and ongoing support. The level is part of the offer and can be reinforced.')}
          />
          <InfoCard
            icon={<Puzzle size={18} />}
            title={t('Specific developments')}
            body={t('Integrations with systems particular to the institution, bespoke documents and reports, and functional additions requested by the establishment. Quoted separately, per scope.')}
          />
        </CardGrid>
      </Section>

      <Section title={t('How subscribing works')}>
        <div className="card">
          <p className="text-sm text-surface-600 dark:text-surface-300">
            {t('Create your institution, confirm your email address and pay securely with Stripe. Your workspace is created as soon as the payment is confirmed, and you sign in with the password you chose.')}
          </p>
          <p className="mt-3 text-sm text-surface-600 dark:text-surface-300">
            {t('Data migration, training and specific developments are agreed separately. Ask for a demonstration if you want to discuss them first.')}
          </p>
        </div>
      </Section>
    </MarketingPage>
  );
}
