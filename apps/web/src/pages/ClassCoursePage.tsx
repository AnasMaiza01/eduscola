import { useEffect, useState } from 'react';
import { useParams, useNavigate, useSearchParams, Link } from 'react-router-dom';
import { ArrowLeft, BookMarked, FileText, Info, Loader2 } from 'lucide-react';
import { apiGetClass, apiGetCourse, apiListCourseTeachers, ClassItem, Course, CourseTeacherAssignment } from '../api';
import { useI18n } from '../i18n';
import { useSubscription } from '../subscription';
import { CourseFilesTab } from '../components/CourseFilesTab';

type Tab = 'infos' | 'fichiers';

/**
 * One of a class's subjects, in the context of that class — the destination
 * of the "Courses" tab's cards on the class page. This used to be
 * `ClassCourseFilesPage`, a materials-only screen (icon + title + straight
 * into `CourseFilesTab`, nothing else): a class's Courses card is really
 * about the SUBJECT (code, module, hours, coefficient, who teaches it here,
 * its CC formula/semester for this class), of which files are one part —
 * not the whole page.
 *
 * Materials stay scoped to (class, course) — see `CourseFilesTab` — so this
 * still needs both ids from the route and can't reuse the global
 * `courses/:id` page, which also has no notion of "for this class".
 * `GET /classes/:id/course-teachers` is scoped with class authority, same as
 * the rest of the Courses tab, so the class-specific teacher/formula/semester
 * comes from there; the subject's own record (code, type, hours, module,
 * program…) comes from `GET /courses/:id`, same as `CourseDetailPage`.
 */
export function ClassCoursePage() {
  const { classId = '', courseId = '' } = useParams();
  const navigate = useNavigate();
  const { t } = useI18n();
  const { hasFeature } = useSubscription();
  const showFiles = hasFeature('course-materials');

  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab') === 'fichiers' ? 'fichiers' : 'infos';
  const [tab, setTab] = useState<Tab>(initialTab);

  const [klass, setKlass] = useState<ClassItem | null>(null);
  const [course, setCourse] = useState<Course | null>(null);
  const [assignment, setAssignment] = useState<CourseTeacherAssignment | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    Promise.all([apiGetClass(classId), apiGetCourse(courseId), apiListCourseTeachers(classId)])
      .then(([c, subject, assignments]) => {
        if (!live) return;
        setKlass(c);
        setCourse(subject);
        setAssignment(assignments.find((a) => String(a.courseId) === String(courseId)) ?? null);
      })
      .catch((e) => { if (live) setError((e as Error).message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [classId, courseId]);

  function changeTab(next: Tab) {
    setTab(next);
    setSearchParams(next === 'fichiers' ? { tab: 'fichiers' } : {}, { replace: true });
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-surface-500">
        <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
      </div>
    );
  }

  if (error || !klass || !course) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <button
          onClick={() => navigate(`/dashboard/classes/${classId}`)}
          className="text-sm font-medium text-surface-500 hover:text-surface-800"
        >
          ← {t('Back to class')}
        </button>
        {error && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
        )}
      </div>
    );
  }

  const TABS: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
    { key: 'infos', label: t('Informations'), icon: <Info size={16} /> },
    { key: 'fichiers', label: t('Files'), icon: <FileText size={16} /> },
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <button
        onClick={() => navigate(`/dashboard/classes/${classId}`)}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-surface-500 hover:text-surface-800 dark:hover:text-surface-200"
      >
        <ArrowLeft size={15} /> {t('Back to class')}
      </button>

      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
          <BookMarked size={18} />
        </span>
        <div className="min-w-0">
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
            {klass.name}
            {assignment?.teacherName ? ` · ${assignment.teacherName}` : ''}
          </p>
        </div>
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      <div className="flex flex-wrap gap-1 border-b border-surface-200 dark:border-surface-800">
        {TABS.filter((tb) => tb.key !== 'fichiers' || showFiles).map((tb) => (
          <button
            key={tb.key}
            onClick={() => changeTab(tb.key)}
            className={'flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition ' + (tab === tb.key ? 'border-brand-600 text-brand-700 dark:text-brand-300' : 'border-transparent text-surface-500 hover:text-surface-800 dark:hover:text-surface-200')}
          >
            {tb.icon} {tb.label}
          </button>
        ))}
      </div>

      {tab === 'fichiers' && showFiles && <CourseFilesTab courseId={courseId} classId={classId} />}

      {tab === 'infos' && (
        <>
          <div className="card space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">{t('For this class')}</h2>
            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Teacher')}</dt>
                <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">
                  {assignment?.teacherId ? (
                    <Link to={`/dashboard/teachers/${assignment.teacherId}`} className="font-medium text-brand-700 hover:underline dark:text-brand-300">
                      {assignment.teacherName ?? `#${assignment.teacherId}`}
                    </Link>
                  ) : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('CC formula')}</dt>
                <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">{assignment?.ccFormula ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Semester')}</dt>
                <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">{assignment?.semester ?? '—'}</dd>
              </div>
            </dl>
          </div>

          <div className="card space-y-4">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-surface-500">{t('Subject details')}</h2>
            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Description')}</dt>
                <dd className="mt-0.5 break-words text-sm text-surface-800 dark:text-surface-200">{course.description ?? '—'}</dd>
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
                <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Program')}</dt>
                <dd className="mt-0.5 text-sm text-surface-800 dark:text-surface-200">
                  {course.program_name ? (
                    <Link to={`/dashboard/programs/${course.program_id}`} className="font-medium text-brand-700 hover:underline dark:text-brand-300">
                      {course.program_name}
                    </Link>
                  ) : course.program_id ? `#${course.program_id}` : '—'}
                </dd>
              </div>
            </dl>
          </div>

          <Link
            to={`/dashboard/courses/${course.id}`}
            className="inline-block text-sm font-medium text-brand-700 hover:underline dark:text-brand-300"
          >
            {t('Open the full course record')} →
          </Link>
        </>
      )}
    </div>
  );
}
