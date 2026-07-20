import { useEffect, useState, ReactNode } from 'react';
import { Loader2, BookMarked, Briefcase, CalendarClock, Play, Square, Timer, Users, FileSpreadsheet, ClipboardList, CalendarCheck, Banknote, GraduationCap } from 'lucide-react';
import {
  apiTeacherMe, apiTeacherClasses, apiTeacherStudents, apiTeacherSchedule, apiTeacherExams, apiTeacherGrades, apiTeacherAttendanceToday, apiTeacherHonoraires, apiMyInternships, apiMyTeacherSessions, apiMySessionClock,
  Teacher, ClassItem, Student, TimetableSlot, Exam, Grade, AttendanceSession, TeacherPayment, TeacherPaymentSummary, Internship, TeacherSession,
  portalTabFeature,
} from '../api';
import { useSubscription } from '../subscription';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const money = (n: number) => `${n.toFixed(2)} DT`;

type Tab = 'classes' | 'schedule' | 'students' | 'exams' | 'grades' | 'attendance' | 'honoraires' | 'internships' | 'sessions';
const ALL_TABS: Array<{ key: Tab; label: string; icon: ReactNode }> = [
  { key: 'classes', label: 'My Classes', icon: <BookMarked size={16} /> },
  { key: 'schedule', label: 'My Schedule', icon: <CalendarClock size={16} /> },
  { key: 'students', label: 'My Students', icon: <Users size={16} /> },
  { key: 'exams', label: 'My Exams', icon: <FileSpreadsheet size={16} /> },
  { key: 'grades', label: 'Grades', icon: <ClipboardList size={16} /> },
  { key: 'attendance', label: "Today's Attendance", icon: <CalendarCheck size={16} /> },
  { key: 'honoraires', label: 'My Honoraires', icon: <Banknote size={16} /> },
  { key: 'internships', label: 'My Internships', icon: <Briefcase size={16} /> },
  { key: 'sessions', label: 'My Sessions', icon: <Timer size={16} /> },
];

export function TeacherPortalPage() {
  const { hasFeature } = useSubscription();
  const [teacher, setTeacher] = useState<Teacher | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Each tab is its own grantable feature (portal.teacher.<tab>) — an Admin can
  // hide individual tabs per role from the Roles page.
  const TABS = ALL_TABS.filter((t) => hasFeature(portalTabFeature('teacher', t.key)));
  const [tab, setTab] = useState<Tab>(TABS[0]?.key ?? 'classes');

  useEffect(() => {
    apiTeacherMe().then((r) => setTeacher(r.teacher)).catch((e) => setError((e as Error).message));
  }, []);
  // Permissions arrive asynchronously — snap off any tab that isn't granted.
  const tabKeys = TABS.map((t) => t.key).join(',');
  useEffect(() => {
    if (TABS.length > 0 && !TABS.some((t) => t.key === tab)) setTab(TABS[0].key);
  }, [tabKeys]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <PortalError title="Teacher Portal" message={error} />;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PortalHeader icon={<GraduationCap size={22} />} title="Teacher Portal" subtitle={teacher ? `Welcome, ${teacher.name}` : 'Loading…'} />
      <TabBar tabs={TABS} active={tab} onChange={(t) => setTab(t as Tab)} />
      {tab === 'classes' && <ClassesTab />}
      {tab === 'schedule' && <ScheduleTab />}
      {tab === 'students' && <StudentsTab />}
      {tab === 'exams' && <ExamsTab />}
      {tab === 'grades' && <GradesTab />}
      {tab === 'attendance' && <AttendanceTab />}
      {tab === 'honoraires' && <HonorairesTab />}
      {tab === 'internships' && <InternshipsTab />}
      {tab === 'sessions' && <SessionsTab />}
    </div>
  );
}

function InternshipsTab() {
  const [rows, setRows] = useState<Internship[] | null>(null);
  useEffect(() => { apiMyInternships('teacher').then(setRows).catch(() => setRows([])); }, []);
  return (
    <Panel data={rows} empty="No supervised internships.">
      {(list: Internship[]) => (
        <Table head={['Student', 'Company', 'Subject', 'Period', 'Status', 'Evaluation']}>
          {list.map((i) => (
            <Row key={i.id} cells={[
              i.studentName ?? i.studentId,
              i.company,
              i.subject,
              `${i.startDate} → ${i.endDate}`,
              i.status,
              i.evaluationGrade !== null ? `${i.evaluationGrade}/20${i.validated ? ' ✓' : ''}` : '—',
            ]} />
          ))}
        </Table>
      )}
    </Panel>
  );
}

/** My teaching sessions with the live start/end clock. */
function SessionsTab() {
  const [rows, setRows] = useState<TeacherSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = () => apiMyTeacherSessions().then(setRows).catch(() => setRows([]));
  useEffect(() => { reload(); }, []);
  async function clock(s: TeacherSession, action: 'start' | 'end') {
    setError(null);
    try {
      await apiMySessionClock(s.id, action);
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div className="space-y-3">
      {error && <p className="text-sm text-red-600">{error}</p>}
      <Panel data={rows} empty="No sessions planned for you.">
        {(list: TeacherSession[]) => (
          <Table head={['Date', 'Class', 'Planned', 'Type', 'Status', 'Hours', '']}>
            {list.map((s) => (
              <tr key={s.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                <td className="px-4 py-3 font-medium">{s.date}</td>
                <td className="px-4 py-3">{s.className ?? '—'}</td>
                <td className="px-4 py-3 text-xs">{s.plannedStart && s.plannedEnd ? `${s.plannedStart}–${s.plannedEnd}` : '—'}</td>
                <td className="px-4 py-3 text-xs uppercase">{s.sessionType}</td>
                <td className="px-4 py-3">{s.status}</td>
                <td className="px-4 py-3 text-xs font-semibold">{s.actualHours !== null ? `${s.actualHours}h` : '—'}</td>
                <td className="px-4 py-3 text-right">
                  {s.status === 'planned' && (
                    <button onClick={() => clock(s, 'start')} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-700">
                      <Play size={12} /> Start
                    </button>
                  )}
                  {s.status === 'in-progress' && (
                    <button onClick={() => clock(s, 'end')} className="inline-flex items-center gap-1 rounded-lg bg-brand-600 px-3 py-1 text-xs font-semibold text-white hover:bg-brand-700">
                      <Square size={12} /> End
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
    </div>
  );
}

function ClassesTab() {
  const [data, setData] = useState<ClassItem[] | null>(null);
  useEffect(() => { apiTeacherClasses().then((r) => setData(r.classes)).catch(() => setData([])); }, []);
  return (
    <Panel data={data} empty="No classes assigned.">
      {(rows: ClassItem[]) => (
        <Table head={['Class', 'Course', 'Room', 'Students']}>
          {rows.map((c) => (
            <Row key={c.id} cells={[c.name, c.course_name ?? '—', c.room, `${c.student_count}/${c.capacity}`]} />
          ))}
        </Table>
      )}
    </Panel>
  );
}

function ScheduleTab() {
  const [slots, setSlots] = useState<TimetableSlot[] | null>(null);
  useEffect(() => { apiTeacherSchedule().then((r) => setSlots(r.slots)).catch(() => setSlots([])); }, []);
  return (
    <Panel data={slots} empty="No timetable slots.">
      {(rows: TimetableSlot[]) => (
        <Table head={['Day', 'Time', 'Class', 'Room']}>
          {rows.map((s) => (
            <Row key={s.id} cells={[DAYS[s.dayOfWeek] ?? s.dayOfWeek, `${s.startTime}–${s.endTime}`, s.className ?? '—', s.roomName ?? '—']} />
          ))}
        </Table>
      )}
    </Panel>
  );
}

function StudentsTab() {
  const [rows, setRows] = useState<Student[] | null>(null);
  useEffect(() => { apiTeacherStudents().then((r) => setRows(r.students)).catch(() => setRows([])); }, []);
  return (
    <Panel data={rows} empty="No students enrolled in your classes.">
      {(list: Student[]) => (
        <Table head={['Student', 'Email']}>
          {list.map((s) => (<Row key={s.id} cells={[s.name, s.email]} />))}
        </Table>
      )}
    </Panel>
  );
}

function ExamsTab() {
  const [rows, setRows] = useState<Exam[] | null>(null);
  useEffect(() => { apiTeacherExams().then((r) => setRows(r.exams)).catch(() => setRows([])); }, []);
  return (
    <Panel data={rows} empty="No exams scheduled.">
      {(list: Exam[]) => (
        <Table head={['Exam', 'Class', 'Date', 'Time', 'Room']}>
          {list.map((e) => (<Row key={e.id} cells={[e.name, e.className ?? '—', e.date, `${e.startTime}–${e.endTime}`, e.room ?? '—']} />))}
        </Table>
      )}
    </Panel>
  );
}

function GradesTab() {
  const [rows, setRows] = useState<Grade[] | null>(null);
  useEffect(() => { apiTeacherGrades().then((r) => setRows(r.grades)).catch(() => setRows([])); }, []);
  return (
    <Panel data={rows} empty="No grades recorded.">
      {(list: Grade[]) => (
        <Table head={['Student', 'Class', 'Type', 'Value', 'Coef']}>
          {list.map((g) => (<Row key={g.id} cells={[g.student_name ?? '—', g.class_name ?? '—', g.type ?? '—', g.value, g.coefficient]} />))}
        </Table>
      )}
    </Panel>
  );
}

function AttendanceTab() {
  const [rows, setRows] = useState<AttendanceSession[] | null>(null);
  useEffect(() => { apiTeacherAttendanceToday().then((r) => setRows(r.sessions)).catch(() => setRows([])); }, []);
  return (
    <Panel data={rows} empty="No sessions scheduled for today.">
      {(list: AttendanceSession[]) => (
        <Table head={['Class', 'Date', 'Present', 'Absent']}>
          {list.map((s) => (<Row key={s.id} cells={[s.className ?? '—', s.date, s.presentCount, s.absentCount]} />))}
        </Table>
      )}
    </Panel>
  );
}

function HonorairesTab() {
  const [data, setData] = useState<{ payments: TeacherPayment[]; summary: TeacherPaymentSummary } | null>(null);
  useEffect(() => { apiTeacherHonoraires().then(setData).catch(() => setData({ payments: [], summary: { totalUnpaid: 0, totalPaid: 0, pendingCount: 0 } })); }, []);
  if (!data) return <Loading />;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Unpaid" value={money(data.summary.totalUnpaid)} tone="text-red-600 dark:text-red-400" />
        <Stat label="Paid" value={money(data.summary.totalPaid)} tone="text-emerald-600 dark:text-emerald-400" />
        <Stat label="Pending" value={String(data.summary.pendingCount)} tone="text-amber-600 dark:text-amber-400" />
      </div>
      <Panel data={data.payments} empty="No honoraires recorded.">
        {(list: TeacherPayment[]) => (
          <Table head={['Period', 'Hours', 'Amount', 'Status']}>
            {list.map((p) => (<Row key={p.id} cells={[`${p.periodStart} → ${p.periodEnd}`, p.totalHours, money(p.amount), p.status]} />))}
          </Table>
        )}
      </Panel>
    </div>
  );
}

/* ---- shared portal UI (used by all three portals) ---- */

export function PortalHeader({ icon, title, subtitle }: { icon: ReactNode; title: string; subtitle: string }) {
  return (
    <div className="flex items-center gap-3">
      <div className="grid h-11 w-11 place-items-center rounded-xl bg-brand-600 text-white">{icon}</div>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <p className="text-surface-500">{subtitle}</p>
      </div>
    </div>
  );
}
export function TabBar({ tabs, active, onChange }: { tabs: Array<{ key: string; label: string; icon: ReactNode }>; active: string; onChange: (k: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1 border-b border-surface-200 dark:border-surface-800">
      {tabs.map((t) => (
        <button key={t.key} onClick={() => onChange(t.key)}
          className={'flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition ' + (active === t.key ? 'border-brand-600 text-brand-700 dark:text-brand-300' : 'border-transparent text-surface-500 hover:text-surface-800 dark:hover:text-surface-200')}>
          {t.icon} {t.label}
        </button>
      ))}
    </div>
  );
}
export function Loading() {
  return <div className="card flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>;
}
export function PortalError({ title, message }: { title: string; message: string }) {
  return (
    <div className="mx-auto max-w-lg">
      <PortalHeader icon={<GraduationCap size={22} />} title={title} subtitle="" />
      <div className="card mt-4 text-center text-sm text-surface-500">
        <p className="text-red-600 dark:text-red-400">{message}</p>
        <p className="mt-2">This portal shows data for the account whose email matches a teacher/student/parent record.</p>
      </div>
    </div>
  );
}
export function Panel<T>({ data, empty, children }: { data: T[] | null; empty: string; children: (rows: T[]) => ReactNode }) {
  if (data === null) return <Loading />;
  if (data.length === 0) return <div className="card py-12 text-center text-sm text-surface-500">{empty}</div>;
  return <div className="card p-0 overflow-hidden overflow-x-auto">{children(data)}</div>;
}
export function Table({ head, children }: { head: (string | number)[]; children: ReactNode }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
          {head.map((h, i) => (<th key={i} className="px-4 py-3 font-medium">{h}</th>))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}
export function Row({ cells }: { cells: (string | number | null)[] }) {
  return (
    <tr className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
      {cells.map((c, i) => (<td key={i} className={'px-4 py-3 ' + (i === 0 ? 'font-medium' : 'text-surface-600 dark:text-surface-300')}>{c ?? '—'}</td>))}
    </tr>
  );
}
export function Stat({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="card">
      <p className="text-sm text-surface-500">{label}</p>
      <p className={`mt-1 text-2xl font-bold ${tone}`}>{value}</p>
    </div>
  );
}
