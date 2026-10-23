import { ReactNode } from 'react';
import { twMerge } from 'tailwind-merge';
import { useI18n } from '../../i18n';
import { EmptyState, ErrorState, LoadingState } from './States';

/**
 * Table shell.
 *
 * The audit found 92 tables with 8 distinct `<thead>` stylings, 7 `<th>`
 * paddings and 9 `<td>` paddings. Worse, 35 of them sat inside
 * `card p-0 overflow-hidden` with NO inner scroll container — on a narrow
 * viewport their right-hand columns (which is where the action buttons live)
 * were clipped off with no way to reach them.
 *
 * `TableShell` owns the card + the horizontal scroll + the loading/empty/error
 * branch, so a caller cannot forget any of them. The `<thead>`/`<th>`/`<td>`
 * classes are exported as constants rather than as wrapper components: the
 * tables here render wildly different cell content, and wrapping every cell
 * would have meant rewriting all 92 call sites instead of just their shells.
 */

/** Dominant header row styling (50 of 92 tables already used exactly this). */
export const TH_ROW =
  'border-b border-surface-200 text-left text-surface-500 dark:border-surface-800';
/** The `text-xs uppercase` variant, kept for the dense Phase-16 pages. */
export const TH_ROW_DENSE =
  'border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800';
export const TH_CELL = 'px-4 py-3 font-medium';
export const TD_CELL = 'px-4 py-3';
/** Body row: bottom border, no border on the last row, consistent hover. */
export const TR_BODY =
  'border-b border-surface-100 transition last:border-0 hover:bg-surface-50 dark:border-surface-800/60 dark:hover:bg-surface-800/40';

export function TableShell({
  /** True while the primary fetch is in flight. */
  loading = false,
  /** Non-null when the fetch failed. */
  error = null,
  /** True when the fetch succeeded but returned nothing. */
  empty = false,
  emptyTitle,
  emptyDescription,
  emptyIcon,
  emptyAction,
  onRetry,
  className = '',
  children,
}: {
  loading?: boolean;
  error?: string | null;
  empty?: boolean;
  /** Already-translated text; defaults to « Nothing here yet ». */
  emptyTitle?: ReactNode;
  emptyDescription?: ReactNode;
  emptyIcon?: ReactNode;
  emptyAction?: ReactNode;
  onRetry?: () => void;
  className?: string;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className={twMerge('card overflow-hidden p-0', className)}>
      {loading ? (
        <LoadingState />
      ) : error ? (
        <ErrorState
          description={error}
          action={
            onRetry && (
              <button type="button" onClick={onRetry} className="btn-secondary">
                {t('Try again')}
              </button>
            )
          }
        />
      ) : empty ? (
        <EmptyState title={emptyTitle ?? t('Nothing here yet')} description={emptyDescription} icon={emptyIcon} action={emptyAction} />
      ) : (
        // The scroll container the 35 clipped tables were missing. `card` above
        // keeps `overflow-hidden` for its rounded corners, so the scrolling has
        // to happen on an inner element — not on the card itself.
        <div className="overflow-x-auto">{children}</div>
      )}
    </div>
  );
}
