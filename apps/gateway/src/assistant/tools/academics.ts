import { z } from 'zod';
import { AssistantTool, Bilingual, L, day, id, limit, line, page, pick, readTool, show, writeTool } from './types';

const STAFF = ['Admin', 'Manager'] as const;
const CATEGORIES = ['cc', 'tp', 'ds', 'exam', 'rattrapage', 'project', 'final'] as const;
const GRADE_FIELDS = ['id', 'student_id', 'student_name', 'class_id', 'class_name', 'course_id', 'course_name', 'value', 'category', 'type', 'coefficient', 'semester', 'date', 'validated', 'exam_absent', 'ds_absent'];
const EVENT_TYPES = ['holiday', 'exam', 'break', 'event'] as const;

type Row = Record<string, unknown>;

export const ACADEMIC_TOOLS: AssistantTool[] = [
  readTool({
    name: 'classes_list',
    title: { en: 'List classes', fr: 'Lister les classes' },
    description: 'Classes of the current academic year: id, name, program, level, capacity and number of students.',
    feature: 'classes',
    input: { limit: limit(60) },
    run: async (api, a) => page((await api.get<{ classes: unknown[] }>('/classes')).classes, ['id', 'name', 'program_name', 'level', 'capacity', 'student_count', 'course_count', 'academic_year_id'], a.limit ?? 60),
  }),
  readTool({
    name: 'class_roster',
    title: { en: 'Open a class roster', fr: 'Ouvrir la liste d’une classe' },
    description: 'Students enrolled in one class (id and name).',
    feature: 'classes',
    input: { classId: id(), limit: limit(80) },
    run: async (api, a) => page((await api.get<{ students: unknown[] }>(`/classes/${a.classId}/students`)).students, ['id', 'name', 'enrolled_at'], a.limit ?? 80),
  }),
  readTool({
    name: 'programs_list',
    title: { en: 'List programs', fr: 'Lister les filières' },
    description: 'Study programs: id, name, code, level, duration and number of students.',
    feature: 'programs',
    input: { search: line(80).optional() },
    run: async (api, a) => page((await api.get<{ programs: unknown[] }>('/programs', { search: a.search })).programs, ['id', 'name', 'code', 'level', 'durationYears', 'studentCount', 'courseCount'], 60),
  }),
  readTool({
    name: 'modules_list',
    title: { en: 'List modules', fr: 'Lister les modules' },
    description: 'Teaching modules, optionally of one program: id, name, code, program, study year, semester, credits, coefficient.',
    feature: 'modules',
    input: { search: line(80).optional(), programId: id().optional(), limit: limit(60) },
    run: async (api, a) => page((await api.get<{ modules: unknown[] }>('/modules', { search: a.search, programId: a.programId })).modules, ['id', 'name', 'code', 'programName', 'studyYear', 'semester', 'credits', 'coefficient', 'courseCount'], a.limit ?? 40),
  }),
  readTool({
    name: 'courses_list',
    title: { en: 'List courses', fr: 'Lister les cours' },
    description: 'Courses (subjects), optionally filtered by name or module: id, name, code, module, program, teacher, coefficient, semester, weekly hours.',
    feature: 'courses',
    input: { name: line(80).optional(), moduleId: id().optional(), limit: limit(60) },
    run: async (api, a) => page((await api.get<{ courses: unknown[] }>('/courses', { name: a.name, moduleId: a.moduleId })).courses, ['id', 'name', 'code', 'module_name', 'program_name', 'teacher_name', 'coefficient', 'credits', 'semester', 'hours_per_week', 'type'], a.limit ?? 40),
  }),
  readTool({
    name: 'grades_list',
    title: { en: 'Look up grades', fr: 'Consulter des notes' },
    description: 'Grades of one student or one class (one of the two ids is required), optionally for one course, category (cc, tp, ds, exam, rattrapage, project, final) or semester. Values are out of 20.',
    feature: 'grades',
    input: {
      studentId: id().optional(),
      classId: id().optional(),
      courseId: id().optional(),
      category: z.enum(CATEGORIES).optional(),
      semester: z.enum(['S1', 'S2']).optional(),
      limit: limit(80),
    },
    run: async (api, a) => {
      if (!a.studentId && !a.classId) throw new Error('Give a studentId or a classId.');
      const res = await api.get<{ grades: unknown[] }>('/grades', { studentId: a.studentId, classId: a.classId, courseId: a.courseId, category: a.category, semester: a.semester });
      return page(res.grades, GRADE_FIELDS, a.limit ?? 40);
    },
  }),
  writeTool({
    name: 'grade_update',
    title: { en: 'Correct a grade', fr: 'Corriger une note' },
    description: 'Prepare the correction of one existing grade (by grade id, found with grades_list) to a new value between 0 and 20. Nothing changes until the user approves it.',
    feature: 'grades',
    risk: 'high',
    input: { gradeId: id(), value: z.number().min(0).max(20) },
    prepare: async (api, a) => {
      const { grade } = await api.get<{ grade: Row }>(`/grades/${a.gradeId}`);
      if (Number(grade.value) === a.value) throw new Error('The grade already has this value.');
      const what = [show(grade.course_name), show(grade.category)].filter(Boolean).join(' · ');
      return {
        subject: `${show(grade.student_name) ?? '#' + show(grade.student_id)}${what ? ` (${what})` : ''}`,
        changes: [{ label: L('Grade / 20', 'Note / 20'), before: show(grade.value), after: String(a.value) }],
        version: pick(grade, ['id', 'value', 'student_id', 'category', 'validated', 'updated_at']),
      };
    },
    execute: async (api, a) => pick((await api.patch<{ grade: Row }>(`/grades/${a.gradeId}`, { value: a.value })).grade, GRADE_FIELDS),
  }),
  readTool({
    name: 'attendance_sessions',
    title: { en: 'List attendance sessions', fr: 'Lister les séances d’appel' },
    description: 'Attendance sessions, optionally of one class and date range: id, class, course, date, time, present and absent counts.',
    feature: 'attendance',
    input: { classId: id().optional(), from: day().optional(), to: day().optional(), limit: limit(60) },
    run: async (api, a) => page((await api.get<{ sessions: unknown[] }>('/attendance/sessions', { classId: a.classId, from: a.from, to: a.to })).sessions, ['id', 'classId', 'className', 'courseName', 'date', 'time', 'presentCount', 'absentCount'], a.limit ?? 30),
  }),
  readTool({
    name: 'attendance_student',
    title: { en: 'Check a student’s attendance', fr: 'Consulter l’assiduité d’un étudiant' },
    description: 'Attendance of ONE student over an optional date range: totals (sessions, present, absent, justified) and the list of absences with session id, date, course and justification.',
    feature: 'attendance',
    input: { studentId: id(), from: day().optional(), to: day().optional() },
    run: async (api, a) => {
      const { sessions } = await api.get<{ sessions: Array<Row & { records?: Row[] }> }>(`/attendance/students/${a.studentId}`, { from: a.from, to: a.to });
      // The route returns whole sessions; only this student's own line is kept.
      const mine = sessions.flatMap((s) => {
        const record = (s.records ?? []).find((r) => String(r.studentId) === a.studentId);
        return record ? [{ sessionId: s.id, date: s.date, time: s.time, className: s.className, courseName: s.courseName, status: record.status, justified: record.justified, notes: record.notes }] : [];
      });
      const absences = mine.filter((m) => m.status === 'absent');
      return {
        sessions: mine.length,
        present: mine.length - absences.length,
        absent: absences.length,
        justified: absences.filter((m) => m.justified === true).length,
        absences: absences.slice(0, 60).map((m) => pick(m, ['sessionId', 'date', 'time', 'className', 'courseName', 'justified', 'notes'])),
      };
    },
  }),
  writeTool({
    name: 'attendance_update_record',
    title: { en: 'Correct an attendance record', fr: 'Corriger un pointage' },
    description: 'Prepare a correction of one student\'s line in one attendance session: present/absent, justified or not, and a short note. Nothing changes until the user approves it.',
    feature: 'attendance',
    risk: 'medium',
    input: {
      sessionId: id(),
      studentId: id(),
      status: z.enum(['present', 'absent']).optional(),
      justified: z.boolean().optional(),
      notes: line(200).optional(),
    },
    prepare: async (api, a) => {
      const asked = pick(a, ['status', 'justified', 'notes']);
      if (!Object.keys(asked).length) throw new Error('Give a status, a justification or a note.');
      const { session } = await api.get<{ session: Row & { records?: Row[] } }>(`/attendance/sessions/${a.sessionId}`);
      const record = (session.records ?? []).find((r) => String(r.studentId) === a.studentId);
      if (!record) throw new Error('This student is not on the roster of that session.');
      const labels: Record<string, Bilingual> = { status: L('Presence', 'Présence'), justified: L('Justified', 'Justifiée'), notes: L('Note', 'Remarque') };
      const changes = Object.entries(asked).filter(([k, v]) => show(record[k]) !== show(v)).map(([k, v]) => ({ label: labels[k], before: show(record[k]), after: show(v) }));
      if (!changes.length) throw new Error('The record already has these values.');
      return {
        subject: `${show(record.studentName) ?? '#' + a.studentId} — ${show(session.date)}${session.courseName ? ` (${show(session.courseName)})` : ''}`,
        changes,
        version: pick(record, ['studentId', 'status', 'justified', 'notes']),
      };
    },
    execute: async (api, a) => {
      await api.patch(`/attendance/sessions/${a.sessionId}/records/${a.studentId}`, pick(a, ['status', 'justified', 'notes']));
      return { updated: true };
    },
  }),
  readTool({
    name: 'academic_years_list',
    title: { en: 'List academic years', fr: 'Lister les années universitaires' },
    description: 'Academic years of the school with their dates and which one is active.',
    feature: null,
    input: {},
    run: async (api) => page((await api.get<{ years: unknown[] }>('/academic-years')).years, ['id', 'name', 'startDate', 'endDate', 'isActive'], 30),
  }),
  readTool({
    name: 'calendar_events',
    title: { en: 'Read the academic calendar', fr: 'Consulter le calendrier' },
    description: 'Calendar events (holiday, exam, break, event) overlapping an optional date range.',
    feature: null,
    input: { from: day().optional(), to: day().optional(), type: z.enum(EVENT_TYPES).optional(), limit: limit(60) },
    run: async (api, a) => page((await api.get<{ events: unknown[] }>('/calendar/events', { from: a.from, to: a.to, type: a.type })).events, ['id', 'title', 'date', 'endDate', 'type', 'startTime', 'endTime', 'description'], a.limit ?? 40),
  }),
  writeTool({
    name: 'calendar_event_create',
    title: { en: 'Add a calendar event', fr: 'Ajouter un événement au calendrier' },
    description: 'Prepare a new event in the school calendar (holiday, exam period, break or event) on a date or date range. Nothing is created until the user approves it.',
    feature: null,
    roles: STAFF,
    risk: 'medium',
    input: { title: line(160), date: day(), endDate: day().optional(), type: z.enum(EVENT_TYPES), description: line(500).optional() },
    prepare: async (api, a) => {
      if (a.endDate && a.endDate < a.date) throw new Error('The end date is before the start date.');
      const { events } = await api.get<{ events: Row[] }>('/calendar/events', { from: a.date, to: a.endDate ?? a.date });
      if (events.some((e) => String(e.title).trim().toLowerCase() === a.title.toLowerCase() && e.date === a.date)) throw new Error('An event with this title already exists on that date.');
      return {
        subject: a.title,
        changes: [
          { label: L('Title', 'Titre'), before: null, after: a.title },
          { label: L('Type', 'Type'), before: null, after: a.type },
          { label: L('Date', 'Date'), before: null, after: a.endDate && a.endDate !== a.date ? `${a.date} → ${a.endDate}` : a.date },
          ...(a.description ? [{ label: L('Description', 'Description'), before: null, after: a.description }] : []),
        ],
        version: events.map((e) => pick(e, ['id', 'title', 'date'])),
      };
    },
    execute: async (api, a) => pick((await api.post<{ event: Row }>('/calendar/events', pick(a, ['title', 'date', 'endDate', 'type', 'description']))).event, ['id', 'title', 'date', 'endDate', 'type']),
  }),
];
