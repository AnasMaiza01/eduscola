import { useEffect, useState, FormEvent } from 'react';
import { useAcademicYear } from '../academic-year';
import { createPortal } from 'react-dom';
import { modalHost } from '../components/ui/Modal';
import { CalendarClock, CheckCircle2, Clock, Loader2, Play, Plus, Square, Trash2, X, XCircle } from 'lucide-react';
import {
  apiCreateTeacherSession,
  apiDeleteTeacherSession,
  apiListTeacherAttendance,
  apiListTeacherSessions,
  apiListTeachers,
  apiMarkTeacherAttendance,
  apiSessionAction,
  apiTeacherAttendanceStats,
  apiTeacherHoursSummary,
  Teacher,
  TeacherAttendanceRecord,
  TeacherAttendanceStatus,
  TeacherSession,
  TeacherSessionStatus,
  TeacherSessionType,
} from '../api';
import { PageTabs } from '../components/ui/Tabs';
import { useAuth } from '../auth';

/**
 * Teacher sessions administration (/dashboard/teacher-sessions) — two tabs:
 *  - Sessions: planned teaching sessions with a start/end clock; clocked hours
 *    feed hourly pay (Teacher Pay → “from sessions” calculation).
 *  - Attendance: per-day teacher presence (present/absent/late/justified).
 */

const SESSION_STATUS_CLS: Record<TeacherSessionStatus, string> = {
  planned: 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300',
  'in-progress': 'bg-brand-100 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300',
  completed: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  cancelled: 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300',
};
const ATT_STATUS_CLS: Record<TeacherAttendanceStatus, string> = {
  present: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  absent: 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300',
  late: 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  justified: 'bg-brand-100 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300',
};

const STATUS_LABEL: Record<TeacherSessionStatus, string> = {
  planned: 'Planned', 'in-progress': 'In progress', completed: 'Completed', cancelled: 'Cancelled',
};
const TYPE_LABEL: Record<TeacherSessionType, string> = { course: 'Course', td: 'TD', tp: 'TP', exam: 'Exam', other: 'Other' };
const ATT_LABEL: Record<TeacherAttendanceStatus, string> = { present: 'Present', absent: 'Absent', late: 'Late', justified: 'Justified' };

/**
 * `self` = the caller is a Teacher (feedback #461). The page was the staff
 * tool for every teacher — a picker of all teachers and a form to mark any
 * teacher present — shown as-is to a teacher. A teacher now gets THEIR sessions
 * (clock in/out, hours for pay) and THEIR attendance, read-only; the gateway
 * pins both to the caller's own teacher record whatever the UI sends.
 */
export function TeacherSessionsPage() {
  const { user } = useAuth();
  const self = user?.role === 'Teacher';
  const [tab, setTab] = useState<'sessions' | 'attendance'>('sessions');
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{self ? 'My teaching sessions' : 'Teacher Sessions'}</h1>
        <p className="text-sm text-surface-500">
          {self
            ? 'Start and end each session you teach — the hours recorded here are the ones used for your pay.'
            : 'Teaching-session clock (actual hours for pay) and teacher attendance.'}
        </p>
      </div>
      <PageTabs
        label="Teacher session sections"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'sessions' as const, label: self ? 'My sessions' : 'Sessions', icon: <CalendarClock size={16} /> },
          { key: 'attendance' as const, label: self ? 'My attendance' : 'Teacher attendance', icon: <CheckCircle2 size={16} /> },
        ]}
      >
        {tab === 'sessions' ? <SessionsTab self={self} /> : <AttendanceTab self={self} />}
      </PageTabs>
    </div>
  );
}

function SessionsTab({ self }: { self: boolean }) {
  const [sessions, setSessions] = useState<TeacherSession[]>([]);
  const [hours, setHours] = useState<{ totalHours: number; sessionCount: number } | null>(null);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [teacherFilter, setTeacherFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setSessions(await apiListTeacherSessions(teacherFilter ? { teacherId: teacherFilter } : undefined));
      // The gateway pins the summary to the caller's own record for a teacher.
      if (self) setHours(await apiTeacherHoursSummary('').catch(() => null));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  const { academicYearId } = useAcademicYear();
  useEffect(() => {
    if (!self) apiListTeachers({ academicYearId }).then(setTeachers).catch(() => undefined);
  }, [academicYearId, self]);
  useEffect(() => {
    reload();
  }, [teacherFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  async function act(s: TeacherSession, action: 'start' | 'end' | 'cancel') {
    try {
      await apiSessionAction(s.id, action);
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function remove(s: TeacherSession) {
    if (!window.confirm('Delete this session?')) return;
    try {
      await apiDeleteTeacherSession(s.id);
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {self && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
            <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-surface-400"><Clock size={13} /> Hours recorded</p>
            <p className="text-2xl font-bold tabular-nums">{hours ? `${hours.totalHours}h` : '—'}</p>
          </div>
          <div className="rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
            <p className="text-xs font-medium uppercase tracking-wide text-surface-400">Completed sessions</p>
            <p className="text-2xl font-bold tabular-nums">{hours ? hours.sessionCount : '—'}</p>
          </div>
          <div className="rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
            <p className="text-xs font-medium uppercase tracking-wide text-surface-400">In progress</p>
            <p className="text-2xl font-bold tabular-nums">{sessions.filter((x) => x.status === 'in-progress').length}</p>
          </div>
        </div>
      )}
      <div className={`flex items-center ${self ? 'justify-end' : 'justify-between'}`}>
        {!self && <select
          value={teacherFilter}
          onChange={(e) => setTeacherFilter(e.target.value)}
          className="rounded-lg border border-surface-200 px-3 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800"
        >
          <option value="">All teachers</option>
          {teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>}
        <button onClick={() => setCreating(true)} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
          <Plus size={16} /> Plan session
        </button>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        {loading ? (
          <div className="grid h-32 place-items-center text-surface-400"><Loader2 size={20} className="animate-spin" /></div>
        ) : sessions.length === 0 ? (
          <div className="grid h-32 place-items-center text-sm text-surface-400">
            <span className="flex items-center gap-2"><CalendarClock size={16} /> {self ? 'You have no session yet — plan one to start the clock.' : 'No sessions'}</span>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                {!self && <th className="px-4 py-3">Teacher</th>}
                <th className="px-4 py-3">Class</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Planned</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Hours</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {sessions.map((s) => (
                <tr key={s.id}>
                  {!self && <td className="px-4 py-3 font-medium">{s.teacherName ?? s.teacherId}</td>}
                  <td className="px-4 py-3">{s.className ?? '—'}</td>
                  <td className="px-4 py-3">{s.date}</td>
                  <td className="px-4 py-3 text-xs">{s.plannedStart && s.plannedEnd ? `${s.plannedStart}–${s.plannedEnd}` : '—'}</td>
                  <td className="px-4 py-3 text-xs">{TYPE_LABEL[s.sessionType] ?? s.sessionType}</td>
                  <td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${SESSION_STATUS_CLS[s.status]}`}>{STATUS_LABEL[s.status] ?? s.status}</span></td>
                  <td className="px-4 py-3 text-xs font-semibold">{s.actualHours !== null ? `${s.actualHours}h` : '—'}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      {s.status === 'planned' && (
                        <button onClick={() => act(s, 'start')} title="Start" className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-500/10"><Play size={14} />{self && ' Start'}</button>
                      )}
                      {s.status === 'in-progress' && (
                        <button onClick={() => act(s, 'end')} title="End" className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-500/10"><Square size={14} />{self && ' End'}</button>
                      )}
                      {(s.status === 'planned' || s.status === 'in-progress') && (
                        <button onClick={() => act(s, 'cancel')} title="Cancel" className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800"><XCircle size={14} /></button>
                      )}
                      {/* Deleting a clocked session erases paid hours — staff only. */}
                      {!self && <button onClick={() => remove(s)} title="Delete" className="rounded-lg p-1.5 text-surface-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10"><Trash2 size={14} /></button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {creating && <SessionModal self={self} teachers={teachers} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); reload(); }} />}
    </div>
  );
}

function SessionModal({ self, teachers, onClose, onSaved }: { self: boolean; teachers: Teacher[]; onClose: () => void; onSaved: () => void }) {
  const [teacherId, setTeacherId] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [plannedStart, setPlannedStart] = useState('');
  const [plannedEnd, setPlannedEnd] = useState('');
  const [sessionType, setSessionType] = useState<TeacherSessionType>('course');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiCreateTeacherSession({
        teacherId,
        date,
        plannedStart: plannedStart || undefined,
        plannedEnd: plannedEnd || undefined,
        sessionType,
        notes: notes || undefined,
      });
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  const input = 'mt-1 w-full rounded-lg border border-surface-200 px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-800';
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <form onSubmit={onSubmit} onClick={(e) => e.stopPropagation()} className="flex w-full max-w-md flex-col gap-3 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">Plan a session</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label="Close"><X size={18} /></button>
        </div>
        {/* A teacher plans their OWN session (the gateway pins it to them). */}
        {!self && (
          <label className="text-sm font-medium">
            Teacher
            <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} required className={input}>
              <option value="">Select…</option>
              {teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="text-sm font-medium">
            Date
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required className={input} />
          </label>
          <label className="text-sm font-medium">
            Start
            <input type="time" value={plannedStart} onChange={(e) => setPlannedStart(e.target.value)} className={input} />
          </label>
          <label className="text-sm font-medium">
            End
            <input type="time" value={plannedEnd} onChange={(e) => setPlannedEnd(e.target.value)} className={input} />
          </label>
        </div>
        <label className="text-sm font-medium">
          Type
          <select value={sessionType} onChange={(e) => setSessionType(e.target.value as TeacherSessionType)} className={input}>
            {(['course', 'td', 'tp', 'exam', 'other'] as const).map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">
          Notes
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className={input} />
        </label>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">Cancel</button>
          <button type="submit" disabled={saving} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
            {saving && <Loader2 size={14} className="animate-spin" />} Save
          </button>
        </div>
      </form>
    </div>,
    modalHost(),
  );
}

function AttendanceTab({ self }: { self: boolean }) {
  const [records, setRecords] = useState<TeacherAttendanceRecord[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [stats, setStats] = useState<{ present: number; absent: number; late: number; justified: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Mark form
  const [teacherId, setTeacherId] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [status, setStatus] = useState<TeacherAttendanceStatus>('present');
  const [justification, setJustification] = useState('');
  const [saving, setSaving] = useState(false);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const [list, s] = await Promise.all([apiListTeacherAttendance(), apiTeacherAttendanceStats()]);
      setRecords(list);
      setStats(s);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  const { academicYearId } = useAcademicYear();
  useEffect(() => {
    if (!self) apiListTeachers({ academicYearId }).then(setTeachers).catch(() => undefined);
    reload();
  }, [academicYearId, self]); // eslint-disable-line react-hooks/exhaustive-deps

  async function mark(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await apiMarkTeacherAttendance({ teacherId, date, status, justification: justification || undefined });
      setJustification('');
      reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const input = 'rounded-lg border border-surface-200 px-3 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800';
  return (
    <div className="flex flex-col gap-3">
      {stats && (
        <div className={`grid grid-cols-2 gap-3 ${self ? 'sm:grid-cols-3' : 'sm:grid-cols-4'}`}>
          {[
            { label: 'Present', value: stats.present },
            { label: 'Absent', value: stats.absent },
            // No "Late" tile in a teacher's own view (feedback #462); staff,
            // who record lateness, keep it.
            ...(self ? [] : [{ label: 'Late', value: stats.late }]),
            { label: 'Justified', value: stats.justified },
          ].map((c) => (
            <div key={c.label} className="rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
              <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{c.label}</p>
              <p className="text-2xl font-bold">{c.value}</p>
            </div>
          ))}
        </div>
      )}

      {self && (
        <p className="rounded-lg bg-surface-50 px-3 py-2 text-sm text-surface-500 dark:bg-surface-800/50">
          Your attendance is recorded by the administration. Contact them if something here looks wrong.
        </p>
      )}
      {!self && <form onSubmit={mark} className="flex flex-wrap items-end gap-2 rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
        <label className="text-sm font-medium">
          Teacher
          <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} required className={`mt-1 block ${input}`}>
            <option value="">Select…</option>
            {teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">
          Date
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required className={`mt-1 block ${input}`} />
        </label>
        <label className="text-sm font-medium">
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value as TeacherAttendanceStatus)} className={`mt-1 block ${input}`}>
            {(['present', 'absent', 'late', 'justified'] as const).map((s) => <option key={s} value={s}>{ATT_LABEL[s]}</option>)}
          </select>
        </label>
        <label className="flex-1 text-sm font-medium">
          Justification
          <input value={justification} onChange={(e) => setJustification(e.target.value)} placeholder="optional" className={`mt-1 block w-full ${input}`} />
        </label>
        <button type="submit" disabled={saving || !teacherId} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
          {saving ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} Mark
        </button>
      </form>}

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        {loading ? (
          <div className="grid h-32 place-items-center text-surface-400"><Loader2 size={20} className="animate-spin" /></div>
        ) : records.length === 0 ? (
          <div className="grid h-32 place-items-center text-sm text-surface-400">{self ? 'No attendance has been recorded for you yet.' : 'No attendance records'}</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                {!self && <th className="px-4 py-3">Teacher</th>}
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Justification</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {records.map((r) => (
                <tr key={r.id}>
                  {!self && <td className="px-4 py-3 font-medium">{r.teacherName ?? r.teacherId}</td>}
                  <td className="px-4 py-3">{r.date}</td>
                  <td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${ATT_STATUS_CLS[r.status]}`}>{ATT_LABEL[r.status] ?? r.status}</span></td>
                  <td className="px-4 py-3 text-surface-500">{r.justification ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
