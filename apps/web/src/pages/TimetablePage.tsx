import { useCallback, useEffect, useMemo, useRef, useState, FormEvent } from 'react';
import { CalendarClock, Plus, Loader2, X, Trash2, AlertTriangle, Clock, Undo2, Redo2, Check, GripVertical, Search, Wand2, Download } from 'lucide-react';
import {
  apiListTimetable, apiTimetableBy, apiCreateSlot, apiUpdateSlot, apiDeleteSlot, apiCheckConflicts,
  apiListClasses, apiListRooms, apiListTeachers, apiGenerateTimetable, apiExportTimetable,
  apiListCourses, Course,
  TimetableSlot, TimetableSlotInput, TimetableGenerationOptions, ClassItem, Room, Teacher,
} from '../api';
import { useStaffWrite } from '../hooks/useStaffWrite';
import { useModuleLabel } from '../hooks/useModuleLabel';
import { useTimetableHistory } from '../hooks/useTimetableHistory';
import { predictConflicts, existingConflictIds, conflictReason, reasonLabel, Candidate } from '../utils/timetableConflicts';
import { useAuth } from '../auth';
import { useAcademicYear } from '../academic-year';
import { useI18n } from '../i18n';
import { Overlay, ConfirmModal } from '../components/ui/Modal';
import { EntityPicker } from '../components/EntityPicker';

/** Just the shape of AcademicYear this page reads — avoids importing the type. */
type AcademicYearLike = { id: string; startDate: string; endDate: string; name: string };

/**
 * Does this class belong to the selected academic year?
 *  - Cohorts carry `academic_year_id` (matches an AcademicYear id) → exact match.
 *  - Real classes have no year id but a NOT-NULL start/end date → range overlap.
 *  - Anything with neither (unassigned placeholder cohorts, the "Classe N" rows)
 *    cannot be placed in a year, so it is hidden while the year filter is on.
 */
function classMatchesYear(c: ClassItem, year: AcademicYearLike | null): boolean {
  if (!year) return true;
  if (c.academic_year_id) return String(c.academic_year_id) === String(year.id);
  const cs = (c.start_date || '').slice(0, 10);
  const ce = (c.end_date || '').slice(0, 10);
  const ys = (year.startDate || '').slice(0, 10);
  const ye = (year.endDate || '').slice(0, 10);
  if (cs && ce && ys && ye) return cs <= ye && ce >= ys;
  return false;
}

const DAY_LABELS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/**
 * DAY_LABELS is module scope, so it cannot call a hook. It stays the English
 * SOURCE and every render site translates through here. The seven day names are
 * catalogue entries like any other string.
 */
const dayLabel = (t: (s: string) => string, i: number) => t(DAY_LABELS[i]);
const HOURS = Array.from({ length: 12 }, (_, i) => 8 + i); // 08:00 – 19:00
const pad = (n: number) => String(n).padStart(2, '0');
const hourOf = (t: string) => Number(t.slice(0, 2));
const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fromMinutes = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const DAY_END = 24 * 60 - 1;

// A stable-ish colour per class for visual grouping.
const PALETTE = [
  'bg-brand-50 border-brand-300 text-brand-800 dark:bg-brand-500/10 dark:border-brand-500/40 dark:text-brand-200',
  'bg-emerald-50 border-emerald-300 text-emerald-800 dark:bg-emerald-500/10 dark:border-emerald-500/40 dark:text-emerald-200',
  'bg-amber-50 border-amber-300 text-amber-800 dark:bg-amber-500/10 dark:border-amber-500/40 dark:text-amber-200',
  'bg-violet-50 border-violet-300 text-violet-800 dark:bg-violet-500/10 dark:border-violet-500/40 dark:text-violet-200',
  'bg-sky-50 border-sky-300 text-sky-800 dark:bg-sky-500/10 dark:border-sky-500/40 dark:text-sky-200',
  'bg-rose-50 border-rose-300 text-rose-800 dark:bg-rose-500/10 dark:border-rose-500/40 dark:text-rose-200',
];
function colorFor(classId: string): string {
  let h = 0;
  for (let i = 0; i < classId.length; i++) h = (h * 31 + classId.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

// How many palette chips to reveal at once — the imported iTeam tenant has 100+
// cohorts, so rendering every one at once made the palette unusable.
const PALETTE_PAGE = 50;

/** Free-text match over the fields a user would recognise a class by. */
function classMatchesSearch(c: ClassItem, q: string): boolean {
  if (!q) return true;
  const hay = [c.name, c.course_name, c.teacher_name, c.room].filter(Boolean).join(' ').toLowerCase();
  return hay.includes(q.toLowerCase());
}

/** A readable chip label: the name, plus its course when that adds information. */
function classLabel(c: ClassItem): string {
  const base = (c.name || '').trim() || `Class #${c.id}`;
  if (c.course_name && !base.toLowerCase().includes(c.course_name.toLowerCase())) return `${base} · ${c.course_name}`;
  return base;
}

type ViewMode = 'all' | 'class' | 'teacher' | 'room';

// There is no .btn-icon utility in index.css — spelled out here rather than
// adding a global class for two buttons.
const ICON_BTN = 'inline-flex h-9 w-9 items-center justify-center rounded-lg border border-surface-200 text-surface-600 hover:bg-surface-100 disabled:opacity-40 disabled:hover:bg-transparent dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800';

/** What is currently being dragged: an existing slot (move) or a class chip (create). */
type DragPayload =
  | { kind: 'slot'; slot: TimetableSlot }
  | { kind: 'class'; classId: string; className: string; teacherName: string | null };

/** A drop that the server says would collide — parked until the user decides. */
interface PendingDrop {
  drag: DragPayload;
  candidate: Candidate;
  conflicts: TimetableSlot[];
}

/**
 * Timetable Builder — a weekly grid (days × hours).
 *
 * Two ways to build, because they suit different moments:
 *  - DRAG: drag a class from the palette into a cell to schedule it, or drag an
 *    existing slot to move it. Saves immediately (no Save button), with live
 *    conflict shading while the pointer moves.
 *  - FORM: click a cell (or "Add Slot") for the full modal, where room, term and
 *    week parity can be set. Kept because those fields have no drag gesture.
 *
 * Conflicts (same class, teacher or room) are predicted client-side for instant
 * feedback, re-checked against the server on drop, and finally enforced by the
 * server itself, which refuses to write one.
 */
export function TimetablePage() {
  const { t } = useI18n();
  // Role-aware heading: "Courses" for staff, "My Courses" for a teacher or
  // student, "My Children's Courses" for a parent — one route, one page.
  const moduleTitle = useModuleLabel('timetable');
  const [slots, setSlots] = useState<TimetableSlot[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [weekend, setWeekend] = useState(false);

  const [view, setView] = useState<ViewMode>('all');
  const [viewId, setViewId] = useState('');

  const { selected: selectedYear, years: academicYears } = useAcademicYear();
  const academicYearId = selectedYear ? String(selectedYear.id) : undefined;

  // --- class palette controls (search / year filter / paging) ---------------
  const [classSearch, setClassSearch] = useState('');
  const [thisYearOnly, setThisYearOnly] = useState(true);
  const [paletteLimit, setPaletteLimit] = useState(PALETTE_PAGE);

  const [editing, setEditing] = useState<{ slot: TimetableSlot | null; day?: number; start?: string; end?: string; classId?: string } | null>(null);
  const [showGenerate, setShowGenerate] = useState(false);
  const [exporting, setExporting] = useState(false);

  // --- drag state -----------------------------------------------------------
  const [drag, setDrag] = useState<DragPayload | null>(null);
  const [hover, setHover] = useState<{ d: number; h: number } | null>(null);
  const [pending, setPending] = useState<PendingDrop | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const history = useTimetableHistory(10);

  /**
   * Building the timetable is Admin/Manager work — the backend now enforces that
   * with @Roles on createSlot/updateSlot/deleteSlot. Mirror it here so a Teacher
   * or Student, who legitimately holds `timetabling` to SEE their grid, is not
   * shown an "Add Slot" button or click-to-edit cells that would 403.
   */
  const mayWrite = useStaffWrite('timetabling');

  /**
   * A learner reads their OWN week; staff build the school's.
   *
   * Unlike Grades/Attendance the grid itself is already right for both — the
   * gateway's filterTimetable narrows slots by class MEMBERSHIP, so a student
   * or parent receives exactly their own. What was wrong was everything around
   * it: an "École entière / by class / by teacher / by room" selector, a
   * subtitle describing how to ASSIGN classes to rooms, and three reference
   * loads on mount — one of which (apiListTeachers) 403s for a Student and
   * painted a permissions banner over a page they had just been sent to.
   *
   * So this is a narrower fix than the other two: no second component, because
   * duplicating the grid would buy nothing. Just: don't fetch what only the
   * selector needs, don't render the selector, and say what the page is.
   */
  const { user } = useAuth();
  const learner = user?.role === 'Student' || user?.role === 'Parent';

  useEffect(() => {
    // Only the view selector needs these, and apiListTeachers 403s for a
    // Student — so a learner must not request them at all.
    if (learner) return;
    apiListClasses(academicYearId).then(setClasses).catch(() => setClasses([]));
    apiListRooms().then(setRooms).catch(() => setRooms([]));
    apiListTeachers({ academicYearId }).then(setTeachers).catch(() => setTeachers([]));
    // For the slot form's subject picker. Staff-only, like the two above.
    apiListCourses({ academicYearId }).then(setCourses).catch(() => setCourses([]));
  }, [academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const grid = view !== 'all' && viewId ? await apiTimetableBy(view, viewId) : await apiListTimetable({ academicYearId });
      setSlots(grid.slots);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [view, viewId, academicYearId]);

  useEffect(() => {
    reload();
  }, [reload]);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2200);
  }, []);

  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  const days = weekend ? [0, 1, 2, 3, 4, 5, 6] : [0, 1, 2, 3, 4];
  const byCell = useMemo(() => {
    const map = new Map<string, TimetableSlot[]>();
    for (const s of slots) {
      const key = `${s.dayOfWeek}-${hourOf(s.startTime)}`;
      const arr = map.get(key) ?? [];
      arr.push(s);
      map.set(key, arr);
    }
    return map;
  }, [slots]);

  /** Slots that already clash with each other — flagged even when nothing is being dragged. */
  const flagged = useMemo(() => existingConflictIds(slots), [slots]);

  const viewOptions = view === 'class' ? classes.map((c) => ({ id: c.id, label: c.name })) : view === 'teacher' ? teachers.map((t) => ({ id: t.id, label: t.name })) : view === 'room' ? rooms.map((r) => ({ id: r.id, label: `${r.name} (${r.code})` })) : [];

  // ---------------------------------------------------------------- dragging --

  /** What the dragged thing WOULD look like if dropped on (day, hour). */
  const candidateFor = useCallback((d: DragPayload, day: number, hour: number): Candidate => {
    const start = hour * 60;
    if (d.kind === 'slot') {
      const duration = Math.max(15, toMinutes(d.slot.endTime) - toMinutes(d.slot.startTime));
      return {
        classId: d.slot.classId,
        roomId: d.slot.roomId,
        teacherName: d.slot.teacherName,
        dayOfWeek: day,
        startTime: fromMinutes(start),
        endTime: fromMinutes(Math.min(start + duration, DAY_END)),
        weekParity: d.slot.weekParity,
      };
    }
    // A class chip has no room or parity yet — one hour, every week, no room.
    return {
      classId: d.classId,
      roomId: null,
      teacherName: d.teacherName,
      dayOfWeek: day,
      startTime: fromMinutes(start),
      endTime: fromMinutes(Math.min(start + 60, DAY_END)),
      weekParity: 'all',
    };
  }, []);

  // Live prediction for the cell under the pointer. Recomputed per render rather
  // than stored, so it can never go stale against `slots`.
  const hoverCandidate = drag && hover ? candidateFor(drag, hover.d, hover.h) : null;
  const hoverConflicts = hoverCandidate
    ? predictConflicts(hoverCandidate, slots, drag?.kind === 'slot' ? drag.slot.id : undefined)
    : [];
  const hoverConflictIds = useMemo(() => new Set(hoverConflicts.map((c) => String(c.id))), [hoverConflicts]);

  const endDrag = useCallback(() => { setDrag(null); setHover(null); }, []);

  /** Commit a drop. Assumes the conflict decision has already been made. */
  const commit = useCallback(async (d: DragPayload, cand: Candidate) => {
    setBusy(true);
    setError(null);
    try {
      if (d.kind === 'slot') {
        const box = history.boxFor(String(d.slot.id));
        const before = { dayOfWeek: d.slot.dayOfWeek, startTime: d.slot.startTime, endTime: d.slot.endTime };
        const after = { dayOfWeek: cand.dayOfWeek, startTime: cand.startTime, endTime: cand.endTime };
        await apiUpdateSlot(box.id, after);
        history.record({
          label: `Move ${d.slot.className ?? 'slot'}`,
          undo: async () => { await apiUpdateSlot(box.id, before); await reload(); },
          redo: async () => { await apiUpdateSlot(box.id, after); await reload(); },
        });
        flash('Saved');
      } else {
        const input: TimetableSlotInput = {
          classId: cand.classId,
          dayOfWeek: cand.dayOfWeek,
          startTime: cand.startTime,
          endTime: cand.endTime,
          // New slots default their term + year to the header's selected year.
          term: selectedYear?.name ?? undefined,
          academicYearId,
        };
        const created = await apiCreateSlot(input);
        const box = history.boxFor(String(created.id));
        history.record({
          label: `Add ${created.className ?? d.className}`,
          undo: async () => { await apiDeleteSlot(box.id); await reload(); },
          // Re-creating yields a NEW row — rebind so any earlier entry in this
          // slot's lineage follows it (see useTimetableHistory).
          redo: async () => { const s = await apiCreateSlot(input); history.rebind(box, String(s.id)); await reload(); },
        });
        flash('Saved');
      }
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [history, reload, flash, selectedYear, academicYearId]);

  /** Drop handler: authoritative server check, then commit or park for a decision. */
  const onDropCell = useCallback(async (day: number, hour: number) => {
    const d = drag;
    endDrag();
    if (!d || !mayWrite) return;
    const cand = candidateFor(d, day, hour);
    // Dropping a slot back where it started is a no-op, not an edit.
    if (d.kind === 'slot' && d.slot.dayOfWeek === day && d.slot.startTime === cand.startTime) return;

    setBusy(true);
    try {
      const check = await apiCheckConflicts({
        classId: cand.classId,
        roomId: cand.roomId ?? undefined,
        dayOfWeek: cand.dayOfWeek,
        startTime: cand.startTime,
        endTime: cand.endTime,
        excludeSlotId: d.kind === 'slot' ? d.slot.id : undefined,
      });
      if (check.hasConflict) {
        setPending({ drag: d, candidate: cand, conflicts: check.conflicts });
        return;
      }
    } catch {
      // The advisory check is best-effort; the server still refuses a real
      // conflict on write, so fall through and let that be the arbiter.
    } finally {
      setBusy(false);
    }
    await commit(d, cand);
  }, [drag, mayWrite, candidateFor, commit, endDrag]);

  // ------------------------------------------------------------ undo / redo --

  const runHistory = useCallback(async (dir: 'undo' | 'redo') => {
    setBusy(true);
    setError(null);
    try {
      const label = dir === 'undo' ? await history.undo() : await history.redo();
      if (label) flash(dir === 'undo' ? `Undone: ${label}` : `Redone: ${label}`);
    } catch (e) {
      // The inverse can legitimately fail — e.g. the slot's old position was
      // filled in the meantime. Say so and leave the stacks untouched.
      setError(`Could not ${dir}: ${(e as Error).message}`);
      await reload();
    } finally {
      setBusy(false);
    }
  }, [history, flash, reload]);

  useEffect(() => {
    if (!mayWrite) return;
    function onKey(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return;
      const el = e.target as HTMLElement | null;
      // Never steal undo from a field the user is typing in.
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      e.preventDefault();
      if (e.shiftKey) { if (history.canRedo) runHistory('redo'); }
      else if (history.canUndo) runHistory('undo');
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mayWrite, history.canUndo, history.canRedo, runHistory]);

  /** Delete routed through the page so it lands on the undo stack. */
  const deleteSlot = useCallback(async (slot: TimetableSlot) => {
    const box = history.boxFor(String(slot.id));
    const input: TimetableSlotInput = {
      classId: slot.classId,
      dayOfWeek: slot.dayOfWeek,
      startTime: slot.startTime,
      endTime: slot.endTime,
      roomId: slot.roomId,
      term: slot.term,
      weekParity: slot.weekParity,
    };
    await apiDeleteSlot(box.id);
    history.record({
      label: `Delete ${slot.className ?? 'slot'}`,
      undo: async () => { const s = await apiCreateSlot(input); history.rebind(box, String(s.id)); await reload(); },
      redo: async () => { await apiDeleteSlot(box.id); await reload(); },
    });
    flash('Deleted');
  }, [history, reload, flash]);

  // The palette can hold hundreds of cohorts. Narrow by the search box, then
  // cap the number rendered — with a running "showing X of Y" count.
  const allClasses = useMemo(() => classes.filter((c) => !!c.id), [classes]);
  // The palette can hold hundreds of cohorts. Narrow by academic year (default
  // on, only when years exist and something would remain), then by the search
  // box, then cap the number rendered — with a running "showing X of Y" count.
  const yearFilterOn = thisYearOnly && !!selectedYear && academicYears.length > 0;
  const yearFiltered = useMemo(
    () => (yearFilterOn ? allClasses.filter((c) => classMatchesYear(c, selectedYear)) : allClasses),
    [allClasses, yearFilterOn, selectedYear],
  );
  const matched = useMemo(
    () => yearFiltered.filter((c) => classMatchesSearch(c, classSearch.trim())),
    [yearFiltered, classSearch],
  );
  const visibleClasses = matched.slice(0, paletteLimit);

  // Reset paging whenever the filter set changes, so "Load more" starts fresh.
  useEffect(() => { setPaletteLimit(PALETTE_PAGE); }, [classSearch, thisYearOnly, selectedYear]);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{moduleTitle}</h1>
          <p className="mt-1 text-surface-500">{learner
            ? t('Your weekly schedule.')
            : t('Drag a class onto the grid to schedule it, or drag a slot to move it. Changes save automatically.')}</p>
        </div>
        {mayWrite && (
          <div className="flex items-center gap-2">
            <button className={ICON_BTN} title={history.undoLabel ? `${t('Undo')}: ${history.undoLabel}` : t('Nothing to undo')}
              onClick={() => runHistory('undo')} disabled={!history.canUndo || busy} aria-label={t('Undo')}>
              <Undo2 size={16} />
            </button>
            <button className={ICON_BTN} title={history.redoLabel ? `${t('Redo')}: ${history.redoLabel}` : t('Nothing to redo')}
              onClick={() => runHistory('redo')} disabled={!history.canRedo || busy} aria-label={t('Redo')}>
              <Redo2 size={16} />
            </button>
            <button className="btn-secondary" onClick={() => setShowGenerate(true)} title={t("Automatically plan every class's weekly sessions where the teacher is free")}>
              <Wand2 size={16} className="mr-1.5" /> {t('Generate')}
            </button>
            <button className="btn-primary" onClick={() => setEditing({ slot: null })}>
              <Plus size={16} className="mr-1.5" /> {t('Add Slot')}
            </button>
          </div>
        )}
      </div>

      {/* Class palette — the drag SOURCE for creating slots. Only meaningful for
          a writer looking at the whole school; in a filtered view the grid shows
          one class/teacher/room, so dragging a different class in would push the
          new slot straight out of the current view. */}
      {mayWrite && view === 'all' && allClasses.length > 0 && (
        <div className="card">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-surface-400">{t('Drag a class onto the grid')}</p>
              <p className="mt-0.5 text-xs text-surface-500">
                {t('Showing')} {visibleClasses.length} {t('of')} {matched.length}
                {matched.length !== allClasses.length ? ` (${t('filtered from')} ${allClasses.length})` : ''} {matched.length === 1 ? t('class') : t('classes')}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {academicYears.length > 0 && selectedYear && (
                <label className="flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-surface-600 dark:text-surface-300">
                  <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={thisYearOnly} onChange={(e) => setThisYearOnly(e.target.checked)} />
                  {selectedYear.name} {t('only')}
                </label>
              )}
              <div className="relative">
                <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-surface-400" />
                <input
                  value={classSearch}
                  onChange={(e) => setClassSearch(e.target.value)}
                  placeholder={t('Search classes…')}
                  aria-label={t('Search classes')}
                  className="field h-9 w-48 pl-8"
                />
              </div>
            </div>
          </div>
          {visibleClasses.length === 0 ? (
            <p className="py-1 text-sm text-surface-500">
              {t('No classes match')}{classSearch ? ` “${classSearch}”` : ''}{yearFilterOn ? ` ${t('in year')} ${selectedYear?.name}` : ''}.
              {yearFilterOn ? ` ${t('Untick the year filter to see other years.')}` : ''}
            </p>
          ) : (
            <>
              {/*
                Bounded, not just paged (feedback #434). PALETTE_PAGE caps the
                list at 50, but this tenant has 37 cohorts — under the cap — so
                every one rendered into an unbounded flex-wrap and the palette
                grew to fill the viewport, pushing the GRID (the thing the page
                exists for) entirely below the fold. A fixed max height keeps
                the grid visible and makes the palette scroll instead; the
                search box and "Load more" below still reach the rest.
              */}
              <div className="flex max-h-40 flex-wrap content-start gap-2 overflow-y-auto rounded-lg border border-surface-100 p-2 dark:border-surface-800/60">
                {visibleClasses.map((c) => (
                  <div key={c.id} draggable
                    onDragStart={(e) => {
                      e.dataTransfer.effectAllowed = 'copy';
                      e.dataTransfer.setData('text/plain', `class:${c.id}`);
                      setDrag({ kind: 'class', classId: String(c.id), className: c.name, teacherName: c.teacher_name ?? null });
                    }}
                    onDragEnd={endDrag}
                    className={`flex cursor-grab items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium active:cursor-grabbing ${colorFor(String(c.id))}`}
                    title={c.teacher_name ? `${classLabel(c)} · ${c.teacher_name}` : classLabel(c)}>
                    <GripVertical size={12} className="opacity-50" />
                    {classLabel(c)}
                  </div>
                ))}
              </div>
              {matched.length > visibleClasses.length && (
                <button
                  className="mt-3 rounded-lg border border-surface-200 px-3 py-1.5 text-xs font-semibold text-surface-600 hover:bg-surface-100 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800"
                  onClick={() => setPaletteLimit((n) => n + PALETTE_PAGE)}>
                  {t('Load more')} ({matched.length - visibleClasses.length} {t('more')})
                </button>
              )}
            </>
          )}
        </div>
      )}

      <div className="card flex flex-wrap items-end gap-4">
        {/* Staff pick WHOSE timetable to look at. A learner has exactly one —
            their own — so the selector would be a control with a single
            outcome, and its "by teacher"/"by room" options are not theirs to
            browse. The weekend toggle below stays: that is a display choice
            anyone benefits from. */}
        {!learner && (
        <div className="min-w-[150px]">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Timetable view')}</label>
          <select className="field" value={view} onChange={(e) => { setView(e.target.value as ViewMode); setViewId(''); }}>
            <option value="all">{t('Whole school')}</option>
            <option value="class">{t('By class')}</option>
            <option value="teacher">{t('By teacher')}</option>
            <option value="room">{t('By room')}</option>
          </select>
        </div>
        )}
        {!learner && view !== 'all' && (
          <div className="min-w-[200px] flex-1">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t(view === 'class' ? 'Class' : view === 'teacher' ? 'Teacher' : 'Room')}</label>
            <select className="field" value={viewId} onChange={(e) => setViewId(e.target.value)}>
              <option value="">{t('Select…')}</option>
              {viewOptions.map((o) => (<option key={o.id} value={o.id}>{o.label}</option>))}
            </select>
          </div>
        )}
        <label className="flex items-center gap-2 pb-2.5 text-sm font-medium text-surface-700 dark:text-surface-300">
          <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={weekend} onChange={(e) => setWeekend(e.target.checked)} />
          {t('Show weekend')}
        </label>
        {!learner && view !== 'all' && viewId && (
          <div className="flex items-center gap-1.5 pb-2">
            <Download size={15} className="text-surface-400" />
            {(['ical', 'csv', 'xlsx', 'pdf'] as const).map((fmt) => (
              <button key={fmt} disabled={exporting} onClick={async () => {
                setExporting(true);
                try { await apiExportTimetable(view, viewId, fmt); }
                catch (e) { setError((e as Error).message); }
                finally { setExporting(false); }
              }} className="rounded-md border border-surface-200 px-2 py-1 text-xs font-semibold uppercase tracking-wide text-surface-600 hover:bg-surface-100 disabled:opacity-40 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800">
                {fmt === 'ical' ? 'iCal' : fmt === 'xlsx' ? 'Excel' : fmt}
              </button>
            ))}
          </div>
        )}
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      {mayWrite && flagged.size > 0 && (
        <p className="flex items-center gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
          <AlertTriangle size={15} /> {flagged.size} {t('slot(s) overlap on the same class, teacher or room — outlined in red below.')}
        </p>
      )}

      <div className="card overflow-x-auto p-0">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : view !== 'all' && !viewId ? (
          <div className="flex flex-col items-center gap-2 py-16 text-center"><CalendarClock size={26} className="text-surface-400" /><p className="text-sm text-surface-500">{t(view === 'class' ? 'Pick a class to view its timetable.' : view === 'teacher' ? 'Pick a teacher to view its timetable.' : 'Pick a room to view its timetable.')}</p></div>
        ) : learner && slots.length === 0 ? (
          // A blank 5x12 grid explains nothing. Staff keep the empty grid: for
          // them it is a canvas to click into, which is why this is learner-only.
          <div className="flex flex-col items-center gap-2 py-16 text-center">
            <CalendarClock size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{t('No scheduled sessions yet.')}</p>
            <p className="text-xs text-surface-400">{t('Your timetable appears here once your classes have slots.')}</p>
          </div>
        ) : (
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                <th className="w-16 border-b border-surface-200 bg-surface-50 p-2 text-xs font-medium text-surface-400 dark:border-surface-800 dark:bg-surface-900"></th>
                {days.map((d) => (
                  <th key={d} className="border-b border-l border-surface-200 bg-surface-50 p-2 text-center text-xs font-semibold text-surface-600 dark:border-surface-800 dark:bg-surface-900 dark:text-surface-300">{dayLabel(t, d)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {HOURS.map((h) => (
                <tr key={h}>
                  <td className="border-b border-surface-100 p-1 text-right align-top text-[11px] text-surface-400 dark:border-surface-800/60">{pad(h)}:00</td>
                  {days.map((d) => {
                    const cellSlots = byCell.get(`${d}-${h}`) ?? [];
                    const isHovered = !!drag && hover?.d === d && hover?.h === h;
                    const dropBad = isHovered && hoverConflicts.length > 0;
                    // Drop-zone shading: green = free, red = would collide.
                    const dropClass = !isHovered ? ''
                      : dropBad ? ' bg-red-50 outline outline-2 -outline-offset-2 outline-red-400 dark:bg-red-500/10'
                        : ' bg-emerald-50 outline outline-2 -outline-offset-2 outline-emerald-400 dark:bg-emerald-500/10';
                    return (
                      // Read-only callers get a plain grid: no click-to-add on the
                      // cell, and slots render as static blocks rather than buttons.
                      <td key={d} className={'min-w-[120px] border-b border-l border-surface-100 p-1 align-top dark:border-surface-800/60' + (mayWrite ? ' cursor-pointer hover:bg-surface-50 dark:hover:bg-surface-800/30' : '') + dropClass}
                        onClick={mayWrite ? () => setEditing({ slot: null, day: d, start: `${pad(h)}:00` }) : undefined}
                        onDragOver={mayWrite ? (e) => {
                          if (!drag) return; // let non-slot drags (files, text) fall through
                          e.preventDefault();
                          e.dataTransfer.dropEffect = drag.kind === 'slot' ? 'move' : 'copy';
                          if (hover?.d !== d || hover?.h !== h) setHover({ d, h });
                        } : undefined}
                        onDrop={mayWrite ? (e) => { e.preventDefault(); onDropCell(d, h); } : undefined}>
                        <div className="space-y-1">
                          {cellSlots.map((s) => {
                            const clashing = hoverConflictIds.has(String(s.id)) || flagged.has(String(s.id));
                            const beingDragged = drag?.kind === 'slot' && String(drag.slot.id) === String(s.id);
                            return (
                              <button key={s.id} disabled={!mayWrite}
                                draggable={mayWrite}
                                onDragStart={mayWrite ? (e) => {
                                  e.dataTransfer.effectAllowed = 'move';
                                  e.dataTransfer.setData('text/plain', `slot:${s.id}`);
                                  setDrag({ kind: 'slot', slot: s });
                                } : undefined}
                                onDragEnd={mayWrite ? endDrag : undefined}
                                // Colour by COURSE, not class (feedback #368). In a per-class
                                // view every block belongs to the same class, so a class-derived
                                // colour made the whole grid one flat shade; the subject is what
                                // a reader is actually distinguishing. Falls back to the class for
                                // a slot with no course, so nothing loses its colour.
                                className={`block w-full rounded-md border px-1.5 py-1 text-left text-[11px] leading-tight ${colorFor(s.courseId ?? s.classId)}`
                                  + (mayWrite ? ' cursor-grab active:cursor-grabbing' : ' cursor-default')
                                  + (clashing ? ' ring-2 ring-red-400' : '')
                                  + (beingDragged ? ' opacity-40' : '')}
                                title={clashing ? t('Overlaps another slot (same class, teacher or room)') : undefined}
                                onClick={(e) => { e.stopPropagation(); if (mayWrite) setEditing({ slot: s }); }}>
                                {/*
                                  Subject FIRST (feedback #368: "every seance has a color, name of
                                  subject, name of teacher"). courseName was on the slot all along
                                  and simply never rendered — all 48 of this tenant's slots carry a
                                  course. The class line is kept but demoted, and dropped entirely
                                  when the grid is already filtered to one class, where repeating it
                                  in every cell says nothing.
                                */}
                                <span className="block font-semibold">{s.courseName ?? s.className ?? `#${s.classId}`}</span>
                                {view !== 'class' && s.courseName && s.className && (
                                  <span className="block opacity-80">{s.className}</span>
                                )}
                                <span className="block opacity-80">{s.startTime}–{s.endTime}</span>
                                {s.teacherName && <span className="block opacity-70">{s.teacherName}</span>}
                                {s.roomName && <span className="block opacity-70">📍 {s.roomName}</span>}
                              </button>
                            );
                          })}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {pending && (
        <ConflictDialog
          pending={pending}
          onCancel={() => setPending(null)}
          onAdjust={() => {
            // The server will not double-book, so there is no "force". What it
            // CAN do is accept the same move with a different room or week
            // parity — so hand the user the form, pre-filled at the new slot.
            const { drag: d, candidate } = pending;
            setPending(null);
            setEditing({
              slot: d.kind === 'slot' ? d.slot : null,
              day: candidate.dayOfWeek,
              start: candidate.startTime,
              end: candidate.endTime,
              // Carried on `editing`, not read back off `pending` — `pending` is
              // cleared on the line above, so reading it at render time would
              // always find null and silently drop the class pre-selection.
              classId: d.kind === 'class' ? d.classId : undefined,
            });
          }}
        />
      )}

      {showGenerate && (
        <GenerateModal
          academicYearId={academicYearId}
          onClose={() => setShowGenerate(false)}
          onGenerated={async (msg) => { setShowGenerate(false); flash(msg); await reload(); }}
        />
      )}

      {editing && (
        <SlotModal
          slot={editing.slot}
          defaultDay={editing.day}
          defaultStart={editing.start}
          defaultEnd={editing.end}
          defaultClassId={editing.classId}
          classes={classes}
          rooms={rooms}
          courses={courses}
          teachers={teachers}
          academicYearId={academicYearId}
          onClose={() => setEditing(null)}
          onDelete={deleteSlot}
          onSaved={async (msg) => { setEditing(null); flash(msg); await reload(); }}
        />
      )}

      {toast && (
        <div className="fixed bottom-6 right-6 z-[60] flex items-center gap-1.5 rounded-lg bg-surface-900 px-3 py-2 text-sm font-medium text-white shadow-lg dark:bg-surface-100 dark:text-surface-900">
          <Check size={15} /> {toast}
        </div>
      )}
    </div>
  );
}

/**
 * Shown when a drop would collide. There is deliberately no "force" button: the
 * scheduling plugin refuses to write a conflicting slot, so a force button would
 * be one that always fails. "Adjust…" opens the form instead, where changing the
 * room or the week parity genuinely resolves the clash.
 */
function ConflictDialog({ pending, onCancel, onAdjust }: { pending: PendingDrop; onCancel: () => void; onAdjust: () => void }) {
  const { t } = useI18n();
  const { candidate, conflicts, drag } = pending;
  const what = drag.kind === 'slot' ? (drag.slot.className ?? t('this slot')) : drag.className;
  return (
    <Overlay onClose={onCancel}>
      <div className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center gap-2">
          <AlertTriangle size={18} className="text-amber-500" />
          <h2 className="text-lg font-semibold">{t('Scheduling conflict')}</h2>
        </div>
        <p className="text-sm text-surface-600 dark:text-surface-400">
          {t('Putting')} <strong>{what}</strong> {t('on day')} {dayLabel(t, candidate.dayOfWeek)} {candidate.startTime}–{candidate.endTime} {t('clashes with')} {conflicts.length} {t('existing slot(s):')}
        </p>
        <ul className="space-y-1.5 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
          {conflicts.map((c) => {
            const reason = conflictReason(candidate, c);
            return (
              <li key={c.id} className="flex items-center gap-1">
                <Clock size={11} />
                {c.className ?? `#${c.classId}`} · {dayLabel(t, c.dayOfWeek)} {c.startTime}–{c.endTime}
                {c.roomName ? ` · ${c.roomName}` : ''}{c.teacherName ? ` · ${c.teacherName}` : ''}
                {reason ? <span className="font-semibold"> — {reasonLabel(reason)}</span> : null}
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-surface-500">
          {t('A class, teacher or room cannot be in two places at once, so this cannot be saved as-is. Adjust the room or the week (even/odd) to resolve it.')}
        </p>
        <div className="flex justify-end gap-2 pt-1">
          <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onCancel}>{t('Cancel')}</button>
          <button className="btn-primary" onClick={onAdjust}>{t('Adjust…')}</button>
        </div>
      </div>
    </Overlay>
  );
}

function SlotModal({ slot, defaultDay, defaultStart, defaultEnd, defaultClassId, classes, rooms, courses, teachers, academicYearId, onClose, onSaved, onDelete }: {
  slot: TimetableSlot | null;
  defaultDay?: number;
  defaultStart?: string;
  defaultEnd?: string;
  defaultClassId?: string;
  classes: ClassItem[];
  rooms: Room[];
  courses: Course[];
  teachers: Teacher[];
  academicYearId?: string;
  onClose: () => void;
  onSaved: (message: string) => void | Promise<void>;
  onDelete: (slot: TimetableSlot) => Promise<void>;
}) {
  const { t } = useI18n();
  // New slots default their term to the academic year selected in the header.
  const { selected: selectedYear } = useAcademicYear();
  // Defaults WIN over the slot's own values: when the form is opened from a
  // rejected drop it must show where the user was trying to put the slot, not
  // where it currently sits. Defaults are only ever passed with that intent.
  const startInit = defaultStart ?? slot?.startTime ?? '08:00';
  const endInit = defaultEnd ?? slot?.endTime ?? (defaultStart ? `${pad(hourOf(defaultStart) + 1)}:00` : '09:00');
  const [form, setForm] = useState<TimetableSlotInput>({
    classId: slot?.classId ?? defaultClassId ?? '',
    dayOfWeek: defaultDay ?? slot?.dayOfWeek ?? 0,
    startTime: startInit,
    endTime: endInit,
    roomId: slot?.roomId ?? '',
    // Subject + teacher: OPTIONAL overrides. Left blank the slot inherits the
    // class's own course and teacher (resolved over the bus), which is why they
    // were never in this form — but a séance whose subject cannot be set or seen
    // is the whole of feedback #368, and an exam or a substitute needs to differ
    // from the class default without rewriting the class.
    courseId: slot?.courseId ?? '',
    teacherId: slot?.teacherId ?? '',
    term: slot?.term ?? (selectedYear?.name ?? ''),
    weekParity: slot?.weekParity ?? 'all',
    scheduleType: slot?.scheduleType ?? 'regular',
    specificDate: slot?.specificDate ?? undefined,
  });
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Deleting a slot used to fire the moment the button was pressed, with no
  // prompt — one mis-click destroyed a scheduled session (feedback #411).
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<TimetableSlot[] | null>(null);
  const [checking, setChecking] = useState(false);
  const set = <K extends keyof TimetableSlotInput>(k: K, v: TimetableSlotInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Real-time (debounced) conflict check as the class / room / day / time change.
  useEffect(() => {
    if (debounce.current) clearTimeout(debounce.current);
    if (!form.classId || !(form.startTime < form.endTime)) { setConflicts(null); return; }
    setChecking(true);
    debounce.current = setTimeout(async () => {
      try {
        const res = await apiCheckConflicts({
          classId: form.classId,
          roomId: form.roomId || undefined,
          dayOfWeek: form.dayOfWeek,
          startTime: form.startTime,
          endTime: form.endTime,
          weekParity: form.weekParity,
          excludeSlotId: slot?.id,
        });
        setConflicts(res.conflicts);
      } catch {
        setConflicts(null);
      } finally {
        setChecking(false);
      }
    }, 350);
    return () => { if (debounce.current) clearTimeout(debounce.current); };
  }, [form.classId, form.roomId, form.dayOfWeek, form.startTime, form.endTime, form.weekParity, slot?.id]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (!form.classId) throw new Error(t('Please select a class'));
      if (!(form.startTime < form.endTime)) throw new Error(t('Start time must be before end time'));
      const payload: TimetableSlotInput = {
        classId: form.classId,
        dayOfWeek: form.dayOfWeek,
        startTime: form.startTime,
        endTime: form.endTime,
        roomId: form.roomId || null,
        courseId: form.courseId || null,
        teacherId: form.teacherId || null,
        term: (form.term ?? '').toString().trim() || null,
        weekParity: form.weekParity ?? 'all',
        scheduleType: form.scheduleType,
        specificDate: form.specificDate ?? undefined,
      };
      if (slot) await apiUpdateSlot(slot.id, payload);
      else await apiCreateSlot({ ...payload, roomId: payload.roomId ?? undefined, term: payload.term ?? undefined, courseId: payload.courseId ?? undefined, teacherId: payload.teacherId ?? undefined, academicYearId });
      await onSaved(t('Saved'));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function onDeleteConfirmed() {
    if (!slot) return;
    setDeleting(true);
    try {
      // Routed through the page so the delete lands on the undo stack.
      await onDelete(slot);
      await onSaved(t('Deleted'));
    } catch (err) {
      setError((err as Error).message);
      setDeleting(false);
      setConfirmingDelete(false);
    }
  }

  const hasConflict = (conflicts?.length ?? 0) > 0;

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{slot ? t('Edit slot') : t('Add slot')}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Class')}</label>
            <select className="field" value={form.classId} onChange={(e) => set('classId', e.target.value)} required>
              <option value="">{t('Select a class…')}</option>
              {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}{c.teacher_name ? ` · ${c.teacher_name}` : ''}</option>))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <EntityPicker
              label={`${t('Course')} (${t('optional')})`}
              options={courses.map((c) => ({ id: String(c.id), label: c.name, hint: c.code ?? null }))}
              value={form.courseId ?? ''}
              onChange={(id) => set('courseId', id)}
              placeholder={t('Search courses…')}
              emptyText={t('No course matches that search.')}
            />
          </div>
          <div className="sm:col-span-2">
            <EntityPicker
              label={`${t('Teacher')} (${t('optional')})`}
              options={teachers.map((x) => ({ id: String(x.id), label: x.name, hint: x.email ?? null }))}
              value={form.teacherId ?? ''}
              onChange={(id) => set('teacherId', id)}
              placeholder={t('Search teachers…')}
              emptyText={t('No teacher matches that search.')}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Day')}</label>
            <select className="field" value={form.dayOfWeek} onChange={(e) => set('dayOfWeek', Number(e.target.value))}>
              {DAY_LABELS.map((_d, i) => (<option key={i} value={i}>{dayLabel(t, i)}</option>))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Room')} <span className="text-surface-400">({t('optional')})</span></label>
            <select className="field" value={form.roomId ?? ''} onChange={(e) => set('roomId', e.target.value)}>
              <option value="">{t('No room')}</option>
              {rooms.map((r) => (<option key={r.id} value={r.id}>{r.name} ({r.code})</option>))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Start')}</label>
            <input className="field" type="time" value={form.startTime} onChange={(e) => set('startTime', e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('End')}</label>
            <input className="field" type="time" value={form.endTime} onChange={(e) => set('endTime', e.target.value)} required />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Term')} <span className="text-surface-400">({t('optional')})</span></label>
            <input className="field" value={form.term ?? ''} onChange={(e) => set('term', e.target.value)} placeholder={t('e.g. Fall 2026')} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Week')}</label>
            <select className="field" value={form.weekParity ?? 'all'} onChange={(e) => set('weekParity', e.target.value as 'all' | 'even' | 'odd')}>
              <option value="all">{t('Every week')}</option>
              <option value="even">{t('Even weeks (paire)')}</option>
              <option value="odd">{t('Odd weeks (impaire)')}</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Type')}</label>
            <select className="field" value={form.scheduleType ?? 'regular'} onChange={(e) => set('scheduleType', e.target.value as 'regular' | 'exam' | 'catch-up')}>
              <option value="regular">{t('Regular class')}</option>
              <option value="exam">{t('Exam')}</option>
              <option value="catch-up">{t('Catch-up session')}</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Date')} <span className="text-surface-400">({t('one-off, optional')})</span></label>
            <input type="date" className="field" value={form.specificDate ?? ''} onChange={(e) => set('specificDate', e.target.value || undefined)} />
          </div>
        </div>

        {/* Real-time conflict feedback */}
        {checking ? (
          <p className="flex items-center gap-1.5 text-xs text-surface-400"><Loader2 size={13} className="animate-spin" /> {t('Checking for conflicts…')}</p>
        ) : hasConflict ? (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm dark:border-red-900/50 dark:bg-red-950/40">
            <p className="flex items-center gap-1.5 font-semibold text-red-700 dark:text-red-300"><AlertTriangle size={15} /> {t('Conflicts with')} {conflicts!.length} {t('existing slot(s)')}</p>
            <ul className="mt-1.5 space-y-1 text-xs text-red-700/90 dark:text-red-300/90">
              {conflicts!.map((c) => (
                <li key={c.id} className="flex items-center gap-1"><Clock size={11} /> {c.className ?? `#${c.classId}`} · {dayLabel(t, c.dayOfWeek)} {c.startTime}–{c.endTime}{c.roomName ? ` · ${c.roomName}` : ''}{c.teacherName ? ` · ${c.teacherName}` : ''}</li>
              ))}
            </ul>
          </div>
        ) : conflicts !== null && form.classId ? (
          <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">{t('No conflicts — good to go.')}</p>
        ) : null}

        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex items-center justify-between pt-2">
          {slot ? (
            <button type="button" className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-40 dark:hover:bg-red-500/10" onClick={() => setConfirmingDelete(true)} disabled={deleting || saving}>
              {deleting ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />} {t('Delete')}
            </button>
          ) : <span />}
          <div className="flex gap-2">
            <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>{t('Cancel')}</button>
            <button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{saving ? t('Saving…') : slot ? t('Save') : t('Add slot')}</button>
          </div>
        </div>
      </form>
      {/* Stacked ON TOP of the slot form rather than replacing it: cancelling
          must put the user back in the form they were editing, with their
          unsaved changes intact. Both portal to <body> at z-50, so the later
          one paints above. */}
      {confirmingDelete && slot && (
        <ConfirmModal
          title={t('Delete this slot?')}
          description={`${slot.className ?? `${t('Class')} #${slot.classId}`} · ${dayLabel(t, slot.dayOfWeek)} ${slot.startTime}–${slot.endTime}${slot.roomName ? ` · ${slot.roomName}` : ''}. ${t('You can undo this from the timetable toolbar.')}`}
          confirmLabel={t('Delete')}
          busy={deleting}
          onConfirm={() => void onDeleteConfirmed()}
          onClose={() => setConfirmingDelete(false)}
        />
      )}
    </Overlay>
  );
}


/**
 * Automatic generation. Reads each class's course + teacher and the course's
 * weekly hours, then places 2h sessions across Mon–Fri where the teacher is
 * free; TP courses prefer tp_lab rooms. Skipped classes are listed, never
 * forced — the server refuses to write a conflicting slot.
 */
function GenerateModal({ academicYearId, onClose, onGenerated }: {
  academicYearId?: string;
  onClose: () => void;
  onGenerated: (message: string) => void | Promise<void>;
}) {
  const { t } = useI18n();
  const [opts, setOpts] = useState<TimetableGenerationOptions>({
    assignRooms: true,
    replaceExisting: false,
    sessionMinutes: 120,
    days: [0, 1, 2, 3, 4],
    startHour: 8,
    endHour: 18,
  });
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Awaited<ReturnType<typeof apiGenerateTimetable>> | null>(null);

  async function run() {
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      setResult(await apiGenerateTimetable({ ...opts, academicYearId }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  }

  const toggleDay = (d: number) =>
    setOpts((o) => ({ ...o, days: o.days?.includes(d) ? o.days.filter((x) => x !== d) : [...(o.days ?? []), d].sort() }));

  return (
    <Overlay onClose={onClose}>
      <div className="w-full max-w-xl space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-semibold"><Wand2 size={18} /> {t('Generate timetable')}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <p className="text-sm text-surface-600 dark:text-surface-400">
          {t('For every class that has a course and a teacher, place')} {opts.sessionMinutes! / 60}
          {t('h sessions across the selected days where the teacher is free, and match a free room to each session (TP courses prefer labs). Classes that cannot be placed are reported — nothing is double-booked.')}
        </p>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Session length')}</label>
            <select className="field" value={opts.sessionMinutes} onChange={(e) => setOpts((o) => ({ ...o, sessionMinutes: Number(e.target.value) }))}>
              <option value={60}>{t('1 hour')}</option>
              <option value={90}>1h30</option>
              <option value={120}>{t('2 hours')}</option>
              <option value={180}>{t('3 hours')}</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Term')} <span className="text-surface-400">({t('optional')})</span></label>
            <input className="field" placeholder={t('e.g. Fall 2026')} value={opts.term ?? ''} onChange={(e) => setOpts((o) => ({ ...o, term: e.target.value || undefined }))} />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Days')}</label>
            <div className="flex flex-wrap gap-2">
              {DAY_LABELS.map((_d, i) => (
                <button key={i} type="button" onClick={() => toggleDay(i)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-semibold ${opts.days?.includes(i) ? 'border-brand-500 bg-brand-600 text-white' : 'border-surface-200 text-surface-500 hover:bg-surface-100 dark:border-surface-700 dark:hover:bg-surface-800'}`}>
                  {dayLabel(t, i)}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Day starts')}</label>
            <select className="field" value={opts.startHour} onChange={(e) => setOpts((o) => ({ ...o, startHour: Number(e.target.value) }))}>
              {[6, 7, 8, 9, 10].map((h) => (<option key={h} value={h}>{pad(h)}:00</option>))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Day ends')}</label>
            <select className="field" value={opts.endHour} onChange={(e) => setOpts((o) => ({ ...o, endHour: Number(e.target.value) }))}>
              {[16, 17, 18, 19, 20].map((h) => (<option key={h} value={h}>{pad(h)}:00</option>))}
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm font-medium text-surface-700 dark:text-surface-300">
            <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={opts.assignRooms} onChange={(e) => setOpts((o) => ({ ...o, assignRooms: e.target.checked }))} />
            {t('Assign rooms')}
          </label>
          <label className="flex items-center gap-2 text-sm font-medium text-surface-700 dark:text-surface-300">
            <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={opts.replaceExisting} onChange={(e) => setOpts((o) => ({ ...o, replaceExisting: e.target.checked }))} />
            {t('Replace existing slots')}
          </label>
        </div>

        {opts.replaceExisting && (
          <p className="flex items-center gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
            <AlertTriangle size={14} /> {t('Existing slots for every class will be deleted and rebuilt. This cannot be undone.')}
          </p>
        )}

        {error && <p className="text-sm text-red-600">{error}</p>}

        {result && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm dark:border-emerald-900/50 dark:bg-emerald-950/40">
            <p className="font-semibold text-emerald-700 dark:text-emerald-300">{t('Generated')} {result.created} {t('session(s) for')} {result.classes} {t('class(es).')}</p>
            {result.skipped.length > 0 && (
              <ul className="mt-1.5 space-y-1 text-xs text-emerald-800/90 dark:text-emerald-300/90">
                {result.skipped.map((s) => (<li key={s.classId} className="flex items-center gap-1"><AlertTriangle size={11} /> {s.className ?? `#${s.classId}`} — {s.reason}</li>))}
              </ul>
            )}
            {result.conflicts.length > 0 && (
              <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-300">{t('Blocker:')} {result.conflicts.length} {t('existing slot(s) that teacher/room clashes prevented using.')}</p>
            )}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>{t('Close')}</button>
          <button type="button" className="btn-primary" onClick={run} disabled={running || (opts.days?.length ?? 0) === 0}>
            {running ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Wand2 size={16} className="mr-1.5" />}{running ? t('Generating…') : result ? t('Generate again') : t('Generate')}
          </button>
          {result && (
            <button type="button" className="btn-secondary" onClick={() => onGenerated(`${t('Generated')} ${result.created} ${t('session(s)')}`)}>{t('Apply')}</button>
          )}
        </div>
      </div>
    </Overlay>
  );
}
