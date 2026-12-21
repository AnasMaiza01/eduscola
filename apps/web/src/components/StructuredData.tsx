import { Helmet } from 'react-helmet-async';
import { LEGAL } from '../legal-entity';
import { CONTACT_EMAIL } from './ContactSection';
import { NEIVOS_URL } from './NeivosLogo';
import { useI18n } from '../i18n';
import { MARKETING_MODULES } from '../marketing/modules';

/**
 * JSON-LD structured data (cahier des charges §15: «des données structurées
 * lorsque cela est pertinent»).
 *
 * Five types, each emitted only where it is genuinely true of the page:
 *   Organization      — Neivos, the publisher. Site-wide.
 *   WebSite           — this site, published by that organization. Site-wide.
 *   SoftwareApplication — EduScola, the product. Site-wide.
 *   FAQPage           — only where real questions and answers are rendered.
 *   BreadcrumbList    — per page, from its position in the §6 menu.
 *
 * THE HONESTY RULES THAT APPLY TO MARKUP TOO. Structured data is a machine-
 * readable set of assertions, and the same standard applies as to the visible
 * page:
 *  - No `aggregateRating`. There are no reviews. Inventing a rating is both a
 *    lie and a search-engine penalty when it cannot be found on the page.
 *  - No `offers` with a price. Amounts come from Stripe at run time, and claiming a figure in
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
 * Organization + WebSite + SoftwareApplication, rendered once site-wide from the
 * marketing layout. Company and product are separate entities on purpose: §7 requires the site to
 * keep the distinction between Neivos (the company) and EduScola (the product),
 * and collapsing them in the markup would contradict the page that states it.
 */
export function SiteStructuredData() {
  const { t } = useI18n();
  const origin = siteOrigin();
  // Stable identifiers, so the three nodes reference each other instead of
  // repeating themselves, and so a consumer can tell that the Organization named
  // as publisher IS the one described above it.
  const orgId = `${origin}/#organization`;
  const siteId = `${origin}/#website`;
  // A raster copy of the logo: consumers of `logo` do not all accept SVG.
  const logo = `${origin}/brand/eduscola-lockup.png`;

  const organization = compact({
    '@type': 'Organization',
    '@id': orgId,
    name: LEGAL.companyName,
    url: origin || undefined,
    sameAs: [NEIVOS_URL],
    // The logo shown for THIS site is the product's, and it is declared twice on
    // purpose: as the publisher's logo for this site (what a search engine reads
    // to pick the site's logo) and on the Brand, which is what it actually is.
    logo: { '@type': 'ImageObject', url: logo, width: 1530, height: 359 },
    brand: { '@type': 'Brand', name: 'EduScola', slogan: 'Innovative ERP for Education', logo },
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

  const description = t(
    'EduScola is a SaaS educational ERP for higher education and vocational training institutions. It brings academic, pedagogical, administrative, financial and decision-making management into one platform.',
  );

  // No `potentialAction`/SearchAction: the public site has no search.
  const website = compact({
    '@type': 'WebSite',
    '@id': siteId,
    url: origin ? `${origin}/` : undefined,
    name: 'EduScola',
    description,
    inLanguage: ['fr', 'en'],
    publisher: { '@id': orgId },
  });

  const software = compact({
    '@type': 'SoftwareApplication',
    '@id': `${origin}/#software`,
    name: 'EduScola',
    applicationCategory: 'BusinessApplication',
    applicationSubCategory: 'Educational ERP',
    operatingSystem: 'Web',
    url: origin || undefined,
    image: logo,
    // A capture of the running application (scripts/capture-screenshots.mjs).
    screenshot: `${origin}/screenshots/dashboard.webp`,
    description,
    inLanguage: ['fr', 'en'],
    audience: {
      '@type': 'Audience',
      audienceType: t('Universities, higher education schools, private institutions and vocational training centres.'),
    },
    // The modules in production, by the names the /modules page gives them: what an
    // answer engine lists when asked what the product covers. Roadmap entries are left out.
    featureList: MARKETING_MODULES.filter((m) => m.status === 'live').map((m) => t(m.title)),
    publisher: { '@id': orgId },
    isPartOf: { '@id': siteId },
    // NO `offers` block: amounts come from Stripe at run time, not from the
    // site. NO `aggregateRating`: there are no reviews to aggregate. (Both are
    // what a search engine's software rich result requires — so this node is
    // descriptive, and deliberately not eligible for one.)
  });

  // Three blocks rather than one @graph: every consumer reads a top-level @type,
  // not all of them walk a graph. The @id references tie them together either way.
  const ctx = { '@context': 'https://schema.org' };
  return (
    <>
      <JsonLd data={{ ...ctx, ...organization }} />
      <JsonLd data={{ ...ctx, ...website }} />
      <JsonLd data={{ ...ctx, ...software }} />
    </>
  );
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
