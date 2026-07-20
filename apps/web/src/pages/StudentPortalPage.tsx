import { useEffect, useState, ReactNode } from 'react';
import { BookMarked, Briefcase, CalendarClock, ClipboardList, CalendarCheck, FileText, Wallet, FileSpreadsheet, User, Target } from 'lucide-react';
import {
  apiStudentMe, apiStudentClasses, apiStudentSchedule, apiStudentGrades, apiStudentAttendance, apiStudentPayments, apiStudentExams, apiStudentMyCompetencies, apiMyInternships, apiStudentMyDocuments, apiStudentRequestDocument, apiListDocumentTypes,
  Student, ClassItem, TimetableSlot, Grade, AttendanceSession, Payment, Exam, StudentCompetency, Internship, DocumentRequest, DocumentType, weightedAverage,
  portalTabFeature,
} from '../api';
import { useSubscription } from '../subscription';
import { PortalHeader, TabBar, Panel, Table, Row, Stat, PortalError } from './TeacherPortalPage';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const money = (n: number) => `${n.toFixed(2)} DT`;

type Tab = 'classes' | 'schedule' | 'grades' | 'attendance' | 'payments' | 'exams' | 'internships' | 'documents' | 'competencies';
const BASE_TABS: Array<{ key: Tab; label: string; icon: ReactNode }> = [
  { key: 'classes', label: 'My Classes', icon: <BookMarked size={16} /> },
  { key: 'schedule', label: 'My Schedule', icon: <CalendarClock size={16} /> },
  { key: 'grades', label: 'My Grades', icon: <ClipboardList size={16} /> },
  { key: 'attendance', label: 'My Attendance', icon: <CalendarCheck size={16} /> },
  { key: 'payments', label: 'My Payments', icon: <Wallet size={16} /> },
  { key: 'exams', label: 'My Exams', icon: <FileSpreadsheet size={16} /> },
  { key: 'internships', label: 'My Internships', icon: <Briefcase size={16} /> },
  { key: 'documents', label: 'My Documents', icon: <FileText size={16} /> },
];

export function StudentPortalPage() {
  const { hasFeature } = useSubscription();
  const [student, setStudent] = useState<Student | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Each tab is its own grantable feature (portal.student.<tab>), so an Admin can
  // hide e.g. Payments from the Student role — see MANAGEABLE_FEATURES.
  const ALL_TABS = hasFeature('iso') ? [...BASE_TABS, { key: 'competencies' as Tab, label: 'My Competencies', icon: <Target size={16} /> }] : BASE_TABS;
  const TABS = ALL_TABS.filter((t) => hasFeature(portalTabFeature('student', t.key)));
  const [tab, setTab] = useState<Tab>(TABS[0]?.key ?? 'classes');

  useEffect(() => { apiStudentMe().then((r) => setStudent(r.student)).catch((e) => setError((e as Error).message)); }, []);
  // Permissions arrive asynchronously: once they do, snap off any tab the role
  // turns out not to be granted (otherwise the default tab would 403).
  const tabKeys = TABS.map((t) => t.key).join(',');
  useEffect(() => {
    if (TABS.length > 0 && !TABS.some((t) => t.key === tab)) setTab(TABS[0].key);
  }, [tabKeys]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <PortalError title="Student Portal" message={error} />;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PortalHeader icon={<User size={22} />} title="Student Portal" subtitle={student ? `Welcome, ${student.name}` : 'Loading…'} />
      <TabBar tabs={TABS} active={tab} onChange={(t) => setTab(t as Tab)} />
      {tab === 'classes' && <ClassesTab />}
      {tab === 'schedule' && <ScheduleTab />}
      {tab === 'grades' && <GradesTab />}
      {tab === 'attendance' && <AttendanceTab />}
      {tab === 'payments' && <PaymentsTab />}
      {tab === 'exams' && <ExamsTab />}
      {tab === 'internships' && <InternshipsTab />}
      {tab === 'documents' && <DocumentsTab />}
      {tab === 'competencies' && <CompetenciesTab />}
    </div>
  );
}

function InternshipsTab() {
  const [rows, setRows] = useState<Internship[] | null>(null);
  useEffect(() => { apiMyInternships('student').then(setRows).catch(() => setRows([])); }, []);
  return (
    <Panel data={rows} empty="No internships recorded.">
      {(list: Internship[]) => (
        <Table head={['Company', 'Subject', 'Supervisor', 'Period', 'Status', 'Evaluation']}>
          {list.map((i) => (
            <Row key={i.id} cells={[
              i.company,
              i.subject,
              i.supervisorTeacherName ?? '—',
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

function DocumentsTab() {
  const [rows, setRows] = useState<DocumentRequest[] | null>(null);
  const [types, setTypes] = useState<DocumentType[]>([]);
  const [typeId, setTypeId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reload = () => apiStudentMyDocuments().then(setRows).catch(() => setRows([]));
  useEffect(() => {
    reload();
    apiListDocumentTypes().then(setTypes).catch(() => undefined);
  }, []);
  async function request() {
    if (!typeId) return;
    setBusy(true);
    setError(null);
    try {
      await apiStudentRequestDocument(typeId);
      setTypeId('');
      reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
        <span className="text-sm font-medium">Request a document:</span>
        <select value={typeId} onChange={(e) => setTypeId(e.target.value)} className="rounded-lg border border-surface-200 px-3 py-1.5 text-sm dark:border-surface-700 dark:bg-surface-800">
          <option value="">Select…</option>
          {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <button onClick={request} disabled={!typeId || busy} className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
          Request
        </button>
        {error && <span className="text-sm text-red-600">{error}</span>}
      </div>
      <Panel data={rows} empty="No documents requested yet.">
        {(list: DocumentRequest[]) => (
          <Table head={['Document', 'Status', 'Signature', 'Requested']}>
            {list.map((r) => (
              <Row key={r.id} cells={[
                r.typeName,
                r.status,
                r.requiresSignature ? (r.signedBy ? `signed by ${r.signedBy}` : 'awaiting signature') : '—',
                new Date(r.createdAt).toLocaleDateString(),
              ]} />
            ))}
          </Table>
        )}
      </Panel>
    </div>
  );
}

function CompetenciesTab() {
  const [rows, setRows] = useState<StudentCompetency[] | null>(null);
  useEffect(() => { apiStudentMyCompetencies().then(setRows).catch(() => setRows([])); }, []);
  const LEVEL_CLS: Record<string, string> = {
    'not-assessed': 'bg-surface-100 text-surface-500 dark:bg-surface-800',
    beginner: 'bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300',
    intermediate: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
    advanced: 'bg-violet-50 text-violet-700 dark:bg-violet-500/10 dark:text-violet-300',
    expert: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  };
  return (
    <Panel data={rows} empty="No competencies assessed yet.">
      {(list: StudentCompetency[]) => (
        <Table head={['Competency', 'Level', 'Assessed by', 'Date']}>
          {list.map((c) => (
            <tr key={c.competencyId} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
              <td className="px-4 py-3 font-medium">{c.competencyName ?? `#${c.competencyId}`}</td>
              <td className="px-4 py-3"><span className={`inline-block rounded-md px-2 py-0.5 text-xs font-semibold ${LEVEL_CLS[c.level]}`}>{c.level}</span></td>
              <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{c.assessedBy ?? '—'}</td>
              <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{c.assessedAt?.slice(0, 10) ?? '—'}</td>
            </tr>
          ))}
        </Table>
      )}
    </Panel>
  );
}

function ClassesTab() {
  const [rows, setRows] = useState<ClassItem[] | null>(null);
  useEffect(() => { apiStudentClasses().then((r) => setRows(r.classes)).catch(() => setRows([])); }, []);
  return (
    <Panel data={rows} empty="You are not enrolled in any classes.">
      {(list: ClassItem[]) => (
        <Table head={['Class', 'Course', 'Teacher', 'Room']}>
          {list.map((c) => (<Row key={c.id} cells={[c.name, c.course_name ?? '—', c.teacher_name ?? '—', c.room]} />))}
        </Table>
      )}
    </Panel>
  );
}
function ScheduleTab() {
  const [rows, setRows] = useState<TimetableSlot[] | null>(null);
  useEffect(() => { apiStudentSchedule().then((r) => setRows(r.slots)).catch(() => setRows([])); }, []);
  return (
    <Panel data={rows} empty="No timetable slots.">
      {(list: TimetableSlot[]) => (
        <Table head={['Day', 'Time', 'Class', 'Teacher', 'Room']}>
          {list.map((s) => (<Row key={s.id} cells={[DAYS[s.dayOfWeek] ?? s.dayOfWeek, `${s.startTime}–${s.endTime}`, s.className ?? '—', s.teacherName ?? '—', s.roomName ?? '—']} />))}
        </Table>
      )}
    </Panel>
  );
}
function GradesTab() {
  const [rows, setRows] = useState<Grade[] | null>(null);
  useEffect(() => { apiStudentGrades().then((r) => setRows(r.grades)).catch(() => setRows([])); }, []);
  const avg = rows && rows.length ? weightedAverage(rows) : null;
  return (
    <div className="space-y-4">
      {avg !== null && <Stat label="Overall weighted average" value={avg.toFixed(2)} tone="text-brand-700 dark:text-brand-300" />}
      <Panel data={rows} empty="No grades yet.">
        {(list: Grade[]) => (
          <Table head={['Class', 'Course', 'Type', 'Value', 'Coef', 'Date']}>
            {list.map((g) => (<Row key={g.id} cells={[g.class_name ?? '—', g.course_name ?? '—', g.type ?? '—', g.value, g.coefficient, g.date?.slice(0, 10) ?? '—']} />))}
          </Table>
        )}
      </Panel>
    </div>
  );
}
function AttendanceTab() {
  const [rows, setRows] = useState<AttendanceSession[] | null>(null);
  useEffect(() => { apiStudentAttendance().then((r) => setRows(r.sessions)).catch(() => setRows([])); }, []);
  return (
    <Panel data={rows} empty="No attendance records.">
      {(list: AttendanceSession[]) => (
        <Table head={['Class', 'Date', 'Status']}>
          {list.map((s) => {
            const mine = s.records[0];
            return <Row key={s.id} cells={[s.className ?? '—', s.date, mine ? mine.status : '—']} />;
          })}
        </Table>
      )}
    </Panel>
  );
}
function PaymentsTab() {
  const [rows, setRows] = useState<Payment[] | null>(null);
  useEffect(() => { apiStudentPayments().then((r) => setRows(r.payments)).catch(() => setRows([])); }, []);
  return (
    <Panel data={rows} empty="No payments on record.">
      {(list: Payment[]) => (
        <Table head={['Description', 'Amount', 'Due', 'Status']}>
          {list.map((p) => (<Row key={p.id} cells={[p.description ?? 'Payment', money(p.amount), p.dueDate, p.status]} />))}
        </Table>
      )}
    </Panel>
  );
}
function ExamsTab() {
  const [rows, setRows] = useState<Exam[] | null>(null);
  useEffect(() => { apiStudentExams().then((r) => setRows(r.exams)).catch(() => setRows([])); }, []);
  return (
    <Panel data={rows} empty="No upcoming exams.">
      {(list: Exam[]) => (
        <Table head={['Exam', 'Class', 'Date', 'Time', 'Room']}>
          {list.map((e) => (<Row key={e.id} cells={[e.name, e.className ?? '—', e.date, `${e.startTime}–${e.endTime}`, e.room ?? '—']} />))}
        </Table>
      )}
    </Panel>
  );
}
