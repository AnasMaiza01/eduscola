import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, FileText, Loader2 } from 'lucide-react';
import { apiGetClass, apiListCourseTeachers, ClassItem, CourseTeacherAssignment } from '../api';
import { useI18n } from '../i18n';
import { CourseFilesTab } from '../components/CourseFilesTab';

/**
 * A class's own files for one of its subjects, on its own page — moved out of
 * an inline expand under the class's "Courses" tab: a class with several
 * subjects made that list scroll for a full file manager per row.
 *
 * Materials are scoped to (class, course) so two classes taking the same
 * course keep separate handouts (see CourseFilesTab), which is why this needs
 * both ids from the route rather than reusing `courses/:id`. `GET
 * /classes/:id/course-teachers` is scoped with class authority, same as the
 * rest of the Courses tab, so this resolves the subject/teacher header from
 * there instead of a second, differently-scoped course lookup.
 */
export function ClassCourseFilesPage() {
  const { classId = '', courseId = '' } = useParams();
  const navigate = useNavigate();
  const { t } = useI18n();

  const [klass, setKlass] = useState<ClassItem | null>(null);
  const [assignment, setAssignment] = useState<CourseTeacherAssignment | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    Promise.all([apiGetClass(classId), apiListCourseTeachers(classId)])
      .then(([c, assignments]) => {
        if (!live) return;
        setKlass(c);
        setAssignment(assignments.find((a) => String(a.courseId) === String(courseId)) ?? null);
      })
      .catch((e) => { if (live) setError((e as Error).message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [classId, courseId]);

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-surface-500">
        <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
      </div>
    );
  }

  if (error || !klass) {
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
          <FileText size={18} />
        </span>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{assignment?.courseName ?? `#${courseId}`}</h1>
          <p className="mt-0.5 text-sm text-surface-500">
            {klass.name}
            {assignment?.teacherName ? ` · ${assignment.teacherName}` : ''}
          </p>
        </div>
      </div>

      <CourseFilesTab courseId={courseId} classId={classId} />
    </div>
  );
}
