import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, ChevronLeft, ChevronRight, Loader2, PartyPopper, Pencil } from 'lucide-react';
import { apiListClasses, apiPlanningWeek, ClassItem, PlanningWeek } from '../api';
import { useStaffWrite } from '../hooks/useStaffWrite';
import { useModuleLabel } from '../hooks/useModuleLabel';
import { useAuth } from '../auth';
import { useAcademicYear } from '../academic-year';
import { useI18n } from '../i18n';
import { EntityPicker } from '../components/EntityPicker';
import { SeanceCard } from './planning/SeanceCard';
import { DAY_LABELS, shiftDays, shortDate, todayIso } from './planning/constants';

const noop = () => undefined;

/**
 * The timetable — a plain weekly calendar, filtered by class (feedback #418:
 * "too complicated, I want just a simple calendar and the user can select by
 * class, that's it").
 *
 * It used to be a drag-and-drop builder over `scheduling__timetable_slot`,
 * with generation, exports, undo/redo and conflict prediction. Staff now
 * build the schedule in Planning → Séances, so this page READS the same
 * séances (`GET /planning/week`) — one source, so the calendar can never
 * disagree with what was planned. Holidays and per-date cancellations come
 * with that feed for free.
 *
 * Scoping is the gateway's: a Student/Parent receives only their own classes'
 * séances and gets no picker; a Teacher's class list is already narrowed to
 * the classes they teach.
 */
export function TimetablePage() {
  const { t } = useI18n();
  const moduleTitle = useModuleLabel('timetable');
  const { user } = useAuth();
  const learner = user?.role === 'Student' || user?.role === 'Parent';
  const mayEdit = useStaffWrite('timetabling');
  const { academicYearId, selected: selectedYear } = useAcademicYear();

  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [classeId, setClasseId] = useState('');
  const [weekStart, setWeekStart] = useState(() => todayIso());
  const [weekend, setWeekend] = useState(false);
  const [week, setWeek] = useState<PlanningWeek | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (learner) return;
    apiListClasses(academicYearId).then(setClasses).catch(() => setClasses([]));
    setClasseId('');
  }, [academicYearId, learner]);

  useEffect(() => {
    if (!academicYearId) {
      setWeek(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    apiPlanningWeek(weekStart, { academicYearId, ...(classeId ? { classeId } : {}) }, weekend)
      .then((w) => { if (!cancelled) setWeek(w); })
      .catch((e) => { if (!cancelled) setError((e as Error).message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [academicYearId, weekStart, classeId, weekend]);

  const classOptions = useMemo(() => classes.map((c) => ({ id: String(c.id), label: c.name, hint: c.course_name ?? null })), [classes]);
  const total = useMemo(() => (week?.days ?? []).reduce((n, d) => n + d.occurrences.length, 0), [week]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{moduleTitle}</h1>
          <p className="text-sm text-surface-500">{learner ? t('Your weekly schedule.') : t('Pick a class to see its week.')}</p>
        </div>
        {mayEdit && (
          <Link to="/dashboard/planning" className="btn-secondary">
            <Pencil size={15} /> {t('Edit sessions in Planning')}
          </Link>
        )}
      </div>

      <div className="card flex flex-wrap items-end gap-4 p-4">
        {!learner && (
          <div className="w-full sm:w-80">
            <EntityPicker label={t('Class')} options={classOptions} value={classeId} onChange={setClasseId} placeholder={t('All classes')} emptyText={t('No class')} />
          </div>
        )}
        <div className="flex items-center gap-1">
          <button type="button" className="btn-icon" onClick={() => setWeekStart((w) => shiftDays(w, -7))} aria-label={t('Previous week')} title={t('Previous week')}>
            <ChevronLeft size={16} />
          </button>
          <span className="min-w-[8rem] text-center text-sm font-semibold">
            {week ? `${shortDate(week.weekStart)} – ${shortDate(week.weekEnd)}` : '—'}
          </span>
          <button type="button" className="btn-icon" onClick={() => setWeekStart((w) => shiftDays(w, 7))} aria-label={t('Next week')} title={t('Next week')}>
            <ChevronRight size={16} />
          </button>
          <button type="button" className="btn-secondary ml-1" onClick={() => setWeekStart(todayIso())}>
            {t('Today')}
          </button>
        </div>
        <label className="flex items-center gap-1.5 pb-2 text-sm text-surface-600 dark:text-surface-400">
          <input type="checkbox" checked={weekend} onChange={(e) => setWeekend(e.target.checked)} />
          {t('Show weekend')}
        </label>
        {week && (
          <span className="ml-auto pb-2 text-sm text-surface-500">
            {total} {t(total === 1 ? 'session' : 'sessions')}{selectedYear ? ` · ${selectedYear.name}` : ''}
          </span>
        )}
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      {!academicYearId ? (
        <div className="card flex flex-col items-center gap-2 py-16 text-center">
          <CalendarClock size={26} className="text-surface-400" />
          <p className="text-sm text-surface-500">{t('Select an academic year in the header to see the timetable.')}</p>
        </div>
      ) : loading && !week ? (
        <div className="flex items-center justify-center gap-2 py-16 text-surface-500">
          <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
        </div>
      ) : week ? (
        <div className="card overflow-x-auto p-3">
          <div className="grid min-w-[52rem] gap-3" style={{ gridTemplateColumns: `repeat(${week.days.length}, minmax(0, 1fr))` }}>
            {week.days.map((day) => (
              <div key={day.date} className="flex flex-col">
                <div className={'mb-2 border-b pb-1.5 ' + (day.date === todayIso() ? 'border-brand-500' : 'border-surface-200 dark:border-surface-800')}>
                  <p className="text-sm font-semibold">{DAY_LABELS[day.dayOfWeek - 1]}</p>
                  <p className="text-xs text-surface-500">{shortDate(day.date)}</p>
                </div>
                {day.holiday ? (
                  <div className="rounded-lg border border-dashed border-amber-300 bg-amber-50 p-3 text-center text-xs dark:border-amber-500/40 dark:bg-amber-500/10">
                    <PartyPopper size={16} className="mx-auto mb-1 text-amber-600 dark:text-amber-400" />
                    <p className="font-medium text-amber-800 dark:text-amber-200">{day.holiday.title}</p>
                  </div>
                ) : day.occurrences.length === 0 ? (
                  <p className="py-3 text-center text-xs text-surface-400">—</p>
                ) : (
                  <div className="space-y-2">
                    {[...day.occurrences]
                      .sort((a, b) => a.seance.startTime.localeCompare(b.seance.startTime))
                      .map((occ) => (
                        <SeanceCard
                          key={`${occ.seance.id}-${occ.date}`}
                          occurrence={occ}
                          canWrite={false}
                          onEdit={noop}
                          onDuplicate={noop}
                          onDelete={noop}
                          onCancel={noop}
                          onRestore={noop}
                        />
                      ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
