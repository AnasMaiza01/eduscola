import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { mondayOf } from '../../components/WeekPicker';
import { useI18n } from '../../i18n';
import { shiftDays } from './constants';

/** Most weeks one period may span — a school year. One week is a dated grid; more is one typical week. */
export const MAX_PERIOD_WEEKS = 53;

const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / DAY_MS);

/** The Monday of every week the period touches, first to last. */
export function weeksOfPeriod(start: string, end: string): string[] {
  const out: string[] = [];
  for (let m = mondayOf(start); m <= end && out.length < MAX_PERIOD_WEEKS; m = shiftDays(m, 7)) out.push(m);
  return out;
}

/** The default period: the working week the date falls in. */
export function weekPeriod(date: string, weekend: boolean): [string, string] {
  const monday = mondayOf(date);
  return [monday, shiftDays(monday, weekend ? 6 : 4)];
}

/** A real calendar date with a plausible year — typing "2025" passes through 0002, 0020, 0202 on the way. */
const isPlausibleDate = (v: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(v) && Number(v.slice(0, 4)) >= 1990 && Number(v.slice(0, 4)) <= 2100 && !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime());

/**
 * Planning's period selector (feedback #470, #480): a "Date début" and a
 * "Date fin". The arrows move the whole period by its own length, "Cette
 * semaine" snaps back to the current week.
 *
 * Typing a date by hand used to break it: every keystroke of a half-typed date
 * (year 0002, a month that puts the end before the start…) was applied at once
 * and the picker REWROTE the other date to keep them in order. The fields now
 * hold a draft; it is applied only once it is a complete, plausible, ordered
 * period (after a short pause, on Enter or on leaving the field), and an
 * invalid one is explained instead of silently moving the other date.
 */
export function PeriodPicker({ start, end, weekend, today, onChange }: {
  start: string;
  end: string;
  weekend: boolean;
  today: string;
  onChange: (start: string, end: string) => void;
}) {
  const { t } = useI18n();
  const [draftStart, setDraftStart] = useState(start);
  const [draftEnd, setDraftEnd] = useState(end);
  // The arrows / "Cette semaine" / the parent change the period: the drafts follow.
  useEffect(() => { setDraftStart(start); setDraftEnd(end); }, [start, end]);

  const complete = isPlausibleDate(draftStart) && isPlausibleDate(draftEnd);
  const error = !complete
    ? null
    : draftEnd < draftStart
      ? t('The end date must be after the start date.')
      : weeksOfPeriod(draftStart, draftEnd).length >= MAX_PERIOD_WEEKS && shiftDays(draftStart, MAX_PERIOD_WEEKS * 7 - 1) < draftEnd
        ? t('The period cannot exceed {count} weeks.', { count: MAX_PERIOD_WEEKS })
        : null;
  const valid = complete && !error;

  const commit = () => {
    if (valid && (draftStart !== start || draftEnd !== end)) onChange(draftStart, draftEnd);
  };
  const commitRef = useRef(commit);
  commitRef.current = commit;
  // Apply a valid draft after a pause in typing (a calendar pick lands here too).
  useEffect(() => {
    if (!valid || (draftStart === start && draftEnd === end)) return;
    const timer = setTimeout(() => commitRef.current(), 700);
    return () => clearTimeout(timer);
  }, [draftStart, draftEnd, valid, start, end]);

  const span = daysBetween(start, end) + 1;
  const shift = (dir: 1 | -1) => onChange(shiftDays(start, dir * span), shiftDays(end, dir * span));
  const [thisStart, thisEnd] = weekPeriod(today, weekend);
  const onThisWeek = start === thisStart && end === thisEnd;
  const arrow = 'inline-flex h-10 w-10 items-center justify-center rounded-xl border border-surface-200 bg-white text-surface-600 shadow-sm transition hover:bg-surface-100 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-300 dark:hover:bg-surface-800';
  const weeks = weeksOfPeriod(start, end).length;
  const fieldClass = (bad: boolean) => 'field mt-1.5 w-40' + (bad ? ' border-red-400 focus:border-red-500' : '');
  const onKey = (e: React.KeyboardEvent) => { if (e.key === 'Enter') commit(); };

  return (
    <div className="flex flex-wrap items-end gap-3">
      <button type="button" className={arrow} onClick={() => shift(-1)} aria-label={t('Previous period')} title={t('Previous period')}>
        <ChevronLeft size={18} />
      </button>
      <label className="block text-sm font-medium text-surface-700 dark:text-surface-300">
        {t('Start date')}
        <input type="date" className={fieldClass(!!error)} value={draftStart} onChange={(e) => setDraftStart(e.target.value)} onBlur={commit} onKeyDown={onKey} />
      </label>
      <label className="block text-sm font-medium text-surface-700 dark:text-surface-300">
        {t('End date')}
        <input type="date" className={fieldClass(!!error)} value={draftEnd} onChange={(e) => setDraftEnd(e.target.value)} onBlur={commit} onKeyDown={onKey} />
      </label>
      <button type="button" className={arrow} onClick={() => shift(1)} aria-label={t('Next period')} title={t('Next period')}>
        <ChevronRight size={18} />
      </button>
      <button type="button" className="btn-secondary h-10" disabled={onThisWeek} onClick={() => onChange(thisStart, thisEnd)}>
        {t('This week')}
      </button>
      {error ? (
        <span className="pb-2.5 text-xs font-medium text-red-600 dark:text-red-400" role="alert">{error}</span>
      ) : (
        <span className="pb-2.5 text-xs text-surface-500">
          {weeks > 1 ? t('{count} weeks · shown as a typical week', { count: weeks }) : t('{count} week', { count: weeks })}
        </span>
      )}
    </div>
  );
}
