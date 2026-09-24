import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, ChevronLeft, ChevronRight, ClipboardCheck, Clock, DoorOpen, GraduationCap, Loader2, PartyPopper, Pencil } from 'lucide-react';
import { apiListClasses, apiListExams, apiPlanningWeek, ClassItem, Exam, PlanningWeek } from '../api';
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
 *
 * Feedback #420: the class's EXAMS for the week show on the same days (from
 * `GET /exams?classId&from&to`, scoped by the gateway like the séances; a
 * role without the exams feature simply gets none), and the week can be
 * picked with a date field — any day picks the week that contains it.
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
  const [exams, setExams] = useState<Exam[]>([]);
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

  // Exams follow the week the planning feed resolved (its real Monday..end),
  // not the raw picked date, so the two can never cover different days.
  const weekFrom = week?.weekStart;
  const weekTo = week?.weekEnd;
  useEffect(() => {
    if (!weekFrom || !weekTo) { setExams([]); return; }
    let cancelled = false;
    apiListExams({ ...(classeId ? { classId: classeId } : {}), from: weekFrom, to: weekTo }, academicYearId)
      .then((list) => { if (!cancelled) setExams(list.filter((e) => !/cancel|annul/i.test(e.status ?? ''))); })
      .catch(() => { if (!cancelled) setExams([]); });
    return () => { cancelled = true; };
  }, [weekFrom, weekTo, classeId, academicYearId]);

  const examsByDate = useMemo(() => {
    const map = new Map<string, Exam[]>();
    for (const e of exams) {
      const d = String(e.date).slice(0, 10);
      map.set(d, [...(map.get(d) ?? []), e]);
    }
    for (const list of map.values()) list.sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)));
    return map;
  }, [exams]);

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
          <label className="flex flex-col items-center">
            <span className="sr-only">{t('Week of')}</span>
            <input
              type="date"
              className="field h-9 w-40 py-1 text-sm"
              value={weekStart}
              onChange={(e) => { if (e.target.value) setWeekStart(e.target.value); }}
              title={t('Pick any day to show its week')}
            />
            <span className="mt-0.5 text-xs text-surface-500">
              {week ? `${shortDate(week.weekStart)} – ${shortDate(week.weekEnd)}` : '—'}
            </span>
          </label>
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
            {total} {t(total === 1 ? 'session' : 'sessions')}
            {exams.length > 0 && <> · {exams.length} {t(exams.length === 1 ? 'exam' : 'exams')}</>}
            {selectedYear ? ` · ${selectedYear.name}` : ''}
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
                {(examsByDate.get(day.date) ?? []).map((ex) => <ExamCard key={ex.id} exam={ex} />)}
                {day.holiday ? (
                  <div className="rounded-lg border border-dashed border-amber-300 bg-amber-50 p-3 text-center text-xs dark:border-amber-500/40 dark:bg-amber-500/10">
                    <PartyPopper size={16} className="mx-auto mb-1 text-amber-600 dark:text-amber-400" />
                    <p className="font-medium text-amber-800 dark:text-amber-200">{day.holiday.title}</p>
                  </div>
                ) : day.occurrences.length === 0 && !examsByDate.has(day.date) ? (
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

/** An exam on the calendar — visually distinct from a séance (amber, labelled). */
function ExamCard({ exam }: { exam: Exam }) {
  const { t } = useI18n();
  const room = exam.roomName ?? exam.room;
  return (
    <div className="mb-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs dark:border-amber-500/40 dark:bg-amber-500/10">
      <div className="flex items-center justify-between gap-1">
        <span className="flex items-center gap-1 font-semibold text-amber-800 dark:text-amber-200">
          <Clock size={11} className="shrink-0" />
          {String(exam.startTime).slice(0, 5)}–{String(exam.endTime).slice(0, 5)}
        </span>
        <span className="flex items-center gap-0.5 rounded bg-amber-200 px-1 py-0.5 text-[10px] font-semibold uppercase text-amber-900 dark:bg-amber-500/30 dark:text-amber-100">
          <ClipboardCheck size={10} /> {t('Exam')}
        </span>
      </div>
      <p className="mt-1 truncate font-medium text-surface-900 dark:text-surface-50" title={exam.courseName ?? exam.name}>
        {exam.courseName ?? exam.name}
      </p>
      {exam.courseName && exam.name !== exam.courseName && <p className="truncate text-surface-600 dark:text-surface-400">{exam.name}</p>}
      {exam.className && (
        <p className="flex items-center gap-1 truncate text-surface-600 dark:text-surface-400">
          <GraduationCap size={10} className="shrink-0" />
          {exam.className}
        </p>
      )}
      {room && (
        <p className="flex items-center gap-1 truncate text-surface-600 dark:text-surface-400">
          <DoorOpen size={10} className="shrink-0" />
          {room}
        </p>
      )}
    </div>
  );
}
