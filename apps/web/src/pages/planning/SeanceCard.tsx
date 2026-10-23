import { Clock, Copy, DoorOpen, GraduationCap, Pencil, RotateCcw, Trash2, User, Video, XCircle } from 'lucide-react';
import type { SeanceOccurrence } from '../../api';
import { useI18n } from '../../i18n';
import { PARITY_BADGES } from './constants';

/**
 * One séance in the weekly grid.
 *
 * A cancelled occurrence is shown STRUCK THROUGH rather than hidden: the weekly
 * template still says the class normally runs, and silently omitting it would
 * read as "nothing was ever scheduled here" — which is the opposite of what a
 * cancellation records.
 */
export function SeanceCard({
  occurrence,
  canWrite,
  onEdit,
  onDuplicate,
  onDelete,
  onCancel,
  onRestore,
  periodNote,
}: {
  occurrence: SeanceOccurrence;
  canWrite: boolean;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  /** Per-date actions: absent in the "semaine type" view, where no date is shown. */
  onCancel?: () => void;
  onRestore?: () => void;
  /**
   * Set when the séance covers only PART of the period being viewed (feedback
   * #476): it is drawn in amber and the note is its hover text.
   */
  periodNote?: string | null;
}) {
  const { t } = useI18n();
  const { seance: s, cancelled, cancelReason } = occurrence;
  const parity = PARITY_BADGES[s.weekParity];

  return (
    <div
      title={periodNote ?? undefined}
      className={
        'group rounded-lg border p-2 text-xs transition ' +
        (cancelled
          ? 'border-surface-200 bg-surface-50 opacity-70 dark:border-surface-700 dark:bg-surface-800/50'
          : periodNote
            ? 'border-amber-300 bg-amber-50 hover:border-amber-400 dark:border-amber-500/40 dark:bg-amber-500/10'
            : 'border-brand-200 bg-brand-50 hover:border-brand-300 dark:border-brand-500/40 dark:bg-brand-500/10')
      }
    >
      <div className="flex items-start justify-between gap-1">
        <span className={'flex items-center gap-1 font-semibold ' + (cancelled ? 'text-surface-500' : periodNote ? 'text-amber-800 dark:text-amber-200' : 'text-brand-800 dark:text-brand-200')}>
          <Clock size={11} className="shrink-0" />
          {s.startTime}–{s.endTime}
        </span>
        {parity && (
          <span className="shrink-0 rounded bg-violet-100 px-1 py-0.5 text-[10px] font-medium text-violet-700 dark:bg-violet-500/20 dark:text-violet-300">
            {t(parity)}
          </span>
        )}
      </div>

      <p className={'mt-1 truncate font-medium ' + (cancelled ? 'text-surface-500 line-through' : 'text-surface-900 dark:text-surface-50')} title={s.matiereName ?? undefined}>
        {s.matiereName ?? t('Unknown subject')}
      </p>

      <p className="mt-0.5 flex items-center gap-1 truncate text-surface-600 dark:text-surface-400" title={s.professeurName ?? undefined}>
        <User size={10} className="shrink-0" />
        {s.professeurName ?? '—'}
      </p>
      <p className="flex items-center gap-1 truncate text-surface-600 dark:text-surface-400" title={s.classeName ?? undefined}>
        <GraduationCap size={10} className="shrink-0" />
        {s.classeName ?? '—'}
      </p>
      {s.salleName && (
        <p className="flex items-center gap-1 truncate text-surface-600 dark:text-surface-400">
          {s.online ? <Video size={10} className="shrink-0" /> : <DoorOpen size={10} className="shrink-0" />}
          {s.salleName}
        </p>
      )}

      {periodNote && (
        <p className="mt-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">
          {t('Limited period')}
        </p>
      )}

      {cancelled && (
        <p className="mt-1 rounded bg-surface-200 px-1.5 py-0.5 text-[10px] font-medium text-surface-700 dark:bg-surface-700 dark:text-surface-300">
          {cancelReason ? t('Cancelled — {reason}', { reason: cancelReason }) : t('Cancelled')}
        </p>
      )}

      {canWrite && (
        <div className="mt-1.5 flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
          <IconAction label={t('Edit')} onClick={onEdit}>
            <Pencil size={12} />
          </IconAction>
          <IconAction label={t('Duplicate')} onClick={onDuplicate}>
            <Copy size={12} />
          </IconAction>
          {cancelled && onRestore ? (
            <IconAction label={t('Restore this date')} onClick={onRestore}>
              <RotateCcw size={12} />
            </IconAction>
          ) : !cancelled && onCancel ? (
            <IconAction label={t('Cancel this date')} onClick={onCancel}>
              <XCircle size={12} />
            </IconAction>
          ) : null}
          <IconAction label={t('Delete session')} onClick={onDelete} danger>
            <Trash2 size={12} />
          </IconAction>
        </div>
      )}
    </div>
  );
}

function IconAction({
  label,
  onClick,
  danger,
  children,
}: {
  label: string;
  onClick: () => void;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={
        'rounded p-1 transition hover:bg-white/70 dark:hover:bg-surface-800 ' +
        (danger ? 'text-red-600 dark:text-red-400' : 'text-surface-600 dark:text-surface-300')
      }
    >
      {children}
    </button>
  );
}
