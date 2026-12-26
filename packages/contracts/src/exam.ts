import { z } from 'zod';
import { blankToUndefined } from './zod-optional-id';
import { optionalId } from './zod-optional-id';

/**
 * Exam contracts — a scheduled assessment for a class (date + time window + room
 * + coefficient). classId is a cross-plugin reference stored as a plain string
 * (no DB FK); class/course/teacher names are resolved at read time over the bus.
 * Times are 'HH:MM' strings, date is 'YYYY-MM-DD'.
 *
 * An exam can be for a normal session or a RETake ('retake' drives grade
 * calculation: a retake exam may replace the original exam component), belongs
 * to a semester (S1/S2), and moves through a lifecycle of statuses.
 */

/** The lifecycle of an exam. */
export const EXAM_STATUSES = ['scheduled', 'in_progress', 'completed', 'cancelled'] as const;
export type ExamStatus = (typeof EXAM_STATUSES)[number];

/** normal = première session, retake = session de rattrapage. */
export const EXAM_SESSIONS = ['normal', 'retake'] as const;
export type ExamSession = (typeof EXAM_SESSIONS)[number];

/** What kind of test is being sat: a devoir surveillé or an exam (feedback #773). */
export const EXAM_TYPES = ['ds', 'exam'] as const;
export type ExamType = (typeof EXAM_TYPES)[number];

export const EXAM_SEMESTERS = ['S1', 'S2'] as const;
export type ExamSemester = (typeof EXAM_SEMESTERS)[number];

export const CreateExamSchema = blankToUndefined(
  z
  .object({
    classId: z.string().min(1),
    name: z.string().min(1),
    date: z.string().min(1),
    startTime: z.string().min(1),
    endTime: z.string().min(1),
    room: z.string().min(1).optional(),
    roomId: optionalId(), // optional link to a scheduling room (no DB FK)
    invigilators: z.array(z.string().min(1)).max(10).optional(), // teacher ids
    coefficient: z.number().positive().default(1),
    description: z.string().min(1).optional(),
    academicYearId: optionalId(), // scheduling__academic_year id
    // iteam fidelity — additive and optional (defaults applied server-side).
    courseId: optionalId(), // resolved from the class when omitted
    semester: z.enum(EXAM_SEMESTERS).optional(),
    session: z.enum(EXAM_SESSIONS).optional(),
    status: z.enum(EXAM_STATUSES).optional(),
    // Said when the exam is scheduled. Exams scheduled earlier have none and are left alone.
    examType: z.enum(EXAM_TYPES),
  })
  .refine((v) => v.startTime < v.endTime, { message: 'endTime must be after startTime', path: ['endTime'] }),
);
export type CreateExamDto = z.infer<typeof CreateExamSchema>;

export const UpdateExamSchema = z
  .object({
    classId: z.string().min(1).optional(),
    name: z.string().min(1).optional(),
    date: z.string().min(1).optional(),
    startTime: z.string().min(1).optional(),
    endTime: z.string().min(1).optional(),
    room: z.string().min(1).nullable().optional(),
    roomId: z.string().min(1).nullable().optional(),
    invigilators: z.array(z.string().min(1)).max(10).optional(),
    coefficient: z.number().positive().optional(),
    description: z.string().min(1).nullable().optional(),
    courseId: z.string().min(1).nullable().optional(), // the subject (matière) examined
    semester: z.enum(EXAM_SEMESTERS).nullable().optional(),
    session: z.enum(EXAM_SESSIONS).optional(),
    status: z.enum(EXAM_STATUSES).optional(),
    examType: z.enum(EXAM_TYPES).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' })
  .refine((v) => v.startTime === undefined || v.endTime === undefined || v.startTime < v.endTime, {
    message: 'endTime must be after startTime',
    path: ['endTime'],
  });
export type UpdateExamDto = z.infer<typeof UpdateExamSchema>;

export const GetExamsByClassSchema = z.object({
  classId: z.string().min(1),
  from: z.string().min(1).optional(),
  to: z.string().min(1).optional(),
  academicYearId: z.string().min(1).optional(),
});
export type GetExamsByClassDto = z.infer<typeof GetExamsByClassSchema>;

export const GetExamsByDateSchema = z.object({ date: z.string().min(1) });
export type GetExamsByDateDto = z.infer<typeof GetExamsByDateSchema>;

/** Full list filter set — all optional AND-filters. */
export const GetExamsSchema = z.object({
  classId: z.string().min(1).optional(),
  courseId: z.string().min(1).optional(),
  from: z.string().min(1).optional(),
  to: z.string().min(1).optional(),
  status: z.enum(EXAM_STATUSES).optional(),
  semester: z.enum(EXAM_SEMESTERS).optional(),
  session: z.enum(EXAM_SESSIONS).optional(),
  academicYearId: z.string().min(1).optional(),
});
export type GetExamsDto = z.infer<typeof GetExamsSchema>;

/** Batch room assignment: examId + the scheduling-room link (and/or free-text). */
export const AssignRoomsSchema = z.object({
  assignments: z
    .array(
      z.object({
        examId: z.string().min(1),
        roomId: z.string().min(1).nullable().optional(),
        room: z.string().min(1).nullable().optional(),
      }),
    )
    .min(1),
});
export type AssignRoomsDto = z.infer<typeof AssignRoomsSchema>;

/** Set the invigilator teacher ids for one exam (replaces the current list). */
export const AssignInvigilatorsSchema = z.object({
  examId: z.string().min(1),
  invigilators: z.array(z.string().min(1)).max(10).default([]),
});
export type AssignInvigilatorsDto = z.infer<typeof AssignInvigilatorsSchema>;

/** Mark one student absent for an exam. Upserts (re-marking updates the reason). */
export const MarkExamAbsenceSchema = z.object({
  examId: z.string().min(1),
  studentId: z.string().min(1),
  reason: z.string().min(1).nullable().optional(),
});
export type MarkExamAbsenceDto = z.infer<typeof MarkExamAbsenceSchema>;

export const GetExamAbsencesSchema = z.object({ examId: z.string().min(1) });
export type GetExamAbsencesDto = z.infer<typeof GetExamAbsencesSchema>;

/** Remove a previously-marked absence (the student is back to present). */
export const RemoveExamAbsenceSchema = z.object({
  examId: z.string().min(1),
  studentId: z.string().min(1),
});
export type RemoveExamAbsenceDto = z.infer<typeof RemoveExamAbsenceSchema>;

/** An exam as returned by the plugin, with cross-module names resolved via the bus. */
export interface ExamResponse {
  id: string;
  classId: string;
  className: string | null;
  courseId: string | null;
  courseName: string | null;
  teacherName: string | null;
  name: string;
  date: string;
  startTime: string;
  endTime: string;
  room: string | null;
  roomId: string | null;
  roomName: string | null;
  invigilators: string[]; // teacher ids
  invigilatorNames: string[]; // resolved over the bus, best-effort
  coefficient: number;
  description: string | null;
  /** The scheduling__academic_year this exam belongs to (null when un-scoped). */
  academicYearId: string | null;
  semester: string | null;
  session: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

/** One seat in a generated exam seating plan. */
export interface ExamSeatResponse {
  examId: string;
  studentId: string;
  studentName: string | null;
  seatNumber: number;
}

/** A recorded absence for an exam (student name resolved over the bus). */
export interface ExamAbsenceResponse {
  examId: string;
  studentId: string;
  studentName: string | null;
  reason: string | null;
  markedAt: string;
}

// ---------------------------------------------------------------------------
// Exam convocations — an Admin/Manager emails a targeted group the details of
// an upcoming exam via the existing MailService (Brevo/SMTP/log-only). This is
// gateway-only composition (no plugin owns "send an email to a group"), so
// there is no matching plugin RPC — the gateway resolves recipients itself
// from students/teachers/control-plane users.
// ---------------------------------------------------------------------------

export const CONVOCATION_TARGETS = ['all-students', 'class', 'all-teachers', 'all-staff'] as const;
export type ConvocationTarget = (typeof CONVOCATION_TARGETS)[number];

export const SendConvocationSchema = z
  .object({
    examId: z.string().min(1),
    target: z.enum(CONVOCATION_TARGETS),
    classId: z.string().min(1).optional(), // required when target === 'class'
    subject: z.string().min(1).max(200).optional(), // defaults to a generated subject
    message: z.string().min(1).max(5000).optional(), // defaults to generated exam details
  })
  .refine((v) => v.target !== 'class' || !!v.classId, { message: 'classId is required for target "class"', path: ['classId'] });
export type SendConvocationDto = z.infer<typeof SendConvocationSchema>;

export interface SendConvocationResponse {
  recipientCount: number;
  sent: number;
  failed: number;
}
