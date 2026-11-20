import { Helmet } from 'react-helmet-async';

/**
 * Per-page SEO. Renders <title>, description, canonical, and Open Graph / Twitter
 * meta into <head> via react-helmet-async. On the public marketing pages this is
 * what search engines and social-share cards read.
 *
 * `title` and `description` arrive ALREADY in the page's language: a fixed page passes
 * `t('…')`, a dynamic page (a programme, a blog post) passes its record as stored — this
 * component never translates, so a record's title is never rewritten.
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

const SITE_NAME = 'EduScola';
/** The brand card (logo on navy, 1200×630) every page shares unless it has its own image. */
const DEFAULT_IMAGE = '/og-image.png';

function absoluteUrl(url?: string): string | undefined {
  if (!url) return typeof window !== 'undefined' ? window.location.href : undefined;
  if (/^https?:\/\//.test(url)) return url;
  if (typeof window !== 'undefined') return `${window.location.origin}${url.startsWith('/') ? '' : '/'}${url}`;
  return url;
}

export function Seo({ title, description, image = DEFAULT_IMAGE, url, type = 'website', noindex }: SeoProps) {
  // One spelling of the name everywhere (title, og:site_name, structured data): a
  // consistent entity name is what lets a search or answer engine tie them together.
  const fullTitle = title.toLowerCase().includes(SITE_NAME.toLowerCase()) ? title : `${title} | ${SITE_NAME}`;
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
      {image === DEFAULT_IMAGE && <meta property="og:image:width" content="1200" />}
      {image === DEFAULT_IMAGE && <meta property="og:image:height" content="630" />}
      {image === DEFAULT_IMAGE && <meta property="og:image:alt" content="EduScola — Innovative ERP for Education" />}

      {/* Twitter */}
      <meta name="twitter:card" content={image ? 'summary_large_image' : 'summary'} />
      <meta name="twitter:title" content={fullTitle} />
      {description && <meta name="twitter:description" content={description} />}
      {image && <meta name="twitter:image" content={absoluteUrl(image)} />}
    </Helmet>
  );
}
