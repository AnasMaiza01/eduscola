import { ReactNode } from 'react';
import { twMerge } from 'tailwind-merge';

/**
 * Status badge.
 *
 * Sixteen pages each declared their own `STATUS_CLS` / `STATUS_COLORS` /
 * `STATUS_STYLE` / `STATUS_META` map, and they had drifted badly: "success"
 * was written four different ways (`bg-green-50`, `bg-green-100`,
 * `bg-emerald-50`, `bg-emerald-100`), "danger" three (`red-50`, `red-100`,
 * `rose-100`), and the dark variants disagreed on `/10` vs `/15`. The SHAPE
 * disagreed too — `rounded-full` vs `rounded-md`, `font-semibold` vs
 * `font-medium`. Same concept, eight renderings.
 *
 * So the vocabulary here is SEMANTIC (what the status means), not chromatic
 * (what colour someone reached for). A page maps its own domain statuses onto
 * a tone; the tone owns the colour, once.
 */

const TONES = {
  /** Terminal + good: paid, delivered, completed, approved, compliant, synced. */
  success: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  /** Awaiting someone: pending, requested, under review, in progress. */
  warning: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  /** Terminal + bad: rejected, cancelled, failed, overdue, non-compliant. */
  danger: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
  /** Active but not terminal: scheduled, submitted, ready, ongoing. */
  info: 'bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300',
  /** No state worth colouring: draft, planned, archived, not applicable. */
  neutral: 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300',
  /** Reserved for the one "published/validated" step above plain success. */
  accent: 'bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300',
} as const;

export type BadgeTone = keyof typeof TONES;

export function Badge({
  tone = 'neutral',
  className = '',
  children,
}: {
  tone?: BadgeTone;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={twMerge(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold',
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/**
 * The shared status→tone vocabulary, so two modules never disagree about
 * whether "cancelled" is a warning or a danger. Unknown statuses fall back to
 * `neutral` rather than throwing or rendering an unstyled pill.
 */
const STATUS_TONES: Record<string, BadgeTone> = {
  // success
  paid: 'success', delivered: 'success', completed: 'success', approved: 'success',
  compliant: 'success', synced: 'success', active: 'success', validated: 'success',
  present: 'success', signed: 'success', resolved: 'success', admis: 'success',
  // warning
  pending: 'warning', requested: 'warning', partial: 'warning', 'under-review': 'warning',
  'in-progress': 'warning', in_progress: 'warning', analyzing: 'warning', fixing: 'warning',
  late: 'warning', rattrapage: 'warning', reviewed: 'warning', admis_credit: 'warning',
  // danger
  rejected: 'danger', cancelled: 'danger', failed: 'danger', overdue: 'danger',
  'non-compliant': 'danger', unpaid: 'danger', absent: 'danger', suspended: 'danger',
  ajourne: 'danger', redoublant: 'danger',
  // info
  scheduled: 'info', submitted: 'info', ready: 'info', ongoing: 'info', open: 'info',
  // neutral
  draft: 'neutral', planned: 'neutral', archived: 'neutral', closed: 'neutral',
  excused: 'neutral',
  // accent
  published: 'accent',
};

export function toneForStatus(status: string | null | undefined): BadgeTone {
  if (!status) return 'neutral';
  return STATUS_TONES[status.toLowerCase().trim()] ?? 'neutral';
}

/** Convenience: badge whose tone is derived from the status string itself. */
export function StatusBadge({
  status,
  label,
  className = '',
}: {
  status: string | null | undefined;
  /** Display text when it differs from the raw status (translations, casing). */
  label?: ReactNode;
  className?: string;
}) {
  return (
    <Badge tone={toneForStatus(status)} className={className}>
      {label ?? status ?? '—'}
    </Badge>
  );
}
