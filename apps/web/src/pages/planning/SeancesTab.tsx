import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarPlus, Loader2, PartyPopper, RefreshCw } from 'lucide-react';
import {
  apiCancelSeanceOccurrence,
  apiDeleteSeance,
  apiListClasses,
  apiListSeances,
  apiListCourses,
  apiListRooms,
  apiListTeachers,
  apiPlanningWeek,
  apiRestoreSeanceOccurrence,
  ClassItem,
  Course,
  PlanningWeek,
  Room,
  Seance,
  SeanceInput,
  Teacher,
} from '../../api';
import { useAcademicYear } from '../../academic-year';
import { useStaffWrite } from '../../hooks/useStaffWrite';
import { useToast } from '../../toast';
import { ConfirmModal } from '../../components/ui/Modal';
import { EntityPicker } from '../../components/EntityPicker';
import { useClassSubjects } from '../../hooks/useClassSubjects';
import { PeriodPicker, weekPeriod, weeksOfPeriod } from './PeriodPicker';
import { SeanceCard } from './SeanceCard';
import { SeanceFormModal } from './SeanceFormModal';
import { DAY_LABELS, longDate, shiftDays, shortDate, todayIso } from './constants';

/** ISO weekday (1 = Monday … 7 = Sunday) of a YYYY-MM-DD. */
function isoDow(date: string): number {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/** First and last date in [start, end] (inclusive) falling on `dow`, or null when the period has none. */
function dowBounds(start: string, end: string, dow: number): [string, string] | null {
  let first: string | null = null;
  for (let i = 0; i < 7; i++) {
    const d = shiftDays(start, i);
    if (d > end) return null;
    if (isoDow(d) === dow) { first = d; break; }
  }
  if (!first) return null;
  let last = first;
  for (let i = 0; i < 7; i++) {
    const d = shiftDays(end, -i);
    if (d < first) break;
    if (isoDow(d) === dow) { last = d; break; }
  }
  return [first, last];
}

/**
 * Whether a séance actually runs on some date of the period: its window must
 * contain at least one date of its weekday inside it.
 */
function runsInPeriod(s: Seance, start: string, end: string): boolean {
  const b = dowBounds(start, end, s.dayOfWeek);
  if (!b) return false;
  return (!s.validFrom || s.validFrom <= b[1]) && (!s.validTo || s.validTo >= b[0]);
}

/**
 * Why a séance is drawn differently in the "semaine type" view (feedback #476,
 * #478): it does not run on every one of its weekdays in the period. Judged on
 * the séance's OWN weekday, not the raw period bounds — a séance valid until
 * Saturday 20/12 is not "partial" in a period ending Sunday 21/12, it has no
 * lesson on that Sunday. null = it covers the whole period.
 */
function periodNote(s: Seance, start: string, end: string): string | null {
  const b = dowBounds(start, end, s.dayOfWeek);
  if (!b) return null;
  const from = s.validFrom;
  const to = s.validTo;
  if ((!from || from <= b[0]) && (!to || to >= b[1])) return null;
  if (from && to) return from === to ? `Séance unique : le ${longDate(from)}` : `Séance valable uniquement du ${longDate(from)} au ${longDate(to)}`;
  if (from) return `Séance valable uniquement à partir du ${longDate(from)}`;
  return `Séance valable uniquement jusqu'au ${longDate(to as string)}`;
}

/**
 * Planning — the séance builder.
 *
 * Pick a period (Date début → Date fin, one week by default), see every session
 * that runs in it week by week, click a cell to add one. A séance is a recurring weekly template, so the grid is an
 * EXPANSION of those templates onto the week's real dates — which is why a
 * holiday empties a column and a cancelled date greys a card out rather than
 * removing it.
 *
 * The academic year comes from the GLOBAL header selector rather than a filter
 * of its own: it already scopes every other page, and a second year control here
 * would be a second source of truth for the same question.
 */
export function SeancesTab() {
  const { academicYearId, selected: selectedYear, loaded: yearsLoaded } = useAcademicYear();
  const canWrite = useStaffWrite('timetabling');
  const toast = useToast();

  const [period, setPeriod] = useState<[string, string]>(() => weekPeriod(todayIso(), false));
  const [periodStart, periodEnd] = period;
  const [includeWeekend, setIncludeWeekend] = useState(false);
  const [weeks, setWeeks] = useState<PlanningWeek[] | null>(null);
  // More than one week selected → one "semaine type" instead of a stack of dated weeks.
  const [typical, setTypical] = useState<Seance[] | null>(null);
  const multiWeek = weeksOfPeriod(periodStart, periodEnd).length > 1;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [classeId, setClasseId] = useState('');
  const [matiereId, setMatiereId] = useState('');

  // Reference data for the pickers
  const [courses, setCourses] = useState<Course[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);

  // Modals
  const [editing, setEditing] = useState<{ seance: Seance | null; defaults?: Partial<SeanceInput> } | null>(null);
  const [deleting, setDeleting] = useState<Seance | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      apiListCourses(academicYearId ? { academicYearId } : undefined).catch(() => [] as Course[]),
      apiListTeachers({ academicYearId }).catch(() => [] as Teacher[]),
      apiListClasses(academicYearId).catch(() => [] as ClassItem[]),
      apiListRooms().catch(() => [] as Room[]),
    ]).then(([c, t, cl, r]) => {
      if (cancelled) return;
      setCourses(c);
      setTeachers(t);
      setClasses(cl);
      setRooms(r);
    });
    return () => {
      cancelled = true;
    };
  }, [academicYearId]);

  const reload = useCallback(async () => {
    if (!academicYearId) {
      setWeeks(null);
      setTypical(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const filters = {
        academicYearId,
        ...(classeId ? { classeId } : {}),
        ...(matiereId ? { matiereId } : {}),
      };
      if (multiWeek) {
        // A period of several weeks is ONE typical week: the séances that run at
        // some point in it, each flagged when it covers only part of the period.
        const all = await apiListSeances(filters);
        setTypical(all.filter((x) => runsInPeriod(x, periodStart, periodEnd)));
        setWeeks(null);
      } else {
        const loaded = await Promise.all(weeksOfPeriod(periodStart, periodEnd).map((monday) => apiPlanningWeek(monday, filters, includeWeekend)));
        // The first and last days may fall outside the period.
        setWeeks(loaded.map((w) => ({ ...w, days: w.days.filter((d) => d.date >= periodStart && d.date <= periodEnd) })).filter((w) => w.days.length > 0));
        setTypical(null);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [academicYearId, periodStart, periodEnd, multiWeek, classeId, matiereId, includeWeekend]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Feedback #475: once a class is chosen, the Matière filter lists THAT class's
  // subjects, not the whole catalogue. With no class it still offers every subject.
  const filterClass = useMemo(() => classes.find((c) => String(c.id) === String(classeId)) ?? null, [classes, classeId]);
  const classSubjects = useClassSubjects(filterClass);
  const courseOptions = useMemo(() => {
    if (!classeId) return courses.map((c) => ({ id: String(c.id), label: c.name, hint: c.code ?? null }));
    const code = new Map(courses.map((c) => [String(c.id), c.code ?? null]));
    return (classSubjects ?? []).map((o) => ({ id: o.id, label: o.name, hint: code.get(o.id) ?? null }));
  }, [classeId, classSubjects, courses]);
  // A subject picked under the previous class is dropped once the new class's list is known.
  useEffect(() => {
    if (classeId && matiereId && classSubjects !== null && !classSubjects.some((o) => o.id === matiereId)) setMatiereId('');
  }, [classeId, matiereId, classSubjects]);
  const classOptions = useMemo(() => classes.map((c) => ({ id: String(c.id), label: c.name, hint: c.course_name ?? null })), [classes]);

  // A new séance starts from what the filters already say (feedback #453:
  // "Classe déjà sélectionnée") — the class and subject being viewed. There is no
  // teacher filter: the teacher is the (classe, matière) affectation's, derived
  // by the form.
  const filterDefaults: Partial<SeanceInput> = {
    ...(classeId ? { classeId } : {}),
    ...(matiereId ? { matiereId } : {}),
  };

  const total = useMemo(
    () => (typical ? typical.length : (weeks ?? []).reduce((sum, w) => sum + w.days.reduce((n, d) => n + d.occurrences.length, 0), 0)),
    [weeks, typical],
  );

  async function confirmDelete() {
    if (!deleting) return;
    setBusy(true);
    try {
      await apiDeleteSeance(deleting.id);
      toast('Séance supprimée.');
      setDeleting(null);
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function cancelOccurrence(seanceId: string, date: string) {
    try {
      await apiCancelSeanceOccurrence(seanceId, date);
      toast(`Séance du ${longDate(date)} annulée.`);
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  async function restoreOccurrence(seanceId: string, date: string) {
    try {
      await apiRestoreSeanceOccurrence(seanceId, date);
      toast(`Séance du ${longDate(date)} rétablie.`);
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  // A tenant with no academic year cannot scope a séance to anything, and every
  // create would be rejected — say so instead of showing an empty grid.
  if (yearsLoaded && !academicYearId) {
    return (
      <div className="card p-6 text-center">
        <p className="font-medium">Aucune année académique</p>
        <p className="mt-1 text-sm text-surface-500">
          Créez une année académique dans l'onglet « Calendrier » avant de planifier des séances.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* ------------------------------------------------------- filters --- */}
      <div className="card space-y-3 p-4">
        <div className={`grid items-end gap-3 ${canWrite ? 'sm:grid-cols-[1fr_1fr_auto]' : 'sm:grid-cols-2'}`}>
          <EntityPicker label="Classe" options={classOptions} value={classeId} onChange={setClasseId} placeholder="Toutes les classes" emptyText="Aucune classe" />
          <EntityPicker label="Matière" options={courseOptions} value={matiereId} onChange={setMatiereId} placeholder="Toutes les matières" emptyText={classeId ? (classSubjects === null ? 'Chargement…' : 'Aucune matière pour cette classe') : 'Aucune matière'} />
          {canWrite && (
            <button type="button" className="btn-primary h-[42px] whitespace-nowrap" onClick={() => setEditing({ seance: null, defaults: filterDefaults })}>
              <CalendarPlus size={16} /> Nouvelle séance
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-200 pt-3 dark:border-surface-800">
          <PeriodPicker start={periodStart} end={periodEnd} weekend={includeWeekend} today={todayIso()} onChange={(a, b) => setPeriod([a, b])} />

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-sm text-surface-600 dark:text-surface-400">
              <input
                type="checkbox"
                checked={includeWeekend}
                onChange={(e) => {
                  const on = e.target.checked;
                  setIncludeWeekend(on);
                  // A period that is exactly one working week follows the toggle,
                  // otherwise the Saturday/Sunday it reveals would be cut by Date fin.
                  if (period[0] === weekPeriod(period[0], !on)[0] && period[1] === weekPeriod(period[0], !on)[1]) setPeriod(weekPeriod(period[0], on));
                }}
              />
              Week-end
            </label>
            <span className="text-sm text-surface-500">
              {total} séance{total > 1 ? 's' : ''}
              {selectedYear ? ` · ${selectedYear.name}` : ''}
            </span>
            <button type="button" className="btn-icon" onClick={() => void reload()} aria-label="Rafraîchir" title="Rafraîchir">
              <RefreshCw size={15} />
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-300">
          {error}
        </div>
      )}

      {/* ---------------------------------------------------- weekly grid --- */}
      {loading && !weeks && !typical ? (
        <div className="flex items-center justify-center p-12 text-surface-500">
          <Loader2 className="animate-spin" />
        </div>
      ) : typical ? (
        <div className="space-y-3">
          <p className="text-sm text-surface-600 dark:text-surface-400">
            <span className="font-semibold">Semaine type</span> · du {longDate(periodStart)} au {longDate(periodEnd)}. Les séances en orange ne couvrent qu'une partie de cette période — survolez-les pour voir laquelle.
          </p>
          <div className="overflow-x-auto">
            <div
              className={`grid gap-3 ${includeWeekend ? 'min-w-[56rem]' : 'min-w-[34rem]'}`}
              style={{ gridTemplateColumns: `repeat(${includeWeekend ? 7 : 5}, minmax(0, 1fr))` }}
            >
              {DAY_LABELS.slice(0, includeWeekend ? 7 : 5).map((label, i) => {
                const dayOfWeek = i + 1;
                const list = typical.filter((x) => x.dayOfWeek === dayOfWeek).sort((a, b) => a.startTime.localeCompare(b.startTime));
                return (
                  <div key={label} className="flex flex-col">
                    <div className="mb-2 border-b border-surface-200 pb-1.5 dark:border-surface-800">
                      <p className="text-sm font-semibold">{label}</p>
                    </div>
                    <div className="flex-1 space-y-2">
                      {list.map((x) => (
                        <SeanceCard
                          key={x.id}
                          occurrence={{ seance: x, date: '', cancelled: false, cancelReason: null }}
                          canWrite={canWrite}
                          periodNote={periodNote(x, periodStart, periodEnd)}
                          onEdit={() => setEditing({ seance: x })}
                          onDuplicate={() =>
                            setEditing({
                              seance: null,
                              defaults: {
                                matiereId: x.matiereId,
                                professeurId: x.professeurId,
                                classeId: x.classeId,
                                salleId: x.salleId,
                                dayOfWeek: x.dayOfWeek,
                                startTime: x.startTime,
                                endTime: x.endTime,
                                weekParity: x.weekParity,
                                validFrom: x.validFrom,
                                validTo: x.validTo,
                                notes: x.notes,
                              },
                            })
                          }
                          onDelete={() => setDeleting(x)}
                        />
                      ))}
                      {list.length === 0 && (
                        <p className="rounded-lg bg-surface-50 py-3 text-center text-xs text-surface-400 dark:bg-surface-800/40">Aucune séance</p>
                      )}
                      {canWrite && (
                        <button
                          type="button"
                          onClick={() => setEditing({ seance: null, defaults: { ...filterDefaults, dayOfWeek } })}
                          className="w-full rounded-lg border border-dashed border-surface-300 py-2 text-xs text-surface-500 transition hover:border-brand-400 hover:text-brand-600 dark:border-surface-700 dark:hover:border-brand-500"
                        >
                          + Ajouter
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : weeks ? (
        <div className="space-y-6">
          {weeks.length === 0 && <p className="card p-6 text-center text-sm text-surface-500">Aucune journée dans cette période.</p>}
          {weeks.map((week) => (
        <div key={week.weekStart} className="overflow-x-auto">
          <div
            className={`grid gap-3 ${week.days.length > 5 ? 'min-w-[56rem]' : 'min-w-[34rem]'}`}
            style={{ gridTemplateColumns: `repeat(${week.days.length}, minmax(0, 1fr))` }}
          >
            {week.days.map((day) => (
              <div key={day.date} className="flex flex-col">
                <div className="mb-2 border-b border-surface-200 pb-1.5 dark:border-surface-800">
                  <p className="text-sm font-semibold">{DAY_LABELS[day.dayOfWeek - 1]}</p>
                  <p className="text-xs text-surface-500">{shortDate(day.date)}</p>
                </div>

                {day.holiday ? (
                  <div className="rounded-lg border border-dashed border-amber-300 bg-amber-50 p-3 text-center text-xs dark:border-amber-500/40 dark:bg-amber-500/10">
                    <PartyPopper size={16} className="mx-auto mb-1 text-amber-600 dark:text-amber-400" />
                    <p className="font-medium text-amber-800 dark:text-amber-200">{day.holiday.title}</p>
                    <p className="mt-0.5 text-amber-700 dark:text-amber-300">Aucun cours</p>
                  </div>
                ) : (
                  <div className="flex-1 space-y-2">
                    {day.occurrences.map((occ) => (
                      <SeanceCard
                        key={`${occ.seance.id}-${occ.date}`}
                        occurrence={occ}
                        canWrite={canWrite}
                        onEdit={() => setEditing({ seance: occ.seance })}
                        onDuplicate={() =>
                          setEditing({
                            seance: null,
                            // Duplicating pre-fills a NEW séance rather than
                            // copying in place: an identical copy would always
                            // clash with its own source (same classe, same slot),
                            // so the user must choose where it goes.
                            defaults: {
                              matiereId: occ.seance.matiereId,
                              professeurId: occ.seance.professeurId,
                              classeId: occ.seance.classeId,
                              salleId: occ.seance.salleId,
                              dayOfWeek: occ.seance.dayOfWeek,
                              startTime: occ.seance.startTime,
                              endTime: occ.seance.endTime,
                              weekParity: occ.seance.weekParity,
                              validFrom: occ.seance.validFrom,
                              validTo: occ.seance.validTo,
                              notes: occ.seance.notes,
                            },
                          })
                        }
                        onDelete={() => setDeleting(occ.seance)}
                        onCancel={() => void cancelOccurrence(occ.seance.id, occ.date)}
                        onRestore={() => void restoreOccurrence(occ.seance.id, occ.date)}
                      />
                    ))}

                    {day.occurrences.length === 0 && (
                      <p className="rounded-lg bg-surface-50 py-3 text-center text-xs text-surface-400 dark:bg-surface-800/40">Aucune séance</p>
                    )}

                    {canWrite && (
                      <button
                        type="button"
                        onClick={() => setEditing({ seance: null, defaults: { ...filterDefaults, dayOfWeek: day.dayOfWeek } })}
                        className="w-full rounded-lg border border-dashed border-surface-300 py-2 text-xs text-surface-500 transition hover:border-brand-400 hover:text-brand-600 dark:border-surface-700 dark:hover:border-brand-500"
                      >
                        + Ajouter
                      </button>
                    )}

                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
          ))}
        </div>
      ) : null}

      {editing && academicYearId && (
        <SeanceFormModal
          seance={editing.seance}
          defaults={editing.defaults}
          academicYearId={academicYearId}
          weekMonday={weeks?.[0]?.weekStart ?? weeksOfPeriod(periodStart, periodEnd)[0]}
          courses={courses}
          teachers={teachers}
          classes={classes}
          rooms={rooms}
          onClose={() => setEditing(null)}
          onSaved={() => void reload()}
        />
      )}

      {deleting && (
        <ConfirmModal
          title="Supprimer cette séance ?"
          description={`« ${deleting.matiereName ?? 'Séance'} » — ${DAY_LABELS[deleting.dayOfWeek - 1]} ${deleting.startTime}–${deleting.endTime}. Toutes les occurrences de cette séance disparaîtront du planning.`}
          confirmLabel="Supprimer"
          cancelLabel="Annuler"
          busy={busy}
          onConfirm={() => void confirmDelete()}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}
