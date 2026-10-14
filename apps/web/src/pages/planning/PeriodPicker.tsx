import { ChevronLeft, ChevronRight } from 'lucide-react';
import { mondayOf } from '../../components/WeekPicker';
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

/**
 * Planning's period selector (feedback #470): a "Date début" and a "Date fin"
 * instead of one week at a time. The arrows move the whole period by its own
 * length, "Cette semaine" snaps back to the current week. The two dates can
 * never cross, and the span is capped at MAX_PERIOD_WEEKS.
 */
export function PeriodPicker({ start, end, weekend, today, onChange }: {
  start: string;
  end: string;
  weekend: boolean;
  today: string;
  onChange: (start: string, end: string) => void;
}) {
  const span = daysBetween(start, end) + 1;
  const clamp = (s: string, e: string): [string, string] => {
    const maxEnd = shiftDays(s, MAX_PERIOD_WEEKS * 7 - 1);
    return [s, e > maxEnd ? maxEnd : e];
  };
  const setStart = (v: string) => {
    if (!v) return;
    onChange(...clamp(v, v > end ? v : end));
  };
  const setEnd = (v: string) => {
    if (!v) return;
    if (v < start) onChange(...clamp(v, v));
    else onChange(...clamp(start, v));
  };
  const shift = (dir: 1 | -1) => onChange(shiftDays(start, dir * span), shiftDays(end, dir * span));
  const [thisStart, thisEnd] = weekPeriod(today, weekend);
  const onThisWeek = start === thisStart && end === thisEnd;
  const arrow = 'inline-flex h-10 w-10 items-center justify-center rounded-xl border border-surface-200 bg-white text-surface-600 shadow-sm transition hover:bg-surface-100 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-300 dark:hover:bg-surface-800';
  const weeks = weeksOfPeriod(start, end).length;

  return (
    <div className="flex flex-wrap items-end gap-3">
      <button type="button" className={arrow} onClick={() => shift(-1)} aria-label="Période précédente" title="Période précédente">
        <ChevronLeft size={18} />
      </button>
      <label className="block text-sm font-medium text-surface-700 dark:text-surface-300">
        Date début
        <input type="date" className="field mt-1.5 w-40" value={start} max={end} onChange={(e) => setStart(e.target.value)} />
      </label>
      <label className="block text-sm font-medium text-surface-700 dark:text-surface-300">
        Date fin
        <input type="date" className="field mt-1.5 w-40" value={end} min={start} onChange={(e) => setEnd(e.target.value)} />
      </label>
      <button type="button" className={arrow} onClick={() => shift(1)} aria-label="Période suivante" title="Période suivante">
        <ChevronRight size={18} />
      </button>
      <button type="button" className="btn-secondary h-10" disabled={onThisWeek} onClick={() => onChange(thisStart, thisEnd)}>
        Cette semaine
      </button>
      <span className="pb-2.5 text-xs text-surface-500">
        {weeks} semaine{weeks > 1 ? 's' : ''}{weeks > 1 ? ' · affichées en semaine type' : ''}
      </span>
    </div>
  );
}
