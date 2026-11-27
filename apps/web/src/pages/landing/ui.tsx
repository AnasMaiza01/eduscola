import { ReactNode } from 'react';

/**
 * Small presentational pieces shared by the home page's sections
 * (the 2026-11-27 design, new_design/*.html).
 */

/** The page's horizontal measure. */
export const WRAP = 'mx-auto max-w-7xl px-5 lg:px-8';

/** The design's card: white, hairline border, 12 px radius. */
export const CARD = 'rounded-xl border border-navy-100 bg-white';

/**
 * A section's heading row: title and sub-line on the left, an optional
 * "see more" link on the right (stacked under the title on a phone).
 */
export function SectionHead({ title, lead, more, className = '' }: { title: ReactNode; lead?: ReactNode; more?: ReactNode; className?: string }) {
  return (
    <div className={`reveal flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-end ${className}`}>
      <div className="max-w-3xl">
        {/* text-balance: these run ~40 % longer in French, and an orphaned last word reads as a bug. */}
        <h2 className="text-balance text-2xl font-semibold leading-tight tracking-[-0.02em] text-navy-900 sm:text-[1.75rem] lg:text-3xl">{title}</h2>
        {lead && <p className="mt-2 text-pretty text-base leading-relaxed text-navy-600">{lead}</p>}
      </div>
      {more}
    </div>
  );
}

/** The small bordered "see more" link of a section head. */
export const MORE_LINK =
  'inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-navy-100 bg-white px-3.5 py-2 font-display text-sm font-semibold text-brand-600 transition hover:bg-brand-50';
