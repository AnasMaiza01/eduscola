import { useEffect, useState } from 'react';
import { apiListCourses, apiListCourseTeachers, apiListModules, ClassItem, Course, CourseTeacherAssignment, Module } from '../api';
import { classStudyYear, programmeCoursesFor } from '../pages/ClassesPage';

export interface ClassSubject {
  id: string;
  name: string;
  /** From the subject's module in the study plan; null when it is not positioned. */
  semester: 'S1' | 'S2' | null;
}

/**
 * The subjects a class takes — the filière's subjects for the class's year, plus
 * the subjects the class has a teacher assigned for, plus the class's own legacy
 * course. `academicYearId` keeps another year's course sheets out; `assigned`
 * spares a second request when the caller already has the class's affectations.
 */
export async function loadClassSubjects(
  klass: ClassItem,
  { academicYearId, assigned }: { academicYearId?: string; assigned?: CourseTeacherAssignment[] } = {},
): Promise<ClassSubject[]> {
  const programId = klass.program_id ? String(klass.program_id) : null;
  const [affectations, courses, modules] = await Promise.all([
    assigned ?? apiListCourseTeachers(String(klass.id)).catch(() => []),
    programId ? apiListCourses({ academicYearId }).catch(() => [] as Course[]) : Promise.resolve([] as Course[]),
    programId ? apiListModules({ programId }).catch(() => [] as Module[]) : Promise.resolve([] as Module[]),
  ]);
  const moduleById = new Map(modules.map((m) => [String(m.id), m]));
  const courseById = new Map(courses.map((c) => [String(c.id), c]));
  const semesterOf = (courseId: string): 'S1' | 'S2' | null => {
    const moduleId = courseById.get(courseId)?.module_id;
    const mod = moduleId ? moduleById.get(String(moduleId)) : undefined;
    return mod && (mod.semester === 1 || mod.semester === 2) ? (`S${mod.semester}` as 'S1' | 'S2') : null;
  };
  const out = new Map<string, ClassSubject>();
  const add = (id: unknown, name: unknown) => {
    const key = String(id ?? '');
    if (!key || out.has(key)) return;
    out.set(key, { id: key, name: String(name ?? '') || key, semester: semesterOf(key) });
  };
  for (const c of programmeCoursesFor(courses, moduleById, programId, classStudyYear(klass.level ?? null))) add(c.id, c.name);
  for (const a of affectations) add(a.courseId, a.courseName);
  add(klass.course_id, klass.course_name);
  return [...out.values()];
}

/**
 * The subjects a class takes (`loadClassSubjects`) — what every "pick a subject
 * for this class" control must offer (feedback #473, #475), instead of the whole
 * catalogue. `extra` keeps a subject an existing record already carries listed
 * even when none of the above names it. `null` while loading; `[]` for no class
 * or a class with none.
 */
export function useClassSubjects(klass: ClassItem | null | undefined, extra?: { id?: string | null; name?: string | null }): ClassSubject[] | null {
  const [subjects, setSubjects] = useState<ClassSubject[] | null>([]);
  const klassId = klass ? String(klass.id) : '';
  const extraId = extra?.id ? String(extra.id) : '';
  const extraName = extra?.name ?? '';

  useEffect(() => {
    if (!klass) { setSubjects([]); return; }
    let live = true;
    setSubjects(null);
    loadClassSubjects(klass).then((list) => {
      if (!live) return;
      if (extraId && !list.some((c) => c.id === extraId)) list.push({ id: extraId, name: extraName || extraId, semester: null });
      setSubjects(list);
    }).catch(() => { if (live) setSubjects([]); });
    return () => { live = false; };
    // klass is identified by its id: the object is rebuilt on every list reload.
  }, [klassId, klass?.program_id, klass?.level, klass?.course_id, extraId, extraName]); // eslint-disable-line react-hooks/exhaustive-deps

  return subjects;
}
