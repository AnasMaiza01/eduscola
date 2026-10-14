import { useMemo, useRef } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { useI18n } from '../i18n';
import { shiftDays } from '../pages/planning/constants';

/**
 * The week selector (feedback #421, "improve this" on the bare date field):
 * one segmented control ‹ | week | ›. The middle names the week the way people
 * say it — "Cette semaine", "Semaine 43", "19 – 23 oct. 2026" — and opens the
 * browser's calendar on click, where any day picks its week. "Aujourd'hui"
 * stays in place (disabled on the current week) so the toolbar never reflows.
 */
export function WeekPicker({ value, weekend, today, onChange }: {
  value: string;
  weekend: boolean;
  today: string;
  onChange: (date: string) => void;
}) {
  const { t, lang } = useI18n();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const locale = lang === 'fr' ? 'fr-FR' : 'en-GB';

  // Derived from the picked date, not from the fetched week: the label must
  // change the instant you click, even while (or if) the request is slow.
  const monday = mondayOf(value);
  const isoWeek = isoWeekOf(monday);
  const range = useMemo(() => {
    const a = new Date(`${monday}T00:00:00`);
    const b = new Date(`${shiftDays(monday, weekend ? 6 : 4)}T00:00:00`);
    const dm = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' });
    const d = new Intl.DateTimeFormat(locale, { day: 'numeric' });
    const sameMonth = a.getMonth() === b.getMonth();
    return `${sameMonth ? d.format(a) : dm.format(a)} – ${dm.format(b)} ${b.getFullYear()}`;
  }, [monday, weekend, locale]);

  const offset = Math.round((new Date(`${monday}T00:00:00`).getTime() - new Date(`${mondayOf(today)}T00:00:00`).getTime()) / (7 * 86_400_000));
  const relative = offset === 0 ? t('This week') : offset === 1 ? t('Coming week') : offset === -1 ? t('Last week') : null;

  const openPicker = () => {
    const el = inputRef.current;
    if (!el) return;
    try { if (typeof el.showPicker === 'function') { el.showPicker(); return; } } catch { /* not allowed here — fall through */ }
    el.focus();
    el.click();
  };

  const arrow = 'inline-flex h-10 w-10 items-center justify-center text-surface-600 transition hover:bg-surface-100 hover:text-surface-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 dark:text-surface-300 dark:hover:bg-surface-800 dark:hover:text-surface-50';

  return (
    <div className="flex items-center gap-2">
      <div className="inline-flex items-stretch overflow-hidden rounded-xl border border-surface-200 bg-white shadow-sm dark:border-surface-700 dark:bg-surface-900">
        <button type="button" className={arrow} onClick={() => onChange(shiftDays(value, -7))} aria-label={t('Previous week')} title={`${t('Previous week')} (←)`}>
          <ChevronLeft size={18} />
        </button>
        <button
          type="button"
          onClick={openPicker}
          title={t('Pick any day to show its week')}
          className="relative flex w-[18rem] shrink-0 items-center gap-2.5 border-x border-surface-200 px-3 text-left transition hover:bg-surface-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 dark:border-surface-700 dark:hover:bg-surface-800"
        >
          <CalendarDays size={18} className="shrink-0 text-brand-600 dark:text-brand-400" />
          {/* Fixed width (feedback #422): the label changes every week and a
              content-sized button moved the › arrow under the pointer. */}
          <span className="flex min-w-0 flex-1 flex-col leading-tight">
            <span className="truncate text-sm font-semibold tabular-nums text-surface-900 dark:text-surface-50">
              {relative ?? `${t('Week')} ${isoWeek}`}
              {relative && <span className="ml-1.5 font-normal text-surface-400">· {t('Week')} {isoWeek}</span>}
            </span>
            <span className="truncate text-xs tabular-nums text-surface-500 dark:text-surface-400">{range}</span>
          </span>
          <input
            ref={inputRef}
            type="date"
            tabIndex={-1}
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 left-3 h-px w-px opacity-0"
            value={value}
            onChange={(e) => { if (e.target.value) onChange(e.target.value); }}
          />
        </button>
        <button type="button" className={arrow} onClick={() => onChange(shiftDays(value, 7))} aria-label={t('Next week')} title={`${t('Next week')} (→)`}>
          <ChevronRight size={18} />
        </button>
      </div>
      <button type="button" className="btn-secondary h-10 disabled:cursor-default disabled:opacity-50" onClick={() => onChange(today)} disabled={offset === 0}>
        {t('Today')}
      </button>
    </div>
  );
}

/** ISO-8601 week number of a YYYY-MM-DD (the week containing its Thursday). */
export function isoWeekOf(date: string): number {
  const d = new Date(`${date}T00:00:00Z`);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7);
}

/** The Monday of a YYYY-MM-DD's week. */
export function mondayOf(date: string): string {
  const js = new Date(`${date}T00:00:00`).getDay();
  return shiftDays(date, js === 0 ? -6 : 1 - js);
}
