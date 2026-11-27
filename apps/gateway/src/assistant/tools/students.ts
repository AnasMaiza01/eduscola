import { z } from 'zod';
import { AssistantTool, Bilingual, L, PreparedChange, id, limit, line, page, pick, readTool, same, show, writeTool } from './types';

const STAFF = ['Admin', 'Manager'] as const;

/**
 * What the model may see of a student. Identity documents, contact details,
 * family, address, photo and money are deliberately absent: the assistant works
 * with names, academic placement and status only.
 */
const LIST_FIELDS = ['id', 'name', 'class_id', 'program_id', 'year', 'academic_year_id', 'status', 'nationality', 'gender', 'specialization', 'is_scholarship', 'is_redoublant', 'is_international'];
const DETAIL_FIELDS = [...LIST_FIELDS, 'first_name', 'last_name', 'is_definitive', 'is_cancelled', 'is_complete', 'bac_type', 'bac_year', 'bac_mention', 'previous_school', 'previous_program', 'previous_level'];

const STATUSES = ['pre_enrolled', 'registered', 'graduated', 'dropped_out'] as const;

/** The only student fields the assistant may propose to change, each with its own validation. */
const EDITABLE = {
  first_name: line(80),
  last_name: line(80),
  gender: z.enum(['M', 'F']),
  nationality: line(80),
  year: z.number().int().min(1).max(8),
  specialization: line(120),
  is_scholarship: z.boolean(),
  is_redoublant: z.boolean(),
  is_international: z.boolean(),
} as const;
const LABELS: Record<string, Bilingual> = {
  first_name: L('First name', 'Prénom'),
  last_name: L('Last name', 'Nom'),
  gender: L('Gender', 'Genre'),
  nationality: L('Nationality', 'Nationalité'),
  year: L('Study year', 'Année d’étude'),
  specialization: L('Specialization', 'Spécialité'),
  is_scholarship: L('Scholarship', 'Boursier'),
  is_redoublant: L('Repeating the year', 'Redoublant'),
  is_international: L('International student', 'Étudiant international'),
  status: L('Status', 'Statut'),
};

type Student = Record<string, unknown>;
const studentOf = async (api: { get: <T>(p: string) => Promise<T> }, studentId: string): Promise<Student> =>
  (await api.get<{ student: Student }>(`/students/${studentId}`)).student;

export const STUDENT_TOOLS: AssistantTool[] = [
  readTool({
    name: 'students_search',
    title: { en: 'Search students', fr: 'Rechercher des étudiants' },
    description:
      'Find students of the school by name, class, program or status. Returns id, name, class, program, study year, status and nationality (no contact or identity-document data). Use it to resolve a student named by the user into an id before any other student tool.',
    feature: 'students',
    input: {
      search: line(80).optional().describe('Part of the first or last name'),
      classId: id().optional(),
      programId: id().optional(),
      status: z.enum(STATUSES).optional().describe('dropped_out = archived'),
      limit: limit(),
    },
    run: async (api, a) => {
      const res = await api.get<{ students: unknown[] }>('/students', { search: a.search, classId: a.classId, programId: a.programId, status: a.status });
      return page(res.students, LIST_FIELDS, a.limit ?? 25);
    },
  }),
  readTool({
    name: 'student_get',
    title: { en: 'Open a student file', fr: 'Ouvrir la fiche d’un étudiant' },
    description: 'Academic profile of one student by id: names, class, program, study year, status, enrolment flags and previous schooling. Staff only.',
    feature: 'students',
    roles: STAFF,
    input: { studentId: id() },
    run: async (api, a) => pick(await studentOf(api, a.studentId), DETAIL_FIELDS),
  }),
  writeTool({
    name: 'student_update',
    title: { en: 'Update a student file', fr: 'Modifier la fiche d’un étudiant' },
    description:
      'Prepare a correction of one student\'s profile fields (first/last name, gender, nationality, study year, specialization, scholarship / repeating / international flags). Nothing changes until the user approves it in the interface.',
    feature: 'students',
    roles: STAFF,
    risk: 'medium',
    input: { studentId: id(), fields: z.object(EDITABLE).partial().strict().refine((f) => Object.keys(f).length > 0, 'give at least one field') },
    prepare: async (api, a) => {
      const student = await studentOf(api, a.studentId);
      const changes: PreparedChange[] = Object.entries(a.fields as Record<string, unknown>)
        .filter(([k, v]) => show(student[k]) !== show(v))
        .map(([k, v]) => ({ label: LABELS[k] ?? same(k), before: show(student[k]), after: show(v) }));
      if (!changes.length) throw new Error('The student file already has these values.');
      return { subject: show(student.name) ?? `#${a.studentId}`, changes, version: pick(student, [...Object.keys(EDITABLE), 'name', 'status']) };
    },
    execute: async (api, a) => pick((await api.patch<{ student: Student }>(`/students/${a.studentId}`, a.fields)).student, LIST_FIELDS),
  }),
  writeTool({
    name: 'student_set_status',
    title: { en: 'Change a student’s status', fr: 'Changer le statut d’un étudiant' },
    description:
      'Prepare a change of one student\'s enrolment status: pre_enrolled, registered, graduated or dropped_out (dropped_out archives the student, registered restores them). Nothing changes until the user approves it.',
    feature: 'students',
    roles: STAFF,
    risk: 'high',
    input: { studentId: id(), status: z.enum(STATUSES) },
    prepare: async (api, a) => {
      const student = await studentOf(api, a.studentId);
      if (student.status === a.status) throw new Error(`The student already has the status ${a.status}.`);
      return {
        subject: show(student.name) ?? `#${a.studentId}`,
        changes: [{ label: LABELS.status, before: show(student.status), after: a.status }],
        version: pick(student, ['name', 'status']),
      };
    },
    execute: async (api, a) => pick((await api.patch<{ student: Student }>(`/students/${a.studentId}`, { status: a.status })).student, LIST_FIELDS),
  }),
  writeTool({
    name: 'students_assign_class',
    title: { en: 'Assign students to a class', fr: 'Affecter des étudiants à une classe' },
    description: 'Prepare the assignment of one or several students (ids) to a class (id). Each student leaves their current class. Nothing changes until the user approves it.',
    feature: 'students',
    roles: STAFF,
    risk: 'high',
    riskOf: (a) => ((a.studentIds as string[]).length > 10 ? 'critical' : 'high'),
    input: { studentIds: z.array(id()).min(1).max(40), classId: id() },
    prepare: async (api, a) => {
      const ids = [...new Set(a.studentIds as string[])];
      const [{ class: target }, { classes }] = await Promise.all([
        api.get<{ class: Record<string, unknown> }>(`/classes/${a.classId}`),
        api.get<{ classes: Array<Record<string, unknown>> }>('/classes'),
      ]);
      const className = (classId: unknown) => show(classes.find((c) => String(c.id) === String(classId))?.name) ?? (classId ? `class ${show(classId)}` : null);
      const students = await Promise.all(ids.map((sid) => studentOf(api, sid)));
      return {
        subject: `${students.length} → ${show(target.name) ?? '#' + a.classId}`,
        changes: students.map((s) => ({ label: same(show(s.name) ?? `#${show(s.id)}`), before: className(s.class_id), after: show(target.name) })),
        version: students.map((s) => pick(s, ['id', 'class_id', 'status'])),
      };
    },
    execute: async (api, a) => {
      const res = await api.post<{ total: number; succeeded: number; failed: number; results: Array<{ id: string; ok: boolean; error?: string }> }>(
        '/students/assign-batch',
        { studentIds: [...new Set(a.studentIds as string[])], classId: a.classId },
      );
      if (res.failed > 0 && res.succeeded === 0) throw new Error(res.results.find((r) => !r.ok)?.error ?? 'No student could be assigned.');
      return res;
    },
  }),
  writeTool({
    name: 'student_delete',
    title: { en: 'Delete a student', fr: 'Supprimer un étudiant' },
    description:
      'Prepare the PERMANENT deletion of one student record. This cannot be undone; to merely archive a student use student_set_status with dropped_out. Nothing is deleted until the user approves it and types a confirmation code.',
    feature: 'students',
    roles: STAFF,
    risk: 'critical',
    input: { studentId: id() },
    prepare: async (api, a) => {
      const student = await studentOf(api, a.studentId);
      return {
        subject: show(student.name) ?? `#${a.studentId}`,
        changes: [{ label: L('Student record', 'Fiche étudiant'), before: show(student.name), after: null }],
        version: pick(student, ['id', 'name', 'status', 'class_id']),
      };
    },
    execute: async (api, a) => api.delete(`/students/${a.studentId}`),
  }),
];
