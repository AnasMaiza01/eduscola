import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useI18n } from '../../i18n';

/**
 * A small month calendar for choosing a séance's PERIOD (feedback #459, "for
 * the période, the user should select from a small calendar"): click the first
 * day, then the last; the range is highlighted. Empty = the whole academic
 * year. Days outside [min, max] (the academic year) are not selectable.
 *
 * Dates are YYYY-MM-DD strings in LOCAL time throughout — a Date built at UTC
 * midnight would render a day early east of Greenwich.
 */
/** Monday 1 January 2024 … Sunday 7: the one-letter weekday headers, Monday-first. */
const WEEK = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i));

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

export function PeriodCalendar({
  from,
  to,
  min,
  max,
  onChange,
}: {
  from: string;
  to: string;
  /** Academic-year bounds (YYYY-MM-DD); optional. */
  min?: string;
  max?: string;
  onChange: (from: string, to: string) => void;
}) {
  const { t, formatDate } = useI18n();
  const fr = (date: string) => formatDate(date, { day: '2-digit', month: '2-digit', year: 'numeric' });
  const today = new Date();
  const anchor = from || min || iso(today.getFullYear(), today.getMonth(), today.getDate());
  const [view, setView] = useState({ y: Number(anchor.slice(0, 4)), m: Number(anchor.slice(5, 7)) - 1 });
  const [hover, setHover] = useState<string | null>(null);

  const cells = useMemo(() => {
    const first = new Date(view.y, view.m, 1);
    const lead = (first.getDay() + 6) % 7; // Monday-first
    const daysIn = new Date(view.y, view.m + 1, 0).getDate();
    const out: Array<string | null> = Array.from({ length: lead }, () => null);
    for (let d = 1; d <= daysIn; d += 1) out.push(iso(view.y, view.m, d));
    return out;
  }, [view]);

  const shift = (delta: number) => setView((v) => {
    const m = v.m + delta;
    return { y: v.y + Math.floor(m / 12), m: ((m % 12) + 12) % 12 };
  });

  // While only the start is set, the hovered day previews the end.
  const end = to || (from && hover && hover >= from ? hover : '');
  const pick = (d: string) => {
    if (!from || to) onChange(d, '');
    else if (d < from) onChange(d, '');
    else onChange(from, d);
  };

  return (
    <div className="rounded-lg border border-surface-200 p-3 dark:border-surface-700">
      <div className="mb-2 flex items-center justify-between">
        <button type="button" className="rounded p-1 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => shift(-1)} aria-label={t('Previous month')}>
          <ChevronLeft size={16} />
        </button>
        <span className="text-sm font-semibold capitalize">{formatDate(new Date(view.y, view.m, 1), { month: 'long', year: 'numeric' })}</span>
        <button type="button" className="rounded p-1 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => shift(1)} aria-label={t('Next month')}>
          <ChevronRight size={16} />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center text-xs">
        {WEEK.map((w, i) => (
          <span key={i} className="py-1 font-medium text-surface-400">{formatDate(w, { weekday: 'narrow' })}</span>
        ))}
        {cells.map((d, i) => {
          if (!d) return <span key={`x${i}`} />;
          const disabled = (min && d < min) || (max && d > max);
          const isStart = d === from;
          const isEnd = d === end;
          const inRange = from && end && d > from && d < end;
          return (
            <button
              key={d}
              type="button"
              disabled={!!disabled}
              onClick={() => pick(d)}
              onMouseEnter={() => setHover(d)}
              onMouseLeave={() => setHover(null)}
              className={
                'rounded py-1 tabular-nums transition ' +
                (isStart || isEnd
                  ? 'bg-brand-600 font-semibold text-white'
                  : inRange
                    ? 'bg-brand-100 text-brand-800 dark:bg-brand-500/20 dark:text-brand-200'
                    : disabled
                      ? 'cursor-not-allowed text-surface-300 dark:text-surface-600'
                      : 'hover:bg-surface-100 dark:hover:bg-surface-800')
              }
            >
              {Number(d.slice(8, 10))}
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 border-t border-surface-100 pt-2 text-xs dark:border-surface-800">
        <span className="text-surface-600 dark:text-surface-300">
          {from && to
            ? t('From {from} to {to}', { from: fr(from), to: fr(to) })
            : from
              ? t('From {date} — click the last day', { date: fr(from) })
              : t('The whole academic year — click the first day to limit it')}
        </span>
        {(from || to) && (
          <button type="button" className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => onChange('', '')}>
            <X size={12} /> {t('Whole year')}
          </button>
        )}
      </div>
    </div>
  );
}
