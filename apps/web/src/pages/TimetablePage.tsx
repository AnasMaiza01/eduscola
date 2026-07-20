import { useEffect, useMemo, useRef, useState, FormEvent } from 'react';
import { CalendarClock, Plus, Loader2, X, Trash2, AlertTriangle, Clock } from 'lucide-react';
import {
  apiListTimetable, apiTimetableBy, apiCreateSlot, apiUpdateSlot, apiDeleteSlot, apiCheckConflicts,
  apiListClasses, apiListRooms, apiListTeachers,
  TimetableSlot, TimetableSlotInput, ClassItem, Room, Teacher,
} from '../api';
import { useAcademicYear } from '../academic-year';
import { useStaffWrite } from '../hooks/useStaffWrite';
import { useModuleLabel } from '../hooks/useModuleLabel';
import { useAuth } from '../auth';

const DAY_LABELS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const HOURS = Array.from({ length: 12 }, (_, i) => 8 + i); // 08:00 – 19:00
const pad = (n: number) => String(n).padStart(2, '0');
const hourOf = (t: string) => Number(t.slice(0, 2));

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

type ViewMode = 'all' | 'class' | 'teacher' | 'room';

/**
 * Timetable Builder — a weekly grid (days × hours). Click an empty cell to add a
 * slot; click a slot to edit/delete. Filter the grid by class, teacher or room.
 * The add/edit modal checks for conflicts (same class, teacher or room) in real
 * time and warns before saving; the server also rejects real conflicts (409).
 */
export function TimetablePage() {
  // Role-aware heading: "Courses" for staff, "My Courses" for a teacher or
  // student, "My Children's Courses" for a parent — one route, one page.
  const moduleTitle = useModuleLabel('timetable');
  const [slots, setSlots] = useState<TimetableSlot[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [weekend, setWeekend] = useState(false);

  const [view, setView] = useState<ViewMode>('all');
  const [viewId, setViewId] = useState('');

  const [editing, setEditing] = useState<{ slot: TimetableSlot | null; day?: number; start?: string } | null>(null);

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
    apiListClasses().then(setClasses).catch(() => setClasses([]));
    apiListRooms().then(setRooms).catch(() => setRooms([]));
    apiListTeachers().then(setTeachers).catch(() => setTeachers([]));
  }, []);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const grid = view !== 'all' && viewId ? await apiTimetableBy(view, viewId) : await apiListTimetable();
      setSlots(grid.slots);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    reload();
  }, [view, viewId]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const viewOptions = view === 'class' ? classes.map((c) => ({ id: c.id, label: c.name })) : view === 'teacher' ? teachers.map((t) => ({ id: t.id, label: t.name })) : view === 'room' ? rooms.map((r) => ({ id: r.id, label: `${r.name} (${r.code})` })) : [];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{moduleTitle}</h1>
          <p className="mt-1 text-surface-500">{learner
            ? "Your weekly schedule."
            : 'Assign classes to weekly time slots and rooms. Conflicts are prevented automatically.'}</p>
        </div>
        {mayWrite && (
          <button className="btn-primary" onClick={() => setEditing({ slot: null })}>
            <Plus size={16} className="mr-1.5" /> Add Slot
          </button>
        )}
      </div>

      <div className="card flex flex-wrap items-end gap-4">
        {/* Staff pick WHOSE timetable to look at. A learner has exactly one —
            their own — so the selector would be a control with a single
            outcome, and its "by teacher"/"by room" options are not theirs to
            browse. The weekend toggle below stays: that is a display choice
            anyone benefits from. */}
        {!learner && (
        <div className="min-w-[150px]">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">View</label>
          <select className="field" value={view} onChange={(e) => { setView(e.target.value as ViewMode); setViewId(''); }}>
            <option value="all">Whole school</option>
            <option value="class">By class</option>
            <option value="teacher">By teacher</option>
            <option value="room">By room</option>
          </select>
        </div>
        )}
        {!learner && view !== 'all' && (
          <div className="min-w-[200px] flex-1">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{view[0].toUpperCase() + view.slice(1)}</label>
            <select className="field" value={viewId} onChange={(e) => setViewId(e.target.value)}>
              <option value="">Select…</option>
              {viewOptions.map((o) => (<option key={o.id} value={o.id}>{o.label}</option>))}
            </select>
          </div>
        )}
        <label className="flex items-center gap-2 pb-2.5 text-sm font-medium text-surface-700 dark:text-surface-300">
          <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={weekend} onChange={(e) => setWeekend(e.target.checked)} />
          Show weekend
        </label>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      <div className="card overflow-x-auto p-0">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>
        ) : view !== 'all' && !viewId ? (
          <div className="flex flex-col items-center gap-2 py-16 text-center"><CalendarClock size={26} className="text-surface-400" /><p className="text-sm text-surface-500">Pick a {view} to view its timetable.</p></div>
        ) : learner && slots.length === 0 ? (
          // A blank 5x12 grid explains nothing. Staff keep the empty grid: for
          // them it is a canvas to click into, which is why this is learner-only.
          <div className="flex flex-col items-center gap-2 py-16 text-center">
            <CalendarClock size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">No scheduled sessions yet.</p>
            <p className="text-xs text-surface-400">Your timetable appears here once your classes have slots.</p>
          </div>
        ) : (
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                <th className="w-16 border-b border-surface-200 bg-surface-50 p-2 text-xs font-medium text-surface-400 dark:border-surface-800 dark:bg-surface-900"></th>
                {days.map((d) => (
                  <th key={d} className="border-b border-l border-surface-200 bg-surface-50 p-2 text-center text-xs font-semibold text-surface-600 dark:border-surface-800 dark:bg-surface-900 dark:text-surface-300">{DAY_LABELS[d]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {HOURS.map((h) => (
                <tr key={h}>
                  <td className="border-b border-surface-100 p-1 text-right align-top text-[11px] text-surface-400 dark:border-surface-800/60">{pad(h)}:00</td>
                  {days.map((d) => {
                    const cellSlots = byCell.get(`${d}-${h}`) ?? [];
                    return (
                      // Read-only callers get a plain grid: no click-to-add on the
                      // cell, and slots render as static blocks rather than buttons.
                      <td key={d} className={'min-w-[120px] border-b border-l border-surface-100 p-1 align-top dark:border-surface-800/60' + (mayWrite ? ' cursor-pointer hover:bg-surface-50 dark:hover:bg-surface-800/30' : '')}
                        onClick={mayWrite ? () => setEditing({ slot: null, day: d, start: `${pad(h)}:00` }) : undefined}>
                        <div className="space-y-1">
                          {cellSlots.map((s) => (
                            <button key={s.id} disabled={!mayWrite}
                              className={`block w-full rounded-md border px-1.5 py-1 text-left text-[11px] leading-tight ${colorFor(s.classId)}` + (mayWrite ? '' : ' cursor-default')}
                              onClick={(e) => { e.stopPropagation(); if (mayWrite) setEditing({ slot: s }); }}>
                              <span className="block font-semibold">{s.className ?? `#${s.classId}`}</span>
                              <span className="block opacity-80">{s.startTime}–{s.endTime}</span>
                              {s.teacherName && <span className="block opacity-70">{s.teacherName}</span>}
                              {s.roomName && <span className="block opacity-70">📍 {s.roomName}</span>}
                            </button>
                          ))}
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

      {editing && (
        <SlotModal
          slot={editing.slot}
          defaultDay={editing.day}
          defaultStart={editing.start}
          classes={classes}
          rooms={rooms}
          onClose={() => setEditing(null)}
          onSaved={async () => { setEditing(null); await reload(); }}
        />
      )}
    </div>
  );
}

function SlotModal({ slot, defaultDay, defaultStart, classes, rooms, onClose, onSaved }: {
  slot: TimetableSlot | null;
  defaultDay?: number;
  defaultStart?: string;
  classes: ClassItem[];
  rooms: Room[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  // New slots default their term to the academic year selected in the header.
  const { selected: selectedYear } = useAcademicYear();
  const startInit = slot?.startTime ?? defaultStart ?? '08:00';
  const endInit = slot?.endTime ?? (defaultStart ? `${pad(hourOf(defaultStart) + 1)}:00` : '09:00');
  const [form, setForm] = useState<TimetableSlotInput>({
    classId: slot?.classId ?? '',
    dayOfWeek: slot?.dayOfWeek ?? defaultDay ?? 0,
    startTime: startInit,
    endTime: endInit,
    roomId: slot?.roomId ?? '',
    term: slot?.term ?? (selectedYear?.name ?? ''),
    weekParity: slot?.weekParity ?? 'all',
  });
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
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
  }, [form.classId, form.roomId, form.dayOfWeek, form.startTime, form.endTime, slot?.id]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (!form.classId) throw new Error('Please select a class');
      if (!(form.startTime < form.endTime)) throw new Error('Start time must be before end time');
      const payload: TimetableSlotInput = {
        classId: form.classId,
        dayOfWeek: form.dayOfWeek,
        startTime: form.startTime,
        endTime: form.endTime,
        roomId: form.roomId || null,
        term: (form.term ?? '').toString().trim() || null,
      };
      if (slot) await apiUpdateSlot(slot.id, payload);
      else await apiCreateSlot({ ...payload, roomId: payload.roomId ?? undefined, term: payload.term ?? undefined });
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function onDelete() {
    if (!slot) return;
    setDeleting(true);
    try {
      await apiDeleteSlot(slot.id);
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
      setDeleting(false);
    }
  }

  const hasConflict = (conflicts?.length ?? 0) > 0;

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{slot ? 'Edit slot' : 'Add slot'}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600"><X size={18} /></button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Class</label>
            <select className="field" value={form.classId} onChange={(e) => set('classId', e.target.value)} required>
              <option value="">Select a class…</option>
              {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}{c.teacher_name ? ` · ${c.teacher_name}` : ''}</option>))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Day</label>
            <select className="field" value={form.dayOfWeek} onChange={(e) => set('dayOfWeek', Number(e.target.value))}>
              {DAY_LABELS.map((d, i) => (<option key={i} value={i}>{d}</option>))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Room <span className="text-surface-400">(optional)</span></label>
            <select className="field" value={form.roomId ?? ''} onChange={(e) => set('roomId', e.target.value)}>
              <option value="">No room</option>
              {rooms.map((r) => (<option key={r.id} value={r.id}>{r.name} ({r.code})</option>))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Start</label>
            <input className="field" type="time" value={form.startTime} onChange={(e) => set('startTime', e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">End</label>
            <input className="field" type="time" value={form.endTime} onChange={(e) => set('endTime', e.target.value)} required />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Term <span className="text-surface-400">(optional)</span></label>
            <input className="field" value={form.term ?? ''} onChange={(e) => set('term', e.target.value)} placeholder="e.g. Fall 2026" />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Week</label>
            <select className="field" value={form.weekParity ?? 'all'} onChange={(e) => set('weekParity', e.target.value as 'all' | 'even' | 'odd')}>
              <option value="all">Every week</option>
              <option value="even">Even weeks (paire)</option>
              <option value="odd">Odd weeks (impaire)</option>
            </select>
          </div>
        </div>

        {/* Real-time conflict feedback */}
        {checking ? (
          <p className="flex items-center gap-1.5 text-xs text-surface-400"><Loader2 size={13} className="animate-spin" /> Checking for conflicts…</p>
        ) : hasConflict ? (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm dark:border-red-900/50 dark:bg-red-950/40">
            <p className="flex items-center gap-1.5 font-semibold text-red-700 dark:text-red-300"><AlertTriangle size={15} /> Conflicts with {conflicts!.length} existing slot(s)</p>
            <ul className="mt-1.5 space-y-1 text-xs text-red-700/90 dark:text-red-300/90">
              {conflicts!.map((c) => (
                <li key={c.id} className="flex items-center gap-1"><Clock size={11} /> {c.className ?? `#${c.classId}`} · {DAY_LABELS[c.dayOfWeek]} {c.startTime}–{c.endTime}{c.roomName ? ` · ${c.roomName}` : ''}{c.teacherName ? ` · ${c.teacherName}` : ''}</li>
              ))}
            </ul>
          </div>
        ) : conflicts !== null && form.classId ? (
          <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">No conflicts — good to go.</p>
        ) : null}

        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex items-center justify-between pt-2">
          {slot ? (
            <button type="button" className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-40 dark:hover:bg-red-500/10" onClick={onDelete} disabled={deleting || saving}>
              {deleting ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />} Delete
            </button>
          ) : <span />}
          <div className="flex gap-2">
            <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{saving ? 'Saving…' : slot ? 'Save' : 'Add slot'}</button>
          </div>
        </div>
      </form>
    </Overlay>
  );
}

function Overlay({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/40 p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      {children}
    </div>
  );
}
