import { useEffect, useMemo, useState, FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CalendarDays, Plus, Loader2, Pencil, Trash2, Users, ChevronLeft, ChevronRight, X, UserPlus, BookOpen, Search } from 'lucide-react';
import {
  apiListClasses,
  apiCreateClass,
  apiUpdateClass,
  apiDeleteClass,
  apiGetClassStudents,
  apiEnrollStudent,
  apiUnenrollStudent,
  apiListCourses,
  apiGetGradingFormula,
  apiSetGradingFormula,
  apiListCourseTeachers,
  apiAssignCourseTeacher,
  apiRemoveCourseTeacher,
  apiListTeachers,
  apiListStudents,
  apiListPrograms,
  apiListModules,
  apiGetProgram,
  ClassItem,
  ClassInput,
  RosterStudent,
  Course,
  Teacher,
  Student,
  Program,
  Module,
  CourseTeacherAssignment,
} from '../api';
import { useI18n } from '../i18n';
import { useSubscription } from '../subscription';
import { useModuleLabel } from '../hooks/useModuleLabel';
import { useAcademicYear } from '../academic-year';
import { ConfirmModal, Modal, Overlay } from '../components/ui/Modal';
import { PageTabs } from '../components/ui/Tabs';
import { StudentAvatar } from '../components/StudentAvatar';
import { StudentPicker } from '../components/StudentPicker';
import { useStudentPhotos } from '../hooks/useStudentPhotos';
import { semesterKey, semesterLabel, studyYearLabel } from '../utils/studyYear';

const PAGE_SIZE = 5;

/**
 * Classes management: paginated list + create/edit modal (course & teacher
 * dropdowns) + a roster modal (enroll/unenroll with a student dropdown) + delete
 * confirmation. Course/teacher/student names are resolved server-side over the bus.
 */
/** `embedded` drops the page heading + outer width when rendered as Scolarité's "Classes" tab (same contract as TeacherPaymentsPage inside Finances). */
export function ClassesPage({ embedded = false }: { embedded?: boolean } = {}) {
  // Role-aware heading: "Courses" for staff, "My Courses" for a teacher or
  // student, "My Children's Courses" for a parent — one route, one page.
  const moduleTitle = useModuleLabel('classes');
  // Students/parents reach this page read-only: the API filters their rows,
  // and `canWrite` hides every mutating control (the backend enforces too).
  const mayWrite = useSubscription().canWrite('classes');
  const { t } = useI18n();
  const navigate = useNavigate();
  // Scopes the cohort fallback to the header's selected year; real classes have
  // no year column and are returned regardless (they scope by start/end date).
  const { academicYearId } = useAcademicYear();
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  // The list already loads in full for client-side pagination, so filtering it
  // here (rather than a server round-trip) keeps this in sync with that.
  const [search, setSearch] = useState('');

  const [editing, setEditing] = useState<{ item: ClassItem | null } | null>(null);
  // One modal for the whole "who's in this class" question (teachers +
  // students as two tabs) — it used to be two separate icons/modals
  // (Roster, Course assignments), which split one task across two clicks.
  const [managing, setManaging] = useState<ClassItem | null>(null);
  const [deleting, setDeleting] = useState<ClassItem | null>(null);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setClasses(await apiListClasses(academicYearId));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    reload();
  }, [academicYearId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return classes;
    return classes.filter((c) =>
      [c.name, c.course_name, c.teacher_name, c.room].some((v) => v?.toLowerCase().includes(q))
    );
  }, [classes, search]);
  useEffect(() => {
    setPage(1);
  }, [search]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = useMemo(() => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [filtered, page]);
  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  async function onDeleteConfirmed() {
    if (!deleting) return;
    try {
      await apiDeleteClass(deleting.id);
      setDeleting(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
      setDeleting(null);
    }
  }

  return (
    <div className={embedded ? 'space-y-6' : 'mx-auto max-w-4xl space-y-6'}>
      <div className="flex items-center justify-between">
        {embedded ? (
          // Scolarité already carries the h1; a second one would read as two pages.
          <p className="text-surface-500">{t('Course offerings with a teacher and a student roster.')}</p>
        ) : (
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{moduleTitle}</h1>
            <p className="mt-1 text-surface-500">{t('Course offerings with a teacher and a student roster.')}</p>
          </div>
        )}
        {mayWrite && (
          <button className="btn-primary" onClick={() => setEditing({ item: null })}>
            <Plus size={16} className="mr-1.5" /> {t('Add Class')}
          </button>
        )}
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      {classes.length > 0 && (
        <div className="card">
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
            <input
              className="field pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('Search by class, course, teacher or room')}
              aria-label={t('Search classes')}
            />
          </div>
        </div>
      )}

      {loading ? (
        <div className="card flex items-center justify-center gap-2 py-12 text-surface-500">
          <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
        </div>
      ) : classes.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 py-12 text-center">
          <CalendarDays size={26} className="text-surface-400" />
          <p className="text-sm text-surface-500">{t('No classes yet. Click “Add Class”.')}</p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 py-12 text-center">
          <Search size={26} className="text-surface-400" />
          <p className="text-sm text-surface-500">{t('No classes match your search.')}</p>
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {current.map((c) => (
              <div
                key={c.id}
                // Clicking the card opens its own page (name, dates, roster,
                // grading formula, teachers & students) — the quick-action
                // icons below stopPropagation so they keep working in place.
                onClick={() => navigate(`/dashboard/classes/${c.id}`)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    navigate(`/dashboard/classes/${c.id}`);
                  }
                }}
                tabIndex={0}
                role="link"
                aria-label={`${t('Open')} ${c.name}`}
                className="card flex cursor-pointer flex-col gap-3 transition hover:bg-surface-50 focus:outline-none focus-visible:bg-surface-50 dark:hover:bg-surface-800/50 dark:focus-visible:bg-surface-800/50"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="truncate font-semibold">{c.name}</h3>
                    {/* The PROGRAMME, not a course: a class follows a filière and
                        takes many subjects, each with its own teacher. */}
                    <p className="truncate text-sm text-surface-500">
                      {c.program_name ?? '—'}{c.level ? ` · ${c.level}` : ''}
                    </p>
                  </div>
                  {mayWrite && (
                    <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      <button
                        className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                        title={t('Manage teachers & students')}
                        onClick={() => setManaging(c)}
                      >
                        <Users size={15} />
                      </button>
                      <button
                        className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                        title={t('Edit')}
                        onClick={() => setEditing({ item: c })}
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
                        title={t('Delete')}
                        onClick={() => setDeleting(c)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                  <span className="text-surface-500">{t('Courses')}</span>
                  <span className="text-right text-surface-600 dark:text-surface-300">
                    {c.course_count > 0 ? c.course_count : t('None yet')}
                  </span>
                  <span className="text-surface-500">{t('Room')}</span>
                  <span className="text-right text-surface-600 dark:text-surface-300">{c.room}</span>
                </div>

                <div>
                  <div className="flex items-center justify-between text-sm text-surface-600 dark:text-surface-300">
                    <span>{t('Roster')}</span>
                    <span>
                      {c.student_count}/{c.capacity}
                    </span>
                  </div>
                  <div
                    className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-200 dark:bg-surface-700"
                    role="progressbar"
                    aria-valuenow={c.capacity ? Math.round((c.student_count / c.capacity) * 100) : 0}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={`${c.name} — ${c.student_count} ${t('of')} ${c.capacity} ${t('enrolled')}`}
                  >
                    <div
                      className={
                        'h-full rounded-full ' +
                        (!c.capacity || c.student_count < c.capacity * 0.7
                          ? 'bg-emerald-500'
                          : c.student_count < c.capacity
                            ? 'bg-amber-500'
                            : 'bg-red-500')
                      }
                      style={{ width: `${c.capacity ? Math.min(100, (c.student_count / c.capacity) * 100) : 0}%` }}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="card flex items-center justify-between py-3 text-sm text-surface-500">
            <span>
              {filtered.length} {filtered.length === 1 ? t('class') : t('classes')} · {t('page')} {page} {t('of')} {pageCount}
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

      {editing && (
        <ClassModal
          item={editing.item}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await reload();
          }}
          academicYearId={academicYearId}
        />
      )}

      {managing && (
        <ManageClassModal
          klass={managing}
          onClose={() => setManaging(null)}
          onChanged={reload}
          academicYearId={academicYearId}
        />
      )}

      {deleting && <ConfirmDelete klass={deleting} onCancel={() => setDeleting(null)} onConfirm={onDeleteConfirmed} />}
    </div>
  );
}

// Year levels offered on a class's own "Level" field — independent of a
// programme's own `level` (Licence/Master/Ingénieur, a degree type), this is
// the year WITHIN that programme (e.g. "2ème année"). Feedback #392: once a
// filière is picked, only ITS years make sense (a 3-year Licence has no
// "5ème année") — this is the fallback cap for when no filière is selected.
const MAX_CLASS_LEVEL_YEARS = 5;

function ReadOnlyField({ value }: { value: string }) {
  return (
    <div className="field flex cursor-not-allowed items-center bg-surface-50 text-surface-600 dark:bg-surface-800/60 dark:text-surface-300" aria-readonly="true">
      {value}
    </div>
  );
}

export function ClassModal({
  item,
  onClose,
  onSaved,
  academicYearId,
}: {
  item: ClassItem | null;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
  academicYearId?: string;
}) {
  const { t, lang } = useI18n();
  /*
   * No Course, no Teacher, no dates. A class is a GROUP following a programme:
   * its subjects — each with the teacher responsible for it, and for that
   * subject's course materials — are assigned in the Matières tab and live in
   * classes__class_course_teacher. And the header's academic-year selector is
   * what places a class in a year, so asking for a start/end range here was a
   * second, hand-maintained answer to the same question (the server fills the
   * underlying NOT NULL columns from the year itself).
   */
  const [form, setForm] = useState<ClassInput>({
    name: item?.name ?? '',
    room: item?.room ?? '',
    capacity: item?.capacity ?? 30,
    schedule: item?.schedule ?? '',
    hoursPerWeek: item?.hours_per_week ?? 0,
    programId: item?.program_id ?? '',
    level: item?.level ?? '',
  });
  const [programs, setPrograms] = useState<Program[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * Grading formula. Kept OUT of the main class payload because it has its own
   * endpoint and its own authorisation: a Teacher may set the weighting on a
   * class they teach without being allowed to rename it or move its room.
   * Empty strings mean "no override" — fall back to the program formula.
   */
  const [ccW, setCcW] = useState('');
  const [exW, setExW] = useState('');
  const [formulaSaving, setFormulaSaving] = useState(false);
  const [formulaMsg, setFormulaMsg] = useState<string | null>(null);

  /*
   * Feedback #384: the weekly hours and the grading formula are INHERITED from
   * the filière (Académique), not typed per class. The subjects are derived
   * exactly as the Matières tab derives them, from the class's own year.
   */
  const yearId = item?.academic_year_id ?? academicYearId;
  const [courses, setCourses] = useState<Course[]>([]);
  const [modules, setModules] = useState<Module[]>([]);
  const [inheritLoading, setInheritLoading] = useState(false);
  const programId = (form.programId ?? '').toString() || null;
  useEffect(() => {
    if (!programId) {
      setModules([]);
      return;
    }
    let live = true;
    setInheritLoading(true);
    Promise.all([
      courses.length ? Promise.resolve() : apiListCourses({ academicYearId: yearId }).then((c) => live && setCourses(c)).catch(() => undefined),
      apiListModules({ programId, academicYearId: yearId }).then((m) => live && setModules(m)).catch(() => live && setModules([])),
    ]).finally(() => live && setInheritLoading(false));
    return () => {
      live = false;
    };
  }, [programId, yearId]); // eslint-disable-line react-hooks/exhaustive-deps
  const moduleById = useMemo(() => new Map(modules.map((m) => [String(m.id), m])), [modules]);
  const subjects = useMemo(
    () => programmeCoursesFor(courses, moduleById, programId, classStudyYear((form.level ?? '').toString() || null)),
    [courses, moduleById, programId, form.level],
  );
  // null = nothing to inherit from (no filière, or a filière with no subjects
  // yet) — the hours then show "—" and the stored value is not touched.
  const fromSubjects = subjects.length ? inheritedWeeklyHours(subjects, moduleById) : null;
  // The picker's list is filtered by the header year; the class's own filière
  // may not be in it, and without it the formula would look un-inherited.
  const [fetchedProgram, setFetchedProgram] = useState<Program | null>(null);
  const listedProgram = programId ? programs.find((p) => p.id === programId) ?? null : null;
  useEffect(() => {
    setFetchedProgram(null);
    if (!programId || listedProgram) return;
    let live = true;
    apiGetProgram(programId).then((r) => live && setFetchedProgram(r.program)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [programId, listedProgram]);
  const program = listedProgram ?? fetchedProgram;
  // Feedback #392: the available "Level" years are bounded by the selected
  // filière's own duration — no filière (or a filière with no known duration
  // yet, e.g. still loading) falls back to the old fixed 5-year range.
  const levelOptions = useMemo(() => {
    const years = program?.durationYears && program.durationYears > 0 ? program.durationYears : MAX_CLASS_LEVEL_YEARS;
    return Array.from({ length: years }, (_, i) => studyYearLabel(i + 1, lang));
  }, [program, lang]);
  useEffect(() => {
    if (form.level && !levelOptions.includes(String(form.level))) set('level', '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [levelOptions]);
  // Feedback #388: the filière's own weekly hours (set in Académique) win;
  // only when it has none are the subjects added up (#384).
  const inherited: { hours: number; bySemester: Array<{ semester: number; hours: number }>; source: 'program' | 'subjects' } | null =
    program?.hoursPerWeek != null
      ? { hours: program.hoursPerWeek, bySemester: [], source: 'program' }
      : fromSubjects
        ? { ...fromSubjects, source: 'subjects' }
        : null;
  const hasOverride = ccW !== '' || exW !== '';

  useEffect(() => {
    // Unscoped on purpose: a filière is a standing curriculum track, not a per-year
    // snapshot (feedback #391 — most of iteam_university's filières predate year-scoping
    // and carry no academic_year_id at all, so filtering by the header year hid them).
    apiListPrograms().then(setPrograms).catch(() => setPrograms([]));
    if (item) {
      apiGetGradingFormula(item.id)
        .then((f) => {
          setCcW(f.ccWeight === null ? '' : String(f.ccWeight));
          setExW(f.examWeight === null ? '' : String(f.examWeight));
        })
        .catch(() => undefined);
    }
  }, [item, academicYearId]);

  /** Typing one weight fills the other, because they must total 100. */
  function setCc(v: string) {
    setCcW(v);
    setFormulaMsg(null);
    const n = Number(v);
    setExW(v === '' ? '' : Number.isFinite(n) ? String(Math.max(0, Math.min(100, 100 - n))) : exW);
  }
  function setEx(v: string) {
    setExW(v);
    setFormulaMsg(null);
    const n = Number(v);
    setCcW(v === '' ? '' : Number.isFinite(n) ? String(Math.max(0, Math.min(100, 100 - n))) : ccW);
  }

  async function saveFormula(clear = false) {
    if (!item) return;
    setFormulaSaving(true);
    setFormulaMsg(null);
    try {
      const f = clear
        ? await apiSetGradingFormula(item.id, null, null)
        : await apiSetGradingFormula(item.id, Number(ccW), Number(exW));
      setCcW(f.ccWeight === null ? '' : String(f.ccWeight));
      setExW(f.examWeight === null ? '' : String(f.examWeight));
      setFormulaMsg(clear ? 'Using the program formula.' : 'Grading formula saved.');
    } catch (e) {
      setFormulaMsg((e as Error).message);
    } finally {
      setFormulaSaving(false);
    }
  }

  /*
   * Feedback #383: a class's programme and level are ACADEMIC details — the
   * filière (and the subjects and grading formula that come with it) is what
   * the Académique module defines — so once the class exists they are shown,
   * not edited. They are chosen at creation only. The form still carries the
   * stored values, so saving the other fields sends them back unchanged.
   */
  const programLabel = (() => {
    if (!form.programId) return t('No program');
    // Feedback #385: by NAME, never the id. A filière that is no longer
    // listed has been deleted; the class still names it (the server resolves
    // deleted filières) and says so.
    if (program) return program.name;
    if (item?.program_name) return `${item.program_name} (${t('deleted filière')})`;
    return t('Unknown filière');
  })();

  const set = <K extends keyof ClassInput>(k: K, v: ClassInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload: ClassInput = {
        ...form,
        // The class belongs to the year the header is showing.
        academicYearId: academicYearId ?? null,
        name: form.name.trim(),
        room: form.room.trim(),
        capacity: Number(form.capacity) || 1,
        schedule: (form.schedule ?? '').toString().trim() || null,
        // Never typed: the filière's figure, or — when there is nothing to
        // inherit from — the stored value left as it is (it feeds teacher
        // payroll, so an edit of another field must not zero it).
        hoursPerWeek: inherited ? inherited.hours : item ? undefined : 0,
        programId: (form.programId ?? '').toString().trim() || null,
        level: (form.level ?? '').toString().trim() || null,
      };
      if (item) await apiUpdateClass(item.id, payload);
      else
        await apiCreateClass({
          ...payload,
          schedule: payload.schedule ?? undefined,
          programId: payload.programId ?? undefined,
          level: payload.level ?? undefined,
        });
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      title={item ? t('Edit class') : t('Add class')}
      onSubmit={onSubmit}
      footer={
        <>
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {saving ? t('Saving…') : item ? t('Save changes') : t('Create class')}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Name')}</label>
          <input className="field" value={form.name} onChange={(e) => set('name', e.target.value)} required />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
              {t('Program')} <span className="text-surface-400">({t('optional')})</span>
            </label>
            {/*
              Independent of Course — a class is not tied to a single subject,
              so its programme (filière) is set here rather than derived from
              whichever course it happens to teach.
            */}
            {item ? (
              <ReadOnlyField value={programLabel} />
            ) : (
              <select className="field" value={form.programId ?? ''} onChange={(e) => set('programId', e.target.value)}>
                <option value="">{t('No program')}</option>
                {programs.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
              {t('Level')} <span className="text-surface-400">({t('optional')})</span>
            </label>
            {item ? (
              <ReadOnlyField value={form.level ? String(form.level) : t('No level')} />
            ) : (
              <>
                <select className="field" value={form.level ?? ''} onChange={(e) => set('level', e.target.value)}>
                  <option value="">{t('No level')}</option>
                  {levelOptions.map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {lvl}
                    </option>
                  ))}
                </select>
                {!program && <p className="mt-1 text-xs text-surface-400">{t('Pick a filière to limit the years to its own duration.')}</p>}
              </>
            )}
          </div>
          {item && (
            <p className="text-xs text-surface-500 sm:col-span-2">
              {t('The programme and level are academic details: they are fixed once the class exists and cannot be changed here.')}
            </p>
          )}
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Room')}</label>
            <input className="field" value={form.room} onChange={(e) => set('room', e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Capacity')}</label>
            <input className="field" type="number" min={1} value={form.capacity} onChange={(e) => set('capacity', Number(e.target.value))} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Hours / week')}</label>
            {inheritLoading ? (
              <ReadOnlyField value={t('Loading…')} />
            ) : inherited ? (
              <>
                <ReadOnlyField value={`${inherited.hours} h`} />
                <p className="mt-1 text-xs text-surface-500">
                  {inherited.source === 'program' ? t('Set on the filière in the Académique module') : t("From the filière's subjects (heaviest semester)")}
                  {inherited.bySemester.length > 1 && ` — ${inherited.bySemester.map((x) => `S${x.semester} : ${x.hours} h`).join(' · ')}`}
                </p>
              </>
            ) : (
              <>
                <ReadOnlyField value="—" />
                <p className="mt-1 text-xs text-surface-500">
                  {programId
                    ? t('Set the hours on the filière in the Académique module.')
                    : t("Calculated from the filière's subjects — choose a filière.")}
                </p>
              </>
            )}
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            {t('Schedule')} <span className="text-surface-400">({t('optional')})</span>
          </label>
          <input className="field" value={form.schedule ?? ''} onChange={(e) => set('schedule', e.target.value)} placeholder={t('e.g. Mon/Wed 10:00')} />
        </div>
        {/*
          Grading formula. Only on EDIT: it needs a class id, and saving it is a
          separate request from the class fields above — so it has its own Save
          rather than riding on the form's submit, which would imply the two
          succeed or fail together when they do not.
        */}
        {/*
          Feedback #384: with a filière, the formula is the filière's — shown,
          not edited. A per-class override stored before this change still
          wins in deliberation, so it is surfaced with the one action left:
          returning to the filière's formula. A class with NO filière has
          nothing to inherit, so it keeps the editable override.
        */}
        {program ? (
          <div className="rounded-lg border border-surface-200 p-3 dark:border-surface-800">
            <p className="text-sm font-semibold">{t('Grading formula')}</p>
            <div className="mt-2">
              <ReadOnlyField value={formatGradeFormula(program.gradeFormula, t)} />
            </div>
            {program.ccGradeFormula && (
              <p className="mt-1 text-xs text-surface-500">
                {t('CC rule')} : <span className="font-mono">{program.ccGradeFormula}</span>
              </p>
            )}
            <p className="mt-1 text-xs text-surface-500">{t("Inherited from the filière — change it in the Académique module.")}</p>
            {item && hasOverride && (
              <div className="mt-3 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                <p>
                  {t('This class still has its own formula, which overrides the filière\'s')} : {t('CC')} {ccW || '—'} % · {t('Exam')} {exW || '—'} %.
                </p>
                <button
                  type="button"
                  className="mt-2 rounded-lg bg-amber-600 px-3 py-1.5 font-semibold text-white hover:bg-amber-700 disabled:opacity-40"
                  onClick={() => saveFormula(true)}
                  disabled={formulaSaving}
                >
                  {formulaSaving ? t('Saving…') : t("Use the filière's formula")}
                </button>
              </div>
            )}
            {formulaMsg && <p className="mt-2 text-xs text-surface-600 dark:text-surface-300">{formulaMsg}</p>}
          </div>
        ) : (
          item && (
          <div className="rounded-lg border border-surface-200 p-3 dark:border-surface-800">
            <p className="text-sm font-semibold">{t('Grading formula')}</p>
            <p className="mt-0.5 text-xs text-surface-500">
              {t('Leave empty to use the program formula. The two weights must total 100.')}
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('CC weight')} (%)</label>
                <input className="field" type="number" min={0} max={100} value={ccW} onChange={(e) => setCc(e.target.value)} placeholder="—" />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Exam weight')} (%)</label>
                <input className="field" type="number" min={0} max={100} value={exW} onChange={(e) => setEx(e.target.value)} placeholder="—" />
              </div>
            </div>
            {formulaMsg && <p className="mt-2 text-xs text-surface-600 dark:text-surface-300">{formulaMsg}</p>}
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-40"
                onClick={() => saveFormula(false)}
                disabled={formulaSaving || ccW === '' || exW === '' || Number(ccW) + Number(exW) !== 100}
                title={ccW === '' || exW === '' ? 'Enter both weights' : Number(ccW) + Number(exW) !== 100 ? 'The weights must total 100' : ''}
              >
                {formulaSaving ? t('Saving…') : t('Save formula')}
              </button>
              {(ccW !== '' || exW !== '') && (
                <button
                  type="button"
                  className="rounded-lg px-3 py-1.5 text-xs font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
                  onClick={() => saveFormula(true)}
                  disabled={formulaSaving}
                >
                  {t('Use program formula')}
                </button>
              )}
            </div>
          </div>
          )
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>
    </Modal>
  );
}

/**
 * Everything about who's in a class, in one place: which teachers cover which
 * of its courses (a cohort can take several) and which students are enrolled.
 * These used to be two separate icon buttons/modals (Roster, Course
 * assignments) — merged because they answer the same question ("who's in
 * this class?") and an admin routinely needs both in the same sitting.
 * `orientation="horizontal"` because this is a record-level sub-navigation
 * (like a student/course detail page's tabs), not page-level — a vertical
 * rail here would dwarf the modal.
 */
function ManageClassModal({
  klass,
  onClose,
  onChanged,
  academicYearId,
}: {
  klass: ClassItem;
  onClose: () => void;
  onChanged: () => void | Promise<void>;
  academicYearId?: string;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<'teachers' | 'students'>('teachers');

  return (
    <Overlay onClose={onClose}>
      <div className="w-full max-w-2xl space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold">{klass.name}</h2>
            {klass.course_name && <p className="text-sm text-surface-500">{klass.course_name}</p>}
          </div>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <PageTabs
          label={t('Class management sections')}
          orientation="horizontal"
          value={tab}
          onChange={setTab}
          tabs={[
            { key: 'teachers', label: t('Courses'), icon: <BookOpen size={16} /> },
            { key: 'students', label: t('Students'), icon: <Users size={16} /> },
          ]}
        >
          {tab === 'teachers' ? (
            <ClassTeachersSection klass={klass} academicYearId={academicYearId} />
          ) : (
            <ClassStudentsSection klass={klass} onChanged={onChanged} academicYearId={academicYearId} />
          )}
        </PageTabs>
      </div>
    </Overlay>
  );
}

/** The study year a class's free-text level names ('2ème année', '2A', 'L2', '2') — null when it names none. */
export function classStudyYear(level: string | null): number | null {
  const m = /[1-9]/.exec(level ?? '');
  return m ? Number(m[0]) : null;
}

/**
 * The subjects a class of `programId` at `studyYear` takes: courses under the
 * programme's modules at that year (the module carries year + semester), plus
 * courses tied to the programme directly with no module. `moduleById` must
 * hold the programme's modules. Shared by the Matières tab and the class
 * dialog's inherited hours so the two can never count different subjects.
 */
export function programmeCoursesFor(courses: Course[], moduleById: Map<string, Module>, programId: string | null, studyYear: number | null): Course[] {
  if (!programId) return [];
  const position = (c: Course) => (c.module_id ? moduleById.get(String(c.module_id)) : undefined);
  return courses
    .filter((c) => {
      const m = position(c);
      if (m) return studyYear == null || m.studyYear === studyYear;
      return !c.module_id && c.program_id === programId;
    })
    .sort((a, b) => {
      const ma = position(a);
      const mb = position(b);
      // Unpositioned subjects last; otherwise study-plan order.
      if (!ma || !mb) return ma ? -1 : mb ? 1 : a.name.localeCompare(b.name);
      return ma.studyYear - mb.studyYear || ma.semester - mb.semester || ma.code.localeCompare(mb.code) || a.name.localeCompare(b.name);
    });
}

/**
 * Weekly load of a class, inherited from its programme's subjects: summed per
 * semester (S1 and S2 subjects are never taught in the same week), the
 * heaviest semester being the class's figure. A subject the study plan does
 * not position counts in every semester — nothing says when it is taught.
 */
function inheritedWeeklyHours(subjects: Course[], moduleById: Map<string, Module>): { hours: number; bySemester: Array<{ semester: number; hours: number }> } {
  const bySem = new Map<number, number>();
  let unpositioned = 0;
  for (const c of subjects) {
    const h = Number(c.hours_per_week) || 0;
    const m = c.module_id ? moduleById.get(String(c.module_id)) : undefined;
    if (m) bySem.set(m.semester, (bySem.get(m.semester) ?? 0) + h);
    else unpositioned += h;
  }
  const bySemester = [...bySem.entries()].sort((a, b) => a[0] - b[0]).map(([semester, h]) => ({ semester, hours: h + unpositioned }));
  const hours = bySemester.length ? Math.max(...bySemester.map((x) => x.hours)) : unpositioned;
  return { hours, bySemester };
}

/** 'CC_30_EX_70' → 'CC 30 % · Examen 70 %'; anything else is shown as stored. */
function formatGradeFormula(f: string, t: (s: string) => string): string {
  const m = /^CC_(\d+)_EX_(\d+)$/.exec(f);
  return m ? `${t('CC')} ${m[1]} % · ${t('Exam')} ${m[2]} %` : f;
}

/**
 * Subjects tab — the class's matières and who teaches each one. Shared between
 * ManageClassModal (the list page's quick-manage modal) and ClassDetailPage.
 *
 * Feedback #443: the subjects are NOT picked here. A class follows a filière at
 * a given year, so it takes that year's subjects of the study plan, and the
 * semester and the CC rule are the programme's to state — typing them per class
 * let a class drift away from its own programme. The only decision left on
 * this tab is WHO teaches each subject to this class.
 *
 * "Programme subjects" = the courses hanging off the programme's modules at
 * the class's study year (the module carries year + semester), plus courses
 * tied to the programme directly with no module (nothing positions those, so
 * they cannot be excluded by year). Derived on read, never copied into
 * `classes__class_course_teacher`: a subject added to the study plan later
 * appears on every class of the filière without a backfill. That table keeps
 * its meaning — one row per (class, course) that HAS a teacher.
 *
 * Two fallbacks, both because refusing would strand real data:
 *  - a class with no programme, or whose programme has no subjects yet (on
 *    iteam_university most matières predate the study-plan import and hang off
 *    no module), keeps a manual "add a subject" form — course + teacher only;
 *  - an existing assignment to a course OUTSIDE the programme list still shows,
 *    under its own heading, and can be removed. Files and grades hang off it.
 */
export function ClassTeachersSection({ klass, academicYearId, readOnly = false }: { klass: ClassItem; academicYearId?: string; readOnly?: boolean }) {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const [assignments, setAssignments] = useState<CourseTeacherAssignment[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [modules, setModules] = useState<Module[]>([]);
  const [program, setProgram] = useState<Program | null>(null);
  // The one programme subject whose teacher is being chosen, and the choice.
  const [editingCourseId, setEditingCourseId] = useState<string | null>(null);
  const [teacherPick, setTeacherPick] = useState('');
  // Manual form (fallback mode only).
  const [courseId, setCourseId] = useState('');
  const [teacherId, setTeacherId] = useState('');
  const [removing, setRemoving] = useState<CourseTeacherAssignment | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // The class's OWN year, not the header's: its subjects are those of the year
  // it runs in, whichever year the viewer happens to be browsing.
  const yearId = klass.academic_year_id ?? academicYearId;

  async function reloadAssignments() {
    setError(null);
    try {
      setAssignments(await apiListCourseTeachers(klass.id));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  useEffect(() => {
    setLoading(true);
    const programId = klass.program_id;
    Promise.all([
      reloadAssignments(),
      apiListCourses({ academicYearId: yearId }).then(setCourses).catch(() => setCourses([])),
      apiListTeachers({ academicYearId: yearId }).then(setTeachers).catch(() => setTeachers([])),
      programId
        ? apiListModules({ programId, academicYearId: yearId }).then(setModules).catch(() => setModules([]))
        : Promise.resolve(setModules([])),
      programId
        ? apiGetProgram(programId).then((r) => setProgram(r.program)).catch(() => setProgram(null))
        : Promise.resolve(setProgram(null)),
    ]).finally(() => setLoading(false));
  }, [klass.id, klass.program_id, yearId]); // eslint-disable-line react-hooks/exhaustive-deps

  const moduleById = useMemo(() => new Map(modules.map((m) => [String(m.id), m])), [modules]);
  const programmeCourses = useMemo(
    () => programmeCoursesFor(courses, moduleById, klass.program_id, classStudyYear(klass.level)),
    [courses, moduleById, klass.program_id, klass.level],
  );

  const manual = programmeCourses.length === 0;
  const assignmentByCourse = new Map(assignments.map((a) => [String(a.courseId), a]));
  const programmeIds = new Set(programmeCourses.map((c) => String(c.id)));
  const extras = assignments.filter((a) => !programmeIds.has(String(a.courseId)));
  const staffed = programmeCourses.filter((c) => assignmentByCourse.has(String(c.id))).length;

  // Group the programme subjects by their place in the study plan.
  const groups: Array<{ key: string; label: string; items: Course[] }> = [];
  for (const c of programmeCourses) {
    const m = c.module_id ? moduleById.get(String(c.module_id)) : undefined;
    const key = m ? semesterKey(m.studyYear, m.semester) : 'unpositioned';
    const label = m ? semesterLabel(m.studyYear, m.semester, lang) : t('Not positioned in the study plan');
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(c);
    else groups.push({ key, label, items: [c] });
  }

  async function assign(forCourseId: string, toTeacherId: string) {
    if (!forCourseId || !toTeacherId) return;
    setBusy(true);
    setError(null);
    try {
      const course = courses.find((c) => String(c.id) === String(forCourseId));
      const m = course?.module_id ? moduleById.get(String(course.module_id)) : undefined;
      // The semester is the study plan's, stamped on the row for the screens
      // that read it from there. Omitted when the plan does not position the
      // subject — the server then keeps whatever the row already says.
      await apiAssignCourseTeacher(klass.id, {
        courseId: forCourseId,
        teacherId: toTeacherId,
        ...(m ? { semester: `S${m.semester}` } : {}),
      });
      setEditingCourseId(null);
      setTeacherPick('');
      setCourseId('');
      setTeacherId('');
      await reloadAssignments();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(assignmentCourseId: string) {
    setBusy(true);
    setError(null);
    try {
      await apiRemoveCourseTeacher(klass.id, assignmentCourseId);
      await reloadAssignments();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  }

  /** One subject card. `assignment` is null for a programme subject nobody teaches yet. */
  function subjectCard(id: string, name: string, subject: Course | undefined, assignment: CourseTeacherAssignment | null, inProgramme: boolean) {
    const coursePath = `/dashboard/classes/${klass.id}/courses/${id}`;
    const editing = editingCourseId === id;
    return (
      <div
        key={id}
        role="button"
        tabIndex={0}
        onClick={() => navigate(coursePath)}
        onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); navigate(coursePath); } }}
        className="card-tight cursor-pointer text-sm transition hover:border-brand-300 hover:shadow-sm dark:hover:border-brand-500/40"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="truncate font-medium">{name}</p>
            {subject?.code && (
              <span className="shrink-0 rounded bg-surface-100 px-1.5 py-0.5 font-mono text-[11px] text-surface-500 dark:bg-surface-800 dark:text-surface-400">
                {subject.code}
              </span>
            )}
          </div>
          <p className="truncate text-xs text-surface-500">
            {assignment ? (
              <>
                {assignment.teacherName ?? assignment.teacherId}
                {assignment.ccFormula ? ` · ${assignment.ccFormula}` : ''}
                {!inProgramme && assignment.semester ? ` · ${assignment.semester}` : ''}
              </>
            ) : (
              <span className="font-medium text-amber-600 dark:text-amber-400">{t('No teacher yet')}</span>
            )}
          </p>
          {(subject?.module_name || subject?.hours_per_week != null) && (
            <p className="mt-0.5 truncate text-xs text-surface-400">
              {subject?.module_name ?? ''}
              {subject?.module_name && subject?.hours_per_week != null ? ' · ' : ''}
              {subject?.hours_per_week != null ? `${subject.hours_per_week} ${t('h/week')}` : ''}
            </p>
          )}
        </div>
        {/* This class's own files for this subject live on that same course
            page (Fichiers tab) — scoped to (class, course) so two classes
            taking it keep separate handouts. */}
        <div
          className="mt-3 flex flex-wrap items-center gap-1 border-t border-surface-100 pt-2.5 dark:border-surface-800"
          onClick={(e) => e.stopPropagation()}
        >
          {editing && !readOnly ? (
            <>
              <select
                className="field min-w-0 flex-1 py-1.5 text-xs"
                aria-label={t('Teacher')}
                value={teacherPick}
                onChange={(e) => setTeacherPick(e.target.value)}
              >
                <option value="">{t('Select a teacher…')}</option>
                {teachers.map((tc) => (<option key={tc.id} value={tc.id}>{tc.name}</option>))}
              </select>
              <button
                className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-40 dark:text-brand-300 dark:hover:bg-brand-500/10"
                onClick={() => assign(id, teacherPick)}
                disabled={busy || !teacherPick}
              >
                {t('Save')}
              </button>
              <button
                className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                onClick={() => setEditingCourseId(null)}
                disabled={busy}
              >
                {t('Cancel')}
              </button>
            </>
          ) : (
            <>
              <button
                className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10"
                onClick={() => navigate(`${coursePath}?tab=fichiers`)}
              >
                {t('Files')}
              </button>
              {!readOnly && (
                <button
                  className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10"
                  onClick={() => { setEditingCourseId(id); setTeacherPick(assignment ? String(assignment.teacherId) : ''); }}
                >
                  {assignment ? t('Change teacher') : t('Assign a teacher')}
                </button>
              )}
              {!readOnly && assignment && (
                <button
                  className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-40 dark:hover:bg-red-500/10"
                  onClick={() => setRemoving(assignment)}
                  disabled={busy}
                >
                  {inProgramme ? t('Unassign') : t('Remove')}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  const removingInProgramme = removing ? programmeIds.has(String(removing.courseId)) : false;
  const programmeFormula = program?.ccGradeFormula || program?.gradeFormula || null;

  return (
    <div className="space-y-4">
      <p className="text-xs text-surface-500">
        {t('Every subject this class takes, and the teacher responsible for it — including its course materials.')}
        {!manual && ` ${t('The subjects, their semester and the grading formula come from the class programme; only the teacher is chosen here.')}`}
      </p>

      {/* Feedback #445: read-only here, so say where the change is actually made. */}
      {readOnly && (
        <p className="text-xs text-surface-500">
          {t('Teacher assignments are managed in')}{' '}
          <Link to="/dashboard/pedagogiques?tab=affectation" className="font-medium text-brand-700 hover:underline dark:text-brand-300">
            {t('Pédagogiques → Affectation')}
          </Link>.
        </p>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}

      {loading ? (
        <div className="flex items-center gap-2 py-6 text-surface-500"><Loader2 size={16} className="animate-spin" /> {t('Loading…')}</div>
      ) : (
        <>
          {!manual && (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border border-surface-200 px-3 py-2 text-xs text-surface-600 dark:border-surface-800 dark:text-surface-300">
              <span>
                <span className="font-semibold">{staffed}/{programmeCourses.length}</span> {t('subjects have a teacher')}
              </span>
              {programmeFormula && (
                <span>
                  {t('Programme grading formula')} : <span className="font-mono">{programmeFormula}</span>
                </span>
              )}
            </div>
          )}

          {groups.map((g) => (
            <section key={g.key} className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-surface-400">{g.label}</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                {g.items.map((c) => subjectCard(String(c.id), c.name, c, assignmentByCourse.get(String(c.id)) ?? null, true))}
              </div>
            </section>
          ))}

          {manual && !readOnly && (
            <>
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
                {klass.program_id
                  ? t('The programme of this class has no subjects for this level yet. Once they are added to its study plan they will appear here on their own; until then a subject can be added by hand.')
                  : t('This class has no programme yet, so its subjects are added by hand.')}
              </p>
              <div className="grid gap-3 rounded-lg border border-surface-200 p-3 dark:border-surface-800 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Course')}</label>
                  <select className="field" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
                    <option value="">{t('Select a course…')}</option>
                    {courses.map((c) => (<option key={c.id} value={c.id}>{c.code} — {c.name}</option>))}
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Teacher')}</label>
                  <select className="field" value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
                    <option value="">{t('Select a teacher…')}</option>
                    {teachers.map((tc) => (<option key={tc.id} value={tc.id}>{tc.name}</option>))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <button
                    className="btn-primary w-full justify-center"
                    onClick={() => assign(courseId, teacherId)}
                    disabled={busy || !courseId || !teacherId}
                  >
                    {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <UserPlus size={16} className="mr-1.5" />} {t('Assign')}
                  </button>
                </div>
              </div>
            </>
          )}

          {extras.length > 0 && (
            <section className="space-y-2">
              {!manual && (
                <h3 className="text-xs font-semibold uppercase tracking-wide text-surface-400">{t('Outside the programme')}</h3>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                {extras.map((a) =>
                  subjectCard(
                    String(a.courseId),
                    a.courseName ?? String(a.courseId),
                    courses.find((c) => String(c.id) === String(a.courseId)),
                    a,
                    false,
                  ),
                )}
              </div>
            </section>
          )}

          {manual && extras.length === 0 && (
            <p className="py-6 text-center text-sm text-surface-500">{t('No subjects assigned yet.')}</p>
          )}

        </>
      )}

      {removing && (
        <ConfirmModal
          title={removingInProgramme ? t('Unassign this teacher?') : t('Remove this subject from the class?')}
          description={
            removingInProgramme
              ? `${removing.teacherName ?? removing.teacherId} ${t('will no longer teach')} ${removing.courseName ?? removing.courseId} ${t('to this class. The subject stays on the class.')}`
              : `${removing.courseName ?? removing.courseId} ${t('will be removed from the subjects of this class.')}`
          }
          confirmLabel={removingInProgramme ? t('Unassign') : t('Remove')}
          cancelLabel={t('Cancel')}
          busy={busy}
          onConfirm={() => void remove(removing.courseId)}
          onClose={() => setRemoving(null)}
        />
      )}
    </div>
  );
}

/**
 * Students tab — see/enroll/unenroll this class's roster. Shared between
 * ManageClassModal and ClassDetailPage, same reason as ClassTeachersSection.
 */
export function ClassStudentsSection({
  klass,
  onChanged,
  academicYearId,
  readOnly = false,
}: {
  klass: ClassItem;
  onChanged: () => void | Promise<void>;
  academicYearId?: string;
  readOnly?: boolean;
}) {
  const { t } = useI18n();
  const [roster, setRoster] = useState<RosterStudent[]>([]);
  // A class roster is a bounded set, so ask for every id — the endpoint only
  // answers with the students that actually have a photo.
  const rosterPhotos = useStudentPhotos(roster.map((s) => String(s.id)));
  const [students, setStudents] = useState<Student[]>([]);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Feedback #442: "Remove" used to un-enrol on the first click, one
  // mis-aimed tap away from dropping a student off the roster.
  const [removing, setRemoving] = useState<RosterStudent | null>(null);

  async function reloadRoster() {
    setError(null);
    try {
      setRoster(await apiGetClassStudents(klass.id));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  useEffect(() => {
    reloadRoster();
    apiListStudents(academicYearId).then(setStudents).catch(() => setStudents([]));
  }, [academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  const enrolledIds = new Set(roster.map((r) => r.id));
  const available = students.filter((s) => !enrolledIds.has(String(s.id)));

  async function enroll() {
    if (!pick) return;
    setBusy(true);
    setError(null);
    try {
      await apiEnrollStudent(klass.id, pick);
      setPick('');
      await reloadRoster();
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function unenroll(studentId: string) {
    setBusy(true);
    setError(null);
    try {
      await apiUnenrollStudent(klass.id, studentId);
      await reloadRoster();
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-surface-500">
        {roster.length}/{klass.capacity} {t('enrolled')}
      </p>

      {/* Feedback #445: read-only here — the roster is changed from its own surface. */}
      {readOnly && (
        <p className="text-xs text-surface-500">
          {t('The class record and its roster are managed in')}{' '}
          <Link to="/dashboard/scolarite?tab=classes" className="font-medium text-brand-700 hover:underline dark:text-brand-300">
            {t('Scolarité → Classes')}
          </Link>.
        </p>
      )}

      {/*
        A searchable combobox, not a `<select>` of every student in the school:
        iteam_university has ~2 000, where scrolling an option list to find one
        name is the antipattern StudentPicker was built to remove (it already
        replaced the same pair on the Record-payment modal).
      */}
      {!readOnly && (
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <StudentPicker
            students={available}
            value={pick}
            onChange={setPick}
            label={t('Add a student')}
            placeholder={t('Type a name, e-mail or code…')}
          />
        </div>
        <button className="btn-primary shrink-0" onClick={enroll} disabled={!pick || busy}>
          <UserPlus size={16} className="mr-1.5" /> {t('Enroll')}
        </button>
      </div>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="max-h-64 overflow-auto rounded-lg border border-surface-200 dark:border-surface-800">
        {roster.length === 0 ? (
          <p className="py-8 text-center text-sm text-surface-500">{t('No students enrolled yet.')}</p>
        ) : (
          <ul className="divide-y divide-surface-100 dark:divide-surface-800/60">
            {roster.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <span className="flex min-w-0 items-center gap-2.5">
                  <StudentAvatar name={s.name} photo={rosterPhotos[String(s.id)]} size="sm" />
                  <span className="min-w-0 truncate">
                    <span className="font-medium">{s.name ?? `#${s.id}`}</span>
                    {s.email && <span className="ml-2 text-surface-500">{s.email}</span>}
                  </span>
                </span>
                {!readOnly && (
                  <button
                    className="rounded-lg px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:hover:bg-red-500/10"
                    onClick={() => setRemoving(s)}
                    disabled={busy}
                  >
                    {t('Remove')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {removing && (
        <ConfirmModal
          title={t('Remove this student from the class?')}
          description={`${removing.name ?? `#${removing.id}`} ${t('will be removed from')} ${klass.name}. ${t('The student record itself is kept.')}`}
          confirmLabel={t('Remove')}
          cancelLabel={t('Cancel')}
          busy={busy}
          onConfirm={() => void unenroll(removing.id)}
          onClose={() => setRemoving(null)}
        />
      )}
    </div>
  );
}

export function ConfirmDelete({ klass, onCancel, onConfirm }: { klass: ClassItem; onCancel: () => void; onConfirm: () => void | Promise<void> }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  return (
    <Overlay onClose={onCancel}>
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-semibold">{t('Delete class?')}</h2>
        <p className="text-sm text-surface-600 dark:text-surface-300">
          {t('This permanently removes')} <span className="font-medium">{klass.name}</span> {t('and its enrollments. This cannot be undone.')}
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

