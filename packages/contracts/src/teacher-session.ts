import { z } from 'zod';

/**
 * Teacher sessions contracts — live teaching-session tracking (start/end clock,
 * actual hours as the basis for hourly pay) and teacher attendance
 * (present/absent/late/justified per day), mirroring iteam/Audexy. teacherId
 * and classId are cross-plugin refs (teacher validated over the bus at write
 * time). Isolation is by SCHEMA: rows live in t_<tenant>.teacher_sessions__*.
 */

export const TEACHER_SESSION_TYPES = ['course', 'td', 'tp', 'exam', 'other'] as const;
export type TeacherSessionType = (typeof TEACHER_SESSION_TYPES)[number];

export const TEACHER_SESSION_STATUSES = ['planned', 'in-progress', 'completed', 'cancelled'] as const;
export type TeacherSessionStatus = (typeof TEACHER_SESSION_STATUSES)[number];

export const TEACHER_ATTENDANCE_STATUSES = ['present', 'absent', 'late', 'justified'] as const;
export type TeacherAttendanceStatus = (typeof TEACHER_ATTENDANCE_STATUSES)[number];

export const CreateTeacherSessionSchema = z.object({
  teacherId: z.string().min(1),
  classId: z.string().min(1).optional(),
  courseId: z.string().min(1).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  plannedStart: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  plannedEnd: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  sessionType: z.enum(TEACHER_SESSION_TYPES).default('course'),
  notes: z.string().optional(),
});
export type CreateTeacherSessionDto = z.infer<typeof CreateTeacherSessionSchema>;

/** start/end accept an optional explicit timestamp (manual correction); default is now(). */
export const SessionClockSchema = z.object({
  at: z.string().datetime({ offset: true }).optional(),
});
export type SessionClockDto = z.infer<typeof SessionClockSchema>;

export interface TeacherSessionResponse {
  id: string;
  teacherId: string;
  teacherName: string | null;
  classId: string | null;
  className: string | null;
  courseId: string | null;
  courseName: string | null;
  date: string;
  plannedStart: string | null;
  plannedEnd: string | null;
  actualStart: string | null;
  actualEnd: string | null;
  sessionType: TeacherSessionType;
  status: TeacherSessionStatus;
  actualHours: number | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export const MarkTeacherAttendanceSchema = z.object({
  teacherId: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: z.enum(TEACHER_ATTENDANCE_STATUSES),
  justification: z.string().optional(),
  // Pédagogiques: which class was affected, and who covered it (both optional
  // — a teacher out on a non-teaching day has neither).
  classId: z.string().min(1).optional(),
  replacementTeacherId: z.string().min(1).optional(),
});
export type MarkTeacherAttendanceDto = z.infer<typeof MarkTeacherAttendanceSchema>;

export interface TeacherAttendanceResponse {
  id: string;
  teacherId: string;
  teacherName: string | null;
  date: string;
  status: TeacherAttendanceStatus;
  justification: string | null;
  classId: string | null;
  className: string | null;
  replacementTeacherId: string | null;
  replacementTeacherName: string | null;
  createdAt: string;
  updatedAt: string;
}
