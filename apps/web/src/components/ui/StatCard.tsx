import { ReactNode } from 'react';
import { twMerge } from 'tailwind-merge';
import { Skeleton } from '../Skeleton';

/**
 * The summary tile used above list pages and on dashboards.
 *
 * Four independent implementations existed — `DashboardPage.StatTile`,
 * `AttendancePage.StatCard`, `ApplicantsPage.StatCard` and
 * `TeacherPortalPage.Stat` — with three different tone vocabularies
 * (`'green'|'red'`, `'brand'|'sky'|'amber'|'green'|'red'`, and a raw
 * className string) and three different value typographies. The Payments page
 * meanwhile rendered its figures inside coloured pills, which made "Overdue:
 * 0" — good news — look like an alarm.
 *
 * So: the tone here colours the ICON, never the number. A figure is a figure;
 * the reader decides whether 0 is good.
 */

const TONES = {
  neutral: 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300',
  brand: 'bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300',
  success: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300',
  warning: 'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300',
  danger: 'bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-300',
  info: 'bg-navy-50 text-navy-600 dark:bg-navy-400/15 dark:text-navy-300',
} as const;

export type StatTone = keyof typeof TONES;

export function StatCard({
  label,
  value,
  icon,
  tone = 'neutral',
  hint,
  onClick,
  loading = false,
  className = '',
}: {
  label: ReactNode;
  value: ReactNode;
  icon?: ReactNode;
  tone?: StatTone;
  /** Small caption under the figure (e.g. "of 40 enrolled"). */
  hint?: ReactNode;
  onClick?: () => void;
  loading?: boolean;
  className?: string;
}) {
  const body = (
    <>
      {icon && (
        <div className={twMerge('grid h-11 w-11 shrink-0 place-items-center rounded-lg', TONES[tone])} aria-hidden="true">
          {icon}
        </div>
      )}
      <div className="min-w-0">
        <p className="truncate text-sm text-surface-500">{label}</p>
        {loading ? (
          <Skeleton className="mt-1 h-7 w-16" />
        ) : (
          <p className="truncate text-2xl font-bold tabular-nums">{value}</p>
        )}
        {hint && !loading && <p className="mt-0.5 truncate text-xs text-surface-400">{hint}</p>}
      </div>
    </>
  );

  // A tile that does nothing must not be a <button>: it takes a tab stop and
  // announces itself as actionable to a screen reader for no reason.
  if (!onClick) {
    return <div className={twMerge('card-tight flex items-center gap-4', className)}>{body}</div>;
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className={twMerge(
        'card-tight flex items-center gap-4 text-left transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/50 dark:hover:border-brand-500/40',
        className,
      )}
    >
      {body}
    </button>
  );
}

/** Responsive row of tiles — the grid every page was hand-rolling. */
export function StatGrid({ className = '', children }: { className?: string; children: ReactNode }) {
  return (
    <div className={twMerge('grid gap-3 sm:grid-cols-2 lg:grid-cols-4', className)}>{children}</div>
  );
}
