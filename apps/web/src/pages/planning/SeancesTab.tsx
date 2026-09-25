import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarPlus, ChevronLeft, ChevronRight, Loader2, PartyPopper, RefreshCw } from 'lucide-react';
import {
  apiCancelSeanceOccurrence,
  apiDeleteSeance,
  apiListClasses,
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
import { SeanceCard } from './SeanceCard';
import { SeanceFormModal } from './SeanceFormModal';
import { DAY_LABELS, longDate, shiftDays, shortDate, todayIso } from './constants';

/**
 * Planning — the séance builder.
 *
 * One weekly grid: pick a week, see every session that runs in it, click a cell
 * to add one. A séance is a recurring weekly template, so the grid is an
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

  const [weekStart, setWeekStart] = useState(() => todayIso());
  const [includeWeekend, setIncludeWeekend] = useState(false);
  const [week, setWeek] = useState<PlanningWeek | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [classeId, setClasseId] = useState('');
  const [professeurId, setProfesseurId] = useState('');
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
      setWeek(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setWeek(
        await apiPlanningWeek(
          weekStart,
          {
            academicYearId,
            ...(classeId ? { classeId } : {}),
            ...(professeurId ? { professeurId } : {}),
            ...(matiereId ? { matiereId } : {}),
          },
          includeWeekend,
        ),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [academicYearId, weekStart, classeId, professeurId, matiereId, includeWeekend]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const courseOptions = useMemo(() => courses.map((c) => ({ id: String(c.id), label: c.name, hint: c.code ?? null })), [courses]);
  const teacherOptions = useMemo(() => teachers.map((t) => ({ id: String(t.id), label: t.name, hint: t.subject ?? null })), [teachers]);
  const classOptions = useMemo(() => classes.map((c) => ({ id: String(c.id), label: c.name, hint: c.course_name ?? null })), [classes]);

  // A new séance starts from what the filters already say (feedback #453:
  // "Classe déjà sélectionnée") — the class, subject and teacher being viewed.
  const filterDefaults: Partial<SeanceInput> = {
    ...(classeId ? { classeId } : {}),
    ...(matiereId ? { matiereId } : {}),
    ...(professeurId ? { professeurId } : {}),
  };

  const total = useMemo(
    () => (week?.days ?? []).reduce((n, d) => n + d.occurrences.length, 0),
    [week],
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
        <div className="grid gap-3 sm:grid-cols-3">
          <EntityPicker label="Classe" options={classOptions} value={classeId} onChange={setClasseId} placeholder="Toutes les classes" emptyText="Aucune classe" />
          <EntityPicker label="Professeur" options={teacherOptions} value={professeurId} onChange={setProfesseurId} placeholder="Tous les professeurs" emptyText="Aucun professeur" />
          <EntityPicker label="Matière" options={courseOptions} value={matiereId} onChange={setMatiereId} placeholder="Toutes les matières" emptyText="Aucune matière" />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-200 pt-3 dark:border-surface-800">
          <div className="flex items-center gap-1">
            <button type="button" className="btn-icon" onClick={() => setWeekStart((w) => shiftDays(w, -7))} aria-label="Semaine précédente" title="Semaine précédente">
              <ChevronLeft size={16} />
            </button>
            <div className="min-w-[13rem] text-center">
              <p className="text-sm font-semibold">
                {week ? `${shortDate(week.weekStart)} – ${shortDate(week.weekEnd)}` : '—'}
              </p>
              <p className="text-xs text-surface-500">
                {week ? `Semaine ${week.isoWeek} · ${week.weekParity === 'even' ? 'paire' : 'impaire'}` : ' '}
              </p>
            </div>
            <button type="button" className="btn-icon" onClick={() => setWeekStart((w) => shiftDays(w, 7))} aria-label="Semaine suivante" title="Semaine suivante">
              <ChevronRight size={16} />
            </button>
            <button type="button" className="btn-secondary ml-1" onClick={() => setWeekStart(todayIso())}>
              Aujourd'hui
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-sm text-surface-600 dark:text-surface-400">
              <input type="checkbox" checked={includeWeekend} onChange={(e) => setIncludeWeekend(e.target.checked)} />
              Week-end
            </label>
            <span className="text-sm text-surface-500">
              {total} séance{total > 1 ? 's' : ''}
              {selectedYear ? ` · ${selectedYear.name}` : ''}
            </span>
            <button type="button" className="btn-icon" onClick={() => void reload()} aria-label="Rafraîchir" title="Rafraîchir">
              <RefreshCw size={15} />
            </button>
            {canWrite && (
              <button type="button" className="btn-primary" onClick={() => setEditing({ seance: null, defaults: filterDefaults })}>
                <CalendarPlus size={16} /> Nouvelle séance
              </button>
            )}
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-300">
          {error}
        </div>
      )}

      {/* ---------------------------------------------------- weekly grid --- */}
      {loading && !week ? (
        <div className="flex items-center justify-center p-12 text-surface-500">
          <Loader2 className="animate-spin" />
        </div>
      ) : week ? (
        <div className="overflow-x-auto">
          <div
            className="grid min-w-[52rem] gap-3"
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

                    {canWrite && (
                      <button
                        type="button"
                        onClick={() => setEditing({ seance: null, defaults: { ...filterDefaults, dayOfWeek: day.dayOfWeek } })}
                        className="w-full rounded-lg border border-dashed border-surface-300 py-2 text-xs text-surface-500 transition hover:border-brand-400 hover:text-brand-600 dark:border-surface-700 dark:hover:border-brand-500"
                      >
                        + Ajouter
                      </button>
                    )}

                    {!canWrite && day.occurrences.length === 0 && (
                      <p className="py-3 text-center text-xs text-surface-400">—</p>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {editing && academicYearId && (
        <SeanceFormModal
          seance={editing.seance}
          defaults={editing.defaults}
          academicYearId={academicYearId}
          weekMonday={week?.weekStart}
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
