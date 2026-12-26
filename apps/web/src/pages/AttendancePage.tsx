import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { modalHost } from '../components/ui/Modal';
import { CalendarCheck, UserCheck, Loader2, Plus, CheckCircle2, XCircle, X, Sun, History, Search, ShieldCheck, BarChart3, TrendingUp, AlertTriangle, Award } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, PieChart, Pie, Cell, LineChart, Line, CartesianGrid } from 'recharts';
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
  apiAttendanceHistory,
  apiUpdateRecord,
  apiAttendanceStats,
  ClassItem,
  AttendanceSession,
  RosterStudent,
  AttendanceHistoryEntry,
  AttendanceStats,
} from '../api';
import { useSubscription } from '../subscription';
import { useModuleLabel } from '../hooks/useModuleLabel';
import { useAuth } from '../auth';
import { useChild } from '../child-context';
import { useAcademicYear } from '../academic-year';
import { StudentAvatar } from '../components/StudentAvatar';
import { useStudentPhotos } from '../hooks/useStudentPhotos';
import { PageTabs } from '../components/ui/Tabs';
import { RollCallsOverview } from '../components/RollCallsOverview';
import { msg, renderRich, useI18n, type TranslationKey } from '../i18n';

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
  const { t, formatDate } = useI18n();
  const { user } = useAuth();
  const { isParent, selectedChildId, children } = useChild();
  const { academicYearId } = useAcademicYear();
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
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{moduleTitle}</h1>
        <p className="mt-1 text-surface-500">
          {isParent ? t("Your children's attendance record.") : t('Your attendance record, session by session.')}
        </p>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      {isParent && children.length === 0 && (
        <div className="card py-10 text-center text-sm text-surface-500">
          {t('No children are linked to your account yet. Contact the school to link them.')}
        </div>
      )}

      {rate !== null && (
        <div className="card">
          <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Attendance rate')}</p>
          <p className="mt-1 text-2xl font-bold text-brand-700 dark:text-brand-300">{rate}%</p>
        </div>
      )}

      <div className="card p-0 overflow-hidden">
        {sessions === null ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : sessions.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <CalendarCheck size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{t('No attendance has been recorded yet.')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">{t('Date')}</th>
                  <th className="px-4 py-3 font-medium">{t('Class')}</th>
                  <th className="px-4 py-3 font-medium">{t('Status')}</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => {
                  const st = statusOf(s);
                  return (
                    <tr key={s.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                      <td className="px-4 py-3">{formatDate(s.date)}{s.time ? ` · ${s.time}` : ''}</td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{s.className ?? '—'}</td>
                      <td className="px-4 py-3">
                        <span className={'rounded-md px-2 py-0.5 text-xs font-semibold ' + (STATUS_TONE[st] ?? 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300')}>{STATUS_LABEL[st] ? t(STATUS_LABEL[st]) : st}</span>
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

/** Attendance statuses (unknown → shown raw). */
const STATUS_LABEL: Record<string, TranslationKey> = {
  present: msg('Present'),
  absent: msg('Absent'),
  late: msg('Late'),
  justified: msg('Justified'),
  excused: msg('Excused'),
};

const STATUS_TONE: Record<string, string> = {
  present: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  absent: 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300',
  late: 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  justified: 'bg-navy-100 text-navy-700 dark:bg-navy-400/10 dark:text-navy-300',
};

function StaffAttendance({ moduleTitle }: { moduleTitle: string }) {
  const { t } = useI18n();
  const { user } = useAuth();
  // Analytics aggregates across every class/teacher — the backend refuses a
  // scoped Teacher outright (see attendance.controller.ts), so the tab is
  // hidden for them rather than showing a dead end.
  const canSeeAnalytics = user?.role === 'Admin' || user?.role === 'Manager';
  // Roll calls taken by teachers ("Faire l'appel"), school-wide: when, which
  // class/subject/teacher, and who was absent. Admin/Manager only — a teacher's
  // own calls are on their roll-call page. First tab for them since it is the
  // question staff come here with.
  const [tab, setTab] = useState<'rollcalls' | 'sessions' | 'history' | 'analytics'>(canSeeAnalytics ? 'rollcalls' : 'sessions');
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{moduleTitle}</h1>
        <p className="mt-1 text-surface-500">{t("Hold a session per class date, then mark who's present.")}</p>
      </div>
      <PageTabs
        label={t('Attendance sections')}
        value={tab}
        onChange={setTab}
        tabs={[
          ...(canSeeAnalytics ? [{ key: 'rollcalls' as const, label: t('Roll calls'), icon: <UserCheck size={16} /> }] : []),
          { key: 'sessions' as const, label: t('Sessions'), icon: <CalendarCheck size={16} /> },
          { key: 'history' as const, label: t('History'), icon: <History size={16} /> },
          ...(canSeeAnalytics ? [{ key: 'analytics' as const, label: t('Analytics'), icon: <BarChart3 size={16} /> }] : []),
        ]}
      >
        {tab === 'rollcalls' ? <RollCallsOverview /> : tab === 'sessions' ? <SessionsTab /> : tab === 'history' ? <HistoryTab /> : <AnalyticsTab />}
      </PageTabs>
    </div>
  );
}

function SessionsTab() {
  const { t, plural, formatDate } = useI18n();
  // Students/parents never reach this component (see AttendancePage above);
  // `canWrite` still gates a read-only staff role such as a restricted Manager.
  const mayWrite = useSubscription().canWrite('attendance');
  // Sessions are scoped to the header's selected year.
  const { academicYearId } = useAcademicYear();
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
        const [cls, me, teachers] = await Promise.all([apiListClasses(academicYearId), apiAuthMe(), apiListTeachers({ academicYearId })]);
        setClasses(cls);
        const mine = teachers.find((tc) => tc.email === me.email);
        setMyTeacherId(mine ? mine.id : null);
        setTodaySessions(await apiTodaySessions(mine ? mine.id : undefined));
      } catch (e) {
        setError((e as Error).message);
      }
    })();
  }, [academicYearId]);

  // GET /classes is already scoped to the teacher's classes; filtering on the
  // legacy `teacher_id` scalar (always empty on a cohort) emptied the picker
  // for every iteam_university teacher — same bug as GradesPage (#437).
  const visibleClasses = classes;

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
    <div className="space-y-6">
      {/* Teacher view — today's sessions */}
      <div className="card">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-surface-700 dark:text-surface-300">
          <Sun size={16} className="text-amber-500" /> {t("Today's sessions")}
        </div>
        {todaySessions.length === 0 ? (
          <p className="text-sm text-surface-500">{t('No sessions scheduled today.')}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {todaySessions.map((s) => (
              <button
                key={s.id}
                className="flex items-center gap-2 rounded-lg border border-surface-200 px-3 py-2 text-sm hover:bg-surface-50 dark:border-surface-800 dark:hover:bg-surface-800"
                onClick={() => setTaking(s)}
              >
                <span className="font-medium">{s.className ?? t('Class {id}', { id: s.classId })}</span>
                <span className="text-surface-500">
                  {s.time ?? '—'} · {t('{present}/{total} present', { present: s.presentCount, total: s.presentCount + s.absentCount })}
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
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Class')}</label>
          <select className="field" value={selectedClass} onChange={(e) => loadSessions(e.target.value)}>
            <option value="">{t('Select a class…')}</option>
            {visibleClasses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Date')}</label>
          <input className="field" type="date" value={newDate} onChange={(e) => setNewDate(e.target.value)} />
        </div>
        <div className="w-28">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Time')}</label>
          <input className="field" type="time" value={newTime} onChange={(e) => setNewTime(e.target.value)} />
        </div>
        {mayWrite && (
          <button className="btn-primary" onClick={createSession} disabled={!selectedClass || creating}>
            {creating ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Plus size={16} className="mr-1.5" />}
            {t('New session')}
          </button>
        )}
      </div>

      <div className="card p-0 overflow-hidden">
        {!selectedClass ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <CalendarCheck size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{t('Pick a class to see its sessions.')}</p>
          </div>
        ) : loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500">
            <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
          </div>
        ) : (
          <>
            {rate !== null && (
              <div className="border-b border-surface-200 px-4 py-2 text-sm text-surface-600 dark:border-surface-800 dark:text-surface-300">
                {renderRich(
                  plural(sessions.length, { one: 'Attendance rate: <b>{rate}%</b> across {count} session', other: 'Attendance rate: <b>{rate}%</b> across {count} sessions' }, { rate }),
                  { b: (c) => <span className="font-semibold">{c}</span> },
                )}
              </div>
            )}
            {sessions.length === 0 ? (
              <div className="py-12 text-center text-sm text-surface-500">{t('No sessions yet for this class.')}</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                      <th className="px-4 py-3 font-medium">{t('Date')}</th>
                      <th className="px-4 py-3 font-medium">{t('Time')}</th>
                      <th className="px-4 py-3 font-medium">{t('Present')}</th>
                      <th className="px-4 py-3 font-medium">{t('Absent')}</th>
                      <th className="px-4 py-3" />
                    </tr>
                  </thead>
                  <tbody>
                    {sessions.map((s) => (
                      <tr key={s.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                        <td className="px-4 py-3 font-medium">{formatDate(s.date)}</td>
                        <td className="px-4 py-3 text-surface-500">{s.time ?? '—'}</td>
                        <td className="px-4 py-3 text-emerald-600">{s.presentCount}</td>
                        <td className="px-4 py-3 text-red-500">{s.absentCount}</td>
                        <td className="px-4 py-3 text-right">
                          <button className="btn-primary h-8 px-3 text-xs" onClick={() => setTaking(s)}>
                            {t('Take attendance')}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>

      {taking && <TakeAttendance session={taking} onClose={() => setTaking(null)} onSaved={afterTake} />}
    </div>
  );
}

function TakeAttendance({ session, onClose, onSaved }: { session: AttendanceSession; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { t, formatDate } = useI18n();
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
        // Everyone starts present, so only the absent students need a tap (feedback #780).
        // A saved mark always wins: a student recorded absent stays absent.
        const saved = new Map(s.records.map((rec) => [String(rec.studentId), rec.status]));
        setPresent(new Set([
          ...r.map((st) => String(st.id)).filter((id) => !saved.has(id)),
          ...[...saved].filter(([, status]) => status === 'present').map(([id]) => id),
        ]));
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoading(false);
      }
    })();
  }, [session.id, session.classId]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  // Faces for the whole roster: a class is a bounded set (tens, not thousands),
  // so unlike the students table this asks for every id rather than filtering on
  // a flag first — the response only carries the ones that actually have a photo.
  const photos = useStudentPhotos(roster.map((s) => String(s.id)));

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

  return createPortal(
    <div
      className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-semibold">{session.className ?? t('Class')} — {formatDate(session.date)}</h2>
            <p className="text-sm text-surface-500">
              {t('{present}/{total} present', { present: present.size, total: roster.length })}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              className="rounded-lg border border-surface-200 px-3 py-1.5 text-sm font-medium hover:bg-surface-50 dark:border-surface-800 dark:hover:bg-surface-800"
              onClick={() => setPresent(new Set(roster.map((r) => String(r.id))))}
            >
              {t('Mark all present')}
            </button>
            <button onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}>
              <X size={18} />
            </button>
          </div>
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}

        <div className="max-h-72 overflow-auto rounded-lg border border-surface-200 dark:border-surface-800">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-surface-500">
              <Loader2 size={16} className="animate-spin" /> {t('Loading roster…')}
            </div>
          ) : roster.length === 0 ? (
            <p className="py-8 text-center text-sm text-surface-500">{t('No students enrolled in this class.')}</p>
          ) : (
            <ul className="divide-y divide-surface-100 dark:divide-surface-800/60">
              {roster.map((s) => {
                const isPresent = present.has(String(s.id));
                return (
                  <li key={s.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                    <span className="flex min-w-0 items-center gap-2.5 font-medium">
                      <StudentAvatar name={s.name} photo={photos[String(s.id)]} size="sm" />
                      <span className="truncate">{s.name ?? `#${s.id}`}</span>
                    </span>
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
                      {isPresent ? t('Present') : t('Absent')}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex justify-end gap-2">
          <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button className="btn-primary" onClick={save} disabled={saving || loading}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {t('Save attendance')}
          </button>
        </div>
      </div>
    </div>,
    modalHost(),
  );
}

/**
 * The searchable absence log (iteam parity): a flat, filterable list of
 * absences across classes/dates, grouped by date for readability, with an
 * inline "Justify" action so a note (e.g. a doctor's certificate) can be
 * attached after the fact — attendance is marked quickly in class, then
 * annotated later, which is why this lives in its own tab rather than the
 * quick-marking flow above.
 */
function HistoryTab() {
  const { t, formatDate } = useI18n();
  const mayWrite = useSubscription().canWrite('attendance');
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [entries, setEntries] = useState<AttendanceHistoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [classId, setClassId] = useState('');
  const [search, setSearch] = useState('');
  const [justified, setJustified] = useState<'' | 'true' | 'false'>('');
  const [justifying, setJustifying] = useState<AttendanceHistoryEntry | null>(null);

  useEffect(() => { apiListClasses().then(setClasses).catch(() => setClasses([])); }, []);

  async function reload() {
    setError(null);
    try {
      setEntries(
        await apiAttendanceHistory({
          from: from || undefined,
          to: to || undefined,
          classId: classId || undefined,
          search: search || undefined,
          justified: justified === '' ? undefined : justified === 'true',
        }),
      );
    } catch (e) {
      setError((e as Error).message);
      setEntries([]);
    }
  }
  useEffect(() => { reload(); }, [from, to, classId, justified]); // eslint-disable-line react-hooks/exhaustive-deps

  const stats = useMemo(() => {
    const rows = entries ?? [];
    const justifiedCount = rows.filter((e) => e.justified).length;
    return {
      total: rows.length,
      justified: justifiedCount,
      unjustified: rows.length - justifiedCount,
      students: new Set(rows.map((e) => e.studentId)).size,
    };
  }, [entries]);

  // Grouped by date for readability — the API already sorts date DESC.
  const grouped = useMemo(() => {
    const groups: Array<{ date: string; rows: AttendanceHistoryEntry[] }> = [];
    for (const e of entries ?? []) {
      const last = groups[groups.length - 1];
      if (last && last.date === e.date) last.rows.push(e);
      else groups.push({ date: e.date, rows: [e] });
    }
    return groups;
  }, [entries]);

  // One absence log can repeat the same student across many dates, so ask for
  // each id once rather than once per row.
  const photos = useStudentPhotos(Array.from(new Set((entries ?? []).map((e) => String(e.studentId)))));

  return (
    <div className="space-y-6">
      <div className="card flex flex-wrap items-end gap-4">
        <div className="w-40">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('From')}</label>
          <input className="field" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="w-40">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('To')}</label>
          <input className="field" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <div className="min-w-[180px]">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Class')}</label>
          <select className="field" value={classId} onChange={(e) => setClassId(e.target.value)}>
            <option value="">{t('All classes')}</option>
            {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
          </select>
        </div>
        <div className="min-w-[180px]">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('absence::Justified')}</label>
          <select className="field" value={justified} onChange={(e) => setJustified(e.target.value as '' | 'true' | 'false')}>
            <option value="">{t('filter::All')}</option>
            <option value="true">{t('absence::Justified')}</option>
            <option value="false">{t('absence::Unjustified')}</option>
          </select>
        </div>
        <div className="min-w-[200px] flex-1">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Search student')}</label>
          <div className="relative">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
            <input
              className="field pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') reload(); }}
              placeholder={t('Student name…')}
            />
          </div>
        </div>
        <button className="rounded-lg border border-surface-200 px-3 py-2.5 text-sm font-medium hover:bg-surface-50 dark:border-surface-800 dark:hover:bg-surface-800" onClick={reload}>
          {t('Search')}
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        <StatCard label={t('Absences')} value={stats.total} />
        <StatCard label={t('absences::Justified')} value={stats.justified} tone="green" />
        <StatCard label={t('absences::Unjustified')} value={stats.unjustified} tone="red" />
        <StatCard label={t('Students affected')} value={stats.students} />
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      <div className="card p-0 overflow-hidden">
        {entries === null ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : entries.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <History size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{t('No absences match these filters.')}</p>
          </div>
        ) : (
          <div className="divide-y divide-surface-100 dark:divide-surface-800">
            {grouped.map((g) => (
              <div key={g.date}>
                <div className="bg-surface-50 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-surface-500 dark:bg-surface-800/60">
                  {formatDate(g.date, { weekday: 'long', month: 'short', day: 'numeric' })}
                </div>
                <ul className="divide-y divide-surface-100 dark:divide-surface-800">
                  {g.rows.map((e) => (
                    <li key={`${e.sessionId}-${e.studentId}`} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <StudentAvatar name={e.studentName} photo={photos[String(e.studentId)]} size="sm" />
                        <div className="min-w-0">
                          <p className="truncate font-medium">{e.studentName ?? `#${e.studentId}`}</p>
                          <p className="truncate text-xs text-surface-500">
                            {e.className ?? '—'}{e.time ? ` · ${e.time}` : ''}
                            {e.notes ? ` · ${e.notes}` : ''}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${e.justified ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-300'}`}>
                          {e.justified ? t('absence::Justified') : t('absence::Unjustified')}
                        </span>
                        {mayWrite && (
                          <button
                            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                            onClick={() => setJustifying(e)}
                          >
                            <ShieldCheck size={13} /> {e.justified ? t('Edit') : t('Justify')}
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>

      {justifying && (
        <JustifyModal
          entry={justifying}
          onClose={() => setJustifying(null)}
          onSaved={async () => { setJustifying(null); await reload(); }}
        />
      )}
    </div>
  );
}

function StatCard({ label, value, tone }: { label: string; value: number | string; tone?: 'green' | 'red' }) {
  const cls = tone === 'green' ? 'text-emerald-600 dark:text-emerald-400' : tone === 'red' ? 'text-red-600 dark:text-red-400' : 'text-surface-800 dark:text-surface-100';
  return (
    <div className="card">
      <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{label}</p>
      <p className={`mt-1 text-2xl font-bold ${cls}`}>{value}</p>
    </div>
  );
}

/** Sunday 7 January 2024 … Saturday 13: a date for each day-of-week index (0 = Sunday). */
const DOW_DATES = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 7 + i));
const rateTone = (rate: number | null) => (rate === null ? 'bg-surface-300' : rate >= 0.85 ? 'bg-emerald-500' : rate >= 0.6 ? 'bg-amber-500' : 'bg-red-500');
const pct = (rate: number | null) => (rate === null ? '—' : `${Math.round(rate * 100)}%`);

/**
 * Institution-wide attendance analytics (iteam parity): trend, status
 * distribution, day-of-week and per-class/course breakdowns, plus at-risk
 * (≥20% absence) and perfect-attendance leaderboards. Admin/Manager only.
 */
function AnalyticsTab() {
  const { t, plural, formatDate } = useI18n();
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [stats, setStats] = useState<AttendanceStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [classId, setClassId] = useState('');

  useEffect(() => { apiListClasses().then(setClasses).catch(() => setClasses([])); }, []);

  async function reload() {
    setError(null);
    try {
      setStats(await apiAttendanceStats({ from: from || undefined, to: to || undefined, classId: classId || undefined }));
    } catch (e) {
      setError((e as Error).message);
      setStats(null);
    }
  }
  useEffect(() => { reload(); }, [from, to, classId]); // eslint-disable-line react-hooks/exhaustive-deps

  const trendData = useMemo(
    () => (stats?.monthlyTrend ?? []).map((m) => ({ ...m, label: formatDate(`${m.month}-01`, { month: 'short', year: '2-digit' }) })),
    [stats, formatDate],
  );
  const dowData = useMemo(() => {
    const byDow = new Map(stats?.dayOfWeekBreakdown.map((d) => [d.dow, d]));
    return Array.from({ length: 7 }, (_, dow) => {
      const d = byDow.get(dow);
      return { dow, label: formatDate(DOW_DATES[dow], { weekday: 'short' }), present: d?.present ?? 0, absent: d?.absent ?? 0 };
    });
  }, [stats, formatDate]);
  const pieData = useMemo(
    () => (stats ? [{ name: t('Present'), value: stats.statusDistribution.present, fill: '#10b981' }, { name: t('Absent'), value: stats.statusDistribution.absent, fill: '#ef4444' }] : []),
    [stats, t],
  );

  return (
    <div className="space-y-6">
      <div className="card flex flex-wrap items-end gap-4">
        <div className="w-40">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('From')}</label>
          <input className="field" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="w-40">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('To')}</label>
          <input className="field" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <div className="min-w-[180px]">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Class')}</label>
          <select className="field" value={classId} onChange={(e) => setClassId(e.target.value)}>
            <option value="">{t('All classes')}</option>
            {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
          </select>
        </div>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      {!stats ? (
        <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-4">
            <StatCard label={t('Sessions')} value={stats.totalSessions} />
            <StatCard label={t('Overall rate')} value={stats.overallRate === null ? '—' : `${Math.round(stats.overallRate * 100)}%`} />
            <StatCard label={t('At risk (≥20% absent)')} value={stats.atRisk.length} tone="red" />
            <StatCard label={t('Perfect attendance')} value={stats.perfectAttendance.length} tone="green" />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="card">
              <p className="mb-3 flex items-center gap-1.5 text-sm font-medium text-surface-700 dark:text-surface-300"><TrendingUp size={16} /> {t('Monthly trend')}</p>
              {trendData.length === 0 ? (
                <div className="grid h-[180px] place-items-center text-sm text-surface-400">{t('No data yet')}</div>
              ) : (
                <ResponsiveContainer width="100%" height={220}>
                  <LineChart data={trendData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="#94a3b8" />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="#94a3b8" />
                    <Tooltip />
                    <Line type="monotone" dataKey="present" name={t('Present')} stroke="#10b981" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="absent" name={t('Absent')} stroke="#ef4444" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>

            <div className="card">
              <p className="mb-3 text-sm font-medium text-surface-700 dark:text-surface-300">{t('Status distribution')}</p>
              {stats.totalRecords === 0 ? (
                <div className="grid h-[180px] place-items-center text-sm text-surface-400">{t('No data yet')}</div>
              ) : (
                <div className="flex items-center gap-4">
                  <ResponsiveContainer width="55%" height={180}>
                    <PieChart>
                      <Pie data={pieData} dataKey="value" nameKey="name" innerRadius={40} outerRadius={70} paddingAngle={2}>
                        {pieData.map((d) => (<Cell key={d.name} fill={d.fill} />))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                  <ul className="flex-1 space-y-1.5 text-sm">
                    {pieData.map((d) => (
                      <li key={d.name} className="flex items-center gap-2">
                        <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: d.fill }} />
                        <span className="font-medium">{d.name}</span>
                        <span className="ml-auto text-surface-500">{d.value} ({stats.totalRecords ? Math.round((d.value / stats.totalRecords) * 100) : 0}%)</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="card">
              <p className="mb-3 text-sm font-medium text-surface-700 dark:text-surface-300">{t('By day of week')}</p>
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={dowData}>
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="#94a3b8" />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="#94a3b8" />
                  <Tooltip />
                  <Bar dataKey="present" name={t('Present')} fill="#10b981" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="absent" name={t('Absent')} fill="#ef4444" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="card">
              <p className="mb-3 text-sm font-medium text-surface-700 dark:text-surface-300">{t('By course')}</p>
              {stats.byCourse.length === 0 ? (
                <div className="grid h-[180px] place-items-center text-sm text-surface-400">{t('No data yet')}</div>
              ) : (
                <ul className="space-y-2.5">
                  {stats.byCourse.slice(0, 8).map((c) => (
                    <li key={c.courseName}>
                      <div className="mb-1 flex items-center justify-between text-sm">
                        <span className="truncate text-surface-600 dark:text-surface-300">{c.courseName}</span>
                        <span className="text-surface-500">{pct(c.rate)}</span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-surface-100 dark:bg-surface-800">
                        <div className={`h-full rounded-full ${rateTone(c.rate)}`} style={{ width: `${(c.rate ?? 0) * 100}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="card">
            <p className="mb-3 text-sm font-medium text-surface-700 dark:text-surface-300">{t('By class')}</p>
            {stats.byClass.length === 0 ? (
              <p className="py-6 text-center text-sm text-surface-400">{t('No data yet')}</p>
            ) : (
              <ul className="space-y-2.5">
                {stats.byClass.map((c) => (
                  <li key={c.classId}>
                    <div className="mb-1 flex items-center justify-between text-sm">
                      <span className="truncate text-surface-600 dark:text-surface-300">{c.className ?? t('Class {id}', { id: c.classId })}</span>
                      <span className="text-surface-500">{pct(c.rate)} ({c.present}/{c.present + c.absent})</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-surface-100 dark:bg-surface-800">
                      <div className={`h-full rounded-full ${rateTone(c.rate)}`} style={{ width: `${(c.rate ?? 0) * 100}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="card">
              <p className="mb-3 flex items-center gap-1.5 text-sm font-medium text-red-600 dark:text-red-400"><AlertTriangle size={16} /> {t('At-risk students (≥20% absent)')}</p>
              {stats.atRisk.length === 0 ? (
                <p className="py-6 text-center text-sm text-surface-400">{t('No students currently at risk.')}</p>
              ) : (
                <ul className="divide-y divide-surface-100 dark:divide-surface-800">
                  {stats.atRisk.map((s) => (
                    <li key={s.studentId} className="flex items-center justify-between py-2 text-sm">
                      <span className="font-medium">{s.studentName ?? `#${s.studentId}`}</span>
                      <span className="text-red-600 dark:text-red-400">{t('{absent}/{total} absent ({rate}%)', { absent: s.absentCount, total: s.totalCount, rate: Math.round(s.rate * 100) })}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="card">
              <p className="mb-3 flex items-center gap-1.5 text-sm font-medium text-emerald-600 dark:text-emerald-400"><Award size={16} /> {t('Perfect attendance')}</p>
              {stats.perfectAttendance.length === 0 ? (
                <p className="py-6 text-center text-sm text-surface-400">{t('No one qualifies yet.')}</p>
              ) : (
                <ul className="divide-y divide-surface-100 dark:divide-surface-800">
                  {stats.perfectAttendance.map((s) => (
                    <li key={s.studentId} className="flex items-center justify-between py-2 text-sm">
                      <span className="font-medium">{s.studentName ?? `#${s.studentId}`}</span>
                      <span className="text-emerald-600 dark:text-emerald-400">{plural(s.totalCount, { one: '{count} session', other: '{count} sessions' })}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function JustifyModal({ entry, onClose, onSaved }: { entry: AttendanceHistoryEntry; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { t, formatDate } = useI18n();
  const [justifiedFlag, setJustifiedFlag] = useState(entry.justified);
  const [notes, setNotes] = useState(entry.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await apiUpdateRecord(entry.sessionId, entry.studentId, { justified: justifiedFlag, notes: notes.trim() || null });
      await onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{entry.studentName ?? `#${entry.studentId}`}</h2>
          <button onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <p className="text-xs text-surface-500">
          {entry.className ?? '—'} · {formatDate(entry.date, { month: 'short', day: 'numeric' })}
        </p>
        <label className="flex items-center gap-2 text-sm text-surface-700 dark:text-surface-300">
          <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={justifiedFlag} onChange={(e) => setJustifiedFlag(e.target.checked)} />
          {t('Justified absence')}
        </label>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Notes')} <span className="text-surface-400">{t('(optional)')}</span></label>
          <textarea className="field" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t("e.g. Doctor's certificate provided")} />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>{t('Cancel')}</button>
          <button className="btn-primary" onClick={save} disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {saving ? t('Saving…') : t('Save')}
          </button>
        </div>
      </div>
    </div>,
    modalHost(),
  );
}
