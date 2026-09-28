import { z } from 'zod';
import { blankToUndefined } from './zod-optional-id';

/**
 * Attendance contracts — teachers hold a SESSION per class per date, and each
 * session has one RECORD per student (present/absent).
 *
 * class_id / teacher_id / student_id are cross-plugin references stored as plain
 * strings (no DB FK). Class/course/teacher/student display names are resolved at
 * read time over the bus.
 */

export const CreateSessionSchema = blankToUndefined(
  z.object({
  classId: z.string().min(1),
  date: z.string().min(1), // ISO date 'YYYY-MM-DD'
  time: z.string().min(1).optional(), // 'HH:MM' / 'HH:MM:SS'
  teacherId: z.string().min(1).optional(), // resolved from the JWT by the caller
  academicYearId: z.string().min(1).optional(), // scheduling__academic_year id
  /**
   * The planning séance this roll call is for (teacher "Faire l'appel"). A
   * class may then have one session PER SÉANCE per day; without it, still one
   * per (class, date) as before.
   */
  seanceId: z.string().min(1).optional(),
}),
);
export type CreateSessionDto = z.infer<typeof CreateSessionSchema>;

/** Bulk mark: everyone in `presentStudentIds` is present, the rest of the roster is absent. */
export const MarkAttendanceSchema = z.object({
  sessionId: z.string().min(1),
  presentStudentIds: z.array(z.string().min(1)),
});
export type MarkAttendanceDto = z.infer<typeof MarkAttendanceSchema>;

export const UpdateAttendanceSchema = z
  .object({
    sessionId: z.string().min(1),
    studentId: z.string().min(1),
    status: z.enum(['present', 'absent']).optional(),
    /** Retroactive annotation of an absence — e.g. a doctor's note arrives after the fact. */
    justified: z.boolean().optional(),
    notes: z.string().min(1).nullable().optional(),
    duration: z.string().min(1).nullable().optional(),
  })
  .refine((v) => v.status !== undefined || v.justified !== undefined || v.notes !== undefined || v.duration !== undefined, {
    message: 'at least one of status, justified, notes or duration is required',
  });
export type UpdateAttendanceDto = z.infer<typeof UpdateAttendanceSchema>;

export const GetSessionsByClassSchema = z.object({
  classId: z.string().min(1),
  from: z.string().min(1).optional(),
  to: z.string().min(1).optional(),
  academicYearId: z.string().min(1).optional(),
  seanceId: z.string().min(1).optional(),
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

/**
 * The searchable absence log (iteam parity, database-parity-report.md §D) —
 * distinct from listSessions/getByStudent above, which are session-shaped.
 * This is record-shaped and defaults to absences only, across classes and
 * dates, for the "who was absent and why" workflow.
 */
export const GetAttendanceHistorySchema = z.object({
  from: z.string().min(1).optional(),
  to: z.string().min(1).optional(),
  classId: z.string().min(1).optional(),
  search: z.string().min(1).optional(), // student name substring
  justified: z.boolean().optional(), // filter to justified / unjustified only; omitted = both
});
export type GetAttendanceHistoryDto = z.infer<typeof GetAttendanceHistorySchema>;

export interface AttendanceHistoryEntry {
  sessionId: string;
  studentId: string;
  studentName: string | null;
  classId: string;
  className: string | null;
  date: string;
  time: string | null;
  status: AttendanceStatus;
  justified: boolean;
  notes: string | null;
  duration: string | null;
}

/**
 * Attendance analytics (iteam parity, database-parity-report.md) — trend,
 * status distribution, day-of-week and per-class/course breakdowns, plus
 * at-risk (≥20% absence, iTeam's own threshold) and perfect-attendance
 * student leaderboards. Computed server-side (SQL aggregation over this
 * plugin's own tables + bus name resolution) rather than shipping every raw
 * row to the browser, unlike iTeam's client-side version — the same data,
 * cheaper for a large tenant (e.g. 2000+ students).
 */
export const GetAttendanceStatsSchema = z.object({
  from: z.string().min(1).optional(),
  to: z.string().min(1).optional(),
  classId: z.string().min(1).optional(),
  academicYearId: z.string().min(1).optional(),
});
export type GetAttendanceStatsDto = z.infer<typeof GetAttendanceStatsSchema>;

export interface AttendanceStatsResponse {
  totalSessions: number;
  totalRecords: number;
  overallRate: number | null; // 0..1, present / (present+absent)
  statusDistribution: { present: number; absent: number };
  /** 'YYYY-MM', chronological. */
  monthlyTrend: Array<{ month: string; present: number; absent: number }>;
  /** Postgres EXTRACT(DOW): 0=Sunday .. 6=Saturday. */
  dayOfWeekBreakdown: Array<{ dow: number; present: number; absent: number }>;
  byClass: Array<{ classId: string; className: string | null; present: number; absent: number; rate: number | null }>;
  byCourse: Array<{ courseName: string; present: number; absent: number; rate: number | null }>;
  /** ≥20% absence rate (iTeam's own threshold), min 3 sessions to avoid a single bad day flagging someone. */
  atRisk: Array<{ studentId: string; studentName: string | null; absentCount: number; totalCount: number; rate: number }>;
  /** Zero absences, min 3 sessions. */
  perfectAttendance: Array<{ studentId: string; studentName: string | null; totalCount: number }>;
}

export type AttendanceStatus = 'present' | 'absent';

export interface AttendanceRecordEntry {
  studentId: string;
  studentName: string | null;
  status: AttendanceStatus;
  justified: boolean;
  notes: string | null;
  duration: string | null;
}

export interface SessionResponse {
  id: string;
  classId: string;
  className: string | null;
  courseName: string | null;
  teacherName: string | null;
  /** The scheduling__academic_year this session belongs to (null when un-scoped). */
  academicYearId: string | null;
  /** The planning séance this roll call belongs to, when taken per séance. */
  seanceId: string | null;
  date: string;
  time: string | null;
  records: AttendanceRecordEntry[];
  presentCount: number;
  absentCount: number;
}
