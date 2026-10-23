import { ReactNode } from 'react';
import { AlertCircle, Inbox, Loader2 } from 'lucide-react';
import { twMerge } from 'tailwind-merge';
import { useI18n } from '../../i18n';

/**
 * Loading / empty / error states.
 *
 * These were written inline on every page and had drifted into a dozen
 * variants each — six different red error banners, and several tables that
 * rendered a bare header row with nothing under it when the dataset was
 * empty, which reads as "broken" rather than "nothing here yet".
 */

export function LoadingState({
  label,
  className = '',
}: {
  /** Already-translated text; defaults to « Loading… ». */
  label?: string;
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <div
      className={twMerge('flex items-center justify-center gap-2 py-12 text-sm text-surface-500', className)}
      role="status"
      aria-live="polite"
    >
      <Loader2 size={18} className="animate-spin" aria-hidden="true" />
      {label ?? t('Loading…')}
    </div>
  );
}

/**
 * "Nothing here" — with an optional call to action, because an empty list the
 * user can't act on is a dead end. `icon` defaults to a neutral inbox so a
 * caller never has to pick one just to get a sane state.
 */
export function EmptyState({
  title,
  description,
  icon,
  action,
  className = '',
}: {
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={twMerge('flex flex-col items-center justify-center gap-2 px-4 py-12 text-center', className)}>
      <div className="text-surface-400" aria-hidden="true">
        {icon ?? <Inbox size={26} />}
      </div>
      <p className="text-sm font-medium text-surface-700 dark:text-surface-300">{title}</p>
      {description && <p className="max-w-sm text-sm text-surface-500">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/**
 * The error banner. `role="alert"` so a screen reader announces a failed
 * mutation — previously these were plain <p>s that a non-sighted user would
 * never learn about.
 */
export function ErrorBanner({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <p
      role="alert"
      className={twMerge(
        'flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300',
        className,
      )}
    >
      <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/** Full-block error, for when a page's primary fetch failed outright. */
export function ErrorState({
  title,
  description,
  action,
  className = '',
}: {
  /** Already-translated text; defaults to « Could not load this page ». */
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <div
      role="alert"
      className={twMerge('flex flex-col items-center justify-center gap-2 px-4 py-12 text-center', className)}
    >
      <AlertCircle size={26} className="text-red-500" aria-hidden="true" />
      <p className="text-sm font-medium text-surface-700 dark:text-surface-300">{title ?? t('Could not load this page')}</p>
      {description && <p className="max-w-sm text-sm text-surface-500">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
