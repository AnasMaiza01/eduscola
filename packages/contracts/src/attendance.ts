import { z } from 'zod';

/**
 * Attendance contracts — teachers hold a SESSION per class per date, and each
 * session has one RECORD per student (present/absent).
 *
 * class_id / teacher_id / student_id are cross-plugin references stored as plain
 * strings (no DB FK). Class/course/teacher/student display names are resolved at
 * read time over the bus.
 */

export const CreateSessionSchema = z.object({
  classId: z.string().min(1),
  date: z.string().min(1), // ISO date 'YYYY-MM-DD'
  time: z.string().min(1).optional(), // 'HH:MM' / 'HH:MM:SS'
  teacherId: z.string().min(1).optional(), // resolved from the JWT by the caller
  academicYearId: z.string().min(1).optional(), // scheduling__academic_year id
});
export type CreateSessionDto = z.infer<typeof CreateSessionSchema>;

/** Bulk mark: everyone in `presentStudentIds` is present, the rest of the roster is absent. */
export const MarkAttendanceSchema = z.object({
  sessionId: z.string().min(1),
  presentStudentIds: z.array(z.string().min(1)),
});
export type MarkAttendanceDto = z.infer<typeof MarkAttendanceSchema>;

export const UpdateAttendanceSchema = z.object({
  sessionId: z.string().min(1),
  studentId: z.string().min(1),
  status: z.enum(['present', 'absent']),
});
export type UpdateAttendanceDto = z.infer<typeof UpdateAttendanceSchema>;

export const GetSessionsByClassSchema = z.object({
  classId: z.string().min(1),
  from: z.string().min(1).optional(),
  to: z.string().min(1).optional(),
  academicYearId: z.string().min(1).optional(),
});
export type GetSessionsByClassDto = z.infer<typeof GetSessionsByClassSchema>;

export const GetSessionsByStudentSchema = z.object({
  studentId: z.string().min(1),
  from: z.string().min(1).optional(),
  to: z.string().min(1).optional(),
  academicYearId: z.string().min(1).optional(),
});
export type GetSessionsByStudentDto = z.infer<typeof GetSessionsByStudentSchema>;

/** Today's sessions, optionally filtered to one teacher (resolved from the JWT by the caller). */
export const GetTodaySessionsSchema = z.object({ teacherId: z.string().min(1).optional() });
export type GetTodaySessionsDto = z.infer<typeof GetTodaySessionsSchema>;

export type AttendanceStatus = 'present' | 'absent';

export interface AttendanceRecordEntry {
  studentId: string;
  studentName: string | null;
  status: AttendanceStatus;
}

export interface SessionResponse {
  id: string;
  classId: string;
  className: string | null;
  courseName: string | null;
  teacherName: string | null;
  /** The scheduling__academic_year this session belongs to (null when un-scoped). */
  academicYearId: string | null;
  date: string;
  time: string | null;
  records: AttendanceRecordEntry[];
  presentCount: number;
  absentCount: number;
}
