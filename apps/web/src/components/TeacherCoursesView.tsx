import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, ClipboardList, FolderOpen, Loader2, Search, Users, X } from 'lucide-react';
import {
  apiAuthMe,
  apiListAllCourseTeachers,
  apiListClasses,
  apiListCourses,
  apiListTeachers,
  Course,
  CourseTeacherAssignment,
} from '../api';
import { useAcademicYear } from '../academic-year';
import { useI18n } from '../i18n';
import { useSubscription } from '../subscription';

/**
 * "Mes matières" for a TEACHER (feedback #532): only the subjects they are assigned to, each with
 * the class it is taught to and the facts needed to run it — not the staff Académique browser,
 * which lays out every filière, module and course of the school.
 *
 * The source of truth is the (classe, matière, enseignant) affectation, the same one Saisie
 * des notes reads: a card is one assignment of THIS teacher. Everything is
 * already scoped server-side (`GET /classes/course-teachers`, `GET /courses`); the page narrows
 * the assignments further to the signed-in teacher by their teacher record (matched by e-mail,
 * the way the grade screens find it), and fails closed — no teacher record, no subjects.
 * No endpoint was added.
 */
type Card = { key: string; classId: string; className: string; course: Course | null; courseId: string; courseName: string; assignment: CourseTeacherAssignment };

export function TeacherCoursesView({ title }: { title: string }) {
  const { t, plural } = useI18n();
  const { academicYearId, selected } = useAcademicYear();
  const { hasFeature } = useSubscription();
  const [assignments, setAssignments] = useState<CourseTeacherAssignment[] | null>(null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [yearClassIds, setYearClassIds] = useState<Set<string>>(new Set());
  const [teacherId, setTeacherId] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let live = true;
    setAssignments(null);
    setError(null);
    (async () => {
      try {
        // The signed-in teacher's own record, by e-mail. Not year-filtered: a teacher not yet
        // attached to the selected year must still be recognised (their list would then be empty
        // for that year, which is the truthful answer, not "no teacher record").
        const [me, teachers, asg, yearClasses, crs] = await Promise.all([
          apiAuthMe(),
          apiListTeachers(),
          apiListAllCourseTeachers(),
          // The header year's classes (cohorts in cohort mode): an assignment belongs to a year
          // through its class, so this is what keeps last year's groups off this year's page.
          apiListClasses(academicYearId),
          // Not year-filtered: a class's subjects often point at a course stamped with an
          // earlier year (see StudentCoursesView), so a filter would hide real subjects.
          apiListCourses(),
        ]);
        if (!live) return;
        const mine = teachers.find((x) => (x.email ?? '').toLowerCase() === (me.email ?? '').toLowerCase());
        setTeacherId(mine ? String(mine.id) : null);
        setAssignments(asg);
        setYearClassIds(new Set(yearClasses.map((k) => String(k.id))));
        setCourses(crs);
      } catch (e) {
        if (!live) return;
        setError((e as Error).message);
        setTeacherId(null);
        setAssignments([]);
      }
    })();
    return () => { live = false; };
  }, [academicYearId]);

  const cards = useMemo<Card[]>(() => {
    if (!assignments || !teacherId) return [];
    const byId = new Map(courses.map((c) => [String(c.id), c]));
    return assignments
      .filter((a) => String(a.teacherId) === teacherId && yearClassIds.has(String(a.classId)))
      .map((a) => ({
        key: `${a.classId}:${a.courseId}`,
        classId: String(a.classId),
        className: a.className ?? `#${a.classId}`,
        course: byId.get(String(a.courseId)) ?? null,
        courseId: String(a.courseId),
        courseName: a.courseName ?? byId.get(String(a.courseId))?.name ?? `#${a.courseId}`,
        assignment: a,
      }))
      .sort((x, y) => x.courseName.localeCompare(y.courseName, 'fr') || x.className.localeCompare(y.className, 'fr'));
  }, [assignments, courses, teacherId, yearClassIds]);

  const q = query.trim().toLowerCase();
  const shown = q ? cards.filter((c) => `${c.courseName} ${c.className} ${c.course?.code ?? ''} ${c.course?.module_name ?? ''}`.toLowerCase().includes(q)) : cards;
  const filesAllowed = hasFeature('course-materials');
  const loading = assignments === null;
  const hours = (c: Course | null) => [
    c?.heures_cours ? t('Lecture {hours} h', { hours: c.heures_cours }) : null,
    c?.heures_tp ? t('TP {hours} h', { hours: c.heures_tp }) : null,
    c?.heures_projet ? t('Project {hours} h', { hours: c.heures_projet }) : null,
  ].filter(Boolean).join(' · ');

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <p className="mt-1 text-surface-500">
          {t('The subjects you are assigned to, with their class.')}
          {selected ? <span className="text-surface-400"> · {selected.name}</span> : null}
        </p>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      {loading ? (
        <div className="flex items-center justify-center p-12 text-surface-500"><Loader2 className="animate-spin" /></div>
      ) : teacherId === null && !error ? (
        <div className="card flex flex-col items-center gap-2 p-10 text-center">
          <BookOpen size={28} className="text-surface-400" />
          <p className="font-semibold">{t('Your account is not linked to a teacher record yet.')}</p>
          <p className="max-w-md text-sm text-surface-500">{t('Ask an administrator to add you as a teacher with the same e-mail address.')}</p>
        </div>
      ) : (
        <>
          <div className="card flex flex-wrap items-center gap-3 p-3">
            <div className="relative min-w-[14rem] flex-1">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
              <input className="field w-full pl-9 pr-8" placeholder={t('Search a subject or a class…')} value={query} onChange={(e) => setQuery(e.target.value)} />
              {query && (
                <button type="button" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-surface-400 hover:text-surface-600" aria-label={t('Clear')}>
                  <X size={14} />
                </button>
              )}
            </div>
            <span className="rounded-full bg-surface-100 px-3 py-1 text-sm font-semibold tabular-nums text-surface-600 dark:bg-surface-800 dark:text-surface-300">
              {q
                ? plural(cards.length, { one: '{shown} / {count} subject', other: '{shown} / {count} subjects' }, { shown: shown.length })
                : plural(cards.length, { one: '{count} subject', other: '{count} subjects' })}
            </span>
          </div>

          {cards.length === 0 ? (
            <p className="card p-8 text-center text-sm text-surface-500">{t('No subject is assigned to you yet.')}</p>
          ) : shown.length === 0 ? (
            <p className="card p-8 text-center text-sm text-surface-500">{t('No subject matches this search.')}</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {shown.map(({ key, classId, className, course, courseId, courseName, assignment }) => {
                const semester = assignment.semester ?? course?.semester ?? null;
                const facts = [
                  course?.coefficient != null ? t('Coef. {value}', { value: course.coefficient }) : null,
                  course?.credits ? t('{credits} ECTS', { credits: course.credits }) : null,
                  semester,
                ].filter(Boolean);
                const hoursText = hours(course);
                return (
                  <div key={key} className="card flex flex-col gap-3 p-4">
                    <div className="flex items-start gap-3">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300"><BookOpen size={18} /></span>
                      <div className="min-w-0">
                        <p className="font-semibold leading-snug" translate="no">{courseName}</p>
                        {(course?.code || course?.module_name) && (
                          <p className="truncate text-xs text-surface-500" translate="no">{[course?.code, course?.module_name].filter(Boolean).join(' · ')}</p>
                        )}
                      </div>
                    </div>
                    <p className="flex items-center gap-1.5 text-sm text-surface-600 dark:text-surface-300">
                      <Users size={14} className="text-surface-400" />
                      <span translate="no">{className}</span>
                    </p>
                    {facts.length > 0 && <p className="text-xs tabular-nums text-surface-500">{facts.join(' · ')}</p>}
                    {hoursText && <p className="text-xs tabular-nums text-surface-500">{hoursText}</p>}
                    <p className="text-xs text-surface-500">
                      <span className="font-medium">{t('CC formula:')} </span>
                      {assignment.ccFormula ? <span className="font-mono" translate="no">{assignment.ccFormula}</span> : <span className="text-surface-400">{t('Not set')}</span>}
                    </p>
                    <div className="mt-auto flex flex-wrap gap-2">
                      <Link
                        to="/dashboard/evaluations"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-surface-200 px-3 py-1.5 text-sm font-semibold hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800"
                      >
                        <ClipboardList size={15} /> {t('Enter marks')}
                      </Link>
                      {filesAllowed && (
                        <Link
                          to={`/dashboard/elearning?class=${encodeURIComponent(classId)}&course=${encodeURIComponent(courseId)}`}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-surface-200 px-3 py-1.5 text-sm font-semibold hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800"
                        >
                          <FolderOpen size={15} /> {t('Course files')}
                        </Link>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
