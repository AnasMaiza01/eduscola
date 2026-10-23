import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, FolderOpen, Loader2, Search, User, X } from 'lucide-react';
import {
  apiListAllCourseTeachers,
  apiListClasses,
  apiListCourses,
  ClassItem,
  Course,
  CourseTeacherAssignment,
} from '../api';
import { useAcademicYear } from '../academic-year';
import { useI18n } from '../i18n';
import { useSubscription } from '../subscription';
import { ChildSelector, useChild } from '../child-context';

/**
 * "Mes cours" for a STUDENT (feedback #448): the subjects of the class they are
 * enrolled in, searchable by subject or teacher — not the staff Académique
 * browser (programmes → semesters → modules), which showed every filière of
 * the school.
 *
 * Same channel rule as E-Learning, so the two pages always agree: the class's
 * (classe, matière, enseignant) affectations name the teacher, and the other
 * courses of the class's programme that the student may open are listed too
 * (teacher unknown). Everything is already scoped server-side — `GET /classes`
 * is the student's own class, `GET /courses` the courses they follow — so this
 * adds no endpoint. Each subject links to its course files in E-Learning.
 *
 * A PARENT gets the same view (feedback #452): scope already narrows their
 * classes/courses to their children's, and the child selector picks whose
 * class is shown. Parents have no E-Learning access, so `filesAllowed` is
 * false for them and the files link does not render.
 */
type Subject = { course: Course; teacherName: string | null; classId: string };

export function StudentCoursesView({ title }: { title: string }) {
  const { t, rich } = useI18n();
  const { academicYearId, selected } = useAcademicYear();
  const { hasFeature } = useSubscription();
  const { isParent, children, selectedChildId } = useChild();
  const [allClasses, setClasses] = useState<ClassItem[] | null>(null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [assignments, setAssignments] = useState<CourseTeacherAssignment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let live = true;
    setClasses(null);
    setError(null);
    Promise.all([
      apiListClasses(academicYearId),
      // NOT year-filtered: the list is already narrowed server-side to the
      // courses this student follows, and a class's subjects often point at a
      // course stamped with an earlier year (iteam's Audexy import pinned 840
      // courses to 2024/2025) — a year filter showed 1 subject of 12.
      apiListCourses(),
      apiListAllCourseTeachers().catch(() => [] as CourseTeacherAssignment[]),
    ])
      .then(([cls, crs, asg]) => {
        if (!live) return;
        setClasses(cls);
        setCourses(crs);
        setAssignments(asg);
      })
      .catch((e) => live && (setError((e as Error).message), setClasses([])));
    return () => {
      live = false;
    };
  }, [academicYearId]);

  // For a parent, the selected child's class only. A child whose class is not
  // known keeps every class the scope returned rather than blanking the page.
  const childClassId = isParent ? children.find((c) => String(c.id) === selectedChildId)?.class_id ?? null : null;
  const classes = useMemo(() => {
    if (!allClasses || !childClassId) return allClasses;
    const own = allClasses.filter((k) => String(k.id) === String(childClassId));
    return own.length ? own : allClasses;
  }, [allClasses, childClassId]);

  const subjects = useMemo(() => {
    const byId = new Map(courses.map((c) => [String(c.id), c]));
    const out: Subject[] = [];
    for (const k of classes ?? []) {
      const classId = String(k.id);
      const seen = new Set<string>();
      for (const a of assignments) {
        if (String(a.classId) !== classId) continue;
        const course = byId.get(String(a.courseId));
        if (!course || seen.has(String(course.id))) continue;
        seen.add(String(course.id));
        out.push({ course, teacherName: a.teacherName ?? null, classId });
      }
      if (k.program_id) {
        for (const course of courses) {
          if (seen.has(String(course.id)) || String(course.program_id ?? '') !== String(k.program_id)) continue;
          seen.add(String(course.id));
          out.push({ course, teacherName: course.teachers?.[0]?.name ?? course.teacher_name ?? null, classId });
        }
      }
    }
    return out.sort((a, b) => a.course.name.localeCompare(b.course.name, 'fr'));
  }, [classes, courses, assignments]);

  const q = query.trim().toLowerCase();
  const shown = q
    ? subjects.filter((s) => `${s.course.name} ${s.course.code ?? ''} ${s.teacherName ?? ''} ${s.course.module_name ?? ''}`.toLowerCase().includes(q))
    : subjects;
  const filesAllowed = hasFeature('course-materials');
  const myClass = classes?.[0] ?? null;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <p className="mt-1 text-surface-500">
          {myClass ? (
            <>
              {rich(isParent ? "The subjects of your child's class <b>{class}</b>" : 'The subjects of your class <b>{class}</b>', {
                b: (c) => <span className="font-medium text-surface-700 dark:text-surface-200" translate="no">{c}</span>,
                class: myClass.name,
              })}
              {selected ? <span className="text-surface-400"> · {selected.name}</span> : null}
            </>
          ) : (
            t(isParent ? "The subjects of your child's class." : 'The subjects of your class.')
          )}
        </p>
      </div>

      <ChildSelector />

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      {classes === null ? (
        <div className="flex items-center justify-center p-12 text-surface-500">
          <Loader2 className="animate-spin" />
        </div>
      ) : classes.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 p-10 text-center">
          <BookOpen size={28} className="text-surface-400" />
          <p className="font-semibold">{t(isParent ? 'Your child is not in a class for this academic year.' : 'You are not in a class for this academic year.')}</p>
        </div>
      ) : (
        <>
          <div className="card flex flex-wrap items-center gap-3 p-3">
            <div className="relative min-w-[14rem] flex-1">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
              <input
                className="field w-full pl-9 pr-8"
                placeholder={t('Search a subject or a teacher…')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button type="button" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-surface-400 hover:text-surface-600" aria-label={t('Clear')}>
                  <X size={14} />
                </button>
              )}
            </div>
            <span className="rounded-full bg-surface-100 px-3 py-1 text-sm font-semibold tabular-nums text-surface-600 dark:bg-surface-800 dark:text-surface-300">
              {q ? `${shown.length} / ${subjects.length}` : subjects.length} {t(subjects.length === 1 ? 'subject' : 'subjects')}
            </span>
          </div>

          {subjects.length === 0 ? (
            <p className="card p-8 text-center text-sm text-surface-500">{t(isParent ? "No subject is listed for your child's class yet." : 'No subject is listed for your class yet.')}</p>
          ) : shown.length === 0 ? (
            <p className="card p-8 text-center text-sm text-surface-500">{t('No subject matches this search.')}</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {shown.map(({ course, teacherName, classId }) => {
                const facts = [
                  course.coefficient != null ? `${t('Coef.')} ${course.coefficient}` : null,
                  course.credits ? `${course.credits} ECTS` : null,
                  course.semester ? `${course.semester}` : null,
                ].filter(Boolean);
                return (
                  <div key={`${classId}:${course.id}`} className="card flex flex-col gap-3 p-4">
                    <div className="flex items-start gap-3">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
                        <BookOpen size={18} />
                      </span>
                      <div className="min-w-0">
                        <p className="font-semibold leading-snug" translate="no">{course.name}</p>
                        {course.module_name && <p className="truncate text-xs text-surface-500" translate="no">{course.module_name}</p>}
                      </div>
                    </div>
                    <p className="flex items-center gap-1.5 text-sm text-surface-600 dark:text-surface-300">
                      <User size={14} className="text-surface-400" />
                      {teacherName ? <span translate="no">{teacherName}</span> : <span>{t('Teacher not assigned yet')}</span>}
                    </p>
                    {facts.length > 0 && <p className="text-xs tabular-nums text-surface-500">{facts.join(' · ')}</p>}
                    {filesAllowed && (
                      <Link
                        to={`/dashboard/elearning?class=${encodeURIComponent(classId)}&course=${encodeURIComponent(String(course.id))}`}
                        className="mt-auto inline-flex items-center gap-1.5 self-start rounded-lg border border-surface-200 px-3 py-1.5 text-sm font-semibold hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800"
                      >
                        <FolderOpen size={15} /> {t('Course files')}
                      </Link>
                    )}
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
