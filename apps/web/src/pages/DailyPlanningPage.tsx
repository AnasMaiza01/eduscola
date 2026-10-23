import { useEffect, useState } from 'react';
import { CalendarX, Loader2, Printer } from 'lucide-react';
import { apiDailyPlanning, apiPlanningWeek, CalendarEventType, DailyPlanning, PlanningWeek, PlanningWeekDay } from '../api';
import { useAcademicYear } from '../academic-year';
import { useI18n } from '../i18n';
import { TYPE_META } from './CalendarPage';
import { DAY_LABELS, PARITY_LABELS } from './planning/constants';

/**
 * Daily planning — the printable day sheet for one calendar date.
 *
 * The sessions are the Planning module's SÉANCES expanded onto that date (the
 * same data as the Séances tab: class, subject, teacher, room, parity, a
 * cancelled date struck through). It used to read the old timetable-slot table,
 * which nothing writes any more, so a class's séances never appeared and the
 * rows it did show had no class (feedback #479). Calendar events still come
 * from the day-sheet endpoint, best-effort.
 */

export function DailyPlanningPage() {
  const { t, formatDate } = useI18n();
  const { academicYearId } = useAcademicYear();
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [week, setWeek] = useState<PlanningWeek | null>(null);
  const [events, setEvents] = useState<DailyPlanning['events']>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!academicYearId) { setWeek(null); setLoading(false); return; }
    let live = true;
    setLoading(true);
    setError(null);
    Promise.all([
      apiPlanningWeek(date, { academicYearId }, true),
      apiDailyPlanning(date).then((p) => p.events).catch(() => [] as DailyPlanning['events']),
    ])
      .then(([w, ev]) => { if (live) { setWeek(w); setEvents(ev); } })
      .catch((e) => { if (live) setError((e as Error).message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [date, academicYearId]);

  const day: PlanningWeekDay | null = week?.days.find((d) => d.date === date) ?? null;
  const occurrences = [...(day?.occurrences ?? [])].sort(
    (a, b) => a.seance.startTime.localeCompare(b.seance.startTime) || (a.seance.classeName ?? '').localeCompare(b.seance.classeName ?? ''),
  );

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('Daily Planning')}</h1>
          <p className="text-sm text-surface-500">{t('The day sheet — every session actually running on a given date.')}</p>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800"
          />
          <button onClick={() => window.print()} className="flex items-center gap-1.5 rounded-lg border border-surface-200 px-3 py-2 text-sm font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">
            <Printer size={15} /> {t('Print')}
          </button>
        </div>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {loading ? (
        <div className="grid h-40 place-items-center text-surface-400"><Loader2 size={22} className="animate-spin" /></div>
      ) : !academicYearId ? (
        <div className="grid h-40 place-items-center text-sm text-surface-400">{t('No academic year selected.')}</div>
      ) : week && day && (
        <div className="rounded-xl border border-surface-200 bg-white p-6 dark:border-surface-800 dark:bg-surface-900">
          <div className="mb-4 flex flex-wrap items-baseline gap-3">
            <h2 className="text-lg font-bold">{t(DAY_LABELS[day.dayOfWeek - 1])} {formatDate(day.date)}</h2>
            <span className="rounded-full bg-surface-100 px-2.5 py-0.5 text-xs font-semibold text-surface-500 dark:bg-surface-800">
              {week.weekParity === 'even' ? t('Week {week} (even)', { week: week.isoWeek }) : t('Week {week} (odd)', { week: week.isoWeek })}
            </span>
            {events.map((e) => (
              <span key={e.id} className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
                {t('{kind}: {title}', { kind: TYPE_META[e.type as CalendarEventType] ? t(TYPE_META[e.type as CalendarEventType].label) : e.type, title: e.title })}
              </span>
            ))}
          </div>

          {day.holiday ? (
            <div className="grid h-40 place-items-center text-surface-400">
              <span className="flex items-center gap-2 text-sm"><CalendarX size={18} /> {t('No classes — {holiday}', { holiday: day.holiday.title })}</span>
            </div>
          ) : occurrences.length === 0 ? (
            <div className="grid h-40 place-items-center text-sm text-surface-400">{t('No sessions scheduled for this day.')}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                    <th className="px-4 py-3">{t('Time')}</th>
                    <th className="px-4 py-3">{t('Class')}</th>
                    <th className="px-4 py-3">{t('Course')}</th>
                    <th className="px-4 py-3">{t('Teacher')}</th>
                    <th className="px-4 py-3">{t('Room')}</th>
                    <th className="px-4 py-3">{t('Weeks')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                  {occurrences.map((o) => (
                    <tr key={`${o.seance.id}-${o.date}`} className={o.cancelled ? 'text-surface-400' : ''}>
                      <td className="px-4 py-3 font-semibold">{o.seance.startTime}–{o.seance.endTime}</td>
                      <td className="px-4 py-3">{o.seance.classeName ?? '—'}</td>
                      <td className={'px-4 py-3 ' + (o.cancelled ? 'line-through' : '')}>
                        {o.seance.matiereName ?? '—'}
                        {o.cancelled && <span className="ml-2 rounded bg-surface-100 px-1.5 py-0.5 text-xs font-medium no-underline dark:bg-surface-800">{o.cancelReason ? t('Cancelled — {reason}', { reason: o.cancelReason }) : t('Cancelled')}</span>}
                      </td>
                      <td className="px-4 py-3">{o.seance.professeurName ?? '—'}</td>
                      <td className="px-4 py-3">{o.seance.salleName ?? '—'}</td>
                      <td className="px-4 py-3 text-xs text-surface-400">{t(PARITY_LABELS[o.seance.weekParity])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
