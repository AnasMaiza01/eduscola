import { useEffect, useMemo, useState } from 'react';
import { CalendarCheck, Loader2, Plus, CheckCircle2, XCircle, X, Sun } from 'lucide-react';
import {
  apiListClasses,
  apiListTeachers,
  apiAuthMe,
  apiListSessions,
  apiTodaySessions,
  apiCreateSession,
  apiGetSession,
  apiMarkAttendance,
  apiGetClassStudents,
  apiStudentAttendance,
  apiParentChildAttendance,
  ClassItem,
  AttendanceSession,
  RosterStudent,
} from '../api';
import { useSubscription } from '../subscription';
import { useModuleLabel } from '../hooks/useModuleLabel';
import { useAuth } from '../auth';
import { useChild } from '../child-context';
import { useAcademicYear } from '../academic-year';

const todayStr = () => new Date().toISOString().slice(0, 10);

/**
 * Attendance workspace. A "Today's sessions" panel (teacher view — filtered to
 * the logged-in teacher when their email matches a teacher), plus a class view:
 * list sessions, create a new one, and take attendance in a roster modal with
 * per-student present/absent toggles + "Mark all present". Bulk save in one call.
 */
/**
 * One route, two views.
 *
 * A Student or Parent is not doing a lighter version of the teacher's job —
 * they are answering a different question ("was I there?" vs "who is here?").
 * The staff workspace is built around picking a class and marking a roster; for
 * a learner it renders an empty class picker, a "today's sessions" panel that is
 * always empty, and a 403 banner from the staff-only calls it makes on mount.
 * Hiding its buttons was not enough — the page itself is the wrong page.
 *
 * So the branch happens BEFORE any of the staff effects run, which is what stops
 * the failing requests rather than merely hiding their result.
 */
export function AttendancePage() {
  const { user } = useAuth();
  const moduleTitle = useModuleLabel('attendance');
  const learner = user?.role === 'Student' || user?.role === 'Parent';
  return learner ? <MyAttendance moduleTitle={moduleTitle} /> : <StaffAttendance moduleTitle={moduleTitle} />;
}

/** Read-only attendance for the signed-in student, or the selected child. */
function MyAttendance({ moduleTitle }: { moduleTitle: string }) {
  const { user } = useAuth();
  const { isParent, selectedChildId, children } = useChild();
  const { selected } = useAcademicYear();
  const academicYearId = selected ? String(selected.id) : undefined;
  const [sessions, setSessions] = useState<AttendanceSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setSessions(null);
    setError(null);
    // Self-scoped reads. These are the portal endpoints, which were KEPT when
    // the portal UI was removed — they resolve identity from the JWT, so a
    // student never has to know their own studentId (they cannot read
    // /students at all).
    const load = isParent
      ? (selectedChildId ? apiParentChildAttendance(selectedChildId, academicYearId).then((r) => r.sessions) : Promise.resolve([]))
      : apiStudentAttendance(academicYearId).then((r) => r.sessions);
    load
      .then((rows) => { if (live) setSessions(rows); })
      .catch((e) => { if (live) { setError((e as Error).message); setSessions([]); } });
    return () => { live = false; };
  }, [isParent, selectedChildId, academicYearId, user?.role]);

  // A record is per (session, student); for a learner the API returns only
  // their own, so the first record IS their status for that session.
  const statusOf = (s: AttendanceSession): string => s.records[0]?.status ?? '—';
  const rate = useMemo(() => {
    if (!sessions || sessions.length === 0) return null;
    const marked = sessions.map(statusOf).filter((x) => x !== '—');
    if (marked.length === 0) return null;
    return Math.round((marked.filter((x) => x === 'present').length / marked.length) * 100);
  }, [sessions]);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{moduleTitle}</h1>
        <p className="mt-1 text-surface-500">
          {isParent ? "Your children's attendance record." : 'Your attendance record, session by session.'}
        </p>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      {isParent && children.length === 0 && (
        <div className="card py-10 text-center text-sm text-surface-500">
          No children are linked to your account yet. Contact the school to link them.
        </div>
      )}

      {rate !== null && (
        <div className="card">
          <p className="text-xs font-medium uppercase tracking-wide text-surface-400">Attendance rate</p>
          <p className="mt-1 text-2xl font-bold text-brand-700 dark:text-brand-300">{rate}%</p>
        </div>
      )}

      <div className="card p-0 overflow-hidden">
        {sessions === null ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>
        ) : sessions.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <CalendarCheck size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">No attendance has been recorded yet.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Class</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => {
                  const st = statusOf(s);
                  return (
                    <tr key={s.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                      <td className="px-4 py-3">{s.date}{s.time ? ` · ${s.time}` : ''}</td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{s.className ?? '—'}</td>
                      <td className="px-4 py-3">
                        <span className={'rounded-md px-2 py-0.5 text-xs font-semibold ' + (STATUS_TONE[st] ?? 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300')}>{st}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

const STATUS_TONE: Record<string, string> = {
  present: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  absent: 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300',
  late: 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  justified: 'bg-sky-100 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300',
};

function StaffAttendance({ moduleTitle }: { moduleTitle: string }) {
  // Students/parents never reach this component (see AttendancePage above);
  // `canWrite` still gates a read-only staff role such as a restricted Manager.
  const mayWrite = useSubscription().canWrite('attendance');
  // Sessions are scoped to the header's selected year.
  const { selected } = useAcademicYear();
  const academicYearId = selected ? String(selected.id) : undefined;
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [myTeacherId, setMyTeacherId] = useState<string | null>(null);
  const [selectedClass, setSelectedClass] = useState('');
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [todaySessions, setTodaySessions] = useState<AttendanceSession[]>([]);
  const [newDate, setNewDate] = useState(todayStr());
  const [newTime, setNewTime] = useState('');
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [taking, setTaking] = useState<AttendanceSession | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [cls, me, teachers] = await Promise.all([apiListClasses(academicYearId), apiAuthMe(), apiListTeachers()]);
        setClasses(cls);
        const mine = teachers.find((t) => t.email === me.email);
        setMyTeacherId(mine ? mine.id : null);
        setTodaySessions(await apiTodaySessions(mine ? mine.id : undefined));
      } catch (e) {
        setError((e as Error).message);
      }
    })();
  }, [academicYearId]);

  const visibleClasses = useMemo(
    () => (myTeacherId ? classes.filter((c) => c.teacher_id === myTeacherId) : classes),
    [classes, myTeacherId],
  );

  async function loadSessions(classId: string) {
    setSelectedClass(classId);
    setError(null);
    if (!classId) {
      setSessions([]);
      return;
    }
    setLoading(true);
    try {
      setSessions(await apiListSessions({ classId, academicYearId }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function createSession() {
    if (!selectedClass || !newDate) return;
    setCreating(true);
    setError(null);
    try {
      await apiCreateSession({ classId: selectedClass, date: newDate, time: newTime || undefined, teacherId: myTeacherId ?? undefined, academicYearId });
      await loadSessions(selectedClass);
      if (newDate === todayStr()) setTodaySessions(await apiTodaySessions(myTeacherId ?? undefined));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCreating(false);
    }
  }

  const rate = useMemo(() => {
    let p = 0;
    let a = 0;
    for (const s of sessions) {
      p += s.presentCount;
      a += s.absentCount;
    }
    return p + a === 0 ? null : Math.round((p / (p + a)) * 100);
  }, [sessions]);

  async function afterTake() {
    setTaking(null);
    if (selectedClass) await loadSessions(selectedClass);
    setTodaySessions(await apiTodaySessions(myTeacherId ?? undefined));
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{moduleTitle}</h1>
        <p className="mt-1 text-surface-500">Hold a session per class date, then mark who's present.</p>
      </div>

      {/* Teacher view — today's sessions */}
      <div className="card">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-surface-700 dark:text-surface-300">
          <Sun size={16} className="text-amber-500" /> Today's sessions
        </div>
        {todaySessions.length === 0 ? (
          <p className="text-sm text-surface-500">No sessions scheduled today.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {todaySessions.map((s) => (
              <button
                key={s.id}
                className="flex items-center gap-2 rounded-lg border border-surface-200 px-3 py-2 text-sm hover:bg-surface-50 dark:border-surface-800 dark:hover:bg-surface-800"
                onClick={() => setTaking(s)}
              >
                <span className="font-medium">{s.className ?? `Class ${s.classId}`}</span>
                <span className="text-surface-500">
                  {s.time ?? '—'} · {s.presentCount}/{s.presentCount + s.absentCount} present
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      {/* Class picker + new session */}
      <div className="card flex flex-wrap items-end gap-4">
        <div className="min-w-[220px] flex-1">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Class</label>
          <select className="field" value={selectedClass} onChange={(e) => loadSessions(e.target.value)}>
            <option value="">Select a class…</option>
            {visibleClasses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Date</label>
          <input className="field" type="date" value={newDate} onChange={(e) => setNewDate(e.target.value)} />
        </div>
        <div className="w-28">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Time</label>
          <input className="field" type="time" value={newTime} onChange={(e) => setNewTime(e.target.value)} />
        </div>
        {mayWrite && (
          <button className="btn-primary" onClick={createSession} disabled={!selectedClass || creating}>
            {creating ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Plus size={16} className="mr-1.5" />}
            New session
          </button>
        )}
      </div>

      <div className="card p-0 overflow-hidden">
        {!selectedClass ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <CalendarCheck size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">Pick a class to see its sessions.</p>
          </div>
        ) : loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500">
            <Loader2 size={18} className="animate-spin" /> Loading…
          </div>
        ) : (
          <>
            {rate !== null && (
              <div className="border-b border-surface-200 px-4 py-2 text-sm text-surface-600 dark:border-surface-800 dark:text-surface-300">
                Attendance rate: <span className="font-semibold">{rate}%</span> across {sessions.length} session
                {sessions.length === 1 ? '' : 's'}
              </div>
            )}
            {sessions.length === 0 ? (
              <div className="py-12 text-center text-sm text-surface-500">No sessions yet for this class.</div>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                    <th className="px-4 py-3 font-medium">Date</th>
                    <th className="px-4 py-3 font-medium">Time</th>
                    <th className="px-4 py-3 font-medium">Present</th>
                    <th className="px-4 py-3 font-medium">Absent</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((s) => (
                    <tr key={s.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                      <td className="px-4 py-3 font-medium">{s.date}</td>
                      <td className="px-4 py-3 text-surface-500">{s.time ?? '—'}</td>
                      <td className="px-4 py-3 text-emerald-600">{s.presentCount}</td>
                      <td className="px-4 py-3 text-red-500">{s.absentCount}</td>
                      <td className="px-4 py-3 text-right">
                        <button className="btn-primary h-8 px-3 text-xs" onClick={() => setTaking(s)}>
                          Take attendance
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </div>

      {taking && <TakeAttendance session={taking} onClose={() => setTaking(null)} onSaved={afterTake} />}
    </div>
  );
}

function TakeAttendance({ session, onClose, onSaved }: { session: AttendanceSession; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [roster, setRoster] = useState<RosterStudent[]>([]);
  const [present, setPresent] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [r, s] = await Promise.all([apiGetClassStudents(session.classId), apiGetSession(session.id)]);
        setRoster(r);
        setPresent(new Set(s.records.filter((rec) => rec.status === 'present').map((rec) => String(rec.studentId))));
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoading(false);
      }
    })();
  }, [session.id, session.classId]);

  function toggle(id: string) {
    setPresent((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await apiMarkAttendance(session.id, [...present]);
      await onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-semibold">{session.className ?? 'Class'} — {session.date}</h2>
            <p className="text-sm text-surface-500">
              {present.size}/{roster.length} present
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              className="rounded-lg border border-surface-200 px-3 py-1.5 text-sm font-medium hover:bg-surface-50 dark:border-surface-800 dark:hover:bg-surface-800"
              onClick={() => setPresent(new Set(roster.map((r) => String(r.id))))}
            >
              Mark all present
            </button>
            <button onClick={onClose} className="text-surface-400 hover:text-surface-600">
              <X size={18} />
            </button>
          </div>
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}

        <div className="max-h-72 overflow-auto rounded-lg border border-surface-200 dark:border-surface-800">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-surface-500">
              <Loader2 size={16} className="animate-spin" /> Loading roster…
            </div>
          ) : roster.length === 0 ? (
            <p className="py-8 text-center text-sm text-surface-500">No students enrolled in this class.</p>
          ) : (
            <ul className="divide-y divide-surface-100 dark:divide-surface-800/60">
              {roster.map((s) => {
                const isPresent = present.has(String(s.id));
                return (
                  <li key={s.id} className="flex items-center justify-between px-4 py-2.5 text-sm">
                    <span className="font-medium">{s.name ?? `#${s.id}`}</span>
                    <button
                      className={
                        'flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold ' +
                        (isPresent
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'
                          : 'bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-300')
                      }
                      onClick={() => toggle(String(s.id))}
                    >
                      {isPresent ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                      {isPresent ? 'Present' : 'Absent'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex justify-end gap-2">
          <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" onClick={save} disabled={saving || loading}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            Save attendance
          </button>
        </div>
      </div>
    </div>
  );
}
