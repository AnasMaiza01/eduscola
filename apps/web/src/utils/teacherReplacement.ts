/**
 * Who teaches what, to narrow the "teacher absence" form (feedback #772): the
 * affected class is one of the absent teacher's own classes, and a replacement
 * is a teacher of the same subject.
 *
 * The school records teaching in several places, so they are read together:
 * the class/subject/teacher affectations, the planned séances, a course's own
 * teachers, and a class's single teacher on schools with real classes.
 */
export interface TeachingLink {
  teacherId: string;
  classId: string | null;
  courseId: string | null;
}

interface Sources {
  assignments: Array<{ teacherId: string; classId: string; courseId: string }>;
  seances: Array<{ professeurId: string | null; classeId: string; matiereId: string | null }>;
  courses: Array<{ id: string; teachers?: Array<{ id: string }> | null; teacher_id?: string | null }>;
  classes: Array<{ id: string; teacher_id?: string | null; course_id?: string | null }>;
}

const id = (v: unknown): string | null => (v == null || v === '' ? null : String(v));

export function teachingLinks({ assignments, seances, courses, classes }: Sources): TeachingLink[] {
  const links: TeachingLink[] = [];
  const add = (teacher: unknown, klass: unknown, course: unknown) => {
    const teacherId = id(teacher);
    if (teacherId) links.push({ teacherId, classId: id(klass), courseId: id(course) });
  };
  for (const a of assignments) add(a.teacherId, a.classId, a.courseId);
  for (const s of seances) add(s.professeurId, s.classeId, s.matiereId);
  for (const c of courses) {
    for (const t of c.teachers ?? []) add(t.id, null, c.id);
    add(c.teacher_id, null, c.id);
  }
  for (const c of classes) add(c.teacher_id, c.id, c.course_id);
  return links;
}

/** The classes this teacher teaches. */
export function classIdsOfTeacher(links: TeachingLink[], teacherId: string): Set<string> {
  const out = new Set<string>();
  for (const l of links) if (l.teacherId === teacherId && l.classId) out.add(l.classId);
  return out;
}

/**
 * The teachers who can stand in: they teach one of the absent teacher's subjects.
 * With a class picked, only the subjects the absent teacher has in that class
 * count — unless none is recorded there, when all their subjects do.
 */
export function replacementIdsFor(links: TeachingLink[], teacherId: string, classId?: string | null): Set<string> {
  const own = links.filter((l) => l.teacherId === teacherId && l.courseId);
  const inClass = classId ? own.filter((l) => l.classId === classId) : [];
  const subjects = new Set((inClass.length ? inClass : own).map((l) => l.courseId));
  const out = new Set<string>();
  for (const l of links) if (l.teacherId !== teacherId && subjects.has(l.courseId)) out.add(l.teacherId);
  return out;
}
