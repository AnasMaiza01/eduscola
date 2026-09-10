import { Helmet } from 'react-helmet-async';
import { useMarketingLocale } from '../i18n/MarketingLocaleProvider';
import { translate } from '../i18n/marketing-locale';

/**
 * Per-page SEO. Renders <title>, description, canonical, and Open Graph / Twitter
 * meta into <head> via react-helmet-async. On the public marketing pages this is
 * what search engines and social-share cards read. Dynamic pages (a program, a
 * blog post) pass their fetched data straight in.
 */
export interface SeoProps {
  title: string;
  description?: string;
  image?: string;
  /** Path or absolute URL of this page; used for canonical + og:url. */
  url?: string;
  /** 'website' (default) or 'article' for blog posts. */
  type?: 'website' | 'article';
  /** Keep a page out of the index (e.g. thin/utility pages). */
  noindex?: boolean;
}

const SITE_NAME = 'eduscola';

function absoluteUrl(url?: string): string | undefined {
  if (!url) return typeof window !== 'undefined' ? window.location.href : undefined;
  if (/^https?:\/\//.test(url)) return url;
  if (typeof window !== 'undefined') return `${window.location.origin}${url.startsWith('/') ? '' : '/'}${url}`;
  return url;
}

export function Seo({ title: rawTitle, description: rawDescription, image, url, type = 'website', noindex }: SeoProps) {
  // <title> and the meta descriptions live in <head>, which the catalogue
  // translator (a DOM walk under the app root) never reaches — so a French
  // page carried an English tab title. Same catalogue, applied here by hand;
  // a title with no entry stays in the source language, as on the page.
  const { locale } = useMarketingLocale();
  const title = translate(rawTitle, locale);
  const description = rawDescription === undefined ? undefined : translate(rawDescription, locale);
  const fullTitle = title.includes(SITE_NAME) ? title : `${title} | ${SITE_NAME}`;
  const canonical = absoluteUrl(url);
  return (
    <Helmet>
      <title>{fullTitle}</title>
      {description && <meta name="description" content={description} />}
      {noindex && <meta name="robots" content="noindex,nofollow" />}
      {canonical && <link rel="canonical" href={canonical} />}

      {/* Open Graph */}
      <meta property="og:site_name" content={SITE_NAME} />
      <meta property="og:type" content={type} />
      <meta property="og:title" content={fullTitle} />
      {description && <meta property="og:description" content={description} />}
      {canonical && <meta property="og:url" content={canonical} />}
      {image && <meta property="og:image" content={absoluteUrl(image)} />}

      {/* Twitter */}
      <meta name="twitter:card" content={image ? 'summary_large_image' : 'summary'} />
      <meta name="twitter:title" content={fullTitle} />
      {description && <meta name="twitter:description" content={description} />}
      {image && <meta name="twitter:image" content={absoluteUrl(image)} />}
    </Helmet>
  );
}
