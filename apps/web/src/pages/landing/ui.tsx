import { ReactNode } from 'react';

/**
 * Small presentational pieces shared by the home page's sections.
 */

/**
 * A capture of the RUNNING product (public/screenshots, 1440×900). WebP at two
 * widths with the PNG as the fallback; `width`/`height` reserve the box so nothing
 * shifts when the image arrives.
 */
export function Shot({
  name,
  alt,
  sizes,
  eager = false,
  className = '',
}: {
  name: string;
  alt: string;
  /** How wide the image is DISPLAYED, so the browser can pick the 720 px file on a phone. */
  sizes: string;
  /** Above the fold: load now and first. Everything else is lazy. */
  eager?: boolean;
  className?: string;
}) {
  return (
    <picture>
      <source type="image/webp" srcSet={`/screenshots/${name}-720.webp 720w, /screenshots/${name}.webp 1440w`} sizes={sizes} />
      <img
        src={`/screenshots/${name}.png`}
        alt={alt}
        width={1440}
        height={900}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        {...(eager ? { fetchpriority: 'high' } : {})}
        className={`block h-auto w-full ${className}`}
      />
    </picture>
  );
}

/** Browser chrome around a capture: says "this is the web application" without a device mockup. */
export function BrowserFrame({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`overflow-hidden rounded-xl bg-white shadow-[0_0_0_1px_rgb(13_24_38/0.08),0_30px_60px_-20px_rgb(13_24_38/0.35)] sm:rounded-2xl ${className}`}>
      <div className="flex h-9 items-center gap-1.5 border-b border-navy-100 bg-navy-50 px-3.5 sm:h-10" aria-hidden="true">
        <span className="h-2.5 w-2.5 rounded-full bg-navy-200" />
        <span className="h-2.5 w-2.5 rounded-full bg-navy-200" />
        <span className="h-2.5 w-2.5 rounded-full bg-navy-200" />
        <span className="ms-3 hidden h-5 flex-1 items-center rounded-md bg-white px-2.5 font-mono text-[11px] text-navy-500 ring-1 ring-navy-100 sm:flex sm:max-w-xs" translate="no">
          eduscola.net
        </span>
      </div>
      {children}
    </div>
  );
}

/**
 * A section's heading block. `align="start"` is the editorial default (a heading
 * that starts a column); `center` is for the few sections built symmetrically.
 */
export function SectionHead({
  eyebrow,
  title,
  lead,
  align = 'start',
  className = '',
}: {
  eyebrow?: string;
  title: string;
  lead?: ReactNode;
  align?: 'start' | 'center';
  className?: string;
}) {
  return (
    <div className={`reveal ${align === 'center' ? 'mx-auto max-w-3xl text-center' : 'max-w-2xl'} ${className}`}>
      {eyebrow && <p className="site-eyebrow">{eyebrow}</p>}
      {/* text-balance: these run ~40 % longer in French, and an orphaned last word reads as a bug. */}
      <h2 className="mt-3 text-balance text-3xl font-semibold leading-[1.1] tracking-[-0.02em] sm:text-4xl lg:text-[2.75rem]">{title}</h2>
      {lead && <p className="mt-5 text-pretty text-lg leading-relaxed text-navy-600 [.site-dark_&]:text-navy-300">{lead}</p>}
    </div>
  );
}

/** The page's horizontal measure. */
export const WRAP = 'mx-auto max-w-7xl px-5 lg:px-8';
