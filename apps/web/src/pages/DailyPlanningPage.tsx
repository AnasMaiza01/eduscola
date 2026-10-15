import { useEffect, useState } from 'react';
import { CalendarX, Loader2, Printer } from 'lucide-react';
import { apiDailyPlanning, apiPlanningWeek, DailyPlanning, PlanningWeek, PlanningWeekDay } from '../api';
import { useAcademicYear } from '../academic-year';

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

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function DailyPlanningPage() {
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
          <h1 className="text-2xl font-bold tracking-tight">Daily Planning</h1>
          <p className="text-sm text-surface-500">The day sheet — every session actually running on a given date.</p>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800"
          />
          <button onClick={() => window.print()} className="flex items-center gap-1.5 rounded-lg border border-surface-200 px-3 py-2 text-sm font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">
            <Printer size={15} /> Print
          </button>
        </div>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {loading ? (
        <div className="grid h-40 place-items-center text-surface-400"><Loader2 size={22} className="animate-spin" /></div>
      ) : !academicYearId ? (
        <div className="grid h-40 place-items-center text-sm text-surface-400">No academic year selected.</div>
      ) : week && day && (
        <div className="rounded-xl border border-surface-200 bg-white p-6 dark:border-surface-800 dark:bg-surface-900">
          <div className="mb-4 flex flex-wrap items-baseline gap-3">
            <h2 className="text-lg font-bold">{DAY_NAMES[day.dayOfWeek - 1]} {day.date}</h2>
            <span className="rounded-full bg-surface-100 px-2.5 py-0.5 text-xs font-semibold text-surface-500 dark:bg-surface-800">
              week {week.isoWeek} ({week.weekParity === 'even' ? 'paire' : 'impaire'})
            </span>
            {events.map((e) => (
              <span key={e.id} className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
                {e.type}: {e.title}
              </span>
            ))}
          </div>

          {day.holiday ? (
            <div className="grid h-40 place-items-center text-surface-400">
              <span className="flex items-center gap-2 text-sm"><CalendarX size={18} /> No classes — {day.holiday.title}</span>
            </div>
          ) : occurrences.length === 0 ? (
            <div className="grid h-40 place-items-center text-sm text-surface-400">No sessions scheduled for this day.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                    <th className="px-4 py-3">Time</th>
                    <th className="px-4 py-3">Class</th>
                    <th className="px-4 py-3">Course</th>
                    <th className="px-4 py-3">Teacher</th>
                    <th className="px-4 py-3">Room</th>
                    <th className="px-4 py-3">Weeks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                  {occurrences.map((o) => (
                    <tr key={`${o.seance.id}-${o.date}`} className={o.cancelled ? 'text-surface-400' : ''}>
                      <td className="px-4 py-3 font-semibold">{o.seance.startTime}–{o.seance.endTime}</td>
                      <td className="px-4 py-3">{o.seance.classeName ?? '—'}</td>
                      <td className={'px-4 py-3 ' + (o.cancelled ? 'line-through' : '')}>
                        {o.seance.matiereName ?? '—'}
                        {o.cancelled && <span className="ml-2 rounded bg-surface-100 px-1.5 py-0.5 text-xs font-medium no-underline dark:bg-surface-800">Cancelled{o.cancelReason ? ` — ${o.cancelReason}` : ''}</span>}
                      </td>
                      <td className="px-4 py-3">{o.seance.professeurName ?? '—'}</td>
                      <td className="px-4 py-3">{o.seance.salleName ?? '—'}</td>
                      <td className="px-4 py-3 text-xs text-surface-400">{o.seance.weekParity === 'all' ? 'every week' : o.seance.weekParity === 'even' ? 'even weeks' : 'odd weeks'}</td>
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
