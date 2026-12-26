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
  apiListCourses,
  apiListTeachers,
  apiMarkTeacherAttendance,
  apiSessionAction,
  apiTeacherAttendanceStats,
  apiTeacherHoursSummary,
  Course,
  Teacher,
  TeacherAttendanceRecord,
  TeacherAttendanceStatus,
  TeacherSession,
  TeacherSessionStatus,
  TeacherSessionType,
} from '../api';
import { EntityPicker } from '../components/EntityPicker';
import { useAuth } from '../auth';
import { useI18n, msg, type TranslationKey } from '../i18n';

/**
 * Teacher sessions administration (/dashboard/teacher-sessions) — two sections on
 * one page (feedback #766 merged the former tabs):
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

const STATUS_LABEL: Record<TeacherSessionStatus, TranslationKey> = {
  planned: msg('sessionStatus::Planned'), 'in-progress': msg('In progress'), completed: msg('sessionStatus::Completed'), cancelled: msg('Cancelled'),
};
const TYPE_LABEL: Record<TeacherSessionType, TranslationKey> = {
  course: msg('sessionType::Course'), td: msg('TD'), tp: msg('TP'), exam: msg('Exam'), other: msg('Other'),
};
const ATT_LABEL: Record<TeacherAttendanceStatus, TranslationKey> = { present: msg('Present'), absent: msg('Absent'), late: msg('Late'), justified: msg('Justified') };

/**
 * `self` = the caller is a Teacher (feedback #461). The page was the staff
 * tool for every teacher — a picker of all teachers and a form to mark any
 * teacher present — shown as-is to a teacher. A teacher now gets THEIR sessions
 * (clock in/out, hours for pay) and THEIR attendance, read-only; the gateway
 * pins both to the caller's own teacher record whatever the UI sends.
 */
export function TeacherSessionsPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const self = user?.role === 'Teacher';
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{self ? t('My teaching sessions') : t('Teacher Sessions')}</h1>
        <p className="text-sm text-surface-500">
          {self
            ? t('A session with planned times starts and ends by itself — the hours recorded here are the ones used for your pay.')
            : t('Sessions start and end by themselves at their planned times (hours for pay), and teacher attendance.')}
        </p>
      </div>
      <section className="flex flex-col gap-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><CalendarClock size={18} /> {self ? t('My sessions') : t('Sessions')}</h2>
        <SessionsSection self={self} />
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><CheckCircle2 size={18} /> {self ? t('My attendance') : t('Teacher attendance')}</h2>
        <AttendanceSection self={self} />
      </section>
    </div>
  );
}

function SessionsSection({ self }: { self: boolean }) {
  const { t } = useI18n();
  const [sessions, setSessions] = useState<TeacherSession[]>([]);
  const [hours, setHours] = useState<{ totalHours: number; sessionCount: number } | null>(null);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [teacherFilter, setTeacherFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  async function reload(quiet = false) {
    if (!quiet) setLoading(true);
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
    // Sessions start and end by themselves at their planned times (feedback #764): keep the open page current.
    const timer = window.setInterval(() => void reload(true), 60_000);
    return () => window.clearInterval(timer);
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
    if (!window.confirm(t('Delete this session?'))) return;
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
            <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-surface-400"><Clock size={13} /> {t('Hours recorded')}</p>
            <p className="text-2xl font-bold tabular-nums">{hours ? `${hours.totalHours}h` : '—'}</p>
          </div>
          <div className="rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
            <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Completed sessions')}</p>
            <p className="text-2xl font-bold tabular-nums">{hours ? hours.sessionCount : '—'}</p>
          </div>
          <div className="rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
            <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('In progress')}</p>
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
          <option value="">{t('All teachers')}</option>
          {teachers.map((tc) => <option key={tc.id} value={tc.id}>{tc.name}</option>)}
        </select>}
        <button onClick={() => setCreating(true)} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
          <Plus size={16} /> {t('Plan session')}
        </button>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        {loading ? (
          <div className="grid h-32 place-items-center text-surface-400"><Loader2 size={20} className="animate-spin" /></div>
        ) : sessions.length === 0 ? (
          <div className="grid h-32 place-items-center text-sm text-surface-400">
            <span className="flex items-center gap-2"><CalendarClock size={16} /> {self ? t('You have no session yet — plan one to start the clock.') : t('No sessions')}</span>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                {!self && <th className="px-4 py-3">{t('Teacher')}</th>}
                <th className="px-4 py-3">{t('Course')}</th>
                <th className="px-4 py-3">{t('Class')}</th>
                <th className="px-4 py-3">{t('Date')}</th>
                <th className="px-4 py-3">{t('Planned')}</th>
                <th className="px-4 py-3">{t('Type')}</th>
                <th className="px-4 py-3">{t('Status')}</th>
                {self && <th className="px-4 py-3">{t('Hours')}</th>}
                <th className="px-4 py-3 text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {sessions.map((s) => (
                <tr key={s.id}>
                  {!self && <td className="px-4 py-3 font-medium">{s.teacherName ?? <span className="text-surface-400">{t('Unknown teacher')}</span>}</td>}
                  <td className="px-4 py-3">{s.courseName ?? '—'}</td>
                  <td className="px-4 py-3">{s.className ?? '—'}</td>
                  <td className="px-4 py-3">{s.date}</td>
                  <td className="px-4 py-3 text-xs">{s.plannedStart && s.plannedEnd ? `${s.plannedStart}–${s.plannedEnd}` : '—'}</td>
                  <td className="px-4 py-3 text-xs">{TYPE_LABEL[s.sessionType] ? t(TYPE_LABEL[s.sessionType]) : s.sessionType}</td>
                  <td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${SESSION_STATUS_CLS[s.status]}`}>{STATUS_LABEL[s.status] ? t(STATUS_LABEL[s.status]) : s.status}</span></td>
                  {self && <td className="px-4 py-3 text-xs font-semibold">{s.actualHours !== null ? `${s.actualHours}h` : '—'}</td>}
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      {s.status === 'planned' && (
                        <button onClick={() => act(s, 'start')} title={t('Start')} className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-500/10"><Play size={14} />{self && ` ${t('Start')}`}</button>
                      )}
                      {s.status === 'in-progress' && (
                        <button onClick={() => act(s, 'end')} title={t('action::End')} className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-500/10"><Square size={14} />{self && ` ${t('action::End')}`}</button>
                      )}
                      {(s.status === 'planned' || s.status === 'in-progress') && (
                        <button onClick={() => act(s, 'cancel')} title={t('Cancel')} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800"><XCircle size={14} /></button>
                      )}
                      {/* Deleting a clocked session erases paid hours — staff only. */}
                      {!self && <button onClick={() => remove(s)} title={t('Delete')} className="rounded-lg p-1.5 text-surface-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10"><Trash2 size={14} /></button>}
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
  const { t } = useI18n();
  const [teacherId, setTeacherId] = useState('');
  const [courseId, setCourseId] = useState('');
  const [courses, setCourses] = useState<Course[]>([]);
  const { academicYearId } = useAcademicYear();
  useEffect(() => {
    apiListCourses({ academicYearId }).then(setCourses).catch(() => undefined);
  }, [academicYearId]);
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
        courseId: courseId || undefined,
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
          <h2 className="text-lg font-bold">{t('Plan a session')}</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label={t('Close')}><X size={18} /></button>
        </div>
        {/* A teacher plans their OWN session (the gateway pins it to them). */}
        {!self && (
          <label className="text-sm font-medium">
            {t('Teacher')}
            <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} required className={input}>
              <option value="">{t('Select…')}</option>
              {teachers.map((tc) => <option key={tc.id} value={tc.id}>{tc.name}</option>)}
            </select>
          </label>
        )}
        <EntityPicker
          label={t('Course')}
          options={courses.map((c) => ({ id: String(c.id), label: c.name, hint: c.code ?? null }))}
          value={courseId}
          onChange={setCourseId}
          placeholder={t('Search for a subject…')}
          emptyText={t('No courses match your search.')}
          allowClear
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="text-sm font-medium">
            {t('Date')}
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required className={input} />
          </label>
          <label className="text-sm font-medium">
            {t('time::Start')}
            <input type="time" value={plannedStart} onChange={(e) => setPlannedStart(e.target.value)} className={input} />
          </label>
          <label className="text-sm font-medium">
            {t('End')}
            <input type="time" value={plannedEnd} onChange={(e) => setPlannedEnd(e.target.value)} className={input} />
          </label>
        </div>
        <label className="text-sm font-medium">
          {t('Type')}
          <select value={sessionType} onChange={(e) => setSessionType(e.target.value as TeacherSessionType)} className={input}>
            {(['course', 'td', 'tp', 'exam', 'other'] as const).map((ty) => <option key={ty} value={ty}>{t(TYPE_LABEL[ty])}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">
          {t('Notes')}
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className={input} />
        </label>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="submit" disabled={saving} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
            {saving && <Loader2 size={14} className="animate-spin" />} {t('Save')}
          </button>
        </div>
      </form>
    </div>,
    modalHost(),
  );
}

function AttendanceSection({ self }: { self: boolean }) {
  const { t } = useI18n();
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
          {([
            { label: msg('Present'), value: stats.present },
            { label: msg('Absent'), value: stats.absent },
            // No "Late" tile in a teacher's own view (feedback #462); staff,
            // who record lateness, keep it.
            ...(self ? [] : [{ label: msg('Late'), value: stats.late }]),
            { label: msg('Justified'), value: stats.justified },
          ] as Array<{ label: TranslationKey; value: number }>).map((c) => (
            <div key={c.label} className="rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
              <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{t(c.label)}</p>
              <p className="text-2xl font-bold">{c.value}</p>
            </div>
          ))}
        </div>
      )}

      {self && (
        <p className="rounded-lg bg-surface-50 px-3 py-2 text-sm text-surface-500 dark:bg-surface-800/50">
          {t('Your attendance is recorded by the administration. Contact them if something here looks wrong.')}
        </p>
      )}
      {!self && <form onSubmit={mark} className="flex flex-wrap items-end gap-2 rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
        <label className="text-sm font-medium">
          {t('Teacher')}
          <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} required className={`mt-1 block ${input}`}>
            <option value="">{t('Select…')}</option>
            {teachers.map((tc) => <option key={tc.id} value={tc.id}>{tc.name}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">
          {t('Date')}
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required className={`mt-1 block ${input}`} />
        </label>
        <label className="text-sm font-medium">
          {t('Status')}
          <select value={status} onChange={(e) => setStatus(e.target.value as TeacherAttendanceStatus)} className={`mt-1 block ${input}`}>
            {(['present', 'absent', 'late', 'justified'] as const).map((s) => <option key={s} value={s}>{t(ATT_LABEL[s])}</option>)}
          </select>
        </label>
        <label className="flex-1 text-sm font-medium">
          {t('Justification')}
          <input value={justification} onChange={(e) => setJustification(e.target.value)} placeholder={t('optional')} className={`mt-1 block w-full ${input}`} />
        </label>
        <button type="submit" disabled={saving || !teacherId} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
          {saving ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} {t('Mark')}
        </button>
      </form>}

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="overflow-x-auto rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
        {loading ? (
          <div className="grid h-32 place-items-center text-surface-400"><Loader2 size={20} className="animate-spin" /></div>
        ) : records.length === 0 ? (
          <div className="grid h-32 place-items-center text-sm text-surface-400">{self ? t('No attendance has been recorded for you yet.') : t('No attendance records')}</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                {!self && <th className="px-4 py-3">{t('Teacher')}</th>}
                <th className="px-4 py-3">{t('Date')}</th>
                <th className="px-4 py-3">{t('Status')}</th>
                <th className="px-4 py-3">{t('Justification')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
              {records.map((r) => (
                <tr key={r.id}>
                  {!self && <td className="px-4 py-3 font-medium">{r.teacherName ?? <span className="text-surface-400">{t('Unknown teacher')}</span>}</td>}
                  <td className="px-4 py-3">{r.date}</td>
                  <td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${ATT_STATUS_CLS[r.status]}`}>{ATT_LABEL[r.status] ? t(ATT_LABEL[r.status]) : r.status}</span></td>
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
