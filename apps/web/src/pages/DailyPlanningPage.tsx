import { useEffect, useState } from 'react';
import { CalendarX, Loader2, Printer } from 'lucide-react';
import { apiDailyPlanning, DailyPlanning } from '../api';

/**
 * Daily planning (/dashboard/daily-planning) — the printable day sheet for one
 * calendar date: parity-aware timetable slots (even/odd weeks), calendar
 * events, and an empty sheet on holidays.
 */

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function DailyPlanningPage() {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [plan, setPlan] = useState<DailyPlanning | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    apiDailyPlanning(date)
      .then(setPlan)
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, [date]);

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
      ) : plan && (
        <div className="rounded-xl border border-surface-200 bg-white p-6 dark:border-surface-800 dark:bg-surface-900">
          <div className="mb-4 flex flex-wrap items-baseline gap-3">
            <h2 className="text-lg font-bold">{DAY_NAMES[plan.dayOfWeek]} {plan.date}</h2>
            <span className="rounded-full bg-surface-100 px-2.5 py-0.5 text-xs font-semibold text-surface-500 dark:bg-surface-800">
              week {plan.isoWeek} ({plan.weekParity === 'even' ? 'paire' : 'impaire'})
            </span>
            {plan.events.map((e) => (
              <span key={e.id} className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
                {e.type}: {e.title}
              </span>
            ))}
          </div>

          {plan.holiday ? (
            <div className="grid h-40 place-items-center text-surface-400">
              <span className="flex items-center gap-2 text-sm"><CalendarX size={18} /> No classes — {plan.holiday.title}</span>
            </div>
          ) : plan.slots.length === 0 ? (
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
                  {plan.slots.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-3 font-semibold">{s.startTime}–{s.endTime}</td>
                      <td className="px-4 py-3">{s.className ?? '—'}</td>
                      <td className="px-4 py-3">{s.courseName ?? '—'}</td>
                      <td className="px-4 py-3">{s.teacherName ?? '—'}</td>
                      <td className="px-4 py-3">{s.roomName ?? '—'}</td>
                      <td className="px-4 py-3 text-xs text-surface-400">{s.weekParity === 'all' ? 'every week' : `${s.weekParity} weeks`}</td>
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
