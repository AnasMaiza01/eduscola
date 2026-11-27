import { ReactNode } from 'react';

/**
 * Small presentational pieces shared by the home page's sections, at the sizes of
 * the 2026-11-27 design (new_design/*.html): a dense page on a pale blue-grey
 * ground (#F5F8FD = navy-50), white cards with a hairline border, Poppins headings.
 */

/** The design's card: white, hairline border, 10 px radius. */
export const CARD = 'rounded-[10px] border border-navy-100 bg-white';

/** Space between the sections of the main column; `cv-auto` (index.css) defers their rendering. */
export const SECTION = 'cv-auto mb-[34px] scroll-mt-20';

/** A section heading (the design's h2: 23 px, semibold). */
export const H2 = 'text-balance font-display text-[1.375rem] font-semibold leading-tight tracking-[-0.02em] text-navy-900 sm:text-[1.45rem]';

/**
 * A section's heading row: title and sub-line on the left, an optional
 * "see more" link on the right (stacked under the title on a phone).
 */
export function SectionHead({ title, lead, more }: { title: ReactNode; lead?: ReactNode; more?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-end sm:gap-4">
      <div>
        <h2 className={H2}>{title}</h2>
        {lead && <p className="mt-1 text-[0.8125rem] text-navy-600">{lead}</p>}
      </div>
      {more}
    </div>
  );
}

/** The small bordered "see more" link of a section head. */
export const MORE_LINK =
  'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-navy-100 bg-white px-3 py-1.5 font-display text-[0.78rem] font-semibold text-brand-600 transition hover:bg-brand-50';

/** The design's compact buttons (hero, offers, sidebar). */
export const BTN = 'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[9px] border-[1.5px] px-[13px] py-[9px] font-display text-[0.78rem] font-semibold transition';
export const BTN_PRIMARY = `${BTN} border-transparent bg-brand-600 text-white shadow-[0_4px_12px_rgb(var(--brand-600)/0.28)] hover:bg-brand-700`;
export const BTN_OUTLINE = `${BTN} border-navy-900 bg-white text-navy-900 hover:bg-brand-50`;
