// Tiny API helper — the only file that knows the gateway's address.
// The frontend talks to the backend ONLY through these HTTP calls.

const BASE = import.meta.env.VITE_GATEWAY_URL ?? 'http://localhost:4010';
const TOKEN_KEY = 'eduscola.token';
const USER_KEY = 'eduscola.user';

export interface SessionUser {
  userId: string;
  tenantId: string;
  school: string;
  role: string | null;
}

export interface MeResponse {
  userId: string;
  tenantId: string;
  correlationId: string;
}

/** Shape of GET /auth/me — identity read straight from the verified JWT. */
export interface AuthMeResponse {
  userId: string;
  email: string;
  tenantId: string;
  role: string | null;
}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function saveSession(token: string, user: SessionUser): void {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function loadUser(): SessionUser | null {
  const raw = localStorage.getItem(USER_KEY);
  return raw ? (JSON.parse(raw) as SessionUser) : null;
}

export function clearSession(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

/** POST /auth/login — returns a token + basic user info. */
export async function apiLogin(
  username: string,
  password: string,
): Promise<{ token: string; user: SessionUser }> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
  } catch {
    // fetch only rejects on a network-level failure (server down, CORS, offline).
    throw new Error('Cannot reach the server. Please try again.');
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    // 401 is the common case: bad username/password. Surface a clear message and
    // fall back to the server's message (or a generic one) for anything else.
    if (res.status === 401) throw new Error(body.message ?? 'Wrong username or password');
    throw new Error(body.message ?? `Login failed (${res.status})`);
  }
  return res.json();
}

/** Self-service registration input: create a new organization + its first Admin. */
export interface RegisterInput {
  email: string;
  password: string;
  tenantName: string;
  tenantCode: string;
  userFullName?: string;
  timezone?: string;
}

/** POST /auth/register — provision a NEW organization + Admin user, returns a token + user. */
export async function apiRegister(input: RegisterInput): Promise<{ token: string; user: SessionUser }> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
  } catch {
    throw new Error('Cannot reach the server. Please try again.');
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.status === 409) throw new Error(body.message ?? 'That organization code or email is already taken');
    throw new Error(body.message ?? `Registration failed (${res.status})`);
  }
  return res.json();
}

function authHeader(): Record<string, string> {
  return { Authorization: `Bearer ${getToken() ?? ''}` };
}

/**
 * If the server rejects our token (401), the session is dead (expired/invalid).
 * Clear it and send the user back to login instead of leaving the app in a
 * half-logged-in, error-spamming state.
 */
function handleUnauthorized(res: Response): void {
  if (res.status === 401) {
    clearSession();
    if (window.location.pathname !== '/login') window.location.assign('/login');
  }
}

/** GET /me — the protected endpoint; proves the token works. */
export async function apiMe(): Promise<MeResponse> {
  const res = await fetch(`${BASE}/me`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error('Not authenticated');
  }
  return res.json();
}

/** GET /auth/me — identity (userId, email, tenantId) read from the verified JWT. */
export async function apiAuthMe(): Promise<AuthMeResponse> {
  const res = await fetch(`${BASE}/auth/me`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error('Not authenticated');
  }
  return res.json();
}

// --- Students ---------------------------------------------------------------

export interface Student {
  id: string;
  name: string;
  email: string;
  program_id?: string | null;
  created_at: string;
}

/** GET /students — this tenant's students. */
export async function apiListStudents(): Promise<Student[]> {
  const res = await fetch(`${BASE}/students`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error('Failed to load students');
  }
  const data = await res.json();
  return data.students as Student[];
}

/** POST /students — create a student in this tenant (optionally linked to a program). */
export async function apiCreateStudent(name: string, email: string, programId?: string): Promise<Student> {
  const res = await fetch(`${BASE}/students`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ name, email, ...(programId ? { programId } : {}) }),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? 'Failed to create student');
  }
  const data = await res.json();
  return data.student as Student;
}

// --- Teachers ---------------------------------------------------------------

export interface Teacher {
  id: string;
  name: string;
  email: string;
  subject: string | null;
  created_at: string;
  updated_at: string;
}

/** Shared error unwrap for the teacher calls (also clears the session on 401). */
async function teacherError(res: Response, fallback: string): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? fallback);
}

/** GET /teachers — this tenant's teachers. */
export async function apiListTeachers(): Promise<Teacher[]> {
  const res = await fetch(`${BASE}/teachers`, { headers: authHeader() });
  if (!res.ok) return teacherError(res, 'Failed to load teachers');
  return (await res.json()).teachers as Teacher[];
}

/** POST /teachers — create a teacher in this tenant. */
export async function apiCreateTeacher(name: string, email: string, subject: string): Promise<Teacher> {
  const res = await fetch(`${BASE}/teachers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ name, email, subject: subject || undefined }),
  });
  if (!res.ok) return teacherError(res, 'Failed to create teacher');
  return (await res.json()).teacher as Teacher;
}

/** PATCH /teachers/:id — update the given fields of a teacher. */
export async function apiUpdateTeacher(
  id: string,
  patch: { name?: string; email?: string; subject?: string | null },
): Promise<Teacher> {
  const res = await fetch(`${BASE}/teachers/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return teacherError(res, 'Failed to update teacher');
  return (await res.json()).teacher as Teacher;
}

/** DELETE /teachers/:id — remove a teacher. */
export async function apiDeleteTeacher(id: string): Promise<void> {
  const res = await fetch(`${BASE}/teachers/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await teacherError(res, 'Failed to delete teacher');
}

// --- Courses ----------------------------------------------------------------

export interface Course {
  id: string;
  name: string;
  code: string;
  description: string | null;
  credits: number;
  teacher_id: string | null;
  teacher_name: string | null;
  program_id: string | null;
  module_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface CourseInput {
  name: string;
  code: string;
  description?: string | null;
  credits: number;
  teacherId?: string | null;
  programId?: string | null;
  moduleId?: string | null;
}

async function courseError(res: Response, fallback: string): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? fallback);
}

/** GET /courses — this tenant's courses (each with the teacher name resolved via the bus). */
export async function apiListCourses(): Promise<Course[]> {
  const res = await fetch(`${BASE}/courses`, { headers: authHeader() });
  if (!res.ok) return courseError(res, 'Failed to load courses');
  return (await res.json()).courses as Course[];
}

/** POST /courses — create a course. */
export async function apiCreateCourse(input: CourseInput): Promise<Course> {
  const res = await fetch(`${BASE}/courses`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return courseError(res, 'Failed to create course');
  return (await res.json()).course as Course;
}

/** PATCH /courses/:id — update the given fields of a course. */
export async function apiUpdateCourse(id: string, patch: Partial<CourseInput>): Promise<Course> {
  const res = await fetch(`${BASE}/courses/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return courseError(res, 'Failed to update course');
  return (await res.json()).course as Course;
}

/** DELETE /courses/:id — remove a course. */
export async function apiDeleteCourse(id: string): Promise<void> {
  const res = await fetch(`${BASE}/courses/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await courseError(res, 'Failed to delete course');
}

// --- Classes ----------------------------------------------------------------

export interface ClassItem {
  id: string;
  course_id: string;
  teacher_id: string;
  name: string;
  start_date: string;
  end_date: string;
  room: string;
  capacity: number;
  schedule: string | null;
  hours_per_week: number;
  course_name: string | null;
  teacher_name: string | null;
  student_count: number;
  created_at: string;
  updated_at: string;
}

export interface ClassInput {
  courseId: string;
  teacherId: string;
  name: string;
  startDate: string;
  endDate: string;
  room: string;
  capacity: number;
  schedule?: string | null;
  hoursPerWeek?: number;
}

export interface RosterStudent {
  id: string;
  name: string | null;
  email: string | null;
  enrolled_at: string;
}

async function classError(res: Response, fallback: string): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? fallback);
}

/** GET /classes — this tenant's classes (course + teacher names + roster count resolved server-side). */
export async function apiListClasses(): Promise<ClassItem[]> {
  const res = await fetch(`${BASE}/classes`, { headers: authHeader() });
  if (!res.ok) return classError(res, 'Failed to load classes');
  return (await res.json()).classes as ClassItem[];
}

/** POST /classes — create a class. */
export async function apiCreateClass(input: ClassInput): Promise<ClassItem> {
  const res = await fetch(`${BASE}/classes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return classError(res, 'Failed to create class');
  return (await res.json()).class as ClassItem;
}

/** PATCH /classes/:id — update the given fields of a class. */
export async function apiUpdateClass(id: string, patch: Partial<ClassInput>): Promise<ClassItem> {
  const res = await fetch(`${BASE}/classes/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return classError(res, 'Failed to update class');
  return (await res.json()).class as ClassItem;
}

/** DELETE /classes/:id — remove a class (and its enrollments). */
export async function apiDeleteClass(id: string): Promise<void> {
  const res = await fetch(`${BASE}/classes/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await classError(res, 'Failed to delete class');
}

/** GET /classes/:id/students — the roster (student names resolved via the bus). */
export async function apiGetClassStudents(id: string): Promise<RosterStudent[]> {
  const res = await fetch(`${BASE}/classes/${id}/students`, { headers: authHeader() });
  if (!res.ok) return classError(res, 'Failed to load roster');
  return (await res.json()).students as RosterStudent[];
}

/** POST /classes/:id/students — enroll a student (enforces capacity + no duplicates). */
export async function apiEnrollStudent(id: string, studentId: string): Promise<void> {
  const res = await fetch(`${BASE}/classes/${id}/students`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ studentId }),
  });
  if (!res.ok) await classError(res, 'Failed to enroll student');
}

/** DELETE /classes/:id/students/:studentId — unenroll a student. */
export async function apiUnenrollStudent(id: string, studentId: string): Promise<void> {
  const res = await fetch(`${BASE}/classes/${id}/students/${studentId}`, {
    method: 'DELETE',
    headers: authHeader(),
  });
  if (!res.ok) await classError(res, 'Failed to unenroll student');
}

// --- Grades -----------------------------------------------------------------

export interface Grade {
  id: string;
  class_id: string;
  student_id: string;
  value: number;
  type: string | null;
  coefficient: number;
  date: string;
  teacher_id: string | null;
  class_name: string | null;
  course_name: string | null;
  student_name: string | null;
  teacher_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface BulkGradeItem {
  studentId: string;
  value: number;
  coefficient?: number;
}

async function gradeError(res: Response, fallback: string): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? fallback);
}

/** GET /grades/class/:classId — all grades for a class (names resolved via bus). */
export async function apiGradesByClass(classId: string): Promise<Grade[]> {
  const res = await fetch(`${BASE}/grades/class/${classId}`, { headers: authHeader() });
  if (!res.ok) return gradeError(res, 'Failed to load class grades');
  return (await res.json()).grades as Grade[];
}

/** GET /grades/student/:studentId — all grades for a student. */
export async function apiGradesByStudent(studentId: string): Promise<Grade[]> {
  const res = await fetch(`${BASE}/grades/student/${studentId}`, { headers: authHeader() });
  if (!res.ok) return gradeError(res, 'Failed to load student grades');
  return (await res.json()).grades as Grade[];
}

/** POST /grades/bulk — enter many grades for one class at once. */
export async function apiBulkCreateGrades(input: {
  classId: string;
  type?: string;
  teacherId?: string;
  grades: BulkGradeItem[];
}): Promise<{ grades: Grade[]; count: number }> {
  const res = await fetch(`${BASE}/grades/bulk`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return gradeError(res, 'Failed to save grades');
  return res.json();
}

/** PATCH /grades/:id — update a grade. */
export async function apiUpdateGrade(
  id: string,
  patch: { value?: number; coefficient?: number; type?: string | null },
): Promise<Grade> {
  const res = await fetch(`${BASE}/grades/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return gradeError(res, 'Failed to update grade');
  return (await res.json()).grade as Grade;
}

/** DELETE /grades/:id — remove a grade. */
export async function apiDeleteGrade(id: string): Promise<void> {
  const res = await fetch(`${BASE}/grades/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await gradeError(res, 'Failed to delete grade');
}

/** Weighted average of a set of grades: Σ(value·coef) / Σ(coef). */
export function weightedAverage(grades: Grade[]): number | null {
  if (grades.length === 0) return null;
  const totalCoef = grades.reduce((s, g) => s + g.coefficient, 0);
  if (totalCoef === 0) return null;
  return grades.reduce((s, g) => s + g.value * g.coefficient, 0) / totalCoef;
}

// --- Transcripts ------------------------------------------------------------

export interface TranscriptGrade {
  value: number;
  coefficient: number;
  type: string | null;
}
export interface TranscriptClassEntry {
  classId: string;
  className: string | null;
  courseName: string | null;
  teacherName: string | null;
  grades: TranscriptGrade[];
  average: number;
}
export interface TranscriptData {
  student: { id: string; name: string | null; email: string | null };
  classes: TranscriptClassEntry[];
  overallAverage: number | null;
  totalCredits?: number;
}
export interface Transcript {
  id: string;
  studentId: string;
  studentName: string | null;
  generatedAt: string;
  data: TranscriptData;
  downloadUrl?: string | null;
}

async function transcriptError(res: Response, fallback: string): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? fallback);
}

/** GET /transcripts — all transcripts (admin). */
export async function apiListTranscripts(): Promise<Transcript[]> {
  const res = await fetch(`${BASE}/transcripts`, { headers: authHeader() });
  if (!res.ok) return transcriptError(res, 'Failed to load transcripts');
  return (await res.json()).transcripts as Transcript[];
}

/** GET /transcripts/student/:studentId — a student's transcripts. */
export async function apiTranscriptsByStudent(studentId: string): Promise<Transcript[]> {
  const res = await fetch(`${BASE}/transcripts/student/${studentId}`, { headers: authHeader() });
  if (!res.ok) return transcriptError(res, 'Failed to load transcripts');
  return (await res.json()).transcripts as Transcript[];
}

/** GET /transcripts/:id — one transcript. */
export async function apiGetTranscript(id: string): Promise<Transcript> {
  const res = await fetch(`${BASE}/transcripts/${id}`, { headers: authHeader() });
  if (!res.ok) return transcriptError(res, 'Failed to load transcript');
  return (await res.json()).transcript as Transcript;
}

/** POST /transcripts — generate a transcript for a student. */
export async function apiGenerateTranscript(input: {
  studentId: string;
  classIds?: string[];
  includeDetails?: boolean;
}): Promise<Transcript> {
  const res = await fetch(`${BASE}/transcripts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return transcriptError(res, 'Failed to generate transcript');
  return (await res.json()).transcript as Transcript;
}

/** DELETE /transcripts/:id — remove a transcript. */
export async function apiDeleteTranscript(id: string): Promise<void> {
  const res = await fetch(`${BASE}/transcripts/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await transcriptError(res, 'Failed to delete transcript');
}

// --- Attendance -------------------------------------------------------------

export type AttendanceStatus = 'present' | 'absent';

export interface AttendanceRecordEntry {
  studentId: string;
  studentName: string | null;
  status: AttendanceStatus;
}
export interface AttendanceSession {
  id: string;
  classId: string;
  className: string | null;
  courseName: string | null;
  teacherName: string | null;
  date: string;
  time: string | null;
  records: AttendanceRecordEntry[];
  presentCount: number;
  absentCount: number;
}

async function attendanceError(res: Response, fallback: string): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? fallback);
}

/** GET /attendance/sessions?classId= — sessions (optionally for one class). */
export async function apiListSessions(classId?: string): Promise<AttendanceSession[]> {
  const qs = classId ? `?classId=${encodeURIComponent(classId)}` : '';
  const res = await fetch(`${BASE}/attendance/sessions${qs}`, { headers: authHeader() });
  if (!res.ok) return attendanceError(res, 'Failed to load sessions');
  return (await res.json()).sessions as AttendanceSession[];
}

/** GET /attendance/sessions/today?teacherId= — today's sessions (optionally for one teacher). */
export async function apiTodaySessions(teacherId?: string): Promise<AttendanceSession[]> {
  const qs = teacherId ? `?teacherId=${encodeURIComponent(teacherId)}` : '';
  const res = await fetch(`${BASE}/attendance/sessions/today${qs}`, { headers: authHeader() });
  if (!res.ok) return attendanceError(res, 'Failed to load today');
  return (await res.json()).sessions as AttendanceSession[];
}

/** POST /attendance/sessions — create a session for a class on a date. */
export async function apiCreateSession(input: {
  classId: string;
  date: string;
  time?: string;
  teacherId?: string;
}): Promise<AttendanceSession> {
  const res = await fetch(`${BASE}/attendance/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return attendanceError(res, 'Failed to create session');
  return (await res.json()).session as AttendanceSession;
}

/** GET /attendance/sessions/:id — one session with its records. */
export async function apiGetSession(id: string): Promise<AttendanceSession> {
  const res = await fetch(`${BASE}/attendance/sessions/${id}`, { headers: authHeader() });
  if (!res.ok) return attendanceError(res, 'Failed to load session');
  return (await res.json()).session as AttendanceSession;
}

/** POST /attendance/sessions/:id/mark — bulk-mark present students (others absent). */
export async function apiMarkAttendance(id: string, presentStudentIds: string[]): Promise<AttendanceSession> {
  const res = await fetch(`${BASE}/attendance/sessions/${id}/mark`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ presentStudentIds }),
  });
  if (!res.ok) return attendanceError(res, 'Failed to save attendance');
  return (await res.json()).session as AttendanceSession;
}

/** PATCH /attendance/sessions/:id/records/:studentId — change one student's status. */
export async function apiUpdateRecord(id: string, studentId: string, status: AttendanceStatus): Promise<AttendanceSession> {
  const res = await fetch(`${BASE}/attendance/sessions/${id}/records/${studentId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ status }),
  });
  if (!res.ok) return attendanceError(res, 'Failed to update record');
  return (await res.json()).session as AttendanceSession;
}

/** GET /attendance/students/:studentId — a student's attendance history. */
export async function apiAttendanceByStudent(studentId: string): Promise<AttendanceSession[]> {
  const res = await fetch(`${BASE}/attendance/students/${studentId}`, { headers: authHeader() });
  if (!res.ok) return attendanceError(res, 'Failed to load history');
  return (await res.json()).sessions as AttendanceSession[];
}

// --- Exams ------------------------------------------------------------------

export interface Exam {
  id: string;
  classId: string;
  className: string | null;
  courseName: string | null;
  teacherName: string | null;
  name: string;
  date: string;
  startTime: string;
  endTime: string;
  room: string | null;
  coefficient: number;
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExamInput {
  classId: string;
  name: string;
  date: string;
  startTime: string;
  endTime: string;
  room?: string | null;
  coefficient?: number;
  description?: string | null;
}

async function examError(res: Response, fallback: string): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? fallback);
}

/** GET /exams — exams (optionally filtered by class + date range). */
export async function apiListExams(filters?: { classId?: string; from?: string; to?: string }): Promise<Exam[]> {
  const qs = new URLSearchParams();
  if (filters?.classId) qs.set('classId', filters.classId);
  if (filters?.from) qs.set('from', filters.from);
  if (filters?.to) qs.set('to', filters.to);
  const suffix = qs.toString() ? `?${qs}` : '';
  const res = await fetch(`${BASE}/exams${suffix}`, { headers: authHeader() });
  if (!res.ok) return examError(res, 'Failed to load exams');
  return (await res.json()).exams as Exam[];
}

/** POST /exams — schedule an exam. */
export async function apiCreateExam(input: ExamInput): Promise<Exam> {
  const res = await fetch(`${BASE}/exams`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return examError(res, 'Failed to create exam');
  return (await res.json()).exam as Exam;
}

/** PATCH /exams/:id — update an exam. */
export async function apiUpdateExam(id: string, patch: Partial<ExamInput>): Promise<Exam> {
  const res = await fetch(`${BASE}/exams/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return examError(res, 'Failed to update exam');
  return (await res.json()).exam as Exam;
}

/** DELETE /exams/:id — remove an exam. */
export async function apiDeleteExam(id: string): Promise<void> {
  const res = await fetch(`${BASE}/exams/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await examError(res, 'Failed to delete exam');
}

// --- Programs (Filières) ----------------------------------------------------

export interface Program {
  id: string;
  name: string;
  code: string;
  description: string | null;
  durationYears: number;
  studentCount: number;
  courseCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProgramInput {
  name: string;
  code: string;
  description?: string | null;
  durationYears?: number;
}

async function programError(res: Response, fallback: string): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? fallback);
}

/** GET /programs?search= — programs (with student/course counts resolved server-side). */
export async function apiListPrograms(search?: string): Promise<Program[]> {
  const qs = search ? `?search=${encodeURIComponent(search)}` : '';
  const res = await fetch(`${BASE}/programs${qs}`, { headers: authHeader() });
  if (!res.ok) return programError(res, 'Failed to load programs');
  return (await res.json()).programs as Program[];
}

/** POST /programs — create a program. */
export async function apiCreateProgram(input: ProgramInput): Promise<Program> {
  const res = await fetch(`${BASE}/programs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return programError(res, 'Failed to create program');
  return (await res.json()).program as Program;
}

/** PATCH /programs/:id — update a program. */
export async function apiUpdateProgram(id: string, patch: Partial<ProgramInput>): Promise<Program> {
  const res = await fetch(`${BASE}/programs/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return programError(res, 'Failed to update program');
  return (await res.json()).program as Program;
}

/** DELETE /programs/:id — remove a program. */
export async function apiDeleteProgram(id: string): Promise<void> {
  const res = await fetch(`${BASE}/programs/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await programError(res, 'Failed to delete program');
}

// --- Modules (Unités d'Enseignement) ----------------------------------------

export interface Module {
  id: string;
  programId: string;
  programName: string | null;
  name: string;
  code: string;
  semester: number;
  credits: number;
  description: string | null;
  courseCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ModuleInput {
  programId: string;
  name: string;
  code: string;
  semester: number;
  credits?: number;
  description?: string | null;
}

async function moduleError(res: Response, fallback: string): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? fallback);
}

/** GET /modules?search=&programId=&semester= — modules (program name + course count resolved server-side). */
export async function apiListModules(filters?: { search?: string; programId?: string; semester?: number }): Promise<Module[]> {
  const qs = new URLSearchParams();
  if (filters?.search) qs.set('search', filters.search);
  if (filters?.programId) qs.set('programId', filters.programId);
  if (filters?.semester !== undefined) qs.set('semester', String(filters.semester));
  const suffix = qs.toString() ? `?${qs}` : '';
  const res = await fetch(`${BASE}/modules${suffix}`, { headers: authHeader() });
  if (!res.ok) return moduleError(res, 'Failed to load modules');
  return (await res.json()).modules as Module[];
}

/** GET /modules/program/:programId — all modules belonging to a program. */
export async function apiModulesByProgram(programId: string): Promise<Module[]> {
  const res = await fetch(`${BASE}/modules/program/${programId}`, { headers: authHeader() });
  if (!res.ok) return moduleError(res, 'Failed to load modules');
  return (await res.json()).modules as Module[];
}

/** POST /modules — create a module. */
export async function apiCreateModule(input: ModuleInput): Promise<Module> {
  const res = await fetch(`${BASE}/modules`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return moduleError(res, 'Failed to create module');
  return (await res.json()).module as Module;
}

/** PATCH /modules/:id — update a module. */
export async function apiUpdateModule(id: string, patch: Partial<ModuleInput>): Promise<Module> {
  const res = await fetch(`${BASE}/modules/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return moduleError(res, 'Failed to update module');
  return (await res.json()).module as Module;
}

/** DELETE /modules/:id — remove a module. */
export async function apiDeleteModule(id: string): Promise<void> {
  const res = await fetch(`${BASE}/modules/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await moduleError(res, 'Failed to delete module');
}

// --- Roles (RBAC, Admin-only) -----------------------------------------------

export interface Role {
  id: string;
  tenantId: string;
  name: string;
  description: string | null;
  isDefault: boolean;
  userCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface RoleInput {
  name: string;
  description?: string | null;
}

async function roleError(res: Response, fallback: string): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? fallback);
}

/** GET /roles?search= — this tenant's roles (Admin only; user counts resolved server-side). */
export async function apiListRoles(search?: string): Promise<Role[]> {
  const qs = search ? `?search=${encodeURIComponent(search)}` : '';
  const res = await fetch(`${BASE}/roles${qs}`, { headers: authHeader() });
  if (!res.ok) return roleError(res, 'Failed to load roles');
  return (await res.json()).roles as Role[];
}

/** POST /roles — create a role (name unique per tenant). */
export async function apiCreateRole(input: RoleInput): Promise<Role> {
  const res = await fetch(`${BASE}/roles`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return roleError(res, 'Failed to create role');
  return (await res.json()).role as Role;
}

/** PATCH /roles/:id — update a role's name/description. */
export async function apiUpdateRole(id: string, patch: RoleInput): Promise<Role> {
  const res = await fetch(`${BASE}/roles/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return roleError(res, 'Failed to update role');
  return (await res.json()).role as Role;
}

/** DELETE /roles/:id — remove a role (rejected if it's a default role or has users). */
export async function apiDeleteRole(id: string): Promise<void> {
  const res = await fetch(`${BASE}/roles/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await roleError(res, 'Failed to delete role');
}

/** PATCH /users/:userId/role — assign (or clear, with null) a user's role. */
export async function apiAssignUserRole(userId: string, roleId: string | null): Promise<void> {
  const res = await fetch(`${BASE}/users/${userId}/role`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ roleId }),
  });
  if (!res.ok) await roleError(res, 'Failed to assign role');
}

// --- Payments (Student Payments) --------------------------------------------

export type PaymentStatus = 'unpaid' | 'paid' | 'partial';

export interface Payment {
  id: string;
  studentId: string;
  studentName: string | null;
  amount: number;
  dueDate: string;
  status: PaymentStatus;
  paymentDate: string | null;
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentInput {
  studentId: string;
  amount: number;
  dueDate: string;
  description?: string | null;
  status?: PaymentStatus;
}

export interface PaymentSummary {
  totalDue: number;
  totalPaid: number;
  overdueCount: number;
}

async function paymentError(res: Response, fallback: string): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? fallback);
}

/** GET /payments?status=&studentId= — payments (studentName resolved server-side). */
export async function apiListPayments(filters?: { status?: PaymentStatus; studentId?: string }): Promise<Payment[]> {
  const qs = new URLSearchParams();
  if (filters?.status) qs.set('status', filters.status);
  if (filters?.studentId) qs.set('studentId', filters.studentId);
  const suffix = qs.toString() ? `?${qs}` : '';
  const res = await fetch(`${BASE}/payments${suffix}`, { headers: authHeader() });
  if (!res.ok) return paymentError(res, 'Failed to load payments');
  return (await res.json()).payments as Payment[];
}

/** GET /payments/overdue — unsettled payments past their due date. */
export async function apiOverduePayments(): Promise<Payment[]> {
  const res = await fetch(`${BASE}/payments/overdue`, { headers: authHeader() });
  if (!res.ok) return paymentError(res, 'Failed to load overdue payments');
  return (await res.json()).payments as Payment[];
}

/** GET /payments/summary?studentId= — totals (tenant-wide, or scoped to a student). */
export async function apiPaymentSummary(studentId?: string): Promise<PaymentSummary> {
  const qs = studentId ? `?studentId=${encodeURIComponent(studentId)}` : '';
  const res = await fetch(`${BASE}/payments/summary${qs}`, { headers: authHeader() });
  if (!res.ok) return paymentError(res, 'Failed to load summary');
  return (await res.json()).summary as PaymentSummary;
}

/** GET /payments/student/:studentId — a student's payment history. */
export async function apiPaymentsByStudent(studentId: string): Promise<Payment[]> {
  const res = await fetch(`${BASE}/payments/student/${studentId}`, { headers: authHeader() });
  if (!res.ok) return paymentError(res, 'Failed to load payments');
  return (await res.json()).payments as Payment[];
}

/** POST /payments — record a payment. */
export async function apiCreatePayment(input: PaymentInput): Promise<Payment> {
  const res = await fetch(`${BASE}/payments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return paymentError(res, 'Failed to create payment');
  return (await res.json()).payment as Payment;
}

/** PATCH /payments/:id — update a payment. */
export async function apiUpdatePayment(id: string, patch: Partial<PaymentInput> & { paymentDate?: string | null }): Promise<Payment> {
  const res = await fetch(`${BASE}/payments/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return paymentError(res, 'Failed to update payment');
  return (await res.json()).payment as Payment;
}

/** POST /payments/:id/mark-paid — mark settled (status 'paid' | 'partial'; paymentDate defaults to today). */
export async function apiMarkPaymentPaid(id: string, status: 'paid' | 'partial' = 'paid', paymentDate?: string): Promise<Payment> {
  const res = await fetch(`${BASE}/payments/${id}/mark-paid`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ status, ...(paymentDate ? { paymentDate } : {}) }),
  });
  if (!res.ok) return paymentError(res, 'Failed to mark payment');
  return (await res.json()).payment as Payment;
}

/** DELETE /payments/:id — remove a payment. */
export async function apiDeletePayment(id: string): Promise<void> {
  const res = await fetch(`${BASE}/payments/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await paymentError(res, 'Failed to delete payment');
}

// --- Teacher Payments -------------------------------------------------------

export type TeacherPaymentStatus = 'unpaid' | 'paid';

export interface TeacherRate {
  id: string;
  teacherId: string;
  teacherName: string | null;
  ratePerHour: number;
  effectiveDate: string;
  createdAt: string;
  updatedAt: string;
}

export interface TeacherPayment {
  id: string;
  teacherId: string;
  teacherName: string | null;
  amount: number;
  periodStart: string;
  periodEnd: string;
  totalHours: number;
  description: string | null;
  status: TeacherPaymentStatus;
  paymentDate: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TeacherPaymentInput {
  teacherId: string;
  amount: number;
  periodStart: string;
  periodEnd: string;
  totalHours: number;
  description?: string | null;
  status?: TeacherPaymentStatus;
}

export interface PaymentCalculation {
  teacherId: string;
  periodStart: string;
  periodEnd: string;
  totalHours: number;
  ratePerHour: number;
  amount: number;
}

export interface TeacherPaymentSummary {
  totalUnpaid: number;
  totalPaid: number;
  pendingCount: number;
}

async function tpError(res: Response, fallback: string): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? fallback);
}

// Rates
/** PUT /teacher-payments/rates — set (upsert) a teacher's hourly rate. */
export async function apiSetTeacherRate(input: { teacherId: string; ratePerHour: number; effectiveDate: string }): Promise<TeacherRate> {
  const res = await fetch(`${BASE}/teacher-payments/rates`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return tpError(res, 'Failed to set rate');
  return (await res.json()).rate as TeacherRate;
}

/** GET /teacher-payments/rates/:teacherId/current — the rate in effect (or null). */
export async function apiTeacherCurrentRate(teacherId: string): Promise<TeacherRate | null> {
  const res = await fetch(`${BASE}/teacher-payments/rates/${teacherId}/current`, { headers: authHeader() });
  if (!res.ok) return tpError(res, 'Failed to load rate');
  return (await res.json()).rate as TeacherRate | null;
}

/** GET /teacher-payments/rates/:teacherId/history — a teacher's rate history. */
export async function apiTeacherRateHistory(teacherId: string): Promise<TeacherRate[]> {
  const res = await fetch(`${BASE}/teacher-payments/rates/${teacherId}/history`, { headers: authHeader() });
  if (!res.ok) return tpError(res, 'Failed to load rate history');
  return (await res.json()).rates as TeacherRate[];
}

// Calculation
/** POST /teacher-payments/calculate — hours (from Classes) × current rate for a period. */
export async function apiCalculateTeacherPayment(input: { teacherId: string; periodStart: string; periodEnd: string }): Promise<PaymentCalculation> {
  const res = await fetch(`${BASE}/teacher-payments/calculate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return tpError(res, 'Failed to calculate');
  return (await res.json()).calculation as PaymentCalculation;
}

// Payments
/** GET /teacher-payments?status=&teacherId= — teacher payments (teacherName resolved). */
export async function apiListTeacherPayments(filters?: { status?: TeacherPaymentStatus; teacherId?: string }): Promise<TeacherPayment[]> {
  const qs = new URLSearchParams();
  if (filters?.status) qs.set('status', filters.status);
  if (filters?.teacherId) qs.set('teacherId', filters.teacherId);
  const suffix = qs.toString() ? `?${qs}` : '';
  const res = await fetch(`${BASE}/teacher-payments${suffix}`, { headers: authHeader() });
  if (!res.ok) return tpError(res, 'Failed to load teacher payments');
  return (await res.json()).payments as TeacherPayment[];
}

/** GET /teacher-payments/pending — unpaid teacher payments. */
export async function apiPendingTeacherPayments(): Promise<TeacherPayment[]> {
  const res = await fetch(`${BASE}/teacher-payments/pending`, { headers: authHeader() });
  if (!res.ok) return tpError(res, 'Failed to load pending payments');
  return (await res.json()).payments as TeacherPayment[];
}

/** GET /teacher-payments/summary?teacherId= — totals (tenant-wide or per teacher). */
export async function apiTeacherPaymentSummary(teacherId?: string): Promise<TeacherPaymentSummary> {
  const qs = teacherId ? `?teacherId=${encodeURIComponent(teacherId)}` : '';
  const res = await fetch(`${BASE}/teacher-payments/summary${qs}`, { headers: authHeader() });
  if (!res.ok) return tpError(res, 'Failed to load summary');
  return (await res.json()).summary as TeacherPaymentSummary;
}

/** POST /teacher-payments — record a teacher payment. */
export async function apiCreateTeacherPayment(input: TeacherPaymentInput): Promise<TeacherPayment> {
  const res = await fetch(`${BASE}/teacher-payments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return tpError(res, 'Failed to create payment');
  return (await res.json()).payment as TeacherPayment;
}

/** PATCH /teacher-payments/:id — update a teacher payment. */
export async function apiUpdateTeacherPayment(id: string, patch: Partial<TeacherPaymentInput> & { paymentDate?: string | null }): Promise<TeacherPayment> {
  const res = await fetch(`${BASE}/teacher-payments/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return tpError(res, 'Failed to update payment');
  return (await res.json()).payment as TeacherPayment;
}

/** POST /teacher-payments/:id/mark-paid — mark settled (paymentDate defaults to today). */
export async function apiMarkTeacherPaymentPaid(id: string, paymentDate?: string): Promise<TeacherPayment> {
  const res = await fetch(`${BASE}/teacher-payments/${id}/mark-paid`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(paymentDate ? { paymentDate } : {}),
  });
  if (!res.ok) return tpError(res, 'Failed to mark payment');
  return (await res.json()).payment as TeacherPayment;
}

/** DELETE /teacher-payments/:id — remove a teacher payment. */
export async function apiDeleteTeacherPayment(id: string): Promise<void> {
  const res = await fetch(`${BASE}/teacher-payments/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await tpError(res, 'Failed to delete payment');
}

// --- Admissions -------------------------------------------------------------

export type ApplicantStatus = 'submitted' | 'under_review' | 'accepted' | 'rejected';
export type DocumentStatus = 'pending' | 'verified' | 'rejected';

export interface ApplicantDocument {
  name: string;
  url: string;
  status: DocumentStatus;
}

export interface Applicant {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  programId: string;
  programName: string | null;
  preferredStartDate: string | null;
  status: ApplicantStatus;
  documents: ApplicantDocument[];
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApplicantStats {
  total: number;
  byStatus: { submitted: number; underReview: number; accepted: number; rejected: number };
  byProgram: Array<{ programId: string; programName: string | null; count: number }>;
}

/** Public application input (no auth). `tenantId` is the target institution code. */
export interface PublicApplicantInput {
  tenantId: string;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  programId: string;
  preferredStartDate?: string;
  documents?: Array<{ name: string; url: string }>;
  notes?: string;
}

async function admissionsError(res: Response, fallback: string, publicRoute = false): Promise<never> {
  if (!publicRoute) handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? fallback);
}

/** POST /applicants/public — submit an application. PUBLIC (no auth). */
export async function apiSubmitApplication(input: PublicApplicantInput): Promise<Applicant> {
  const res = await fetch(`${BASE}/applicants/public`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) return admissionsError(res, 'Failed to submit application', true);
  return (await res.json()).applicant as Applicant;
}

/** GET /applicants — admin list with filters. Returns { applicants, total }. */
export async function apiListApplicants(filters?: { search?: string; programId?: string; status?: ApplicantStatus; limit?: number; offset?: number }): Promise<{ applicants: Applicant[]; total: number }> {
  const qs = new URLSearchParams();
  if (filters?.search) qs.set('search', filters.search);
  if (filters?.programId) qs.set('programId', filters.programId);
  if (filters?.status) qs.set('status', filters.status);
  if (filters?.limit !== undefined) qs.set('limit', String(filters.limit));
  if (filters?.offset !== undefined) qs.set('offset', String(filters.offset));
  const suffix = qs.toString() ? `?${qs}` : '';
  const res = await fetch(`${BASE}/applicants${suffix}`, { headers: authHeader() });
  if (!res.ok) return admissionsError(res, 'Failed to load applicants');
  const data = await res.json();
  return { applicants: data.applicants as Applicant[], total: data.total as number };
}

/** GET /applicants/stats — admissions dashboard roll-up. */
export async function apiApplicantStats(): Promise<ApplicantStats> {
  const res = await fetch(`${BASE}/applicants/stats`, { headers: authHeader() });
  if (!res.ok) return admissionsError(res, 'Failed to load stats');
  return (await res.json()).stats as ApplicantStats;
}

/** GET /applicants/:id — one applicant. */
export async function apiGetApplicant(id: string): Promise<Applicant> {
  const res = await fetch(`${BASE}/applicants/${id}`, { headers: authHeader() });
  if (!res.ok) return admissionsError(res, 'Failed to load applicant');
  return (await res.json()).applicant as Applicant;
}

/** PATCH /applicants/:id — update (incl. status change). */
export async function apiUpdateApplicant(id: string, patch: Partial<{ status: ApplicantStatus; notes: string | null; phone: string | null; programId: string; preferredStartDate: string | null }>): Promise<Applicant> {
  const res = await fetch(`${BASE}/applicants/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return admissionsError(res, 'Failed to update applicant');
  return (await res.json()).applicant as Applicant;
}

/** DELETE /applicants/:id — remove an applicant. */
export async function apiDeleteApplicant(id: string): Promise<void> {
  const res = await fetch(`${BASE}/applicants/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await admissionsError(res, 'Failed to delete applicant');
}

/** POST /applicants/:id/verify-document — set a document's verification status. */
export async function apiVerifyDocument(id: string, documentName: string, status: DocumentStatus): Promise<Applicant> {
  const res = await fetch(`${BASE}/applicants/${id}/verify-document`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({ documentName, status }),
  });
  if (!res.ok) return admissionsError(res, 'Failed to verify document');
  return (await res.json()).applicant as Applicant;
}

/** POST /applicants/:id/convert — convert an accepted applicant into a Student. */
export async function apiConvertApplicant(id: string): Promise<{ student: { id: string; name: string }; applicant: Applicant }> {
  const res = await fetch(`${BASE}/applicants/${id}/convert`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify({}),
  });
  if (!res.ok) return admissionsError(res, 'Failed to convert applicant');
  return res.json();
}

// --- Scheduling: Rooms ------------------------------------------------------

export interface Room {
  id: string;
  name: string;
  code: string;
  capacity: number;
  equipment: string[];
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RoomInput {
  name: string;
  code: string;
  capacity: number;
  equipment?: string[];
  description?: string | null;
}

async function schedulingError(res: Response, fallback: string): Promise<never> {
  handleUnauthorized(res);
  const body = await res.json().catch(() => ({}));
  throw new Error(body.message ?? fallback);
}

/** GET /rooms — this tenant's rooms. */
export async function apiListRooms(filters?: { search?: string; minCapacity?: number }): Promise<Room[]> {
  const qs = new URLSearchParams();
  if (filters?.search) qs.set('search', filters.search);
  if (filters?.minCapacity !== undefined) qs.set('minCapacity', String(filters.minCapacity));
  const suffix = qs.toString() ? `?${qs}` : '';
  const res = await fetch(`${BASE}/rooms${suffix}`, { headers: authHeader() });
  if (!res.ok) return schedulingError(res, 'Failed to load rooms');
  return (await res.json()).rooms as Room[];
}

/** POST /rooms — create a room (code unique per tenant). */
export async function apiCreateRoom(input: RoomInput): Promise<Room> {
  const res = await fetch(`${BASE}/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return schedulingError(res, 'Failed to create room');
  return (await res.json()).room as Room;
}

/** PATCH /rooms/:id — update a room. */
export async function apiUpdateRoom(id: string, patch: Partial<RoomInput>): Promise<Room> {
  const res = await fetch(`${BASE}/rooms/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return schedulingError(res, 'Failed to update room');
  return (await res.json()).room as Room;
}

/** DELETE /rooms/:id — remove a room. */
export async function apiDeleteRoom(id: string): Promise<void> {
  const res = await fetch(`${BASE}/rooms/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await schedulingError(res, 'Failed to delete room');
}

// --- Scheduling: Calendar events --------------------------------------------

export type CalendarEventType = 'holiday' | 'exam' | 'break' | 'event';

export interface CalendarEvent {
  id: string;
  title: string;
  date: string;
  type: CalendarEventType;
  description: string | null;
  startTime: string | null;
  endTime: string | null;
  color: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CalendarEventInput {
  title: string;
  date: string;
  type: CalendarEventType;
  description?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  color?: string | null;
}

/** GET /calendar/events — events (optionally filtered by date range + type). */
export async function apiListCalendarEvents(filters?: { from?: string; to?: string; type?: CalendarEventType }): Promise<CalendarEvent[]> {
  const qs = new URLSearchParams();
  if (filters?.from) qs.set('from', filters.from);
  if (filters?.to) qs.set('to', filters.to);
  if (filters?.type) qs.set('type', filters.type);
  const suffix = qs.toString() ? `?${qs}` : '';
  const res = await fetch(`${BASE}/calendar/events${suffix}`, { headers: authHeader() });
  if (!res.ok) return schedulingError(res, 'Failed to load calendar');
  return (await res.json()).events as CalendarEvent[];
}

/** POST /calendar/events — create a calendar event. */
export async function apiCreateCalendarEvent(input: CalendarEventInput): Promise<CalendarEvent> {
  const res = await fetch(`${BASE}/calendar/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return schedulingError(res, 'Failed to create event');
  return (await res.json()).event as CalendarEvent;
}

/** PATCH /calendar/events/:id — update a calendar event. */
export async function apiUpdateCalendarEvent(id: string, patch: Partial<CalendarEventInput>): Promise<CalendarEvent> {
  const res = await fetch(`${BASE}/calendar/events/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return schedulingError(res, 'Failed to update event');
  return (await res.json()).event as CalendarEvent;
}

/** DELETE /calendar/events/:id — remove a calendar event. */
export async function apiDeleteCalendarEvent(id: string): Promise<void> {
  const res = await fetch(`${BASE}/calendar/events/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await schedulingError(res, 'Failed to delete event');
}

// --- Scheduling: Academic years ---------------------------------------------

export interface AcademicYear {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AcademicYearInput {
  name: string;
  startDate: string;
  endDate: string;
  isActive?: boolean;
}

/** GET /academic-years — this tenant's academic years. */
export async function apiListAcademicYears(): Promise<AcademicYear[]> {
  const res = await fetch(`${BASE}/academic-years`, { headers: authHeader() });
  if (!res.ok) return schedulingError(res, 'Failed to load academic years');
  return (await res.json()).years as AcademicYear[];
}

/** GET /academic-years/active — the active year (or null). */
export async function apiActiveAcademicYear(): Promise<AcademicYear | null> {
  const res = await fetch(`${BASE}/academic-years/active`, { headers: authHeader() });
  if (!res.ok) return schedulingError(res, 'Failed to load active year');
  return (await res.json()).year as AcademicYear | null;
}

/** POST /academic-years — create a year (setting active deactivates the others). */
export async function apiCreateAcademicYear(input: AcademicYearInput): Promise<AcademicYear> {
  const res = await fetch(`${BASE}/academic-years`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(input),
  });
  if (!res.ok) return schedulingError(res, 'Failed to create academic year');
  return (await res.json()).year as AcademicYear;
}

/** PATCH /academic-years/:id — update a year (setting active deactivates the others). */
export async function apiUpdateAcademicYear(id: string, patch: Partial<AcademicYearInput>): Promise<AcademicYear> {
  const res = await fetch(`${BASE}/academic-years/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) return schedulingError(res, 'Failed to update academic year');
  return (await res.json()).year as AcademicYear;
}

/** DELETE /academic-years/:id — remove a year. */
export async function apiDeleteAcademicYear(id: string): Promise<void> {
  const res = await fetch(`${BASE}/academic-years/${id}`, { method: 'DELETE', headers: authHeader() });
  if (!res.ok) await schedulingError(res, 'Failed to delete academic year');
}

// --- Branding (white-label) -------------------------------------------------

export interface Branding {
  tenantId: string;
  name: string;
  logoUrl: string | null;
  faviconUrl: string | null;
}

/** GET /branding — this tenant's logo + favicon (any authenticated member). */
export async function apiGetBranding(): Promise<Branding> {
  const res = await fetch(`${BASE}/branding`, { headers: authHeader() });
  if (!res.ok) {
    handleUnauthorized(res);
    throw new Error('Failed to load branding');
  }
  return (await res.json()).branding as Branding;
}

/** PUT /branding — upload/clear logo and/or favicon (Admin only). */
export async function apiUpdateBranding(patch: {
  logoUrl?: string | null;
  faviconUrl?: string | null;
}): Promise<Branding> {
  const res = await fetch(`${BASE}/branding`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeader() },
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    handleUnauthorized(res);
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? 'Failed to save branding');
  }
  return (await res.json()).branding as Branding;
}
