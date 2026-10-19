import { ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { twMerge } from 'tailwind-merge';
import { useI18n } from '../../i18n';

/**
 * A titled card around a chart — the Dashboard's analytics block and the
 * Statistics module share it.
 *
 * The body is data (axis ticks, class names, grade letters), not prose: left to
 * the runtime machine translator, the SVG tick "2025-08" came out as "Dim Aug",
 * so it is marked `data-no-translate`. Callers translate the title themselves.
 */
export function ChartCard({
  icon,
  title,
  subtitle,
  action,
  className = '',
  children,
}: {
  icon?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  /** Right-aligned header slot, e.g. a "View details" link. */
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={twMerge('card', className)}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-medium text-surface-700 dark:text-surface-300">
            {icon} {title}
          </p>
          {subtitle && <p className="mt-0.5 text-xs text-surface-500">{subtitle}</p>}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      <div data-no-translate>{children}</div>
    </div>
  );
}

/** The chart's loading spinner, or its "nothing to plot" line. */
export function ChartPlaceholder({ loading, emptyText, height = 200 }: { loading: boolean; emptyText?: ReactNode; height?: number }) {
  const { t } = useI18n();
  return loading ? (
    <div className="grid place-items-center" style={{ height }}><Loader2 size={20} className="animate-spin text-surface-400" /></div>
  ) : (
    <div className="grid place-items-center px-4 text-center text-sm text-surface-400" style={{ height }}>{emptyText ?? t('No data yet')}</div>
  );
}
