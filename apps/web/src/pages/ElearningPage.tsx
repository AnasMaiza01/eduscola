import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { modalHost } from '../components/ui/Modal';
import {
  LayoutDashboard,
  BookOpen,
  ClipboardList,
  Award,
  Settings,
  Loader2,
  RefreshCw,
  ExternalLink,
  Trash2,
  Users,
  CloudOff,
  CheckCircle2,
  XCircle,
  PlugZap,
} from 'lucide-react';
import {
  apiLmsConfig,
  apiLmsMappings,
  apiLmsPending,
  apiLmsSync,
  apiLmsUpsertMapping,
  apiLmsDeleteMapping,
  apiElearningDashboard,
  apiElearningMyCourses,
  apiElearningCourses,
  apiElearningPendingCourses,
  apiElearningDeleteCourseMapping,
  apiElearningSyncCourses,
  apiElearningEnrollments,
  apiElearningSyncEnrollments,
  apiElearningAssignments,
  apiElearningGrades,
  apiElearningSyncGrades,
  apiElearningLaunch,
  apiElearningTestConnection,
  apiElearningLogs,
  LmsMapping,
  LmsPendingUser,
  LmsCourseMapping,
  LmsPendingCourse,
  LmsEnrollmentMapping,
  LmsDashboard,
  LmsSyncLog,
  MoodleAssignment,
  MoodleGradeItem,
} from '../api';
import { useToast } from '../toast';

/**
 * E-Learning (/dashboard/elearning) — Moodle sync control panel. Admin-only
 * (the page it replaces, /dashboard/lms, was already Admin-only in practice —
 * see the module's doc comments for why). NOT single sign-on: "Open in
 * Moodle" is a plain deep link (course/view.php?id=…), not an LTI launch —
 * see ElearningController's doc comment for why real SSO isn't implemented
 * here (Moodle's REST web services cannot establish a browser session by
 * themselves; that needs a full LTI 1.3 tool registration this environment
 * has no live Moodle to register against and verify).
 */

const STATUS_CLS: Record<string, string> = {
  pending: 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  synced: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  failed: 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300',
};

type Tab = 'dashboard' | 'courses' | 'assignments' | 'grades' | 'admin';
const TABS: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
  { key: 'dashboard', label: 'Tableau de bord', icon: <LayoutDashboard size={16} /> },
  { key: 'courses', label: 'Cours', icon: <BookOpen size={16} /> },
  { key: 'assignments', label: 'Assignments', icon: <ClipboardList size={16} /> },
  { key: 'grades', label: 'Notes', icon: <Award size={16} /> },
  { key: 'admin', label: 'Administration', icon: <Settings size={16} /> },
];

export function ElearningPage() {
  const [tab, setTab] = useState<Tab>('dashboard');
  const [configured, setConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    apiLmsConfig().then((c) => setConfigured(c.configured)).catch(() => setConfigured(false));
  }, []);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">E-Learning</h1>
        <p className="mt-1 text-surface-500">Course, enrollment and grade sync with the connected e-learning platform.</p>
      </div>

      {configured === false && (
        <div className="flex items-center gap-2 rounded-xl border border-dashed border-surface-300 p-4 text-sm text-surface-500 dark:border-surface-700">
          <CloudOff size={18} /> No e-learning platform connected — configure the LMS connection on the server. Mappings can still be prepared below.
        </div>
      )}

      <div className="flex flex-wrap gap-1 border-b border-surface-200 dark:border-surface-800">
        {TABS.map((tb) => (
          <button
            key={tb.key}
            onClick={() => setTab(tb.key)}
            className={'flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition ' + (tab === tb.key ? 'border-brand-600 text-brand-700 dark:text-brand-300' : 'border-transparent text-surface-500 hover:text-surface-800 dark:hover:text-surface-200')}
          >
            {tb.icon} {tb.label}
          </button>
        ))}
      </div>
      {tab === 'dashboard' && <DashboardTab />}
      {tab === 'courses' && <CoursesTab configured={!!configured} />}
      {tab === 'assignments' && <AssignmentsTab />}
      {tab === 'grades' && <GradesTab configured={!!configured} />}
      {tab === 'admin' && <AdminTab configured={!!configured} />}
    </div>
  );
}

/* ============================ 1. Tableau de bord ============================ */

function DashboardTab() {
  const toast = useToast();
  const [dashboard, setDashboard] = useState<LmsDashboard | null>(null);
  const [courses, setCourses] = useState<LmsCourseMapping[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([apiElearningDashboard(), apiElearningMyCourses()])
      .then(([d, c]) => { setDashboard(d); setCourses(c); })
      .catch((e) => toast((e as Error).message, 'error'))
      .finally(() => setLoading(false));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function open(classId: string) {
    try {
      const { url } = await apiElearningLaunch(classId);
      window.open(url, '_blank', 'noopener');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  if (loading) return <div className="card flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>;
  if (!dashboard) return null;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="card"><p className="text-sm text-surface-500">Users synced</p><p className="mt-2 text-2xl font-bold">{dashboard.users.synced}<span className="text-sm font-normal text-surface-400"> / {dashboard.users.total}</span></p></div>
        <div className="card"><p className="text-sm text-surface-500">Courses synced</p><p className="mt-2 text-2xl font-bold">{dashboard.courses.synced}<span className="text-sm font-normal text-surface-400"> / {dashboard.courses.total}</span></p></div>
        <div className="card"><p className="text-sm text-surface-500">Enrollments synced</p><p className="mt-2 text-2xl font-bold">{dashboard.enrollments.synced}<span className="text-sm font-normal text-surface-400"> / {dashboard.enrollments.total}</span></p></div>
        <div className="card"><p className="text-sm text-surface-500">Grades imported</p><p className="mt-2 text-2xl font-bold text-brand-700 dark:text-brand-300">{dashboard.gradesSynced}</p></div>
      </div>

      <div className="card p-0 overflow-hidden">
        <div className="border-b border-surface-200 p-4 dark:border-surface-800">
          <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">Courses</h3>
        </div>
        {courses.length === 0 ? (
          <p className="py-8 text-center text-sm text-surface-400">No courses synced yet — go to the Cours tab.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                  <th className="px-4 py-2">Class</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {courses.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-2 font-medium">{c.className ?? c.classId}</td>
                    <td className="px-4 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLS[c.syncStatus]}`}>{c.syncStatus}</span></td>
                    <td className="px-4 py-2 text-right">
                      {c.syncStatus === 'synced' && (
                        <button className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10" onClick={() => open(c.classId)}>
                          <ExternalLink size={13} /> Open course
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card space-y-2">
        <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">Recent activity</h3>
        {dashboard.recentLogs.length === 0 ? (
          <p className="text-sm text-surface-400">No sync activity yet.</p>
        ) : (
          <ul className="divide-y divide-surface-100 text-sm dark:divide-surface-800">
            {dashboard.recentLogs.map((l) => (
              <li key={l.id} className="flex items-center justify-between py-2">
                <span className="flex items-center gap-2">
                  {l.status === 'success' ? <CheckCircle2 size={14} className="text-emerald-500" /> : <XCircle size={14} className="text-red-500" />}
                  <span className="capitalize">{l.type}</span> {l.action}
                </span>
                <span className="text-xs text-surface-400">{new Date(l.createdAt).toLocaleString()}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/* ============================ 2. Cours ============================ */

function CoursesTab({ configured }: { configured: boolean }) {
  const toast = useToast();
  const [courses, setCourses] = useState<LmsCourseMapping[]>([]);
  const [pending, setPending] = useState<LmsPendingCourse[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [managing, setManaging] = useState<LmsCourseMapping | null>(null);

  async function reload() {
    setLoading(true);
    try {
      const [c, p] = await Promise.all([apiElearningCourses(), apiElearningPendingCourses()]);
      setCourses(c);
      setPending(p);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function syncAll() {
    setSyncing(true);
    try {
      const r = await apiElearningSyncCourses();
      toast(`Synced ${r.synced}/${r.total}${r.failed.length ? ` — ${r.failed.length} failed` : ''}`, r.failed.length ? 'error' : 'success');
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSyncing(false);
    }
  }

  async function remove(c: LmsCourseMapping) {
    if (!window.confirm(`Remove the e-learning mapping for "${c.className ?? c.classId}"?`)) return;
    try { await apiElearningDeleteCourseMapping(c.id); await reload(); } catch (e) { toast((e as Error).message, 'error'); }
  }

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-surface-500">{pending.length} class{pending.length === 1 ? '' : 'es'} not yet on the e-learning platform.</p>
        <button
          className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
          onClick={syncAll}
          disabled={!configured || syncing || pending.length === 0}
          title={configured ? 'Create e-learning courses for pending classes' : 'Configure the LMS connection first'}
        >
          {syncing ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />} Sync courses
        </button>
      </div>

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>
        ) : courses.length === 0 ? (
          <p className="py-12 text-center text-sm text-surface-400">No course mappings yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                  <th className="px-4 py-2">Class</th>
                  <th className="px-4 py-2">Remote course</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {courses.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-2 font-medium">{c.className ?? c.classId}</td>
                    <td className="px-4 py-2 text-surface-500">{c.shortname ?? '—'}{c.error && <p className="text-xs text-red-500">{c.error}</p>}</td>
                    <td className="px-4 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLS[c.syncStatus]}`}>{c.syncStatus}</span></td>
                    <td className="px-4 py-2">
                      <div className="flex justify-end gap-1">
                        {c.syncStatus === 'synced' && (
                          <button className="rounded-lg px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10" onClick={() => setManaging(c)}>
                            <Users size={13} className="mr-1 inline" /> Enrollments
                          </button>
                        )}
                        <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" onClick={() => remove(c)}><Trash2 size={15} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {managing && <EnrollmentsModal course={managing} configured={configured} onClose={() => setManaging(null)} />}
    </div>
  );
}

function EnrollmentsModal({ course, configured, onClose }: { course: LmsCourseMapping; configured: boolean; onClose: () => void }) {
  const toast = useToast();
  const [enrollments, setEnrollments] = useState<LmsEnrollmentMapping[] | null>(null);
  const [syncing, setSyncing] = useState(false);

  const reload = () => apiElearningEnrollments(course.classId).then(setEnrollments).catch((e) => toast((e as Error).message, 'error'));
  useEffect(() => { reload(); }, [course.classId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  async function syncAll() {
    setSyncing(true);
    try {
      const r = await apiElearningSyncEnrollments(course.classId);
      toast(`Enrolled ${r.synced}/${r.total}${r.failed.length ? ` — ${r.failed.length} failed` : ''}`, r.failed.length ? 'error' : 'success');
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSyncing(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="flex max-h-[80vh] w-full max-w-lg flex-col gap-3 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">Enrollments — {course.className ?? course.classId}</h2>
          <button className="rounded-lg px-3 py-1.5 text-sm text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>Close</button>
        </div>
        <button
          className="flex items-center justify-center gap-2 self-start rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
          onClick={syncAll}
          disabled={!configured || syncing}
        >
          {syncing ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />} Sync enrollments
        </button>
        <div className="overflow-y-auto rounded-lg border border-surface-200 dark:border-surface-800">
          {enrollments === null ? (
            <div className="flex items-center justify-center gap-2 py-8 text-surface-400"><Loader2 size={16} className="animate-spin" /></div>
          ) : enrollments.length === 0 ? (
            <p className="p-4 text-center text-sm text-surface-400">No roster mapped yet — sync users first, then click "Sync enrollments".</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                  {enrollments.map((e) => (
                    <tr key={e.id}>
                      <td className="px-3 py-2">{e.localEmail}<span className="ml-1 text-xs text-surface-400">({e.role})</span>{e.error && <p className="text-xs text-red-500">{e.error}</p>}</td>
                      <td className="px-3 py-2 text-right"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLS[e.syncStatus]}`}>{e.syncStatus}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>,
    modalHost(),
  );
}

/* ============================ 3. Assignments ============================ */

function AssignmentsTab() {
  const toast = useToast();
  const [courses, setCourses] = useState<LmsCourseMapping[]>([]);
  const [classId, setClassId] = useState('');
  const [assignments, setAssignments] = useState<MoodleAssignment[] | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    apiElearningCourses().then((c) => setCourses(c.filter((x) => x.syncStatus === 'synced'))).catch(() => setCourses([]));
  }, []);

  async function load(id: string) {
    setClassId(id);
    setAssignments(null);
    if (!id) return;
    setLoading(true);
    try {
      setAssignments(await apiElearningAssignments(id));
    } catch (e) {
      toast((e as Error).message, 'error');
      setAssignments([]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <select className="field max-w-sm" value={classId} onChange={(e) => load(e.target.value)}>
        <option value="">Select a synced course…</option>
        {courses.map((c) => <option key={c.classId} value={c.classId}>{c.className ?? c.classId}</option>)}
      </select>
      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>
        ) : !classId ? (
          <p className="py-12 text-center text-sm text-surface-400">Pick a course to see its assignments.</p>
        ) : assignments && assignments.length === 0 ? (
          <p className="py-12 text-center text-sm text-surface-400">No assignments in this course.</p>
        ) : assignments ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                  <th className="px-4 py-2">Assignment</th>
                  <th className="px-4 py-2">Due date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {assignments.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-2 font-medium">{a.name}</td>
                    <td className="px-4 py-2 text-surface-500">{a.duedate ? new Date(a.duedate * 1000).toLocaleString() : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* ============================ 4. Notes (Grades) ============================ */

function GradesTab({ configured }: { configured: boolean }) {
  const toast = useToast();
  const [courses, setCourses] = useState<LmsCourseMapping[]>([]);
  const [classId, setClassId] = useState('');
  const [roster, setRoster] = useState<LmsEnrollmentMapping[]>([]);
  const [studentEmail, setStudentEmail] = useState('');
  const [items, setItems] = useState<MoodleGradeItem[] | null>(null);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    apiElearningCourses().then((c) => setCourses(c.filter((x) => x.syncStatus === 'synced'))).catch(() => setCourses([]));
  }, []);

  async function loadCourse(id: string) {
    setClassId(id);
    setItems(null);
    setStudentEmail('');
    setRoster([]);
    if (!id) return;
    try {
      const enrollments = await apiElearningEnrollments(id);
      setRoster(enrollments.filter((e) => e.role === 'student' && e.syncStatus === 'synced'));
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  async function loadGrades(email: string) {
    setStudentEmail(email);
    setItems(null);
    if (!email || !classId) return;
    try {
      setItems(await apiElearningGrades(classId, email));
    } catch (e) {
      toast((e as Error).message, 'error');
      setItems([]);
    }
  }

  async function syncGrades() {
    if (!classId) return;
    setSyncing(true);
    try {
      const r = await apiElearningSyncGrades(classId);
      toast(`Imported ${r.imported} grade(s)${r.failed.length ? ` — ${r.failed.length} failed` : ''}`, r.failed.length ? 'error' : 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-64">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Course</label>
          <select className="field" value={classId} onChange={(e) => loadCourse(e.target.value)}>
            <option value="">Select a synced course…</option>
            {courses.map((c) => <option key={c.classId} value={c.classId}>{c.className ?? c.classId}</option>)}
          </select>
        </div>
        <div className="w-64">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Student</label>
          <select className="field" value={studentEmail} onChange={(e) => loadGrades(e.target.value)} disabled={!classId}>
            <option value="">Select a student…</option>
            {roster.map((r) => <option key={r.id} value={r.localEmail}>{r.localEmail}</option>)}
          </select>
        </div>
        <button className="btn-primary" onClick={syncGrades} disabled={!configured || !classId || syncing}>
          {syncing ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <RefreshCw size={16} className="mr-1.5" />} Sync grades to EduScola
        </button>
      </div>
      <p className="text-xs text-surface-400">Importing writes new remote grade items into the student's EduScola grade history (category CC, or Exam when the item name suggests an exam). Re-running only imports items not already imported.</p>

      <div className="card p-0 overflow-hidden">
        {!classId || !studentEmail ? (
          <p className="py-12 text-center text-sm text-surface-400">Pick a course and a student to view their e-learning grades.</p>
        ) : items === null ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>
        ) : items.length === 0 ? (
          <p className="py-12 text-center text-sm text-surface-400">No grade items for this student yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                  <th className="px-4 py-2">Item</th>
                  <th className="px-4 py-2 text-right">Grade</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {items.filter((i) => i.itemtype === 'mod').map((i) => (
                  <tr key={i.id}>
                    <td className="px-4 py-2 font-medium">{i.itemname ?? '—'}</td>
                    <td className="px-4 py-2 text-right">{i.graderaw !== null ? `${i.graderaw} / ${i.grademax}` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/* ============================ 5. Administration ============================ */

function AdminTab({ configured }: { configured: boolean }) {
  const toast = useToast();
  const [pending, setPending] = useState<LmsPendingUser[]>([]);
  const [mappings, setMappings] = useState<LmsMapping[]>([]);
  const [logs, setLogs] = useState<LmsSyncLog[]>([]);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [logFilter, setLogFilter] = useState<'' | 'user' | 'course' | 'enrollment' | 'grade'>('');

  async function reload() {
    try {
      const [p, m] = await Promise.all([apiLmsPending(), apiLmsMappings()]);
      setPending(p);
      setMappings(m);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }
  async function reloadLogs() {
    try {
      setLogs(await apiElearningLogs(logFilter ? { type: logFilter } : undefined));
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }
  useEffect(() => { reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { reloadLogs(); }, [logFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  async function test() {
    setTesting(true);
    setTestResult(null);
    try {
      const r = await apiElearningTestConnection();
      setTestResult(r.ok ? `Connected — ${r.siteName ?? 'LMS'}` : `Failed: ${r.error}`);
    } catch (e) {
      setTestResult((e as Error).message);
    } finally {
      setTesting(false);
    }
  }

  async function syncAll() {
    setSyncing(true);
    try {
      const r = await apiLmsSync();
      toast(`Synced ${r.synced}/${r.total}${r.failed.length ? ` — ${r.failed.length} failed` : ''}`, r.failed.length ? 'error' : 'success');
      await reload();
      await reloadLogs();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSyncing(false);
    }
  }

  async function prepare(u: LmsPendingUser) {
    try { await apiLmsUpsertMapping({ localEmail: u.email, role: u.kind }); await reload(); } catch (e) { toast((e as Error).message, 'error'); }
  }
  async function remove(m: LmsMapping) {
    if (!window.confirm(`Remove the e-learning mapping for ${m.localEmail}?`)) return;
    try { await apiLmsDeleteMapping(m.id); await reload(); } catch (e) { toast((e as Error).message, 'error'); }
  }

  return (
    <div className="space-y-6">
      <div className="card space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">Connection</h3>
            <p className="text-xs text-surface-500">Configured through the LMS connection settings on the server (not editable here — same convention as the Mistral AI key and Teams credentials).</p>
          </div>
          <button className="flex items-center gap-2 rounded-lg border border-surface-200 px-3 py-2 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800" onClick={test} disabled={!configured || testing}>
            {testing ? <Loader2 size={15} className="animate-spin" /> : <PlugZap size={15} />} Test connection
          </button>
        </div>
        {testResult && <p className="text-sm">{testResult}</p>}
      </div>

      <div className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-surface-800 dark:text-surface-200"><Users size={15} /> User provisioning</h3>
          <button className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50" onClick={syncAll} disabled={!configured || syncing}>
            {syncing ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />} Sync all
          </button>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <div>
            <p className="mb-2 text-sm font-semibold text-surface-500">Not on the e-learning platform yet ({pending.length})</p>
            <div className="max-h-72 overflow-y-auto rounded-lg border border-surface-100 dark:border-surface-800">
              {pending.length === 0 ? (
                <p className="p-4 text-sm text-surface-400">Every teacher and student is mapped.</p>
              ) : (
                <ul className="divide-y divide-surface-100 text-sm dark:divide-surface-800">
                  {pending.map((u) => (
                    <li key={u.email} className="flex items-center justify-between px-3 py-2">
                      <span>{u.name} <span className="text-xs text-surface-400">({u.kind} · {u.email})</span></span>
                      <button onClick={() => prepare(u)} className="text-xs font-medium text-brand-600 hover:underline">Prepare mapping</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          <div>
            <p className="mb-2 text-sm font-semibold text-surface-500">Mappings ({mappings.length})</p>
            <div className="max-h-72 overflow-y-auto rounded-lg border border-surface-100 dark:border-surface-800">
              {mappings.length === 0 ? (
                <p className="p-4 text-sm text-surface-400">No mappings yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                      {mappings.map((m) => (
                        <tr key={m.id}>
                          <td className="px-3 py-2">{m.localEmail}{m.error && <p className="text-xs text-red-500">{m.error}</p>}</td>
                          <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLS[m.syncStatus]}`}>{m.syncStatus}</span></td>
                          <td className="px-3 py-2 text-right"><button onClick={() => remove(m)} className="rounded-lg p-1 text-surface-400 hover:text-red-600"><Trash2 size={13} /></button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="card space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">Sync logs</h3>
          <select className="field w-44" value={logFilter} onChange={(e) => setLogFilter(e.target.value as typeof logFilter)}>
            <option value="">All types</option>
            <option value="user">Users</option>
            <option value="course">Courses</option>
            <option value="enrollment">Enrollments</option>
            <option value="grade">Grades</option>
          </select>
        </div>
        <div className="max-h-96 overflow-y-auto rounded-lg border border-surface-200 dark:border-surface-800">
          {logs.length === 0 ? (
            <p className="p-4 text-center text-sm text-surface-400">No sync activity yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                    <th className="px-3 py-2">When</th>
                    <th className="px-3 py-2">Type</th>
                    <th className="px-3 py-2">Action</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                  {logs.map((l) => (
                    <tr key={l.id}>
                      <td className="px-3 py-2 text-xs text-surface-500">{new Date(l.createdAt).toLocaleString()}</td>
                      <td className="px-3 py-2 capitalize">{l.type}</td>
                      <td className="px-3 py-2">{l.action}</td>
                      <td className="px-3 py-2">
                        {l.status === 'success' ? <span className="text-emerald-600 dark:text-emerald-400">success</span> : <span className="text-red-600 dark:text-red-400">failed</span>}
                      </td>
                      <td className="px-3 py-2 text-xs text-surface-500">{l.error ?? (l.details ? JSON.stringify(l.details) : '—')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
