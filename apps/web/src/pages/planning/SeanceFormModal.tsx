import { useEffect, useMemo, useState, FormEvent } from 'react';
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
import { useToast } from '../../toast';
import { DAY_LABELS, PARITY_LABELS, CONFLICT_LABELS } from './constants';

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
  courses: Course[];
  teachers: Teacher[];
  classes: ClassItem[];
  rooms: Room[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const editing = !!seance;

  const init = seance ?? defaults ?? {};
  const [matiereId, setMatiereId] = useState(init.matiereId ?? '');
  const [professeurId, setProfesseurId] = useState(init.professeurId ?? '');
  const [classeId, setClasseId] = useState(init.classeId ?? '');
  const [salleId, setSalleId] = useState(init.salleId ?? '');
  const [dayOfWeek, setDayOfWeek] = useState(init.dayOfWeek ?? 1);
  const [startTime, setStartTime] = useState(init.startTime ?? '08:00');
  const [endTime, setEndTime] = useState(init.endTime ?? '09:30');
  const [weekParity, setWeekParity] = useState<'all' | 'even' | 'odd'>(init.weekParity ?? 'all');
  const [validFrom, setValidFrom] = useState(init.validFrom ?? '');
  const [validTo, setValidTo] = useState(init.validTo ?? '');
  const [notes, setNotes] = useState(init.notes ?? '');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<SeanceConflict[]>([]);
  const [checking, setChecking] = useState(false);
  /** Set once the server has refused this exact form — enables the override. */
  const [refused, setRefused] = useState(false);

  /*
   * Feedback #453: the teacher comes from Pédagogiques → Affectation, the
   * (classe, matière, enseignant) triples. Once the classe and matière are
   * chosen the assigned teacher is filled in — unless the user already picked
   * one by hand — and both lists put the class's assignments first.
   */
  const [affectations, setAffectations] = useState<CourseTeacherAssignment[]>([]);
  const [teacherAuto, setTeacherAuto] = useState(false);
  useEffect(() => {
    let live = true;
    apiListAllCourseTeachers().then((a) => live && setAffectations(a)).catch(() => undefined);
    return () => { live = false; };
  }, []);
  const classAffectations = useMemo(
    () => (classeId ? affectations.filter((a) => String(a.classId) === String(classeId)) : []),
    [affectations, classeId],
  );
  const assigned = useMemo(
    () => classAffectations.find((a) => String(a.courseId) === String(matiereId)) ?? null,
    [classAffectations, matiereId],
  );
  useEffect(() => {
    if (editing || !assigned) return;
    if (!professeurId || teacherAuto) {
      setProfesseurId(String(assigned.teacherId));
      setTeacherAuto(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assigned]);

  const courseOptions = useMemo(() => {
    const assignedIds = new Set(classAffectations.map((a) => String(a.courseId)));
    const opts = courses.map((c) => ({
      id: String(c.id),
      label: c.name,
      hint: assignedIds.has(String(c.id)) ? 'Affectée à cette classe' : c.code ?? null,
    }));
    return [...opts.filter((o) => assignedIds.has(o.id)), ...opts.filter((o) => !assignedIds.has(o.id))];
  }, [courses, classAffectations]);
  const teacherOptions = useMemo(() => {
    const assignedId = assigned ? String(assigned.teacherId) : null;
    const opts = teachers.map((t) => ({
      id: String(t.id),
      label: t.name,
      hint: String(t.id) === assignedId ? 'Affecté à cette matière' : t.subject ?? t.email ?? null,
    }));
    return assignedId ? [...opts.filter((o) => o.id === assignedId), ...opts.filter((o) => o.id !== assignedId)] : opts;
  }, [teachers, assigned]);
  const classOptions = useMemo(
    () => classes.map((c) => ({ id: String(c.id), label: c.name, hint: c.course_name ?? null })),
    [classes],
  );
  const roomOptions = useMemo(
    () => rooms.map((r) => ({ id: String(r.id), label: r.name, hint: r.code ?? null })),
    [rooms],
  );

  const timesValid = startTime < endTime;
  const complete = !!(matiereId && professeurId && classeId && academicYearId && timesValid);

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
        professeurId,
        classeId,
        ...(salleId ? { salleId } : {}),
        dayOfWeek,
        startTime,
        endTime,
        weekParity,
        ...(validFrom ? { validFrom } : {}),
        ...(validTo ? { validTo } : {}),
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
  }, [complete, academicYearId, professeurId, classeId, salleId, dayOfWeek, startTime, endTime, weekParity, validFrom, validTo]);

  // A changed form is a different question: any previous refusal no longer applies.
  useEffect(() => {
    setRefused(false);
  }, [matiereId, professeurId, classeId, salleId, dayOfWeek, startTime, endTime, weekParity, validFrom, validTo]);

  async function save(force: boolean) {
    setSaving(true);
    setError(null);
    const input: SeanceInput = {
      matiereId,
      professeurId,
      classeId,
      academicYearId,
      salleId: salleId || null,
      dayOfWeek,
      startTime,
      endTime,
      weekParity,
      validFrom: validFrom || null,
      validTo: validTo || null,
      notes: notes.trim() || null,
      ...(force ? { force: true } : {}),
    };
    try {
      const res = seance ? await apiUpdateSeance(seance.id, input) : await apiCreateSeance(input);
      toast(
        res.conflicts.length
          ? `Séance enregistrée malgré ${res.conflicts.length} conflit${res.conflicts.length > 1 ? 's' : ''}.`
          : 'Séance enregistrée.',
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
      setError("L'heure de fin doit suivre l'heure de début.");
      return;
    }
    void save(false);
  }

  return (
    <Modal
      onClose={onClose}
      onSubmit={onSubmit}
      size="lg"
      title={editing ? 'Modifier la séance' : 'Nouvelle séance'}
      description="Une séance se répète chaque semaine pendant l'année académique."
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
            Annuler
          </button>
          {refused ? (
            <button type="button" className="btn-danger" onClick={() => void save(true)} disabled={saving}>
              {saving ? <Loader2 size={16} className="animate-spin" /> : null} Enregistrer quand même
            </button>
          ) : (
            <button type="submit" className="btn-primary" disabled={saving || !complete}>
              {saving ? <Loader2 size={16} className="animate-spin" /> : null} {editing ? 'Mettre à jour' : 'Enregistrer'}
            </button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {/* Classe → Matière → Professeur (feedback #453): the class narrows the
            subjects, and the (classe, matière) affectation names the teacher. */}
        <div className="grid gap-4 sm:grid-cols-2">
          <EntityPicker label="Classe" options={classOptions} value={classeId} onChange={setClasseId} required allowClear={false} placeholder="Rechercher une classe…" emptyText="Aucune classe" />
          <EntityPicker label="Matière" options={courseOptions} value={matiereId} onChange={setMatiereId} required allowClear={false} placeholder="Rechercher une matière…" emptyText="Aucune matière" />
          <div>
            <EntityPicker
              label="Professeur"
              options={teacherOptions}
              value={professeurId}
              onChange={(v) => { setProfesseurId(v); setTeacherAuto(false); }}
              required
              allowClear={false}
              placeholder="Rechercher un professeur…"
              emptyText="Aucun professeur"
            />
            {assigned && (
              <p className="mt-1 text-xs text-surface-500">
                {teacherAuto || String(assigned.teacherId) === String(professeurId)
                  ? `Enseignant affecté à cette matière pour cette classe (Pédagogiques → Affectation).`
                  : `Affectation : ${assigned.teacherName ?? 'un autre enseignant'} — vous avez choisi un autre professeur.`}
              </p>
            )}
            {classeId && matiereId && !assigned && (
              <p className="mt-1 text-xs text-surface-500">Aucune affectation pour cette matière dans cette classe — choisissez le professeur.</p>
            )}
          </div>
          <EntityPicker label="Salle (optionnel)" options={roomOptions} value={salleId} onChange={setSalleId} placeholder="Rechercher une salle…" emptyText="Aucune salle" />
        </div>

        <div className="grid gap-4 sm:grid-cols-4">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Jour</span>
            <select className="field" value={dayOfWeek} onChange={(e) => setDayOfWeek(Number(e.target.value))}>
              {DAY_LABELS.map((d, i) => (
                <option key={d} value={i + 1}>
                  {d}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Début</span>
            <input type="time" className="field" value={startTime} onChange={(e) => setStartTime(e.target.value)} required />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Fin</span>
            <input type="time" className="field" value={endTime} onChange={(e) => setEndTime(e.target.value)} required />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Période</span>
            <select className="field" value={weekParity} onChange={(e) => setWeekParity(e.target.value as 'all' | 'even' | 'odd')}>
              {(['all', 'even', 'odd'] as const).map((p) => (
                <option key={p} value={p}>
                  {PARITY_LABELS[p]}
                </option>
              ))}
            </select>
          </label>
        </div>

        {!timesValid && <p className="text-sm text-red-600 dark:text-red-400">L'heure de fin doit suivre l'heure de début.</p>}

        <details className="rounded-lg border border-surface-200 px-3 py-2 dark:border-surface-700">
          <summary className="cursor-pointer text-sm font-medium text-surface-700 dark:text-surface-300">
            Dates de validité et notes (optionnel)
          </summary>
          <div className="mt-3 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">À partir du</span>
                <input type="date" className="field" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Jusqu'au</span>
                <input type="date" className="field" value={validTo} onChange={(e) => setValidTo(e.target.value)} />
              </label>
            </div>
            <p className="text-xs text-surface-500">
              Laissez vide pour que la séance couvre toute l'année académique.
            </p>
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Notes</span>
              <textarea className="field" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
            </label>
          </div>
        </details>

        {checking && (
          <p className="flex items-center gap-1.5 text-xs text-surface-500">
            <Loader2 size={12} className="animate-spin" /> Vérification des conflits…
          </p>
        )}

        {conflicts.length > 0 && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-500/40 dark:bg-amber-500/10">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-amber-800 dark:text-amber-200">
              <AlertTriangle size={15} />
              {conflicts.length} conflit{conflicts.length > 1 ? 's' : ''} détecté{conflicts.length > 1 ? 's' : ''}
            </p>
            <ul className="mt-2 space-y-1 text-sm text-amber-900 dark:text-amber-100">
              {conflicts.map((c) => (
                <li key={`${c.kind}-${c.seance.id}`}>
                  <span className="font-medium">{CONFLICT_LABELS[c.kind]}</span> — {c.seance.matiereName ?? 'Matière'} ·{' '}
                  {c.seance.classeName ?? 'Classe'} · {DAY_LABELS[c.seance.dayOfWeek - 1]} {c.seance.startTime}–{c.seance.endTime}
                  {c.seance.salleName ? ` · ${c.seance.salleName}` : ''}
                </li>
              ))}
            </ul>
            {refused && (
              <p className="mt-2 text-xs text-amber-800 dark:text-amber-200">
                Modifiez l'horaire, la salle ou le professeur — ou enregistrez quand même si l'exception est voulue.
              </p>
            )}
          </div>
        )}

        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      </div>
    </Modal>
  );
}
