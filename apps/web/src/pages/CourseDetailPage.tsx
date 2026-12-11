import { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { ArrowLeft, BookMarked, FileText, Info, Loader2, Trash2, User, Pencil } from 'lucide-react';
import {
  apiGetCourse,
  apiUpdateCourse,
  apiDeleteCourse,
  apiListAllCourseTeachers,
  Course,
  CourseTeacherAssignment,
} from '../api';
import { useSubscription } from '../subscription';
import { CourseModal, CourseDeleteConfirm } from '../components/CourseModal';
import { CourseFilesTab } from '../components/CourseFilesTab';
import { useAcademicYear } from '../academic-year';
import { msg, useI18n, type TranslationKey } from '../i18n';

type Tab = 'infos' | 'fichiers';

const TABS: Array<{ key: Tab; label: TranslationKey; icon: React.ReactNode }> = [
  { key: 'infos', label: msg('Information'), icon: <Info size={16} /> },
  { key: 'fichiers', label: msg('Files'), icon: <FileText size={16} /> },
];

/**
 * One course, in two tabs: "Informations" (the full record — module, program,
 * type, hours, coefficient — plus the teacher-assignment surface and
 * edit/delete) and "Fichiers" (CourseFilesTab: the documents the teacher makes
 * available to the students of this course).
 *
 * There is deliberately no "Étudiants" tab: enrolment is a property of a CLASS,
 * not of a course (a course hangs off a module/programme and has no roster of
 * its own), so a per-course student list would have to be invented rather than
 * read. The class rosters live on the Classes pages.
 *
 * The teacher-assignment card is the Phase-2 in-place assignment surface (no
 * need to reopen the whole course form); the header "Edit course" opens the
 * shared CourseModal for every other field. Scope: GET /courses/:id is checked
 * with `assertCourse`, so a Teacher reaches only the courses they teach and a
 * Student/Parent only the ones they are enrolled in; mutating controls are
 * gated on `canWrite('courses')`.
 */
export function CourseDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { t, plural } = useI18n();
  const { canWrite, hasFeature } = useSubscription();
  const mayWrite = canWrite('courses');
  // The tab is hidden outright when the tier/role does not grant reading the
  // files — otherwise it would open onto a permanent error. Entitlements arrive
  // asynchronously, which is safe here: the default tab needs no permission.
  const showFiles = hasFeature('course-materials');

  const [tab, setTab] = useState<Tab>('infos');

  const { years } = useAcademicYear();

  const [course, setCourse] = useState<Course | null>(null);
  // Per-class assignments (classes__class_course_teacher) for THIS course — a
  // different table from `course.teachers` (courses__course_teacher, the
  // default teacher for "all classes"). Both are real and a course commonly
  // has one without the other, so both must be shown or the page misreports
  // the school's state (same reasoning as PedagogiquesPage's Affectation tab).
  const [classAssignments, setClassAssignments] = useState<CourseTeacherAssignment[]>([]);
  const [assignmentsError, setAssignmentsError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Assignment form (only relevant when mayWrite).
  const [saving, setSaving] = useState(false);

  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const reload = () => {
    setLoading(true);
    setError(null);
    apiGetCourse(id)
      .then((c) => {
        setCourse(c);
        })
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    apiGetCourse(id)
      .then((c) => { if (live) { setCourse(c); } })
      .catch((e) => { if (live) setError((e as Error).message); })
      .finally(() => { if (live) setLoading(false); });
    setAssignmentsError(false);
    apiListAllCourseTeachers(id)
      .then((all) => { if (live) setClassAssignments(all.filter((a) => String(a.courseId) === id)); })
      .catch(() => { if (live) setAssignmentsError(true); });
    return () => { live = false; };
  }, [id]);

  /** Write the whole set — the server replaces it, so send what it should become. */
  async function onSetTeachers(teacherIds: string[]) {
    setSaving(true);
    setError(null);
    try {
      setCourse(await apiUpdateCourse(id, { teacherIds }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function onDelete() {
    if (!course) return;
    setError(null);
    try {
      await apiDeleteCourse(course.id);
      navigate('/dashboard/courses');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (loading) {
    return <div className="flex items-center justify-center gap-2 py-16 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>;
  }
  if (error && !course) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <button onClick={() => navigate('/dashboard/courses')} className="text-sm font-medium text-surface-500 hover:text-surface-800">← {t('Back to courses')}</button>
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      </div>
    );
  }
  if (!course) return null;

  const year = years.find((y) => String(y.id) === String(course.academic_year_id));

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <button
        onClick={() => navigate('/dashboard/courses')}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-surface-500 hover:text-surface-800 dark:hover:text-surface-200"
      >
        <ArrowLeft size={15} /> {t('Back to courses')}
      </button>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
            <BookMarked size={18} />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight">{course.name}</h1>
              <span className="rounded bg-surface-100 px-1.5 py-0.5 font-mono text-xs text-surface-500 dark:bg-surface-800 dark:text-surface-300">
                {course.code}
              </span>
              {course.type && (
                <span className="rounded bg-brand-50 px-1.5 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                  {course.type}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-sm text-surface-500">
              {plural(course.credits, { one: '{count} credit', other: '{count} credits' })} · <span className="text-surface-400">#{course.id}</span>
            </p>
          </div>
        </div>
        {mayWrite && (
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn-primary" onClick={() => setEditing(true)}>
              <Pencil size={15} className="mr-1.5" /> {t('Edit course')}
            </button>
            <button
              className="inline-flex items-center rounded-lg border border-red-200 px-3 py-2.5 text-sm font-semibold text-red-600 hover:bg-red-50 dark:border-red-500/30 dark:hover:bg-red-500/10"
              onClick={() => setConfirmingDelete(true)}
            >
              <Trash2 size={15} className="mr-1.5" /> {t('Delete')}
            </button>
          </div>
        )}
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      <div className="flex flex-wrap gap-1 border-b border-surface-200 dark:border-surface-800">
        {TABS.filter((tb) => tb.key !== 'fichiers' || showFiles).map((tb) => (
          <button
            key={tb.key}
            onClick={() => setTab(tb.key)}
            className={'flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition ' + (tab === tb.key ? 'border-brand-600 text-brand-700 dark:text-brand-300' : 'border-transparent text-surface-500 hover:text-surface-800 dark:hover:text-surface-200')}
          >
            {tb.icon} {t(tb.label)}
          </button>
        ))}
      </div>

      {tab === 'fichiers' && showFiles && <CourseFilesTab courseId={id} />}

      {tab === 'infos' && (
        <>
        {/*
          A course is taught by a SET of teachers (0..N). Adding one ADDS to the
          set rather than replacing it — a page that silently dropped the other
          teachers when you assigned a second would be the whole point of the
          feature, inverted.
        */}
        <div className="card space-y-4">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">
            {t('Teachers of this subject')}
          </h2>
          {course.teachers.length > 0 ? (
            <ul className="space-y-2">
              {course.teachers.map((tc) => (
                <li key={tc.id} className="flex items-center justify-between gap-3">
                  <Link
                    to={`/dashboard/teachers/${tc.id}`}
                    className="inline-flex items-center gap-2 text-sm font-medium text-brand-700 hover:underline dark:text-brand-300"
                  >
                    <User size={14} className="text-surface-400" /> {tc.name ?? `#${tc.id}`}
                  </Link>
                  {mayWrite ? (
                    <button
                      type="button"
                      onClick={() => void onSetTeachers(course.teachers.filter((x) => x.id !== tc.id).map((x) => x.id))}
                      disabled={saving}
                      className="rounded-lg px-2 py-1 text-xs font-medium text-surface-500 hover:bg-surface-100 hover:text-red-600 disabled:opacity-50 dark:hover:bg-surface-800"
                    >
                      {t('teacher::Remove')}
                    </button>
                  ) : (
                    <span className="text-xs text-surface-400">#{tc.id}</span>
                  )}
                </li>
              ))}
            </ul>
          ) : classAssignments.length > 0 ? (
            <p className="text-sm text-surface-500">
              {t('No default teacher for all classes — but it is assigned per class below.')}
            </p>
          ) : assignmentsError ? (
            <p className="text-sm text-surface-500">{t('The class assignments could not be loaded.')}</p>
          ) : (
            <p className="text-sm text-surface-500">{t('This course has no assigned teacher.')}</p>
          )}

          {/*
            classes__class_course_teacher — a DIFFERENT table (who teaches this
            course for a specific class, set from the class's own Matières tab
            or Pédagogiques → Affectation). Read-only here: editing it needs the
            class context, which this page does not have.
          */}
          {classAssignments.length > 0 && (
            <div className="border-t border-surface-100 pt-4 dark:border-surface-800">
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-surface-400">
                {t('Assigned per class')}
              </h3>
              <ul className="space-y-1.5">
                {classAssignments.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-3 text-sm">
                    <Link to={`/dashboard/classes/${a.classId}`} className="text-surface-600 hover:underline dark:text-surface-300">
                      {a.className ?? `#${a.classId}`}
                    </Link>
                    <Link to={`/dashboard/teachers/${a.teacherId}`} className="font-medium text-brand-700 hover:underline dark:text-brand-300">
                      {a.teacherName ?? `#${a.teacherId}`}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="card space-y-4">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">{t('Details')}</h2>
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Description')}</dt>
              <dd className="mt-0.5 break-words text-sm text-surface-800 dark:text-surface-200">{course.description ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Type')}</dt>
              <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">
                {course.type ? <span className="rounded bg-brand-50 px-1.5 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">{course.type}</span> : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Hours / week')}</dt>
              <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">
                {course.hours_per_week != null ? `${course.hours_per_week} h` : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Coefficient')}</dt>
              <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">{course.coefficient ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Program')}</dt>
              <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">
                {course.program_name ? (
                  <Link to={`/dashboard/programs/${course.program_id}`} className="font-medium text-brand-700 hover:underline dark:text-brand-300">
                    {course.program_name}
                  </Link>
                ) : course.program_id ? `#${course.program_id}` : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Module')}</dt>
              <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">
                {course.module_name ? (
                  <Link to={`/dashboard/modules/${course.module_id}`} className="font-medium text-brand-700 hover:underline dark:text-brand-300">
                    {course.module_name}
                  </Link>
                ) : course.module_id ? `#${course.module_id}` : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Academic year')}</dt>
              <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">
                {year ? year.name : course.academic_year_id ? `#${course.academic_year_id}` : '—'}
              </dd>
            </div>
          </dl>
        </div>
        </>
      )}

      {editing && (
        <CourseModal
          course={course}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false);
            await reload();
          }}
        />
      )}

      {confirmingDelete && course && (
        <CourseDeleteConfirm course={course} onCancel={() => setConfirmingDelete(false)} onConfirm={onDelete} />
      )}
    </div>
  );
}
