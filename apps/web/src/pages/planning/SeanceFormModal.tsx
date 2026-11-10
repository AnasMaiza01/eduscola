import { useEffect, useMemo, useRef, useState, FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Loader2 } from 'lucide-react';
import {
  apiCheckSeanceConflicts,
  apiCreateSeance,
  apiListAllCourseTeachers,
  CourseTeacherAssignment,
  apiUpdateSeance,
  Seance,
  SeanceConflict,
  SeanceConflictError,
  SeanceInput,
  Course,
  Teacher,
  ClassItem,
  Room,
} from '../../api';
import { Modal } from '../../components/ui/Modal';
import { EntityPicker } from '../../components/EntityPicker';
import { TimeField } from '../../components/TimeField';
import { useI18n } from '../../i18n';
import { useToast } from '../../toast';
import { useAuth } from '../../auth';
import { useAcademicYear } from '../../academic-year';
import { PeriodCalendar } from './PeriodCalendar';
import { SlotsEditorModal } from './SlotsEditorModal';
import { useSeanceSlots } from '../../hooks/useSeanceSlots';
import { DAY_LABELS, PARITY_LABELS, CONFLICT_LABELS } from './constants';

/** The Salle picker's value for "runs online (Teams)" — never sent to the server as an id. */
const ONLINE_CHOICE = '__online__';

/**
 * Create / edit one séance.
 *
 * Conflicts are surfaced twice, on purpose:
 *  - LIVE, as the user fills the form (debounced `checkConflicts`), so a clash is
 *    visible before they commit to anything;
 *  - on SAVE, from the server's 409, which is the authoritative answer — the
 *    live preview can be stale by the time Enregistrer is pressed.
 *
 * The server refuses a clashing séance by default; "Enregistrer quand même"
 * re-sends with `force`. That override exists because a school occasionally has
 * a genuine exception (a co-taught session, a hall split between two groups) and
 * a scheduler with no way through simply edits the database instead.
 */
export function SeanceFormModal({
  seance,
  defaults,
  academicYearId,
  weekMonday,
  courses,
  teachers,
  classes,
  rooms,
  onClose,
  onSaved,
}: {
  /** The séance being EDITED; null when creating. */
  seance: Seance | null;
  /**
   * Initial values for a CREATE — the clicked grid cell's day/time, or every
   * field of a séance being duplicated. Ignored when `seance` is set.
   */
  defaults?: Partial<SeanceInput>;
  academicYearId: string;
  /** Monday (YYYY-MM-DD) of the week shown in Séances — "Juste cette semaine" lands in it. */
  weekMonday?: string;
  courses: Course[];
  teachers: Teacher[];
  classes: ClassItem[];
  rooms: Room[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const { t, plural, rich, formatDate } = useI18n();
  const { user } = useAuth();
  const canManageSlots = user?.role === 'Admin' || user?.role === 'Manager';
  const editing = !!seance;

  const init = seance ?? defaults ?? {};
  const [matiereId, setMatiereId] = useState(init.matiereId ?? '');
  // A PERSONALISED subject: a free-text name for a teaching that has no course
  // record in Pédagogiques (and therefore no affectation). Mutually exclusive
  // with matiereId — exactly one of the two is submitted.
  const [customSubject, setCustomSubject] = useState(!init.matiereId && !!init.matiereLabel);
  const [matiereLabel, setMatiereLabel] = useState(init.matiereLabel ?? '');
  const [professeurId, setProfesseurId] = useState(init.professeurId ?? '');
  const [classeId, setClasseId] = useState(init.classeId ?? '');
  // The salle choice: a room id, ONLINE_CHOICE (the séance runs on Teams, in no room), or ''.
  const [salleId, setSalleId] = useState(init.online ? ONLINE_CHOICE : init.salleId ?? '');
  const online = salleId === ONLINE_CHOICE;
  const realSalleId = online ? '' : salleId;
  const [dayOfWeek, setDayOfWeek] = useState(init.dayOfWeek ?? 1);
  const [startTime, setStartTime] = useState(init.startTime ?? '08:00');
  const [endTime, setEndTime] = useState(init.endTime ?? '09:30');
  /*
   * Créneau (feedback #481): pick one of the school's named slots ("Séance 2 ·
   * 10:15–11:45") and the start/end fill themselves, or choose "Personnalisé" and
   * type the times. A séance stores plain times, so a slot is only a shortcut.
   * Which slots exist depends on the day: Monday–Friday and Saturday have their own.
   */
  const { slots, loaded: slotsLoaded, set: setSlotList } = useSeanceSlots();
  const [slotKey, setSlotKey] = useState('custom');
  const [editingSlots, setEditingSlots] = useState(false);
  const slotGroup = (day: number): 'weekdays' | 'saturday' | null => (day === 7 ? null : day === 6 ? 'saturday' : 'weekdays');
  const daySlots = useMemo(() => slots.filter((x) => x.dayGroup === slotGroup(dayOfWeek)), [slots, dayOfWeek]);
  const keyOf = (x: { dayGroup: string; position: number }) => `${x.dayGroup}:${x.position}`;
  const slotSeeded = useRef(false);
  useEffect(() => {
    // Once the slots are known: an existing séance whose times ARE a slot opens on
    // it, one with other times opens as custom, and a new one starts on the day's first slot.
    if (!slotsLoaded || slotSeeded.current) return;
    slotSeeded.current = true;
    const hasTimes = !!init.startTime && !!init.endTime;
    const match = hasTimes ? daySlots.find((x) => x.startTime === startTime && x.endTime === endTime) : daySlots[0];
    if (match) {
      setSlotKey(keyOf(match));
      setStartTime(match.startTime);
      setEndTime(match.endTime);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slotsLoaded]);
  function pickSlot(key: string) {
    setSlotKey(key);
    const x = daySlots.find((d) => keyOf(d) === key);
    if (x) { setStartTime(x.startTime); setEndTime(x.endTime); }
  }
  function changeDay(next: number) {
    // Keep the same-numbered slot of the new day's group when there is one; otherwise
    // the times typed so far stay and the choice becomes custom.
    const current = daySlots.find((d) => keyOf(d) === slotKey);
    setDayOfWeek(next);
    if (!current) return;
    const group = slotGroup(next);
    const same = slots.find((x) => x.dayGroup === group && x.position === current.position);
    if (same) { setSlotKey(keyOf(same)); setStartTime(same.startTime); setEndTime(same.endTime); }
    else setSlotKey('custom');
  }
  const [weekParity, setWeekParity] = useState<'all' | 'even' | 'odd'>(init.weekParity ?? 'all');
  const [validFrom, setValidFrom] = useState(init.validFrom ?? '');
  const [validTo, setValidTo] = useState(init.validTo ?? '');
  /*
   * Fréquence (feedback #460): every week, or JUST THIS WEEK. A one-off is the
   * same recurring template with its validity pinned to ONE date — the chosen
   * weekday of the week on screen — so nothing new is needed server-side. A
   * séance saved that way re-opens as "Juste cette semaine".
   */
  const [once, setOnce] = useState(!!init.validFrom && init.validFrom === init.validTo);
  const onceDate = useMemo(() => {
    const monday = weekMonday ?? init.validFrom ?? '';
    if (!monday) return '';
    const d = new Date(`${monday.slice(0, 10)}T00:00:00`);
    const js = d.getDay();
    d.setDate(d.getDate() + (js === 0 ? -6 : 1 - js) + (dayOfWeek - 1));
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekMonday, dayOfWeek]);
  const [notes, setNotes] = useState(init.notes ?? '');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<SeanceConflict[]>([]);
  const [checking, setChecking] = useState(false);
  /** Set once the server has refused this exact form — enables the override. */
  const [refused, setRefused] = useState(false);

  /*
   * Feedback #453 → #459: the user chooses only the CLASSE and a MATIÈRE that
   * class has in Pédagogiques → Affectation (classe, matière, enseignant); the
   * teacher IS that affectation's, shown read-only. A class with no affectation
   * yet falls back to free subject/teacher pickers (and says where to add them)
   * rather than leaving the séance impossible to create.
   */
  const [affectations, setAffectations] = useState<CourseTeacherAssignment[] | null>(null);
  const { selected: selectedYear } = useAcademicYear();
  useEffect(() => {
    let live = true;
    apiListAllCourseTeachers().then((a) => live && setAffectations(a)).catch(() => live && setAffectations([]));
    return () => { live = false; };
  }, []);
  const classAffectations = useMemo(
    () => (classeId ? (affectations ?? []).filter((a) => String(a.classId) === String(classeId)) : []),
    [affectations, classeId],
  );
  /** The class has affectations → subject list is those only, teacher is pre-filled (but editable for substitutes). */
  const guided = classAffectations.length > 0;
  const assigned = useMemo(
    () => classAffectations.find((a) => String(a.courseId) === String(matiereId)) ?? null,
    [classAffectations, matiereId],
  );
  // Track the last affectation teacher we auto-filled so we can re-fill when
  // the subject changes but DON'T overwrite a deliberate substitute choice.
  const lastAutoFilledTeacher = useRef<string | null>(null);
  // Auto-fill the teacher from the affectation when the subject changes.
  // Only fills when the current teacher is still the one we last auto-filled
  // (or empty), so a manual override is never silently reverted.
  useEffect(() => {
    if (!guided || !assigned) return;
    const autoId = String(assigned.teacherId);
    if (!professeurId || professeurId === lastAutoFilledTeacher.current) {
      setProfesseurId(autoId);
      lastAutoFilledTeacher.current = autoId;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guided, assigned]);
  // Changing class drops a subject that is not one of the new class's.
  useEffect(() => {
    if (!customSubject && guided && matiereId && !classAffectations.some((a) => String(a.courseId) === String(matiereId))) setMatiereId('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classeId, guided, customSubject]);

  const courseOptions = useMemo(() => {
    if (guided) {
      const byId = new Map(courses.map((c) => [String(c.id), c]));
      const seen = new Set<string>();
      return classAffectations
        .filter((a) => !seen.has(String(a.courseId)) && seen.add(String(a.courseId)))
        .map((a) => ({
          id: String(a.courseId),
          label: a.courseName ?? byId.get(String(a.courseId))?.name ?? `#${a.courseId}`,
          hint: a.teacherName ?? null,
        }));
    }
    return courses.map((c) => ({ id: String(c.id), label: c.name, hint: c.code ?? null }));
  }, [courses, classAffectations, guided]);
  const teacherOptions = useMemo(
    () => teachers.map((x) => ({ id: String(x.id), label: x.name, hint: x.subject ?? x.email ?? null })),
    [teachers],
  );
  const classOptions = useMemo(
    () => classes.map((c) => ({ id: String(c.id), label: c.name, hint: c.program_name ?? null })),
    [classes],
  );
  const roomOptions = useMemo(
    () => [
      { id: ONLINE_CHOICE, label: t('Online (Teams)'), hint: t('No room') },
      ...rooms.map((r) => ({ id: String(r.id), label: r.name, hint: r.capacity ? plural(r.capacity, { one: '{count} seat', other: '{count} seats' }) : null })),
    ],
    [rooms, t, plural],
  );

  const effFrom = once ? onceDate : validFrom;
  const effTo = once ? onceDate : validTo;
  // "00:00" as end time means midnight = end of day; treat it as "24:00" for
  // the ordering check so that late-night sessions like 21:00–00:00 are valid.
  const normalEndTime = endTime === '00:00' ? '24:00' : endTime;
  const timesValid = !!(startTime && endTime) && normalEndTime > startTime;
  const subjectReady = customSubject ? !!matiereLabel.trim() : !!matiereId;
  const complete = !!(subjectReady && classeId && academicYearId && timesValid);

  // Live preview. Debounced because every keystroke on a time input would
  // otherwise be a round-trip, and re-run whenever anything it depends on moves.
  useEffect(() => {
    if (!complete) {
      setConflicts([]);
      return;
    }
    let cancelled = false;
    setChecking(true);
    const timer = setTimeout(() => {
      apiCheckSeanceConflicts({
        academicYearId,
        ...(professeurId ? { professeurId } : {}),
        classeId,
        ...(realSalleId ? { salleId: realSalleId } : {}),
        dayOfWeek,
        startTime,
        endTime,
        weekParity,
        ...(effFrom ? { validFrom: effFrom } : {}),
        ...(effTo ? { validTo: effTo } : {}),
        ...(seance ? { excludeSeanceId: seance.id } : {}),
      })
        .then((r) => {
          if (!cancelled) setConflicts(r.conflicts);
        })
        .catch(() => {
          // A failed preview must not block the form — the save still checks.
          if (!cancelled) setConflicts([]);
        })
        .finally(() => {
          if (!cancelled) setChecking(false);
        });
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      setChecking(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [complete, academicYearId, professeurId, classeId, salleId, dayOfWeek, startTime, endTime, weekParity, effFrom, effTo]);

  // A changed form is a different question: any previous refusal no longer applies.
  useEffect(() => {
    setRefused(false);
  }, [matiereId, professeurId, classeId, salleId, dayOfWeek, startTime, endTime, weekParity, effFrom, effTo]);

  async function save(force: boolean) {
    setSaving(true);
    setError(null);
    const input: SeanceInput = {
      matiereId: customSubject ? null : matiereId || null,
      matiereLabel: customSubject ? matiereLabel.trim() || null : null,
      professeurId: professeurId || null,
      classeId,
      academicYearId,
      salleId: realSalleId || null,
      online,
      dayOfWeek,
      startTime,
      endTime,
      weekParity,
      validFrom: effFrom || null,
      validTo: effTo || null,
      notes: notes.trim() || null,
      ...(force ? { force: true } : {}),
    };
    try {
      const res = seance ? await apiUpdateSeance(seance.id, input) : await apiCreateSeance(input);
      toast(
        res.conflicts.length
          ? plural(res.conflicts.length, { one: 'Session saved despite {count} conflict.', other: 'Session saved despite {count} conflicts.' })
          : t('Session saved.'),
        res.conflicts.length ? 'info' : 'success',
      );
      onSaved();
      onClose();
    } catch (e) {
      if (e instanceof SeanceConflictError) {
        setConflicts(e.conflicts);
        setRefused(true);
        setError(null);
      } else {
        setError((e as Error).message);
      }
    } finally {
      setSaving(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!timesValid) {
      setError(t('The end time must come after the start time.'));
      return;
    }
    void save(false);
  }

  return (
    <>
    <Modal
      onClose={onClose}
      onSubmit={onSubmit}
      size="lg"
      title={editing ? t('Edit session') : t('New session')}
      description={t('A session repeats every week throughout the academic year.')}
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <div className="text-left text-xs font-medium text-amber-700 dark:text-amber-400">
            {!complete && (
              <span>
                {[
                  !classeId && t('Class required'),
                  !subjectReady && t('Course required'),
                  !timesValid && t('The end time must come after the start time.'),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
              {t('Cancel')}
            </button>
            {refused ? (
              <button type="button" className="btn-danger" onClick={() => void save(true)} disabled={saving}>
                {saving ? <Loader2 size={16} className="animate-spin" /> : null} {t('Save anyway')}
              </button>
            ) : (
              <button
                type="submit"
                className="btn-primary"
                disabled={saving || !complete}
                title={
                  !complete
                    ? [
                        !classeId && t('Class required'),
                        !subjectReady && t('Course required'),
                        !timesValid && t('The end time must come after the start time.'),
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : undefined
                }
              >
                {saving ? <Loader2 size={16} className="animate-spin" /> : null} {editing ? t('Update') : t('Save')}
              </button>
            )}
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Classe → Matière (the class's affectations) → Enseignant (derived). */}
        <div className="grid gap-4 sm:grid-cols-2">
          <EntityPicker label={t('Class')} options={classOptions} value={classeId} onChange={setClasseId} required allowClear={false} placeholder={t('Search for a class…')} emptyText={t('No classes')} />
          {customSubject ? (
            <div>
              <label className="block">
                <span className="mb-1.5 flex items-baseline justify-between gap-2 text-sm font-medium text-surface-700 dark:text-surface-300">
                  {t('Personalized subject')}
                  <button type="button" className="text-xs font-medium text-brand-700 hover:underline dark:text-brand-300" onClick={() => setCustomSubject(false)}>
                    {t('Choose from the list')}
                  </button>
                </span>
                <input
                  className="field"
                  value={matiereLabel}
                  onChange={(e) => setMatiereLabel(e.target.value)}
                  maxLength={120}
                  placeholder={t('Type the subject name…')}
                  required
                />
              </label>
            </div>
          ) : (
            <div>
              <EntityPicker
                label={t('Course')}
                options={courseOptions}
                value={matiereId}
                onChange={setMatiereId}
                required
                allowClear={false}
                disabled={!classeId}
                placeholder={classeId ? t('Search for a subject…') : t('Choose the class first')}
                emptyText={t('No subjects')}
              />
              <button
                type="button"
                className="mt-1 text-xs font-medium text-brand-700 hover:underline dark:text-brand-300"
                onClick={() => { setCustomSubject(true); setMatiereId(''); }}
              >
                {t('Personalized subject')}
              </button>
            </div>
          )}
          {!classeId ? (
            <div>
              <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Teacher (optional)')}</span>
              <div className="field flex min-h-[2.625rem] items-center bg-surface-50 text-surface-700 dark:bg-surface-800/60 dark:text-surface-200">
                <span className="text-surface-400">—</span>
              </div>
            </div>
          ) : (
            <div>
              {/* Teacher is editable even when affectations exist so an admin can assign
                  a substitute without having to first change the permanent affectation. */}
              <EntityPicker label={t('Teacher (optional)')} options={teacherOptions} value={professeurId} onChange={setProfesseurId} placeholder={t('Search teachers…')} emptyText={t('No teachers')} />
              {assigned && professeurId === String(assigned.teacherId) && (
                <p className="mt-1 text-xs text-surface-500">{t('Teacher assigned to this subject for this class.')}</p>
              )}
              {assigned && professeurId && professeurId !== String(assigned.teacherId) && (
                <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">{t('Substitute — differs from the class assignment.')}</p>
              )}
            </div>
          )}
          <EntityPicker label={t('Room (optional)')} options={roomOptions} value={salleId} onChange={setSalleId} placeholder={t('Search for a room… or “Online”')} emptyText={t('No rooms')} />
        </div>
        {classeId && affectations !== null && !guided && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
            {rich('No subject is assigned to this class yet: choose the subject and the teacher above, or add the assignments in <link>Pédagogiques → Affectation</link>.', {
              link: (c) => <Link to="/dashboard/pedagogiques?tab=affectation" className="font-semibold underline">{c}</Link>,
            })}
          </p>
        )}

        <div className="grid gap-4 sm:grid-cols-[1fr_1.4fr_1.35fr]">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Day')}</span>
            <select className="field" value={dayOfWeek} onChange={(e) => changeDay(Number(e.target.value))}>
              {DAY_LABELS.map((d, i) => (
                <option key={d} value={i + 1}>
                  {t(d)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 flex items-baseline justify-between gap-2 text-sm font-medium text-surface-700 dark:text-surface-300">
              {t('Session')}
              {canManageSlots && (
                <button type="button" className="text-xs font-medium text-brand-700 hover:underline dark:text-brand-300" onClick={() => setEditingSlots(true)}>
                  {t('Manage slots')}
                </button>
              )}
            </span>
            <select className="field" value={slotKey} onChange={(e) => pickSlot(e.target.value)}>
              {daySlots.map((x) => (
                <option key={keyOf(x)} value={keyOf(x)} translate="no">
                  {x.label} · {x.startTime}–{x.endTime}
                </option>
              ))}
              <option value="custom">{t('Custom')}</option>
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Frequency')}</span>
            <select
              className="field"
              value={once ? 'once' : weekParity === 'all' ? 'weekly' : weekParity}
              onChange={(e) => {
                const v = e.target.value;
                setOnce(v === 'once');
                setWeekParity(v === 'even' || v === 'odd' ? v : 'all');
              }}
            >
              <option value="weekly">{t('Every week')}</option>
              <option value="once">{t('Just this week')}</option>
              {/* Kept only for a séance already saved on alternating weeks. */}
              {!once && weekParity !== 'all' && <option value={weekParity}>{t(PARITY_LABELS[weekParity])}</option>}
            </select>
          </label>
        </div>
        {slotKey === 'custom' ? (
          <div className="space-y-1.5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="block">
                <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('time::Start')}</span>
                <TimeField value={startTime} onChange={setStartTime} required ariaLabel={t('time::Start')} />
              </div>
              <div className="block">
                <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('End')}</span>
                <TimeField value={endTime} onChange={setEndTime} required ariaLabel={t('End')} />
              </div>
            </div>
            <p className="text-xs text-surface-500">
              {t('24-hour format (e.g. 08:00 to 18:00 or 00:00 for midnight).')}
            </p>
          </div>
        ) : (
          <p className="-mt-2 text-sm text-surface-500">
            {t('From {start} to {end}.', { start: startTime, end: endTime })}
          </p>
        )}

        {!timesValid && <p className="text-sm text-red-600 dark:text-red-400">{t('The end time must come after the start time.')}</p>}

        {/* Période on a small calendar (feedback #459): first day, then last.
            A one-off has no period — it IS one date, said in words instead. */}
        {once ? (
          <p className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-800 dark:bg-brand-500/10 dark:text-brand-200">
            {onceDate
              ? t('A single session: on {date}.', { date: formatDate(onceDate, { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' }) })
              : t('A single session, this week.')}
          </p>
        ) : (
        <div>
          <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Period')}</span>
          <PeriodCalendar
            from={validFrom}
            to={validTo}
            min={selectedYear?.startDate?.slice(0, 10)}
            max={selectedYear?.endDate?.slice(0, 10)}
            onChange={(f, tt) => { setValidFrom(f); setValidTo(tt); }}
          />
        </div>
        )}

        <details className="rounded-lg border border-surface-200 px-3 py-2 dark:border-surface-700">
          <summary className="cursor-pointer text-sm font-medium text-surface-700 dark:text-surface-300">{t('Notes (optional)')}</summary>
          <textarea className="field mt-3" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
        </details>

        {checking && (
          <p className="flex items-center gap-1.5 text-xs text-surface-500">
            <Loader2 size={12} className="animate-spin" /> {t('Checking for conflicts…')}
          </p>
        )}

        {conflicts.length > 0 && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-500/40 dark:bg-amber-500/10">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-amber-800 dark:text-amber-200">
              <AlertTriangle size={15} />
              {plural(conflicts.length, { one: '{count} conflict detected', other: '{count} conflicts detected' })}
            </p>
            <ul className="mt-2 space-y-1 text-sm text-amber-900 dark:text-amber-100">
              {conflicts.map((c) => (
                <li key={`${c.kind}-${c.seance.id}`}>
                  <span className="font-medium">{t(CONFLICT_LABELS[c.kind])}</span> — {c.seance.matiereName ?? t('Course')} ·{' '}
                  {c.seance.classeName ?? t('Class')} · {t(DAY_LABELS[c.seance.dayOfWeek - 1])} {c.seance.startTime}–{c.seance.endTime}
                  {c.seance.salleName ? ` · ${c.seance.salleName}` : ''}
                </li>
              ))}
            </ul>
            {refused && (
              <p className="mt-2 text-xs text-amber-800 dark:text-amber-200">
                {t('Change the time, the room or the teacher — or save anyway if the exception is intended.')}
              </p>
            )}
          </div>
        )}

        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      </div>
    </Modal>
    {/* A sibling, not a child: a click or Enter in it must not reach this form. */}
    {editingSlots && (
      <SlotsEditorModal
        slots={slots}
        onClose={() => setEditingSlots(false)}
        onSaved={(next, isDef) => {
          setSlotList(next, isDef);
          // Keep the current choice if it still exists in the saved list, else custom.
          if (!next.some((x) => x.dayGroup === slotGroup(dayOfWeek) && `${x.dayGroup}:${x.position}` === slotKey)) setSlotKey('custom');
        }}
      />
    )}
    </>
  );
}
