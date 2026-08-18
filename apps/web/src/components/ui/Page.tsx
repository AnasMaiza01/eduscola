import { ReactNode } from 'react';
import { twMerge } from 'tailwind-merge';

/**
 * Page shell primitives.
 *
 * The census behind these: 50 of 69 pages already wrote
 * `mx-auto max-w-{N}xl space-y-6` by hand, 60 wrote
 * `<h1 className="text-2xl font-bold tracking-tight">` verbatim, and 39 wrote
 * `<p className="mt-1 text-surface-500">`. The deviations were not deliberate
 * — e.g. ExamsPage rendered at max-w-4xl for a student and max-w-5xl for a
 * teacher, and nine pages used `flex flex-col gap-4` with a smaller subtitle
 * for no reason anyone could name.
 *
 * `width` stays a prop because it IS meaningful: a settings form wants 3xl, a
 * dense timetable wants 6xl. What was never meaningful was the same KIND of
 * page picking a different width from its neighbour.
 */

const WIDTHS = {
  sm: 'max-w-2xl',
  md: 'max-w-3xl',
  lg: 'max-w-4xl',
  /** The default — what most CRUD list/detail pages use. */
  xl: 'max-w-5xl',
  '2xl': 'max-w-6xl',
  full: 'max-w-7xl',
} as const;

export type PageWidth = keyof typeof WIDTHS;

export function PageContainer({
  width = 'xl',
  className = '',
  children,
}: {
  width?: PageWidth;
  className?: string;
  children: ReactNode;
}) {
  return <div className={twMerge('mx-auto space-y-6', WIDTHS[width], className)}>{children}</div>;
}

/**
 * Title + optional subtitle + optional right-aligned actions.
 *
 * `flex-wrap` and `gap-3` are not decoration: 13 pages used a bare
 * `flex items-center justify-between`, which collides the title into the
 * action buttons once a translated title grows or the viewport narrows.
 */
export function PageHeader({
  title,
  subtitle,
  actions,
  /** Rendered under the title — badges, breadcrumb-ish metadata. */
  meta,
  className = '',
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  meta?: ReactNode;
  className?: string;
}) {
  return (
    <div className={twMerge('flex flex-wrap items-start justify-between gap-3', className)}>
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-surface-500">{subtitle}</p>}
        {meta}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/**
 * A section heading inside a page (above a table or a card group). Sits one
 * level below PageHeader's h1 so the document outline is actually a hierarchy
 * — several pages jumped from h1 straight to a styled <div>.
 */
export function SectionHeader({
  title,
  subtitle,
  actions,
  className = '',
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={twMerge('flex flex-wrap items-center justify-between gap-3', className)}>
      <div className="min-w-0">
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        {subtitle && <p className="mt-0.5 text-sm text-surface-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
