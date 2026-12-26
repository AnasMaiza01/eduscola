import { useEffect, useMemo, useState, FormEvent } from 'react';
import { Armchair, FileSpreadsheet, Plus, Loader2, Pencil, Printer, Trash2, UserX, ChevronLeft, ChevronRight, X , Download, AlertTriangle } from 'lucide-react';
import { apiListExams, apiCreateExam, apiUpdateExam, apiDeleteExam, apiListClasses, apiListTeachers, apiListRooms, apiGenerateExamSeating, apiGetExamSeating, apiGetClassStudents, apiGetExamAbsences, apiMarkExamAbsence, apiRemoveExamAbsence, Exam, ExamInput, ExamSeat, ExamAbsence, ClassItem, Teacher, Room, RosterStudent } from '../api';
import { useClassSubjects } from '../hooks/useClassSubjects';
import { useSubscription } from '../subscription';
import { useModuleLabel } from '../hooks/useModuleLabel';
import { useAcademicYear } from '../academic-year';
import { downloadCsv } from '../utils/exportCsv';
import { printExamCalendar } from '../utils/printExamCalendar';
import { useBranding } from '../branding';
import { useAuth } from '../auth';
import { useChild } from '../child-context';
import { Overlay } from '../components/ui/Modal';
import { useI18n } from '../i18n';
import { EXAM_SESSION_LABELS, EXAM_STATUS_LABELS, EXAM_TYPE_LABELS } from './planning/constants';

const PAGE_SIZE = 6;

const STATUS_STYLE: Record<string, string> = {
  scheduled: 'bg-navy-100 text-navy-700 dark:bg-navy-400/10 dark:text-navy-300',
  in_progress: 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  completed: 'bg-green-100 text-green-700 dark:bg-green-500/10 dark:text-green-300',
  cancelled: 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300',
};

/**
 * Exams scheduling: paginated list (class, course, teacher, date/time, room,
 * coefficient) with class + date-range filters, a create/edit modal (class
 * dropdown + times + coefficient), and delete. Overlapping exams for the same
 * class on the same day are rejected server-side (surfaced as an error).
 */
/**
 * One route, two views — the same split as Grades and Attendance.
 *
 * Staff schedule exams: class/date filters, a create modal with invigilator and
 * room pickers, and a seating-plan generator. A learner is asking "when are my
 * exams?", and the staff page cannot answer it well — it loads teachers and
 * rooms on mount purely to populate those pickers, and GET /teachers 403s for a
 * Student, which paints a permissions banner over the page.
 *
 * The learner list needs no portal endpoint: GET /exams is already narrowed by
 * class MEMBERSHIP (ScopeService.filterByEnrolledClass), so a student receives
 * exactly their own class's exams and a parent their children's. Seating stays
 * out of reach — it maps classmates to seats and is guarded by assertOwnsExam.
 */
export function ExamsPage() {
  const { user } = useAuth();
  const moduleTitle = useModuleLabel('exams');
  const learner = user?.role === 'Student' || user?.role === 'Parent';
  return learner ? <MyExams moduleTitle={moduleTitle} /> : <StaffExams moduleTitle={moduleTitle} />;
}

/** Read-only exam schedule for the signed-in student, or their children. */
function MyExams({ moduleTitle }: { moduleTitle: string }) {
  const { t, formatDate } = useI18n();
  const { isParent } = useChild();
  const { academicYearId } = useAcademicYear();
  const [exams, setExams] = useState<Exam[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    apiListExams(undefined, academicYearId)
      .then((rows) => { if (live) setExams(rows); })
      .catch((e) => { if (live) { setError((e as Error).message); setExams([]); } });
    return () => { live = false; };
  }, [academicYearId]);

  // Upcoming first, then past — a learner cares about what is coming.
  const today = new Date().toISOString().slice(0, 10);
  const [upcoming, past] = useMemo(() => {
    const sorted = [...(exams ?? [])].sort((a, b) => a.date.localeCompare(b.date));
    return [sorted.filter((e) => e.date >= today), sorted.filter((e) => e.date < today).reverse()];
  }, [exams, today]);

  const Table = ({ rows }: { rows: Exam[] }) => (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
            <th className="px-4 py-2.5 font-medium">{t('Exam')}</th>
            <th className="px-4 py-2.5 font-medium">{t('Class')}</th>
            <th className="px-4 py-2.5 font-medium">{t('Date')}</th>
            <th className="px-4 py-2.5 font-medium">{t('Time')}</th>
            <th className="px-4 py-2.5 font-medium">{t('Room')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => (
            <tr key={e.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
              <td className="px-4 py-2.5 font-medium">{e.name}</td>
              <td className="px-4 py-2.5 text-surface-600 dark:text-surface-300">{e.className ?? e.courseName ?? '—'}</td>
              <td className="px-4 py-2.5">{formatDate(e.date)}</td>
              <td className="px-4 py-2.5 text-surface-500">{e.startTime}–{e.endTime}</td>
              <td className="px-4 py-2.5 text-surface-500">{e.roomName ?? e.room ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{moduleTitle}</h1>
        <p className="mt-1 text-surface-500">
          {isParent ? t("Exams for your children's classes.") : t('Exams for the classes you are enrolled in.')}
        </p>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      {exams === null ? (
        <div className="card flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
      ) : exams.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 py-12 text-center">
          <FileSpreadsheet size={26} className="text-surface-400" />
          <p className="text-sm text-surface-500">{t('No exams scheduled yet.')}</p>
          <p className="text-xs text-surface-400">{t('Exams appear here once they are scheduled for your classes.')}</p>
        </div>
      ) : (
        <>
          <div className="card p-0 overflow-hidden">
            <p className="border-b border-surface-200 px-4 py-3 font-semibold dark:border-surface-800">
              {t('Upcoming')} <span className="ml-1 text-sm font-normal text-surface-400">({upcoming.length})</span>
            </p>
            {upcoming.length === 0
              ? <p className="px-4 py-6 text-center text-sm text-surface-500">{t('Nothing coming up.')}</p>
              : <Table rows={upcoming} />}
          </div>
          {past.length > 0 && (
            <div className="card p-0 overflow-hidden">
              <p className="border-b border-surface-200 px-4 py-3 font-semibold dark:border-surface-800">
                {t('Past')} <span className="ml-1 text-sm font-normal text-surface-400">({past.length})</span>
              </p>
              <Table rows={past} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function StaffExams({ moduleTitle }: { moduleTitle: string }) {
  // Students/parents never reach this component (see ExamsPage above);
  // `canWrite` still gates a read-only staff role such as a restricted Manager.
  const { t, plural, formatDate } = useI18n();
  const mayWrite = useSubscription().canWrite('exams');
  // Exams are scoped to the header's selected year (list, class picker, create).
  const { academicYearId } = useAcademicYear();
  const { branding } = useBranding();
  const [exams, setExams] = useState<Exam[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const [filterClass, setFilterClass] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterSemester, setFilterSemester] = useState('');
  const [filterSession, setFilterSession] = useState('');

  const [editing, setEditing] = useState<{ exam: Exam | null } | null>(null);
  const [deleting, setDeleting] = useState<Exam | null>(null);
  const [seatingFor, setSeatingFor] = useState<Exam | null>(null);
  const [absencesFor, setAbsencesFor] = useState<Exam | null>(null);

  useEffect(() => {
    apiListClasses(academicYearId).then(setClasses).catch(() => setClasses([]));
  }, [academicYearId]);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setExams(await apiListExams(
        { classId: filterClass || undefined, from: from || undefined, to: to || undefined, status: filterStatus || undefined, semester: filterSemester || undefined, session: filterSession || undefined },
        academicYearId,
      ));
      setPage(1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    reload();
  }, [filterClass, from, to, filterStatus, filterSemester, filterSession, academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  const pageCount = Math.max(1, Math.ceil(exams.length / PAGE_SIZE));
  const current = useMemo(() => exams.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [exams, page]);

  // The whole filtered set (class + date-range filters), not the visible page.
  const exportCsv = () => downloadCsv('exams', exams, [
    { header: 'ID', value: (r) => r.id },
    { header: 'Exam', value: (r) => r.name },
    { header: 'Class', value: (r) => r.className },
    { header: 'Course', value: (r) => r.courseName },
    { header: 'Teacher', value: (r) => r.teacherName },
    { header: 'Date', value: (r) => r.date },
    { header: 'Start', value: (r) => r.startTime },
    { header: 'End', value: (r) => r.endTime },
    { header: 'Room', value: (r) => r.roomName ?? r.room },
    { header: 'Invigilators', value: (r) => (r.invigilatorNames ?? []).join(', ') },
    { header: 'Coefficient', value: (r) => r.coefficient },
    { header: 'Semester', value: (r) => r.semester ?? '' },
    { header: 'Type', value: (r) => (r.examType === 'ds' ? 'DS' : r.examType === 'exam' ? 'Exam' : '') },
    { header: 'Session', value: (r) => r.session },
    { header: 'Status', value: (r) => r.status },
  ]);

  // The whole filtered set as a printable week-by-week calendar (feedback #508).
  const printCalendar = () => {
    const scope = [
      filterSemester || null,
      EXAM_SESSION_LABELS[filterSession] ? t(EXAM_SESSION_LABELS[filterSession]) : null,
    ].filter(Boolean).join(' · ');
    const blocked = printExamCalendar({
      exams,
      className: classes.find((c) => String(c.id) === filterClass)?.name ?? null,
      scope: scope || null,
      logoUrl: branding?.logoUrl ?? null,
    });
    if (blocked) setError(blocked);
  };

  async function onDeleteConfirmed() {
    if (!deleting) return;
    try {
      await apiDeleteExam(deleting.id);
      setDeleting(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
      setDeleting(null);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{moduleTitle}</h1>
          <p className="mt-1 text-surface-500">{t('Schedule assessments per class.')}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            className="inline-flex items-center rounded-lg border border-surface-200 px-3 py-2.5 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800"
            onClick={exportCsv} disabled={exams.length === 0}
            title={t('Download the current list as a CSV (opens in Excel)')}
          >
            <Download size={16} className="mr-1.5" /> {t('Export')}
          </button>
          <button
            className="inline-flex items-center rounded-lg border border-surface-200 px-3 py-2.5 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800"
            onClick={printCalendar} disabled={exams.length === 0}
            title={t('Print the exam calendar, one page per week')}
          >
            <Printer size={16} className="mr-1.5" /> {t('Print calendar')}
          </button>
          {mayWrite && (
            <button className="btn-primary" onClick={() => setEditing({ exam: null })}>
              <Plus size={16} className="mr-1.5" /> {t('Schedule exam')}
            </button>
          )}
        </div>
      </div>

      <div className="card flex flex-wrap items-end gap-4">
        <div className="min-w-[200px] flex-1">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Class')}</label>
          <select className="field" value={filterClass} onChange={(e) => setFilterClass(e.target.value)}>
            <option value="">{t('All classes')}</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('From')}</label>
          <input className="field" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('To')}</label>
          <input className="field" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Semester')}</label>
          <select className="field" value={filterSemester} onChange={(e) => setFilterSemester(e.target.value)}>
            <option value="">{t('filter::All')}</option>
            <option value="S1">S1</option>
            <option value="S2">S2</option>
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Exam session')}</label>
          <select className="field" value={filterSession} onChange={(e) => setFilterSession(e.target.value)}>
            <option value="">{t('filter::All')}</option>
            <option value="normal">{t(EXAM_SESSION_LABELS.normal)}</option>
            <option value="retake">{t(EXAM_SESSION_LABELS.retake)}</option>
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Status')}</label>
          <select className="field" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
            <option value="">{t('filter::All')}</option>
            {Object.entries(EXAM_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
          </select>
        </div>
        {(filterClass || from || to || filterStatus || filterSemester || filterSession) && (
          <button
            className="rounded-lg px-3 py-2.5 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
            onClick={() => {
              setFilterClass('');
              setFrom('');
              setTo('');
              setFilterStatus('');
              setFilterSemester('');
              setFilterSession('');
            }}
          >
            {t('Clear')}
          </button>
        )}
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500">
            <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
          </div>
        ) : exams.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <FileSpreadsheet size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{t('No exams scheduled.')}</p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                    <th className="px-4 py-3 font-medium">{t('Exam')}</th>
                    <th className="px-4 py-3 font-medium">{t('Class')}</th>
                    <th className="px-4 py-3 font-medium">{t('Date')}</th>
                    <th className="px-4 py-3 font-medium">{t('Time')}</th>
                    <th className="px-4 py-3 font-medium">{t('Room')}</th>
                    <th className="px-4 py-3 font-medium">{t('Sem.')}</th>
                    <th className="px-4 py-3 font-medium">{t('Type')}</th>
                    <th className="px-4 py-3 font-medium">{t('Exam session')}</th>
                    <th className="px-4 py-3 font-medium">{t('Status')}</th>
                    <th className="px-4 py-3 font-medium">{t('Coef')}</th>
                    <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {current.map((e) => (
                    <tr key={e.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                      <td className="px-4 py-3 font-medium">{e.name}</td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                        {e.className ?? '—'}
                        {e.courseName && <span className="block text-xs text-surface-400">{e.courseName}</span>}
                      </td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{formatDate(e.date)}</td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                        {e.startTime}–{e.endTime}
                      </td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{e.room ?? '—'}</td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{e.semester ?? '—'}</td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{e.examType && EXAM_TYPE_LABELS[e.examType] ? t(EXAM_TYPE_LABELS[e.examType]) : '—'}</td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{EXAM_SESSION_LABELS[e.session] ? t(EXAM_SESSION_LABELS[e.session]) : e.session}</td>
                      <td className="px-4 py-3">
                        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[e.status] ?? 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300'}`}>
                          {EXAM_STATUS_LABELS[e.status] ? t(EXAM_STATUS_LABELS[e.status]) : e.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{e.coefficient}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          {mayWrite && (
                            <>
                              <button
                                className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                                title={t('Edit')}
                                onClick={() => setEditing({ exam: e })}
                              >
                                <Pencil size={15} />
                              </button>
                              <button
                                className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                                title={t('Seating plan')}
                                onClick={() => setSeatingFor(e)}
                              >
                                <Armchair size={15} />
                              </button>
                              <button
                                className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                                title={t('Absences')}
                                onClick={() => setAbsencesFor(e)}
                              >
                                <UserX size={15} />
                              </button>
                              <button
                                className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
                                title={t('Delete')}
                                onClick={() => setDeleting(e)}
                              >
                                <Trash2 size={15} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between border-t border-surface-200 px-4 py-3 text-sm text-surface-500 dark:border-surface-800">
              <span>
                {plural(exams.length, { one: '{count} exam · page {page} of {pages}', other: '{count} exams · page {page} of {pages}' }, { page, pages: pageCount })}
              </span>
              <div className="flex items-center gap-1">
                <button
                  className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800"
                  disabled={page >= pageCount}
                  onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {editing && (
        <ExamModal
          exam={editing.exam}
          classes={classes}
          academicYearId={academicYearId}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await reload();
          }}
        />
      )}

      {deleting && <ConfirmDelete exam={deleting} onCancel={() => setDeleting(null)} onConfirm={onDeleteConfirmed} />}
      {seatingFor && <SeatingModal exam={seatingFor} onClose={() => setSeatingFor(null)} />}
      {absencesFor && <AbsencesModal exam={absencesFor} onClose={() => setAbsencesFor(null)} />}
    </div>
  );
}

function ExamModal({
  exam,
  classes,
  academicYearId,
  onClose,
  onSaved,
}: {
  exam: Exam | null;
  classes: ClassItem[];
  academicYearId?: string;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const { t, plural, rich } = useI18n();
  const [form, setForm] = useState<ExamInput>({
    classId: exam?.classId ?? '',
    courseId: exam?.courseId ?? '',
    name: exam?.name ?? '',
    date: exam?.date ?? '',
    startTime: exam?.startTime ?? '09:00',
    endTime: exam?.endTime ?? '11:00',
    room: exam?.room ?? '',
    roomId: exam?.roomId ?? undefined,
    invigilators: exam?.invigilators ?? [],
    coefficient: exam?.coefficient ?? 1,
    description: exam?.description ?? '',
    semester: exam?.semester ?? 'S1',
    session: exam?.session ?? 'normal',
    status: exam?.status ?? 'scheduled',
    // Never preselected: whoever schedules says which it is (feedback #773).
    examType: exam?.examType ?? '',
  });
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  // 240 teachers on the largest tenant, so the invigilator picker is filtered.
  const [invigilatorQuery, setInvigilatorQuery] = useState('');
  const { academicYearId: pickerYearId } = useAcademicYear();
  useEffect(() => {
    apiListTeachers({ academicYearId: pickerYearId }).then(setTeachers).catch(() => undefined);
    apiListRooms().then(setRooms).catch(() => undefined);
  }, [pickerYearId]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof ExamInput>(k: K, v: ExamInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  /*
   * Feedback #473: an exam is planned for a CLASS and one of ITS SUBJECTS, not a
   * free-typed name. The list is what the class actually takes — the filière's
   * subjects for its year, plus the subjects it has a teacher assigned for, plus
   * the class's own legacy course — and the exam is named after the subject.
   * `semester` is read off the subject's module, so it is no longer asked
   * unless the study plan does not position the subject. A class with no
   * subject at all falls back to a typed name so scheduling is never blocked.
   */
  const examClass = classes.find((c) => String(c.id) === String(form.classId)) ?? null;
  const subjects = useClassSubjects(examClass, exam && String(exam.classId) === String(form.classId) ? { id: exam.courseId, name: exam.courseName } : undefined);
  const subject = subjects?.find((o) => o.id === String(form.courseId ?? '')) ?? null;
  const manualName = subjects !== null && subjects.length === 0 && !!form.classId;
  const pickClass = (classId: string) => setForm((f) => ({ ...f, classId, courseId: '', name: f.classId === classId ? f.name : exam && classId === exam.classId ? exam.name : '' }));
  const pickSubject = (courseId: string) => {
    const opt = subjects?.find((o) => o.id === courseId) ?? null;
    setForm((f) => ({ ...f, courseId, ...(opt?.semester ? { semester: opt.semester } : {}) }));
  };

  // Advisory room-conflict check: exams live in their own table (not the
  // scheduling plugin's timetable slots), so nothing else in the app checks
  // whether a room is already booked by ANOTHER exam at an overlapping time.
  // Non-blocking — an Admin may still knowingly double-book a large amphi.
  const [roomConflict, setRoomConflict] = useState<Exam | null>(null);
  useEffect(() => {
    let live = true;
    setRoomConflict(null);
    if (!form.roomId || !form.date || !form.startTime || !form.endTime) return;
    apiListExams({ from: form.date, to: form.date })
      .then((rows) => {
        if (!live) return;
        const clash = rows.find(
          (r) => r.id !== exam?.id && r.roomId === form.roomId && form.startTime < r.endTime && r.startTime < form.endTime,
        );
        setRoomConflict(clash ?? null);
      })
      .catch(() => undefined);
    return () => { live = false; };
  }, [form.roomId, form.date, form.startTime, form.endTime, exam?.id]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      // Named after the subject — unless an existing exam keeps its subject, in
      // which case its own name is left alone rather than silently renamed.
      const name = manualName ? form.name.trim() : subject && !(exam && exam.courseId === subject.id) ? subject.name : form.name.trim() || subject?.name || '';
      if (!name) throw new Error(t('Choose the subject of the exam.'));
      if (!exam && !form.examType) throw new Error(t('Say whether this is a DS or an exam.'));
      const payload: ExamInput = {
        ...form,
        name,
        courseId: manualName ? (exam ? null : undefined) : form.courseId || (exam ? null : undefined),
        room: (form.room ?? '').toString().trim() || null,
        roomId: form.roomId || null,
        invigilators: form.invigilators ?? [],
        description: (form.description ?? '').toString().trim() || null,
        coefficient: Number(form.coefficient) || 1,
        examType: form.examType || undefined,
      };
      if (exam) await apiUpdateExam(exam.id, payload);
      else await apiCreateExam({ ...payload, room: payload.room ?? undefined, roomId: payload.roomId ?? undefined, description: payload.description ?? undefined, examType: form.examType ?? '', academicYearId });
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{exam ? t('Edit exam') : t('Schedule exam')}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}>
            <X size={18} />
          </button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Class')}</label>
            <select className="field" value={form.classId} onChange={(e) => pickClass(e.target.value)} required>
              <option value="">{t('Select a class…')}</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.program_name ? ` · ${c.program_name}` : c.course_name ? ` · ${c.course_name}` : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            {manualName ? (
              <>
                <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Exam title')}</label>
                <input className="field" value={form.name} onChange={(e) => set('name', e.target.value)} required />
                <p className="mt-1 text-xs text-surface-400">{t("This class has no subject yet: type the exam's title.")}</p>
              </>
            ) : (
              <>
                <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Exam subject')}</label>
                <select className="field" value={form.courseId ?? ''} onChange={(e) => pickSubject(e.target.value)} required disabled={!form.classId || subjects === null}>
                  <option value="">{!form.classId ? t('Select a class first…') : subjects === null ? t('Loading…') : t('Select a subject…')}</option>
                  {(subjects ?? []).map((o) => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                </select>
              </>
            )}
          </div>
          <div className="sm:col-span-2">
            <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Type')}</span>
            <div role="radiogroup" aria-label={t('Type')} className="flex gap-6 text-sm">
              {(['ds', 'exam'] as const).map((key) => (
                <label key={key} className="flex items-center gap-2">
                  <input type="radio" name="exam-type" required={!exam} checked={form.examType === key} onChange={() => set('examType', key)} /> {t(EXAM_TYPE_LABELS[key])}
                </label>
              ))}
            </div>
          </div>
          <div className="sm:col-span-2">
            <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Exam session')}</span>
            <div role="radiogroup" aria-label={t('Exam session')} className="flex gap-6 text-sm">
              {(['normal', 'retake'] as const).map((key) => (
                <label key={key} className="flex items-center gap-2">
                  <input type="radio" name="exam-session" checked={(form.session ?? 'normal') === key} onChange={() => set('session', key)} /> {t(EXAM_SESSION_LABELS[key])}
                </label>
              ))}
            </div>
            <p className="mt-1 text-xs text-surface-400">{t("Chosen per subject: each exam is for one subject, so a class can sit one subject's main session and another's retake.")}</p>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Date')}</label>
            <input className="field" type="date" value={form.date} onChange={(e) => set('date', e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Start time')}</label>
            <input className="field" type="time" value={form.startTime} onChange={(e) => set('startTime', e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('End time')}</label>
            <input className="field" type="time" value={form.endTime} onChange={(e) => set('endTime', e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Exam room')} <span className="text-surface-400">{t('(for seating capacity)')}</span></label>
            <select className="field" value={form.roomId ?? ''} onChange={(e) => set('roomId', e.target.value || null)}>
              <option value="">—</option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>{plural(r.capacity, { one: '{room} ({count} seat)', other: '{room} ({count} seats)' }, { room: r.name })}</option>
              ))}
            </select>
            {roomConflict && (
              <p className="mt-1.5 flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400">
                <AlertTriangle size={12} /> {t('Room already booked by “{exam}” ({start}–{end})', { exam: roomConflict.name, start: roomConflict.startTime, end: roomConflict.endTime })}
              </p>
            )}
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{rich('Invigilators <hint>(exam supervisors)</hint>', { hint: (c) => <span className="text-surface-400">{c}</span> })}</label>
            {/*
              Every teacher was rendered as a chip in an unbounded flex-wrap
              (feedback #432). With 240 teachers on iteam_university that is a
              block far taller than the dialog, and because this modal uses the
              legacy Overlay — where the whole PANEL scrolls rather than an inner
              body — the chips spilled outside it and painted over the page.

              Two fixes, both needed: the list is BOUNDED and scrolls in place,
              and it is SEARCHABLE, because 240 chips are unusable even when they
              scroll. Selected invigilators are pinned to the front so filtering
              can never hide who is already chosen — losing track of the
              selection while searching is what makes these pickers worse than a
              plain list.
            */}
            {teachers.length > 12 && (
              <input
                className="field mb-2 w-full"
                placeholder={t('Search teachers…')}
                value={invigilatorQuery}
                onChange={(e) => setInvigilatorQuery(e.target.value)}
              />
            )}
            <div className="flex max-h-40 flex-wrap items-start gap-2 overflow-y-auto rounded-lg border border-surface-200 p-2 dark:border-surface-700">
              {(() => {
                const chosen = form.invigilators ?? [];
                const q = invigilatorQuery.trim().toLowerCase();
                if (teachers.length === 0) return <span className="text-xs text-surface-400">{t('No teachers yet')}</span>;
                const visible = teachers
                  .filter((tc) => chosen.includes(tc.id) || !q || (tc.name ?? '').toLowerCase().includes(q))
                  .sort((a, b) => Number(chosen.includes(b.id)) - Number(chosen.includes(a.id)));
                if (visible.length === 0) return <span className="text-xs text-surface-400">{t('No teacher matches that search.')}</span>;
                return visible.map((tc) => {
                  const sel = chosen.includes(tc.id);
                  return (
                    <button
                      key={tc.id}
                      type="button"
                      onClick={() => set('invigilators', sel ? chosen.filter((x) => x !== tc.id) : [...chosen, tc.id])}
                      className={
                        'h-fit shrink-0 rounded-full px-3 py-1 text-xs font-medium transition ' +
                        (sel ? 'bg-brand-600 text-white' : 'bg-surface-100 text-surface-600 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-300 dark:hover:bg-surface-700')
                      }
                    >
                      {tc.name}
                    </button>
                  );
                });
              })()}
            </div>
            {(form.invigilators ?? []).length > 0 && (
              <p className="mt-1 text-xs text-surface-400">{t('{count} selected', { count: (form.invigilators ?? []).length })}</p>
            )}
          </div>
          {(manualName || (subject && !subject.semester)) && (
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Semester')}</label>
              <select className="field" value={form.semester ?? 'S1'} onChange={(e) => set('semester', e.target.value)}>
                <option value="S1">S1</option>
                <option value="S2">S2</option>
              </select>
            </div>
          )}
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
              {t('Observations')} <span className="text-surface-400">{t('(optional)')}</span>
            </label>
            <textarea className="field min-h-[64px]" value={form.description ?? ''} onChange={(e) => set('description', e.target.value)} />
          </div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {saving ? t('Saving…') : exam ? t('Save changes') : t('Schedule exam')}
          </button>
        </div>
      </form>
    </Overlay>
  );
}

function ConfirmDelete({ exam, onCancel, onConfirm }: { exam: Exam; onCancel: () => void; onConfirm: () => void | Promise<void> }) {
  const { t, rich, formatDate } = useI18n();
  const [busy, setBusy] = useState(false);
  return (
    <Overlay onClose={onCancel}>
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-semibold">{t('Delete exam?')}</h2>
        <p className="text-sm text-surface-600 dark:text-surface-300">
          {rich('This permanently removes <b>{name}</b> ({date}). This cannot be undone.', { b: (c) => <span className="font-medium">{c}</span>, name: exam.name, date: formatDate(exam.date) })}
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onCancel} disabled={busy}>
            {t('Cancel')}
          </button>
          <button
            className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
            onClick={async () => {
              setBusy(true);
              await onConfirm();
            }}
            disabled={busy}
          >
            {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Trash2 size={16} className="mr-1.5" />}
            {t('Delete')}
          </button>
        </div>
      </div>
    </Overlay>
  );
}


/** Seating plan: generate (deterministic shuffle) + printable list. */
function SeatingModal({ exam, onClose }: { exam: Exam; onClose: () => void }) {
  const { t, formatDate } = useI18n();
  const [seats, setSeats] = useState<ExamSeat[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    apiGetExamSeating(exam.id).then(setSeats).catch(() => setSeats([]));
  }, [exam.id]);
  async function generate() {
    setBusy(true);
    setError(null);
    try {
      setSeats(await apiGenerateExamSeating(exam.id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Overlay onClose={onClose}>
      <div className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t('Seating — {exam}', { exam: exam.name })}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <p className="text-sm text-surface-500">
          {exam.className ?? ''} · {formatDate(exam.date)} · {exam.roomName ?? exam.room ?? t('no room')}
          {exam.invigilatorNames.length > 0 && <span className="block text-xs">{t('Invigilators: {names}', { names: exam.invigilatorNames.join(', ') })}</span>}
        </p>
        <div className="flex gap-2">
          <button onClick={generate} disabled={busy} className="btn-primary">
            {busy ? <Loader2 size={15} className="mr-1.5 animate-spin" /> : <Armchair size={15} className="mr-1.5" />}
            {seats && seats.length ? t('Regenerate') : t('Generate seating')}
          </button>
          {seats && seats.length > 0 && (
            <button onClick={() => window.print()} className="flex items-center gap-1.5 rounded-lg border border-surface-200 px-3 py-2 text-sm font-medium hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800">
              <Printer size={15} /> {t('Print')}
            </button>
          )}
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="max-h-80 overflow-y-auto rounded-lg border border-surface-200 dark:border-surface-800">
          {seats === null ? (
            <div className="grid h-24 place-items-center text-surface-400"><Loader2 size={18} className="animate-spin" /></div>
          ) : seats.length === 0 ? (
            <div className="grid h-24 place-items-center text-sm text-surface-400">{t('No seating generated yet.')}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-xs uppercase text-surface-400 dark:border-surface-800">
                    <th className="px-4 py-2">{t('Seat')}</th>
                    <th className="px-4 py-2">{t('Student')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                  {seats.map((s) => (
                    <tr key={s.studentId}>
                      <td className="px-4 py-2 font-bold">{s.seatNumber}</td>
                      <td className="px-4 py-2">{s.studentName ?? s.studentId}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </Overlay>
  );
}

/** Absence ledger: the class roster with a toggle per student + a reason. */
function AbsencesModal({ exam, onClose }: { exam: Exam; onClose: () => void }) {
  const { t, plural, formatDate } = useI18n();
  const [roster, setRoster] = useState<RosterStudent[] | null>(null);
  const [absences, setAbsences] = useState<ExamAbsence[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiGetClassStudents(exam.classId).then(setRoster).catch(() => setRoster([]));
    apiGetExamAbsences(exam.id).then(setAbsences).catch(() => undefined);
  }, [exam.id, exam.classId]);

  const absentIds = new Set(absences.map((a) => a.studentId));

  async function toggle(studentId: string) {
    setBusyId(studentId);
    setError(null);
    try {
      if (absentIds.has(studentId)) {
        await apiRemoveExamAbsence(exam.id, studentId);
        setAbsences((prev) => prev.filter((a) => a.studentId !== studentId));
      } else {
        const reason = reasons[studentId]?.trim() || null;
        const absence = await apiMarkExamAbsence(exam.id, studentId, reason);
        setAbsences((prev) => [...prev.filter((a) => a.studentId !== studentId), absence]);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <div className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t('Absences — {exam}', { exam: exam.name })}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <p className="text-sm text-surface-500">{exam.className ?? ''} · {formatDate(exam.date)}</p>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="max-h-96 overflow-y-auto rounded-lg border border-surface-200 dark:border-surface-800">
          {roster === null ? (
            <div className="grid h-24 place-items-center text-surface-400"><Loader2 size={18} className="animate-spin" /></div>
          ) : roster.length === 0 ? (
            <div className="grid h-24 place-items-center text-sm text-surface-400">{t('The class has no enrolled students.')}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-xs uppercase text-surface-400 dark:border-surface-800">
                    <th className="px-4 py-2 w-12">{t('Absent')}</th>
                    <th className="px-4 py-2">{t('Student')}</th>
                    <th className="px-4 py-2">{t('Reason')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                  {roster.map((s) => {
                    const isAbsent = absentIds.has(s.id);
                    return (
                      <tr key={s.id} className={isAbsent ? 'bg-red-50/60 dark:bg-red-500/5' : ''}>
                        <td className="px-4 py-2">
                          <input
                            type="checkbox"
                            checked={isAbsent}
                            disabled={busyId === s.id}
                            onChange={() => toggle(s.id)}
                            className="h-4 w-4 rounded border-surface-300 text-brand-600"
                          />
                        </td>
                        <td className="px-4 py-2">{s.name ?? s.id}</td>
                        <td className="px-4 py-2">
                          <input
                            className="field min-w-0 py-1 text-xs"
                            placeholder={isAbsent ? t('Reason…') : '—'}
                            value={isAbsent ? (absences.find((a) => a.studentId === s.id)?.reason ?? '') : (reasons[s.id] ?? '')}
                            onChange={(e) => setReasons((r) => ({ ...r, [s.id]: e.target.value }))}
                            disabled={busyId === s.id}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <p className="text-xs text-surface-400">
          {plural(absences.length, { one: '{count} absent · the ledger also feeds future exam-grade calculation.', other: '{count} absents · the ledger also feeds future exam-grade calculation.' })}
        </p>
      </div>
    </Overlay>
  );
}
