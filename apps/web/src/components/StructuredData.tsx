import { Helmet } from 'react-helmet-async';
import { LEGAL } from '../legal-entity';
import { CONTACT_EMAIL } from './ContactSection';
import { useI18n } from '../i18n';

/**
 * JSON-LD structured data (cahier des charges §15: «des données structurées
 * lorsque cela est pertinent»).
 *
 * Four types, each emitted only where it is genuinely true of the page:
 *   Organization      — Neivos, the publisher. Site-wide.
 *   SoftwareApplication — EduScola, the product. Site-wide.
 *   FAQPage           — only where real questions and answers are rendered.
 *   BreadcrumbList    — per page, from its position in the §6 menu.
 *
 * THE HONESTY RULES THAT APPLY TO MARKUP TOO. Structured data is a machine-
 * readable set of assertions, and the same standard applies as to the visible
 * page:
 *  - No `aggregateRating`. There are no reviews. Inventing a rating is both a
 *    lie and a search-engine penalty when it cannot be found on the page.
 *  - No `offers` with a price. Pricing is on quote, and claiming a figure in
 *    markup that the page does not show is exactly the mismatch §18 criterion 12
 *    exists to prevent.
 *  - Registration details come from legal-entity.ts and are OMITTED while they
 *    are `null`, rather than emitted empty.
 *  - A FAQPage is only declared where the questions are actually on the page.
 *    Declaring one on a page without them is misrepresentation.
 */

function siteOrigin(): string {
  if (typeof window === 'undefined') return '';
  return window.location.origin;
}

/** Drop null/undefined/empty keys so nothing is asserted as blank. */
function compact<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== null && v !== undefined && v !== ''));
}

function JsonLd({ data }: { data: Record<string, unknown> | Record<string, unknown>[] }) {
  return (
    <Helmet>
      <script type="application/ld+json">{JSON.stringify(data)}</script>
    </Helmet>
  );
}

/**
 * Organization + SoftwareApplication, rendered once site-wide from the
 * marketing layout. Two separate entities on purpose: §7 requires the site to
 * keep the distinction between Neivos (the company) and EduScola (the product),
 * and collapsing them in the markup would contradict the page that states it.
 */
export function SiteStructuredData() {
  const { t } = useI18n();
  const origin = siteOrigin();
  const organization = compact({
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: LEGAL.companyName,
    url: origin || undefined,
    email: LEGAL.email,
    description: t(
      'Neivos is a technology company specialising in digital solutions for education and institutional management, and the publisher of EduScola.',
    ),
    // Only stated once supplied — see legal-entity.ts.
    telephone: LEGAL.phone ?? undefined,
    vatID: LEGAL.vatNumber ?? undefined,
    address: LEGAL.address
      ? { '@type': 'PostalAddress', streetAddress: LEGAL.address, addressCountry: 'TN' }
      : undefined,
    contactPoint: {
      '@type': 'ContactPoint',
      contactType: 'sales',
      email: CONTACT_EMAIL,
      availableLanguage: ['fr', 'en'],
    },
  });

  const software = compact({
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'EduScola',
    applicationCategory: 'BusinessApplication',
    applicationSubCategory: 'Educational ERP',
    operatingSystem: 'Web',
    url: origin || undefined,
    description: t(
      'EduScola is a SaaS educational ERP for higher education and vocational training institutions. It brings academic, pedagogical, administrative, financial and decision-making management into one platform.',
    ),
    inLanguage: ['fr', 'en'],
    publisher: { '@type': 'Organization', name: LEGAL.companyName },
    // NO `offers` block: pricing is on quote, and no price is displayed on the
    // site. NO `aggregateRating`: there are no reviews to aggregate.
  });

  return <JsonLd data={[organization, software]} />;
}

/**
 * Breadcrumbs for a content page. `trail` is the visible path through the §6
 * menu, so the markup matches the navigation a visitor actually sees.
 */
export function BreadcrumbStructuredData({ trail }: { trail: { name: string; path: string }[] }) {
  const { t } = useI18n();
  const origin = siteOrigin();
  if (trail.length === 0) return null;
  return (
    <JsonLd
      data={{
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [{ name: t('Home'), path: '/' }, ...trail].map((item, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: item.name,
          item: `${origin}${item.path}`,
        })),
      }}
    />
  );
}

/**
 * FAQPage. Pass ONLY questions that are rendered on the same page — the whole
 * point of the type is that a search engine can show an answer the visitor will
 * then find. Emits nothing for an empty list rather than an empty FAQPage.
 */
export function FaqStructuredData({ items }: { items: { question: string; answer: string }[] }) {
  if (items.length === 0) return null;
  return (
    <JsonLd
      data={{
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: items.map((f) => ({
          '@type': 'Question',
          name: f.question,
          acceptedAnswer: { '@type': 'Answer', text: f.answer },
        })),
      }}
    />
  );
}
