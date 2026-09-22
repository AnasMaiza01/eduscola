import { useEffect, useMemo, useState, FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  CalendarCheck, Users2, CalendarClock, CalendarRange, FileSpreadsheet, MessageSquareWarning,
  X, Loader2, CheckCircle2, AlertTriangle,
  Search, Pencil, Trash2, ListFilter,
} from 'lucide-react';
import {
  apiListModules, apiListCourses, Course,
  apiListClasses, ClassItem, apiListTeachers, Teacher, apiListStudents, Student,
  apiAssignStudentsBatch,
  apiUpdateCourse,
  apiListSessions, apiCreateSession, apiMarkAttendance, AttendanceSession, apiAttendanceByStudent,
  apiListTeacherAttendance, apiMarkTeacherAttendance, TeacherAttendanceRecord, TeacherAttendanceStatus,
  apiListTimetable, apiCheckConflicts, TimetableSlot, ConflictCheck,
  apiListCalendarEvents, CalendarEvent,
  apiListComplaints, apiUpdateComplaint, Complaint, ComplaintStatus,
  apiListAllCourseTeachers, CourseTeacherAssignment, apiAssignCourseTeacher, apiRemoveCourseTeacher,
} from '../api';
import { StaffExams } from './ExamsPage';
import { useModuleLabel } from '../hooks/useModuleLabel';
import { useI18n } from '../i18n';
import { StudentAvatar } from '../components/StudentAvatar';
import { useStudentPhotos } from '../hooks/useStudentPhotos';
import { useToast } from '../toast';
import { useAcademicYear } from '../academic-year';
import { useSubscription } from '../subscription';
import { Overlay, Modal, ConfirmModal } from '../components/ui/Modal';
import { EntityPicker } from '../components/EntityPicker';
import { PageTabs } from '../components/ui/Tabs';

type Tab = 'absences' | 'affectation' | 'planning' | 'calendar' | 'exams' | 'complaints';

// "Structure académique" (Program → Modules → Courses, with a level-filtered
// accordion) was removed outright — not redesigned — at the user's explicit
// direction (feedback #418, and a later direct instruction confirming
// "remove completely... not redesign it"). It duplicated /dashboard/academics
// (AcademicsPage.tsx: the SAME Program → Semesters → Units → Modules →
// Courses hierarchy, same ProgramModal/ModuleModal/CourseModal, full CRUD),
// which is unaffected and remains the place to manage the curriculum
// structure. "Modules & Matières" (course-level detail: teacher, hours,
// régime, fiche matière) was likewise removed from THIS page at the user's
// direction (2026-09-18). Its FicheMatiereModal went with it, so the course
// fields it alone edited — objectives, acquis d'apprentissage, méthodes,
// bibliographie, ECTS/coefficient/heures — and the `course-sheet` PDF button
// now have no editor in the SPA; `GET /documents/pdf/course-sheet` is
// untouched server-side. Re-adding that editor means giving it a home of its
// own (CourseDetailPage is the obvious one), not restoring this tab.
const TABS: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
  { key: 'absences', label: 'Absences', icon: <CalendarCheck size={16} /> },
  { key: 'affectation', label: 'Affectation', icon: <Users2 size={16} /> },
  { key: 'planning', label: 'Planning des cours', icon: <CalendarClock size={16} /> },
  { key: 'calendar', label: 'Calendrier universitaire', icon: <CalendarRange size={16} /> },
  { key: 'exams', label: 'Examens/DS', icon: <FileSpreadsheet size={16} /> },
  { key: 'complaints', label: 'Réclamations', icon: <MessageSquareWarning size={16} /> },
];


export function PedagogiquesPage() {
  const { t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab') as Tab | null;
  const [tab, setTabState] = useState<Tab>(requestedTab && TABS.some((tb) => tb.key === requestedTab) ? requestedTab : 'absences');

  // ?tab=exams — deep link from the old standalone /dashboard/exams page,
  // redirected here for Admin (see ExamsRoute in App.tsx).
  function setTab(next: Tab) {
    setTabState(next);
    setSearchParams(next === 'absences' ? {} : { tab: next }, { replace: true });
  }
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Pédagogiques')}</h1>
        <p className="mt-1 text-surface-500">{t('Absences, assignments, planning and exams — in one place.')}</p>
      </div>
      {/*
        Eight tabs used to wrap onto two ragged rows on anything narrower than
        ~1400px (feedback #413 on this exact view: "messy tab navigation") and
        then became a scrollable row. They are now the shared left rail, which
        removes the problem outright on desktop and keeps the scrollable row on
        phones — see components/ui/Tabs.tsx.
      */}
      <PageTabs
        label="Pédagogiques"
        value={tab}
        onChange={setTab}
        tabs={TABS.map((tb) => ({ key: tb.key, label: t(tb.label), icon: tb.icon }))}
      >
        {tab === 'absences' && <AbsencesTab />}
        {tab === 'affectation' && <AffectationTab />}
        {tab === 'planning' && <PlanningTab />}
        {tab === 'calendar' && <CalendarTab />}
        {tab === 'exams' && <ExamsTabContent />}
        {tab === 'complaints' && <ComplaintsTab />}
      </PageTabs>
    </div>
  );
}

/* ======================== 1. Absences ======================== */

function AbsencesTab() {
  const { t } = useI18n();
  const [sub, setSub] = useState<'student' | 'teacher'>('student');
  return (
    <div className="space-y-4">
      <div className="flex gap-1 border-b border-surface-200 dark:border-surface-800">
        <button onClick={() => setSub('student')} className={'px-3 py-2 text-sm font-medium ' + (sub === 'student' ? 'border-b-2 border-brand-600 text-brand-700 dark:text-brand-300' : 'text-surface-500')}>{t('Student absences')}</button>
        <button onClick={() => setSub('teacher')} className={'px-3 py-2 text-sm font-medium ' + (sub === 'teacher' ? 'border-b-2 border-brand-600 text-brand-700 dark:text-brand-300' : 'text-surface-500')}>{t('Teacher absences')}</button>
      </div>
      {sub === 'student' ? <StudentAbsences /> : <TeacherAbsences />}
    </div>
  );
}

function StudentAbsences() {
  const { t } = useI18n();
  const toast = useToast();
  const { academicYearId } = useAcademicYear();
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [classId, setClassId] = useState('');
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState('');
  const [marking, setMarking] = useState<AttendanceSession | null>(null);
  const [absentIds, setAbsentIds] = useState<Set<string>>(new Set());
  const [roster, setRoster] = useState<Student[]>([]);
  // Faces for the roster being marked — a class-sized, bounded set.
  const rosterPhotos = useStudentPhotos(roster.map((s) => String(s.id)));
  const [reportStudentId, setReportStudentId] = useState('');
  const [reportSessions, setReportSessions] = useState<AttendanceSession[] | null>(null);
  const [students, setStudents] = useState<Student[]>([]);

  useEffect(() => { apiListClasses(academicYearId).then(setClasses).catch(() => undefined); apiListStudents({ academicYearId }).then(setStudents).catch(() => undefined); }, [academicYearId]);
  useEffect(() => { if (classId) apiListSessions({ classId, academicYearId }).then(setSessions).catch(() => setSessions([])); }, [classId, academicYearId]);

  async function onCreateSession(e: FormEvent) {
    e.preventDefault();
    if (!classId) return;
    try {
      const session = await apiCreateSession({ classId, date, academicYearId });
      setSessions((s) => [session, ...s]);
      const r = await apiListStudents({ classId, academicYearId });
      setRoster(r);
      setAbsentIds(new Set());
      setMarking(session);
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  async function onSaveMarks() {
    if (!marking) return;
    try {
      const presentIds = roster.map((s) => String(s.id)).filter((id) => !absentIds.has(id));
      await apiMarkAttendance(marking.id, presentIds);
      toast(t('Attendance recorded'), 'success');
      setMarking(null);
      if (classId) apiListSessions({ classId, academicYearId }).then(setSessions).catch(() => undefined);
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  async function onLoadReport() {
    if (!reportStudentId) return;
    setReportSessions(null);
    try { setReportSessions(await apiAttendanceByStudent(reportStudentId, { academicYearId })); } catch { setReportSessions([]); }
  }

  const reportAbsenceCount = useMemo(() => (reportSessions ?? []).reduce((n, s) => n + (s.records.find((r) => r.studentId === reportStudentId)?.status === 'absent' ? 1 : 0), 0), [reportSessions, reportStudentId]);

  return (
    <div className="space-y-6">
      <div className="card">
        <p className="mb-3 text-sm font-medium">{t('Record a session')}</p>
        <form onSubmit={onCreateSession} className="flex flex-wrap items-end gap-2">
          <div>
            <label className="mb-1 block text-xs text-surface-500">{t('Class')}</label>
            <select className="field w-auto" value={classId} onChange={(e) => setClassId(e.target.value)} required>
              <option value="">{t('Select a class')}</option>
              {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-surface-500">{t('Date')}</label>
            <input type="date" className="field w-auto" value={date} onChange={(e) => setDate(e.target.value)} required />
          </div>
          <input className="field w-48" placeholder={t('Reason (optional)')} value={reason} onChange={(e) => setReason(e.target.value)} />
          <button type="submit" className="btn-primary">{t('New session')}</button>
        </form>
        {sessions.length > 0 && (
          <ul className="mt-4 divide-y divide-surface-100 dark:divide-surface-800">
            {sessions.slice(0, 8).map((s) => (
              <li key={s.id} className="flex items-center justify-between py-2 text-sm">
                <span>{s.date} · {s.className ?? '—'}</span>
                <span className="flex items-center gap-2">
                  <span className="text-xs text-surface-400">{s.presentCount} {t('present')} / {s.absentCount} {t('absent')}</span>
                  <button onClick={async () => { setRoster(await apiListStudents({ classId: s.classId, academicYearId })); setAbsentIds(new Set(s.records.filter((r) => r.status === 'absent').map((r) => r.studentId))); setMarking(s); }} className="rounded-md px-2 py-0.5 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10">{t('Mark')}</button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card">
        <p className="mb-3 text-sm font-medium">{t('Per-student report')}</p>
        <div className="flex flex-wrap items-end gap-2">
          <select className="field w-64" value={reportStudentId} onChange={(e) => setReportStudentId(e.target.value)}>
            <option value="">{t('Select a student')}</option>
            {students.map((s) => (<option key={s.id} value={String(s.id)}>{s.name}</option>))}
          </select>
          <button className="btn-primary" onClick={onLoadReport} disabled={!reportStudentId}>{t('Load')}</button>
        </div>
        {reportSessions !== null && (
          <p className="mt-3 text-sm">
            <AlertTriangle size={14} className={`mr-1.5 inline ${reportAbsenceCount >= 3 ? 'text-red-500' : 'text-surface-400'}`} />
            {t('Total absences')}: <strong>{reportAbsenceCount}</strong> / {reportSessions.length} {t('sessions')}
          </p>
        )}
      </div>

      {marking && (
        <Overlay onClose={() => setMarking(null)}>
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold">{t('Mark attendance')} — {marking.date}</h2>
              <button onClick={() => setMarking(null)} className="text-surface-400 hover:text-surface-600"><X size={18} /></button>
            </div>
            <ul className="max-h-72 space-y-1 overflow-y-auto">
              {roster.map((s) => (
                <li key={s.id} className="flex items-center gap-2 py-0.5 text-sm">
                  <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={absentIds.has(String(s.id))} onChange={() => setAbsentIds((a) => { const n = new Set(a); const id = String(s.id); n.has(id) ? n.delete(id) : n.add(id); return n; })} />
                  <StudentAvatar name={s.name} photo={rosterPhotos[String(s.id)]} size="sm" />
                  {s.name} <span className="text-xs text-surface-400">{absentIds.has(String(s.id)) ? t('absent') : t('present')}</span>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setMarking(null)} className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800">{t('Cancel')}</button>
              <button onClick={onSaveMarks} className="btn-primary">{t('Save')}</button>
            </div>
          </div>
        </Overlay>
      )}
    </div>
  );
}

function TeacherAbsences() {
  const { t } = useI18n();
  const { academicYearId } = useAcademicYear();
  const toast = useToast();
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [records, setRecords] = useState<TeacherAttendanceRecord[] | null>(null);
  const [form, setForm] = useState({ teacherId: '', date: new Date().toISOString().slice(0, 10), status: 'absent' as TeacherAttendanceStatus, justification: '', classId: '', replacementTeacherId: '' });

  async function reload() {
    try { setRecords(await apiListTeacherAttendance()); } catch { setRecords([]); }
  }
  // Teachers are not per-year (no year column, by design); classes are.
  useEffect(() => { apiListTeachers({ academicYearId }).then(setTeachers).catch(() => undefined); apiListClasses(academicYearId).then(setClasses).catch(() => undefined); reload(); }, [academicYearId]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!form.teacherId) return;
    try {
      await apiMarkTeacherAttendance({
        teacherId: form.teacherId, date: form.date, status: form.status,
        justification: form.justification || undefined, classId: form.classId || undefined, replacementTeacherId: form.replacementTeacherId || undefined,
      });
      toast(t('Recorded'), 'success');
      setForm((f) => ({ ...f, justification: '' }));
      await reload();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={onSubmit} className="card grid gap-3 sm:grid-cols-3">
        <select className="field" value={form.teacherId} onChange={(e) => setForm((f) => ({ ...f, teacherId: e.target.value }))} required>
          <option value="">{t('Teacher')}</option>
          {teachers.map((t2) => (<option key={t2.id} value={t2.id}>{t2.name}</option>))}
        </select>
        <input type="date" className="field" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} required />
        <select className="field" value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as TeacherAttendanceStatus }))}>
          <option value="present">{t('Present')}</option>
          <option value="absent">{t('Absent')}</option>
          <option value="late">{t('Late')}</option>
          <option value="justified">{t('Justified')}</option>
        </select>
        <select className="field" value={form.classId} onChange={(e) => setForm((f) => ({ ...f, classId: e.target.value }))}>
          <option value="">{t('Affected class (optional)')}</option>
          {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
        </select>
        <select className="field" value={form.replacementTeacherId} onChange={(e) => setForm((f) => ({ ...f, replacementTeacherId: e.target.value }))}>
          <option value="">{t('Replacement teacher (optional)')}</option>
          {teachers.filter((t2) => t2.id !== form.teacherId).map((t2) => (<option key={t2.id} value={t2.id}>{t2.name}</option>))}
        </select>
        <input className="field" placeholder={t('Reason (optional)')} value={form.justification} onChange={(e) => setForm((f) => ({ ...f, justification: e.target.value }))} />
        <button type="submit" className="btn-primary sm:col-span-3 justify-center">{t('Record')}</button>
      </form>

      <div className="card overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                <th className="px-4 py-3 font-medium">{t('Teacher')}</th>
                <th className="px-4 py-3 font-medium">{t('Date')}</th>
                <th className="px-4 py-3 font-medium">{t('Status')}</th>
                <th className="px-4 py-3 font-medium">{t('Class')}</th>
                <th className="px-4 py-3 font-medium">{t('Replacement')}</th>
              </tr>
            </thead>
            <tbody>
              {records === null ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-surface-400"><Loader2 size={18} className="mx-auto animate-spin" /></td></tr>
              ) : records.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-surface-400">{t('No records yet.')}</td></tr>
              ) : records.slice(0, 20).map((r) => (
                <tr key={r.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-4 py-3 font-medium">{r.teacherName ?? r.teacherId}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{r.date}</td>
                  <td className="px-4 py-3 capitalize text-surface-600 dark:text-surface-300">{r.status}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{r.className ?? '—'}</td>
                  <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{r.replacementTeacherName ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ======================== 2. Affectation ======================== */

/*
 * TWO affectations live here: students → classes, and the (classe, matière,
 * enseignant) triple.
 *
 * "Élèves → Classes" had left this page with feedback #440 (putting a student
 * in a class is enrolment work, not pedagogy) and its Scolarité replacement was
 * deleted in turn by the membership unification, which left exactly two doors —
 * the student's own record and the class roster. It is BACK at the product
 * owner's direction (2026-09-18). That is safe for the invariant the
 * unification actually protects: `StudentAssignment` writes through
 * `apiAssignStudentsBatch` → `POST /students/assign-batch` →
 * `classes.setStudentClass`, the SAME single write path the other two doors
 * use, so both stores stay in step and capacity/duplicate refusals still reach
 * the user. A door that wrote `students__student.class_id` directly is what
 * must never come back — not a third entry point onto the one path.
 */
function AffectationTab() {
  const { t } = useI18n();
  const [sub, setSub] = useState<'students' | 'teachers'>('students');
  return (
    <div className="space-y-4">
      <div className="flex gap-1 border-b border-surface-200 dark:border-surface-800">
        <button onClick={() => setSub('students')} className={'px-3 py-2 text-sm font-medium ' + (sub === 'students' ? 'border-b-2 border-brand-600 text-brand-700 dark:text-brand-300' : 'text-surface-500')}>{t('Students → Classes')}</button>
        <button onClick={() => setSub('teachers')} className={'px-3 py-2 text-sm font-medium ' + (sub === 'teachers' ? 'border-b-2 border-brand-600 text-brand-700 dark:text-brand-300' : 'text-surface-500')}>{t('Teachers → Courses')}</button>
      </div>
      {sub === 'students' ? <StudentAssignment /> : <TeacherAssignment />}
    </div>
  );
}

function StudentAssignment() {
  const { t } = useI18n();
  const toast = useToast();
  const { academicYearId } = useAcademicYear();
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [allClasses, setAllClasses] = useState<ClassItem[]>([]);
  const [targetClassId, setTargetClassId] = useState('');
  const [students, setStudents] = useState<Student[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ succeeded: number; failed: number } | null>(null);

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  // Both lists follow the header year (feedback #370): under 2025/2026 this
  // picker offered all 2 043 students the school has ever had, 889 of whom
  // are 2024/2025 enrolments. The bulk-assign therefore also only ever
  // targets classes of the year being looked at.
  useEffect(() => { apiListClasses(academicYearId).then(setClasses).catch(() => undefined); }, [academicYearId]);
  // A student's CURRENT class may belong to another year (or a year-less
  // cohort), so names are resolved against the unscoped list (feedback #448).
  useEffect(() => { apiListClasses().then(setAllClasses).catch(() => undefined); }, []);
  useEffect(() => { apiListStudents({ academicYearId }).then(setStudents).catch(() => setStudents([])); }, [academicYearId]);
  const classNameById = useMemo(() => new Map([...allClasses, ...classes].map((c) => [String(c.id), c.name])), [allClasses, classes]);

  function toggle(id: string) { setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; }); }

  /*
   * Paginate the picker (feedback #427: "I want to apply pagination here").
   * This list is every student in the school — 2048 on iteam_university — and
   * all of them were rendered into one 320px-tall scroll box, so choosing
   * anyone meant dragging through a couple of thousand rows inside a window
   * eight rows high.
   *
   * Two things this must not break, both because the list is a MULTI-SELECT
   * feeding a bulk assign:
   *  - `selected` holds ids, not indices, so a selection SURVIVES paging and
   *    searching. Assigning after picking people on three different pages
   *    sends all of them.
   *  - the counter therefore stays "<selected> / <all matching>", not
   *    "/ this page" — the number a user needs before pressing Assign is how
   *    many they have picked in total, including the ones now off-screen.
   * A "clear" control is offered whenever anything is selected, since those
   * off-page picks are otherwise invisible and impossible to undo.
   *
   * PAGE_SIZE is 12 rather than the 25 used by the course/student tables:
   * this is a picker sitting inside a card next to other controls, so a page
   * short enough to render WITHOUT a nested scrollbar is worth more than
   * matching the other lists — nesting a scroll region inside a paginated
   * list is exactly the fiddliness being reported.
   */
  const searchNorm = search.trim().toLowerCase();
  const matching = students.filter(
    (s) => !searchNorm || (s.name ?? '').toLowerCase().includes(searchNorm) || (s.email ?? '').toLowerCase().includes(searchNorm),
  );
  const PICKER_PAGE_SIZE = 12;
  const totalPages = Math.max(1, Math.ceil(matching.length / PICKER_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStudents = matching.slice((safePage - 1) * PICKER_PAGE_SIZE, safePage * PICKER_PAGE_SIZE);
  const rangeStart = matching.length === 0 ? 0 : (safePage - 1) * PICKER_PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * PICKER_PAGE_SIZE, matching.length);
  // Narrowing the list invalidates the current page — go back to the first.
  useEffect(() => { setPage(1); }, [searchNorm, academicYearId]);

  async function onAssign() {
    if (!targetClassId || selected.size === 0) return;
    setBusy(true);
    setResult(null);
    try {
      const res = await apiAssignStudentsBatch({ studentIds: [...selected], classId: targetClassId });
      setResult({ succeeded: res.succeeded, failed: res.failed });
      toast(t('Assigned {n} student(s)').replace('{n}', String(res.succeeded)), 'success');
      setSelected(new Set());
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {/*
        Only the DESTINATION is chosen here (feedback #448): the student's
        current class is shown on their row instead of being asked for.
      */}
      <div className="card">
        <label className="mb-1.5 block text-sm font-medium">{t('Assign to class')}</label>
        <select className="field w-full sm:max-w-md" value={targetClassId} onChange={(e) => setTargetClassId(e.target.value)}>
          <option value="">{t('Select a class')}</option>
          {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
        </select>
        <p className="mt-1.5 text-xs text-surface-400">{t('Each student’s current class is shown in the list below.')}</p>
      </div>
      {result && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">{t('Done')}: {result.succeeded} {t('succeeded')}{result.failed > 0 ? `, ${result.failed} ${t('failed')}` : ''}.</p>}
      <div className="card overflow-hidden p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-200 px-4 py-2.5 dark:border-surface-800">
          <span className="text-sm font-medium">
            {selected.size} / {matching.length} {t('selected')}
            {selected.size > 0 && (
              <button
                type="button"
                onClick={() => setSelected(new Set())}
                className="ml-2 text-xs font-medium text-brand-700 hover:underline dark:text-brand-300"
              >
                {t('Clear')}
              </button>
            )}
          </span>
          <button className="btn-primary py-1.5 text-xs" onClick={onAssign} disabled={busy || selected.size === 0 || !targetClassId}>{busy ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : null}{t('Assign selected')}</button>
        </div>

        <div className="border-b border-surface-200 px-4 py-2.5 dark:border-surface-800">
          <div className="relative">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
            <input
              className="field w-full pl-9 pr-9"
              placeholder={t('Search students by name or email…')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded text-surface-400 hover:text-surface-700 dark:hover:text-surface-200"
                title={t('Clear')}
                aria-label={t('Clear')}
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        {pageStudents.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-surface-400">{t('No students found.')}</p>
        ) : pageStudents.map((s) => (
          <label key={s.id} className="flex cursor-pointer items-center gap-2 border-b border-surface-100 px-4 py-2 text-sm last:border-0 hover:bg-surface-50 dark:border-surface-800/60 dark:hover:bg-surface-800/40">
            <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={selected.has(String(s.id))} onChange={() => toggle(String(s.id))} />
            <span className="min-w-0 flex-1 truncate">{s.name} <span className="text-xs text-surface-400">{s.email}</span></span>
            {s.class_id ? (
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${String(s.class_id) === targetClassId ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300'}`} title={t('Current class')}>
                {classNameById.get(String(s.class_id)) ?? `#${s.class_id}`}
              </span>
            ) : (
              <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700 dark:bg-amber-500/10 dark:text-amber-300" title={t('Current class')}>{t('No class')}</span>
            )}
          </label>
        ))}

        {matching.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-200 px-4 py-2.5 text-sm dark:border-surface-800">
            <span className="text-surface-500">
              {rangeStart}–{rangeEnd} {t('of')} {matching.length}
              {searchNorm && ` (${t('filtered from')} ${students.length})`}
            </span>
            <div className="flex items-center gap-2">
              <button
                className="rounded-lg border border-surface-200 px-3 py-1.5 disabled:opacity-40 dark:border-surface-700"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={safePage <= 1}
              >
                {t('Previous')}
              </button>
              <span className="text-surface-500">{t('Page')} {safePage} {t('of')} {totalPages}</span>
              <button
                className="rounded-lg border border-surface-200 px-3 py-1.5 disabled:opacity-40 dark:border-surface-700"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
              >
                {t('Next')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}


/**
 * An affectation is a (classe, matière, enseignant) TRIPLE — feedback #444,
 * "the ensignant and the subject should be related to classe".
 *
 * What this control wrote before was the other two things entirely: a teacher
 * on the COURSE (`apiUpdateCourse` — the default teacher of that matière for
 * every class at once, the table's "All classes" rows) or, on a tenant with
 * real classes, the legacy single `teacher_id` SCALAR of the class
 * (`apiUpdateClass`). Neither can express "Mme X teaches Algorithmique to ING
 * TC 1ère année G1", which is what the school actually records and what all
 * 112 of this tenant's affectations already are. It now writes
 * `classes__class_course_teacher` through the same upsert the class page uses,
 * so the Assign control and the table below describe the same relationship.
 * Course-level rows are still LISTED and editable — they exist in data and
 * other screens still create them (CourseDetailPage, the fiche matière,
 * CourseModal) — they are simply not what this control makes.
 */
function TeacherAssignment() {
  const { t } = useI18n();
  const toast = useToast();
  const { academicYearId } = useAcademicYear();
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [classId, setClassId] = useState('');
  const [courseId, setCourseId] = useState('');
  const [teacherId, setTeacherId] = useState('');
  /* The programme's matières for the picked class — null while unresolved. */
  const [programCourseIds, setProgramCourseIds] = useState<Set<string> | null>(null);
  const [saving, setSaving] = useState(false);
  // Bumped after a successful assign so the affectations table below refetches.
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => { apiListTeachers({ academicYearId }).then(setTeachers).catch(() => undefined); apiListClasses(academicYearId).then(setClasses).catch(() => undefined); apiListCourses({ academicYearId }).then(setCourses).catch(() => undefined); }, [academicYearId]);

  const klass = useMemo(() => classes.find((c) => String(c.id) === classId) ?? null, [classes, classId]);

  useEffect(() => {
    let live = true;
    setProgramCourseIds(null);
    const programId = klass?.program_id;
    if (!programId) return;
    apiListModules({ programId, academicYearId })
      .then((mods) => {
        if (!live) return;
        const moduleIds = new Set(mods.map((m) => String(m.id)));
        setProgramCourseIds(new Set(
          courses
            .filter((c) => (c.module_id && moduleIds.has(String(c.module_id))) || String(c.program_id ?? '') === String(programId))
            .map((c) => String(c.id)),
        ));
      })
      .catch(() => { if (live) setProgramCourseIds(null); });
    return () => { live = false; };
  }, [klass, courses, academicYearId]);

  /*
   * The matières on offer are the class's filière's, same derivation as the
   * class page (a course under one of the programme's modules, or tied to the
   * programme directly). It FALLS BACK to the whole catalogue when that comes
   * out empty — on iteam_university not one of the 842 courses carries a
   * module or a programme yet, so narrowing strictly would offer nothing and
   * no affectation could be recorded at all.
   */
  const narrowed = !!programCourseIds && programCourseIds.size > 0;
  const offeredCourses = narrowed ? courses.filter((c) => programCourseIds!.has(String(c.id))) : courses;

  const classOptions = useMemo(
    () => classes.map((c) => ({ id: String(c.id), label: c.name, hint: c.program_name ?? null })),
    [classes],
  );
  const courseOptions = useMemo(
    () => offeredCourses.map((c) => ({ id: String(c.id), label: c.name, hint: c.code || null })),
    [offeredCourses],
  );
  const teacherOptions = useMemo(
    () => teachers.map((x) => ({ id: String(x.id), label: x.name, hint: x.email ?? null })),
    [teachers],
  );

  // Re-read everything the tab shows. Both the Assign control and the row
  // actions below go through here, so the table can never disagree with the
  // pickers about what is currently assigned.
  async function refreshAll() {
    const [c, k] = await Promise.all([apiListClasses(academicYearId), apiListCourses({ academicYearId })]);
    setClasses(c);
    setCourses(k);
    setReloadKey((n) => n + 1);
  }

  async function onAssign() {
    if (!classId || !courseId || !teacherId) return;
    setSaving(true);
    try {
      // Upserts on (class_id, course_id): assigning a subject twice reassigns
      // its teacher instead of duplicating the row.
      await apiAssignCourseTeacher(classId, { courseId, teacherId });
      toast(t('Assigned'), 'success');
      // The class is KEPT — filling a class's subjects one after another is the
      // whole job here, and re-picking it each time would be the tedious part.
      setCourseId('');
      setTeacherId('');
      await refreshAll();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {/*
        Feedback #446 ("improve the UI/UX"), filed two minutes after #444 shipped:
        the Assign control and the table's new filters were three EntityPickers
        labelled Classe / Matière / Enseignant, stacked inside ONE card with a
        hairline between them — visually the same control twice, and nothing
        said which one wrote and which one searched. They are now two separate
        cards, each with its own heading, and the filters carry "Filtrer par …"
        labels on a tinted bar. Keep them distinguishable.
      */}
      <div className="card space-y-4">
        <div>
          <h3 className="text-sm font-semibold">{t('New affectation')}</h3>
          <p className="mt-0.5 text-xs text-surface-500">{t('Pick the class, the subject and the teacher responsible for it.')}</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
        <EntityPicker
          label={t('Class')}
          options={classOptions}
          value={classId}
          onChange={(id) => { setClassId(id); setCourseId(''); }}
          placeholder={t('Search classes…')}
          emptyText={t('No class matches that search.')}
        />
        <EntityPicker
          label={t('Course')}
          options={courseOptions}
          value={courseId}
          onChange={setCourseId}
          placeholder={classId ? t('Search subjects…') : t('Pick a class first')}
          emptyText={t('No subject matches that search.')}
          disabled={!classId}
        />
        <EntityPicker
          label={t('Teacher')}
          options={teacherOptions}
          value={teacherId}
          onChange={setTeacherId}
          placeholder={t('Search teachers…')}
          emptyText={t('No teacher matches that search.')}
        />
        </div>
        {klass && (
          <p className="text-xs text-surface-500">
            {narrowed
              ? `${t('Subjects of')} ${klass.program_name ?? t('the class programme')}.`
              : t('This class has no programme subjects yet, so every subject is offered.')}
          </p>
        )}
        <button className="btn-primary" onClick={onAssign} disabled={!classId || !courseId || !teacherId || saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{t('Assign')}</button>
      </div>

      <CurrentAffectations courses={courses} classes={classes} teachers={teachers} reloadKey={reloadKey} onChanged={refreshAll} />
    </div>
  );
}

/**
 * Every affectation currently in force (feedback #433, "I want to see all the
 * current affectations").
 *
 * What was there before was a bare <ul> of `courses` carrying a teacher,
 * hard-capped at `.slice(0, 10)` with no count, no search and no empty state.
 * On iteam_university it rendered NOTHING AT ALL and said nothing about why:
 * that list reads `courses__course_teacher`, which is empty in that tenant
 * (0 of 842 courses carry a teacher), while the school's 112 real affectations
 * live in `classes__class_course_teacher` — the class+matière+professeur triple
 * written from the Classes page. So the one screen labelled "Affectation"
 * showed a blank space beneath the heading.
 *
 * Both sources are therefore listed, and the Class column is what tells them
 * apart: a class-level row names the class it applies to, a course-level one
 * says "All classes" because that is exactly what it means — the default
 * teacher for the matière, which is what the Assign control above writes.
 * Showing only one of the two would misreport the school's state either way.
 *
 * Each row is also EDITABLE (feedback #435, "what if I want to remove an
 * affectation ... I don't have the ability to do it"): the table listed the
 * school's 112 affectations with no way to act on any of them, while the
 * endpoints to change or drop one already existed and were reachable only from
 * other pages. No new server capability — the row just carries enough identity
 * to call the right one.
 */
/** Class-filter value standing for the course-level rows (the "All classes" ones). */
const COURSE_LEVEL = '__course_level__';

type AffectationRow = {
  key: string;
  courseName: string;
  teacherName: string;
  className: string | null;
  /* The two sources need DIFFERENT writes, so the row remembers which it is. */
  kind: 'class' | 'course';
  courseId: string;
  teacherId: string;
  classId: string | null;
};

function CurrentAffectations({ courses, classes, teachers, reloadKey, onChanged }: {
  courses: Course[];
  /** The selected year's classes — the affectation table is scoped through them. */
  classes: ClassItem[];
  teachers: Teacher[];
  reloadKey: number;
  onChanged: () => Promise<void>;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const { canWrite } = useSubscription();
  const [assignments, setAssignments] = useState<CourseTeacherAssignment[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [search, setSearch] = useState('');
  /* Feedback #444: "the user can filter the list by class or by subject or even
     by enseignant". Three exact filters beside the free-text box, which stays —
     it is the only one that spans all three columns at once. */
  const [classFilter, setClassFilter] = useState('');
  const [courseFilter, setCourseFilter] = useState('');
  const [teacherFilter, setTeacherFilter] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<AffectationRow | null>(null);
  const [removing, setRemoving] = useState<AffectationRow | null>(null);
  const [busy, setBusy] = useState(false);

  /*
   * Gated per ROW KIND, not once for the table: the two writes hit different
   * modules, so a role that may edit courses but not classes would otherwise be
   * shown a button guaranteed to 403.
   */
  const canWriteCourse = canWrite('courses');
  const canWriteClass = canWrite('classes');
  const mayEdit = (r: AffectationRow) => (r.kind === 'class' ? canWriteClass : canWriteCourse);
  const anyEditable = canWriteCourse || canWriteClass;

  useEffect(() => {
    let live = true;
    setLoadError(false);
    apiListAllCourseTeachers()
      .then((a) => { if (live) setAssignments(a); })
      .catch(() => { if (live) { setAssignments([]); setLoadError(true); } });
    return () => { live = false; };
  }, [reloadKey]);

  /*
   * One row per (matière, professeur) pair, because that is the unit a reader
   * is looking for — a course taught by three teachers is three affectations,
   * not one row listing three names that the search box then can't match.
   */
  const rows = useMemo<AffectationRow[]>(() => {
    const out: AffectationRow[] = [];
    /*
     * classes__class_course_teacher has no year column: an affectation belongs
     * to a year THROUGH its class. `classes` is already the header year's list
     * (the server's own per-year rule, so nothing is re-derived here), and a
     * row whose class is not in it belongs to another year. Course-level rows
     * need no such test — `courses` is year-scoped too, so they follow it.
     */
    const inYear = new Set(classes.map((c) => String(c.id)));
    for (const a of assignments ?? []) {
      if (!inYear.has(String(a.classId))) continue;
      out.push({
        key: `cct-${a.id}`,
        courseName: a.courseName ?? a.courseId,
        teacherName: a.teacherName ?? a.teacherId,
        className: a.className ?? a.classId,
        kind: 'class',
        courseId: String(a.courseId),
        teacherId: String(a.teacherId),
        classId: String(a.classId),
      });
    }
    for (const c of courses) {
      for (const tch of c.teachers ?? []) {
        out.push({
          key: `crs-${c.id}-${tch.id}`,
          courseName: c.name,
          teacherName: tch.name ?? tch.id,
          className: null,
          kind: 'course',
          courseId: String(c.id),
          teacherId: String(tch.id),
          classId: null,
        });
      }
    }
    return out.sort((a, b) => a.courseName.localeCompare(b.courseName) || a.teacherName.localeCompare(b.teacherName));
  }, [assignments, courses, classes]);

  /* The teacher set a course currently has — course-level writes must PRESERVE
     the co-teachers, since apiUpdateCourse REPLACES the whole set. */
  const teacherIdsOf = (courseId: string) =>
    (courses.find((c) => String(c.id) === courseId)?.teachers ?? []).map((x) => String(x.id));

  async function applyChange(row: AffectationRow, newTeacherId: string) {
    if (row.kind === 'class') {
      // Upserts on (class_id, course_id), so assigning again IS the reassign.
      await apiAssignCourseTeacher(row.classId!, { courseId: row.courseId, teacherId: newTeacherId });
    } else {
      const next = teacherIdsOf(row.courseId).map((id) => (id === row.teacherId ? newTeacherId : id));
      await apiUpdateCourse(row.courseId, { teacherIds: [...new Set(next)] });
    }
  }

  async function applyRemove(row: AffectationRow) {
    if (row.kind === 'class') {
      await apiRemoveCourseTeacher(row.classId!, row.courseId);
    } else {
      await apiUpdateCourse(row.courseId, { teacherIds: teacherIdsOf(row.courseId).filter((id) => id !== row.teacherId) });
    }
  }

  async function run(fn: () => Promise<void>, okMessage: string) {
    setBusy(true);
    try {
      await fn();
      toast(okMessage, 'success');
      setEditing(null);
      setRemoving(null);
      await onChanged();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  /*
   * The filter lists are built from the ROWS, not from the tenant's catalogues:
   * an option that matches nothing is worse than no option, and this tenant has
   * 240 teachers / 842 matières against 112 affectations. Same reason the
   * pickers are EntityPickers — the lists are short but not guaranteed short.
   */
  const filterOptions = useMemo(() => {
    const cls = new Map<string, string>();
    const crs = new Map<string, string>();
    const tch = new Map<string, string>();
    let anyCourseLevel = false;
    for (const r of rows) {
      if (r.classId) cls.set(r.classId, r.className ?? r.classId);
      else anyCourseLevel = true;
      crs.set(r.courseId, r.courseName);
      tch.set(r.teacherId, r.teacherName);
    }
    const sorted = (m: Map<string, string>) =>
      [...m].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label));
    const classOpts = sorted(cls);
    // Course-level rows apply to every class, so they get their own entry
    // rather than being silently unreachable from the Class filter.
    if (anyCourseLevel) classOpts.unshift({ id: COURSE_LEVEL, label: t('All classes') });
    return { classes: classOpts, courses: sorted(crs), teachers: sorted(tch) };
  }, [rows, t]);

  const q = search.trim().toLowerCase();
  const filtered = classFilter !== '' || courseFilter !== '' || teacherFilter !== '';
  const matching = rows.filter((r) =>
    (classFilter === '' || (classFilter === COURSE_LEVEL ? r.classId === null : r.classId === classFilter))
    && (courseFilter === '' || r.courseId === courseFilter)
    && (teacherFilter === '' || r.teacherId === teacherFilter)
    && (q === '' || `${r.courseName} ${r.teacherName} ${r.className ?? ''}`.toLowerCase().includes(q)),
  );
  const PAGE_SIZE = 10;
  const totalPages = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = matching.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const rangeStart = matching.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * PAGE_SIZE, matching.length);
  useEffect(() => { setPage(1); }, [q, classFilter, courseFilter, teacherFilter]);

  return (
    <div className="card">
      <div className="mb-3 flex flex-wrap items-baseline gap-2">
        <h3 className="text-sm font-semibold">{t('Current affectations')}</h3>
        {assignments !== null && <span className="text-sm text-surface-500">({rows.length})</span>}
      </div>

      {/*
        One toolbar, on its own tinted bar and explicitly labelled "Filtrer par
        …" — feedback #446. The free-text box used to float at the right of the
        heading while the three pickers sat on a separate row below, which read
        as a second copy of the Assign form above. It searches all three columns
        at once, which none of the exact filters does, so it belongs beside them
        rather than anywhere else.
      */}
      {rows.length > PAGE_SIZE && (
        <div className="mb-3 rounded-lg bg-surface-50 p-3 dark:bg-surface-800/40">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-surface-400">
              <ListFilter size={13} /> {t('Filter')}
            </p>
            {(q !== '' || filtered) && (
              <button
                type="button"
                onClick={() => { setSearch(''); setClassFilter(''); setCourseFilter(''); setTeacherFilter(''); }}
                className="rounded px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10"
              >
                {t('Reset filters')}
              </button>
            )}
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <EntityPicker
              label={t('Filter by class')}
              options={filterOptions.classes}
              value={classFilter}
              onChange={setClassFilter}
              placeholder={t('All classes')}
              emptyText={t('No class matches that search.')}
            />
            <EntityPicker
              label={t('Filter by subject')}
              options={filterOptions.courses}
              value={courseFilter}
              onChange={setCourseFilter}
              placeholder={t('All subjects')}
              emptyText={t('No subject matches that search.')}
            />
            <EntityPicker
              label={t('Filter by teacher')}
              options={filterOptions.teachers}
              value={teacherFilter}
              onChange={setTeacherFilter}
              placeholder={t('All teachers')}
              emptyText={t('No teacher matches that search.')}
            />
            <div>
              <label htmlFor="affectation-search" className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
                {t('Search')}
              </label>
              <div className="relative">
                <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-surface-400" />
                <input
                  id="affectation-search"
                  className="field w-full pl-8 pr-8"
                  placeholder={t('Search by course, teacher or class…')}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="absolute right-1.5 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded text-surface-400 hover:text-surface-700 dark:hover:text-surface-200"
                    title={t('Clear')}
                    aria-label={t('Clear')}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {assignments === null ? (
        <p className="py-6 text-center text-sm text-surface-400"><Loader2 size={14} className="mr-1.5 inline animate-spin" />{t('Loading…')}</p>
      ) : matching.length === 0 ? (
        <p className="py-6 text-center text-sm text-surface-400">
          {loadError ? t('Failed to load affectations.') : q || filtered ? t('No affectation matches that search.') : t('No affectation recorded yet.')}
        </p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                  <th className="py-1.5 pr-3 font-medium">{t('Course')}</th>
                  <th className="py-1.5 pr-3 font-medium">{t('Teacher')}</th>
                  <th className="py-1.5 font-medium">{t('Class')}</th>
                  {anyEditable && <th className="w-20 py-1.5 text-right font-medium">{t('Actions')}</th>}
                </tr>
              </thead>
              <tbody>
                {pageRows.map((r) => (
                  <tr key={r.key} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                    <td className="py-1.5 pr-3">{r.courseName}</td>
                    <td className="py-1.5 pr-3 text-surface-500">{r.teacherName}</td>
                    <td className="py-1.5 text-surface-500">{r.className ?? <span className="text-surface-400">{t('All classes')}</span>}</td>
                    {anyEditable && (
                      <td className="py-1.5 text-right">
                        {mayEdit(r) && (
                          <div className="flex justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => setEditing(r)}
                              className="rounded p-1 text-surface-400 hover:bg-surface-100 hover:text-surface-700 dark:hover:bg-surface-800 dark:hover:text-surface-200"
                              title={t('Change teacher')}
                              aria-label={t('Change teacher')}
                            >
                              <Pencil size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setRemoving(r)}
                              className="rounded p-1 text-surface-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10"
                              title={t('Remove affectation')}
                              aria-label={t('Remove affectation')}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {matching.length > PAGE_SIZE && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-3 text-sm">
              <span className="text-surface-500">
                {rangeStart}–{rangeEnd} {t('of')} {matching.length}
                {(q || filtered) && ` (${t('filtered from')} ${rows.length})`}
              </span>
              <div className="flex items-center gap-2">
                <button
                  className="rounded-lg border border-surface-200 px-3 py-1 disabled:opacity-40 dark:border-surface-700"
                  onClick={() => setPage((pg) => Math.max(1, pg - 1))}
                  disabled={safePage <= 1}
                >
                  {t('Previous')}
                </button>
                <span className="text-surface-500">{t('Page')} {safePage} {t('of')} {totalPages}</span>
                <button
                  className="rounded-lg border border-surface-200 px-3 py-1 disabled:opacity-40 dark:border-surface-700"
                  onClick={() => setPage((pg) => Math.min(totalPages, pg + 1))}
                  disabled={safePage >= totalPages}
                >
                  {t('Next')}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {editing && (
        <ChangeTeacherModal
          row={editing}
          teachers={teachers}
          busy={busy}
          onClose={() => setEditing(null)}
          onSave={(id) => void run(() => applyChange(editing, id), t('Affectation updated'))}
        />
      )}

      {removing && (
        <ConfirmModal
          title={t('Remove this affectation?')}
          description={`${removing.courseName} · ${removing.teacherName}${removing.className ? ` · ${removing.className}` : ` · ${t('All classes')}`}`}
          confirmLabel={t('Remove')}
          busy={busy}
          onConfirm={() => void run(() => applyRemove(removing), t('Affectation removed'))}
          onClose={() => setRemoving(null)}
        />
      )}
    </div>
  );
}

/**
 * Reassign one affectation. A picker rather than a <select>: this tenant has
 * 240 teachers, the same reason StudentPicker/EntityPicker exist at all.
 *
 * It changes only the TEACHER — the matière and the class are the row's
 * identity, and editing those would be creating a different affectation, which
 * is what the Assign control above already does.
 */
function ChangeTeacherModal({ row, teachers, busy, onClose, onSave }: {
  row: AffectationRow;
  teachers: Teacher[];
  busy: boolean;
  onClose: () => void;
  onSave: (teacherId: string) => void;
}) {
  const { t } = useI18n();
  const [teacherId, setTeacherId] = useState(row.teacherId);
  const options = useMemo(
    () => teachers.map((x) => ({ id: String(x.id), label: x.name, hint: x.email ?? null })),
    [teachers],
  );
  return (
    <Modal
      title={t('Change teacher')}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>{t('Cancel')}</button>
          <button
            type="button"
            className="btn-primary"
            disabled={busy || !teacherId || teacherId === row.teacherId}
            onClick={() => onSave(teacherId)}
          >
            {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{t('Save')}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-surface-400">{t('Course')}</dt><dd>{row.courseName}</dd>
          <dt className="text-surface-400">{t('Class')}</dt><dd>{row.className ?? t('All classes')}</dd>
        </dl>
        <EntityPicker
          label={t('Teacher')}
          options={options}
          value={teacherId}
          onChange={setTeacherId}
          placeholder={t('Search teachers…')}
          emptyText={t('No teacher matches that search.')}
        />
      </div>
    </Modal>
  );
}

/* ======================== 3. Planning des cours ======================== */

function PlanningTab() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { academicYearId } = useAcademicYear();
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [classId, setClassId] = useState('');
  const [slots, setSlots] = useState<TimetableSlot[] | null>(null);
  const [conflictForm, setConflictForm] = useState({ teacherId: '', dayOfWeek: '1', startTime: '08:00', endTime: '09:30' });
  const [conflictResult, setConflictResult] = useState<ConflictCheck | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => { apiListClasses(academicYearId).then(setClasses).catch(() => undefined); apiListTeachers({ academicYearId }).then(setTeachers).catch(() => undefined); }, [academicYearId]);
  useEffect(() => { if (classId) apiListTimetable({ classId, academicYearId }).then((g) => setSlots(g.slots)).catch(() => setSlots([])); else setSlots(null); }, [classId, academicYearId]);

  async function onCheck() {
    setChecking(true);
    setConflictResult(null);
    try {
      setConflictResult(await apiCheckConflicts({
        teacherId: conflictForm.teacherId || undefined,
        classId: classId || undefined,
        dayOfWeek: Number(conflictForm.dayOfWeek),
        startTime: conflictForm.startTime,
        endTime: conflictForm.endTime,
      }));
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="card">
        <div className="mb-3 flex items-center justify-between">
          <p className="text-sm font-medium">{t('Scheduled slots')}</p>
          <button onClick={() => navigate('/dashboard/timetable')} className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-300">{t('Open the full Timetable builder')}</button>
        </div>
        <select className="field mb-3 w-full sm:w-64" value={classId} onChange={(e) => setClassId(e.target.value)}>
          <option value="">{t('Select a class')}</option>
          {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
        </select>
        {slots === null ? (
          <p className="py-4 text-center text-sm text-surface-400">{t('Pick a class to see its schedule.')}</p>
        ) : slots.length === 0 ? (
          <p className="py-4 text-center text-sm text-surface-400">{t('No slots scheduled.')}</p>
        ) : (
          <ul className="divide-y divide-surface-100 dark:divide-surface-800">
            {slots.map((s) => (
              <li key={s.id} className="flex items-center justify-between py-2 text-sm">
                <span>{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][s.dayOfWeek]} {s.startTime}–{s.endTime} · {s.courseName ?? '—'}</span>
                <span className="text-xs text-surface-400">{s.teacherName ?? '—'} · {s.roomName ?? '—'}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card">
        <p className="mb-3 text-sm font-medium">{t('Check for conflicts')}</p>
        <div className="flex flex-wrap items-end gap-2">
          <select className="field w-auto" value={conflictForm.teacherId} onChange={(e) => setConflictForm((f) => ({ ...f, teacherId: e.target.value }))}>
            <option value="">{t('Teacher')}</option>
            {teachers.map((tch) => (<option key={tch.id} value={tch.id}>{tch.name}</option>))}
          </select>
          <select className="field w-auto" value={conflictForm.dayOfWeek} onChange={(e) => setConflictForm((f) => ({ ...f, dayOfWeek: e.target.value }))}>
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => (<option key={d} value={i}>{d}</option>))}
          </select>
          <input type="time" className="field w-auto" value={conflictForm.startTime} onChange={(e) => setConflictForm((f) => ({ ...f, startTime: e.target.value }))} />
          <input type="time" className="field w-auto" value={conflictForm.endTime} onChange={(e) => setConflictForm((f) => ({ ...f, endTime: e.target.value }))} />
          <button className="btn-primary" onClick={onCheck} disabled={checking}>{checking ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{t('Check')}</button>
        </div>
        {conflictResult && (
          conflictResult.hasConflict ? (
            <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
              <AlertTriangle size={14} className="mr-1.5 inline" /> {conflictResult.conflicts.length} {t('conflict(s) found')}:
              <ul className="mt-1 list-inside list-disc">
                {conflictResult.conflicts.map((c) => (<li key={c.id}>{c.className} · {c.courseName} · {c.teacherName}</li>))}
              </ul>
            </div>
          ) : (
            <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"><CheckCircle2 size={14} className="mr-1.5 inline" /> {t('No conflicts.')}</p>
          )
        )}
      </div>
    </div>
  );
}

/* ======================== 4. Calendrier universitaire ======================== */

function CalendarTab() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);

  useEffect(() => {
    const today = new Date();
    const to = new Date(today); to.setDate(to.getDate() + 90);
    apiListCalendarEvents({ from: today.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) }).then(setEvents).catch(() => setEvents([]));
  }, []);

  const TYPE_TONE: Record<string, string> = {
    holiday: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
    exam: 'bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300',
    break: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
    event: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  };

  return (
    <div className="card">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm font-medium">{t('Upcoming (next 90 days)')}</p>
        <button onClick={() => navigate('/dashboard/calendar')} className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-300">{t('Open the full Calendar')}</button>
      </div>
      {events === null ? (
        <div className="flex justify-center py-8"><Loader2 size={18} className="animate-spin text-surface-400" /></div>
      ) : events.length === 0 ? (
        <p className="py-8 text-center text-sm text-surface-400">{t('Nothing upcoming.')}</p>
      ) : (
        <ul className="divide-y divide-surface-100 dark:divide-surface-800">
          {events.map((e) => (
            <li key={e.id} className="flex items-center justify-between py-2.5 text-sm">
              <span>{new Date(e.date).toLocaleDateString()} {e.startTime ? `· ${e.startTime}` : ''} — {e.title}</span>
              <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${TYPE_TONE[e.type] ?? TYPE_TONE.event}`}>{e.type}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ======================== 5. Examens/DS ======================== */

// Reuses the full standalone Exams page's staff view (filters, pagination,
// CSV export, edit, seating plan + convocations, absence ledger, room-
// conflict advisory) — same component the /dashboard/exams route rendered
// for Admin before that route redirected here (see ExamsRoute in App.tsx).
function ExamsTabContent() {
  const moduleTitle = useModuleLabel('exams');
  return <StaffExams moduleTitle={moduleTitle} />;
}


/* ======================== 6. Réclamations ======================== */

/** Rows per page — this table had no cap at all (feedback: "infinite scrolling"), unlike every other list on this page. */
const COMPLAINTS_PAGE_SIZE = 20;

function ComplaintsTab() {
  const { t } = useI18n();
  const [status, setStatus] = useState<ComplaintStatus | ''>('open');
  const [complaints, setComplaints] = useState<Complaint[] | null>(null);
  const [responding, setResponding] = useState<Complaint | null>(null);
  const [page, setPage] = useState(1);

  async function reload() {
    try { setComplaints(await apiListComplaints({ status: status || undefined })); } catch { setComplaints([]); }
  }
  useEffect(() => { reload(); }, [status]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPage(1); }, [status]);

  const total = complaints?.length ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / COMPLAINTS_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = (complaints ?? []).slice((safePage - 1) * COMPLAINTS_PAGE_SIZE, safePage * COMPLAINTS_PAGE_SIZE);
  const rangeStart = total === 0 ? 0 : (safePage - 1) * COMPLAINTS_PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * COMPLAINTS_PAGE_SIZE, total);

  return (
    <div className="space-y-4">
      <select className="field w-auto" value={status} onChange={(e) => setStatus(e.target.value as ComplaintStatus | '')}>
        <option value="">{t('All statuses')}</option>
        <option value="open">{t('Open')}</option>
        <option value="in_progress">{t('In progress')}</option>
        <option value="resolved">{t('Resolved')}</option>
      </select>
      <div className="card overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                <th className="px-4 py-3 font-medium">{t('Student')}</th>
                <th className="px-4 py-3 font-medium">{t('Type')}</th>
                <th className="px-4 py-3 font-medium">{t('Subject')}</th>
                <th className="px-4 py-3 font-medium">{t('Status')}</th>
                <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {complaints === null ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-surface-400"><Loader2 size={18} className="mx-auto animate-spin" /></td></tr>
              ) : total === 0 ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-surface-400">{t('No complaints.')}</td></tr>
              ) : pageRows.map((c) => (
                <tr key={c.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-4 py-3 font-medium">{c.studentName ?? c.studentId}</td>
                  <td className="px-4 py-3 capitalize text-surface-600 dark:text-surface-300">{c.type}</td>
                  <td className="max-w-xs truncate px-4 py-3 text-surface-600 dark:text-surface-300">{c.subject}</td>
                  <td className="px-4 py-3"><span className="rounded-md bg-surface-100 px-2 py-0.5 text-xs font-medium capitalize dark:bg-surface-800">{c.status.replace('_', ' ')}</span></td>
                  <td className="px-4 py-3 text-right"><button onClick={() => setResponding(c)} className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10">{t('Respond')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {total > COMPLAINTS_PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-100 px-4 py-2.5 text-sm dark:border-surface-800">
            <span className="text-surface-500">{rangeStart}–{rangeEnd} {t('of')} {total}</span>
            <div className="flex items-center gap-2">
              <button
                className="rounded-lg border border-surface-200 px-3 py-1 disabled:opacity-40 dark:border-surface-700"
                onClick={() => setPage((pg) => Math.max(1, pg - 1))}
                disabled={safePage <= 1}
              >
                {t('Previous')}
              </button>
              <span className="text-surface-500">{t('Page')} {safePage} {t('of')} {totalPages}</span>
              <button
                className="rounded-lg border border-surface-200 px-3 py-1 disabled:opacity-40 dark:border-surface-700"
                onClick={() => setPage((pg) => Math.min(totalPages, pg + 1))}
                disabled={safePage >= totalPages}
              >
                {t('Next')}
              </button>
            </div>
          </div>
        )}
      </div>
      {responding && <RespondComplaintModal complaint={responding} onClose={() => setResponding(null)} onSaved={async () => { setResponding(null); await reload(); }} />}
    </div>
  );
}

function RespondComplaintModal({ complaint, onClose, onSaved }: { complaint: Complaint; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [response, setResponse] = useState(complaint.response ?? '');
  const [status, setStatus] = useState<ComplaintStatus>(complaint.status === 'open' ? 'in_progress' : complaint.status);
  const [saving, setSaving] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiUpdateComplaint(complaint.id, { status, response: response || undefined });
      toast(t('Saved'), 'success');
      onSaved();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{complaint.subject}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label="Close"><X size={18} /></button>
        </div>
        <p className="rounded-lg bg-surface-50 p-3 text-sm text-surface-600 dark:bg-surface-800/50 dark:text-surface-300">{complaint.message}</p>
        <div>
          <label className="mb-1.5 block text-sm font-medium">{t('Status')}</label>
          <select className="field w-full" value={status} onChange={(e) => setStatus(e.target.value as ComplaintStatus)}>
            <option value="open">{t('Open')}</option>
            <option value="in_progress">{t('In progress')}</option>
            <option value="resolved">{t('Resolved')}</option>
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium">{t('Response')}</label>
          <textarea className="field w-full" rows={4} value={response} onChange={(e) => setResponse(e.target.value)} />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800">{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{t('Save')}</button>
        </div>
      </form>
    </Overlay>
  );
}
