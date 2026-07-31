import { z } from 'zod';

/**
 * Exam contracts — a scheduled assessment for a class (date + time window + room
 * + coefficient). classId is a cross-plugin reference stored as a plain string
 * (no DB FK); class/course/teacher names are resolved at read time over the bus.
 * Times are 'HH:MM' strings, date is 'YYYY-MM-DD'.
 */

export const CreateExamSchema = z
  .object({
    classId: z.string().min(1),
    name: z.string().min(1),
    date: z.string().min(1),
    startTime: z.string().min(1),
    endTime: z.string().min(1),
    room: z.string().min(1).optional(),
    roomId: z.string().min(1).optional(), // optional link to a scheduling room (no DB FK)
    invigilators: z.array(z.string().min(1)).max(10).optional(), // teacher ids
    coefficient: z.number().positive().default(1),
    description: z.string().min(1).optional(),
    academicYearId: z.string().min(1).optional(), // scheduling__academic_year id
  })
  .refine((v) => v.startTime < v.endTime, { message: 'endTime must be after startTime', path: ['endTime'] });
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

/** An exam as returned by the plugin, with cross-module names resolved via the bus. */
export interface ExamResponse {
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
  roomId: string | null;
  roomName: string | null;
  invigilators: string[]; // teacher ids
  invigilatorNames: string[]; // resolved over the bus, best-effort
  coefficient: number;
  description: string | null;
  /** The scheduling__academic_year this exam belongs to (null when un-scoped). */
  academicYearId: string | null;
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
