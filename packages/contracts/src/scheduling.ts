import { z } from 'zod';

/**
 * Scheduling contracts (Phase 8 Step 1) — the foundational data for the coming
 * Timetable Builder: physical Rooms and the Academic Calendar (calendar events +
 * academic years). All three aggregates are owned by the single `scheduling`
 * plugin and are self-contained for now (no cross-plugin references yet).
 *
 * Isolation is by SCHEMA: rows live in t_<tenant>.scheduling__room,
 * scheduling__calendar_event and scheduling__academic_year. Dates are
 * 'YYYY-MM-DD'; times are 'HH:MM'.
 */

// --- rooms ------------------------------------------------------------------

export const CreateRoomSchema = z.object({
  name: z.string().min(1),
  code: z.string().min(1),
  capacity: z.number().int().positive(), // must be > 0
  equipment: z.array(z.string().min(1)).optional(),
  description: z.string().min(1).optional(),
});
export type CreateRoomDto = z.infer<typeof CreateRoomSchema>;

export const UpdateRoomSchema = z
  .object({
    name: z.string().min(1).optional(),
    code: z.string().min(1).optional(),
    capacity: z.number().int().positive().optional(),
    equipment: z.array(z.string().min(1)).optional(),
    description: z.string().min(1).nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdateRoomDto = z.infer<typeof UpdateRoomSchema>;

export interface RoomResponse {
  id: string;
  name: string;
  code: string;
  capacity: number;
  equipment: string[];
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

export const GetRoomsSchema = z.object({
  search: z.string().optional(),
  minCapacity: z.number().int().positive().optional(),
  limit: z.number().int().positive().optional(),
  offset: z.number().int().nonnegative().optional(),
});
export type GetRoomsDto = z.infer<typeof GetRoomsSchema>;

// --- calendar events --------------------------------------------------------

export const CALENDAR_EVENT_TYPES = ['holiday', 'exam', 'break', 'event'] as const;
export type CalendarEventType = (typeof CALENDAR_EVENT_TYPES)[number];

export const CreateCalendarEventSchema = z.object({
  title: z.string().min(1),
  date: z.string().min(1),
  type: z.enum(CALENDAR_EVENT_TYPES),
  description: z.string().min(1).optional(),
  startTime: z.string().min(1).optional(),
  endTime: z.string().min(1).optional(),
  color: z.string().min(1).optional(),
  academicYearId: z.string().min(1).optional(), // scheduling__academic_year id
});
export type CreateCalendarEventDto = z.infer<typeof CreateCalendarEventSchema>;

export const UpdateCalendarEventSchema = z
  .object({
    title: z.string().min(1).optional(),
    date: z.string().min(1).optional(),
    type: z.enum(CALENDAR_EVENT_TYPES).optional(),
    description: z.string().min(1).nullable().optional(),
    startTime: z.string().min(1).nullable().optional(),
    endTime: z.string().min(1).nullable().optional(),
    color: z.string().min(1).nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdateCalendarEventDto = z.infer<typeof UpdateCalendarEventSchema>;

export interface CalendarEventResponse {
  id: string;
  title: string;
  date: string;
  type: CalendarEventType;
  description: string | null;
  startTime: string | null;
  endTime: string | null;
  color: string | null;
  /** The scheduling__academic_year this event belongs to (null when un-scoped). */
  academicYearId: string | null;
  createdAt: string;
  updatedAt: string;
}

export const GetCalendarEventsSchema = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  type: z.enum(CALENDAR_EVENT_TYPES).optional(),
  limit: z.number().int().positive().optional(),
  offset: z.number().int().nonnegative().optional(),
  academicYearId: z.string().min(1).optional(),
});
export type GetCalendarEventsDto = z.infer<typeof GetCalendarEventsSchema>;

// --- academic year ----------------------------------------------------------

export const AcademicYearSchema = z
  .object({
    name: z.string().min(1),
    startDate: z.string().min(1),
    endDate: z.string().min(1),
    isActive: z.boolean().optional(),
  })
  .refine((v) => v.startDate < v.endDate, { message: 'startDate must be before endDate', path: ['endDate'] });
export type AcademicYearDto = z.infer<typeof AcademicYearSchema>;

export const UpdateAcademicYearSchema = z
  .object({
    name: z.string().min(1).optional(),
    startDate: z.string().min(1).optional(),
    endDate: z.string().min(1).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' })
  .refine((v) => v.startDate === undefined || v.endDate === undefined || v.startDate < v.endDate, {
    message: 'startDate must be before endDate',
    path: ['endDate'],
  });
export type UpdateAcademicYearDto = z.infer<typeof UpdateAcademicYearSchema>;

export interface AcademicYearResponse {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

// --- timetable (Phase 8 Step 2) ---------------------------------------------

/** Day labels, index 0 = Monday … 6 = Sunday (dayOfWeek stored 0-6). */
export const TIMETABLE_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

export const WEEK_PARITIES = ['all', 'even', 'odd'] as const;
export type WeekParity = (typeof WEEK_PARITIES)[number];

export const CreateTimetableSlotSchema = z
  .object({
    classId: z.string().min(1),
    dayOfWeek: z.number().int().min(0).max(6),
    startTime: z.string().min(1),
    endTime: z.string().min(1),
    roomId: z.string().min(1).optional(),
    term: z.string().min(1).optional(),
    weekParity: z.enum(WEEK_PARITIES).default('all'),
    academicYearId: z.string().min(1).optional(), // scheduling__academic_year id
  })
  .refine((v) => v.startTime < v.endTime, { message: 'startTime must be before endTime', path: ['endTime'] });
export type CreateTimetableSlotDto = z.infer<typeof CreateTimetableSlotSchema>;

export const UpdateTimetableSlotSchema = z
  .object({
    classId: z.string().min(1).optional(),
    dayOfWeek: z.number().int().min(0).max(6).optional(),
    startTime: z.string().min(1).optional(),
    endTime: z.string().min(1).optional(),
    roomId: z.string().min(1).nullable().optional(),
    term: z.string().min(1).nullable().optional(),
    weekParity: z.enum(WEEK_PARITIES).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' })
  .refine((v) => v.startTime === undefined || v.endTime === undefined || v.startTime < v.endTime, {
    message: 'startTime must be before endTime',
    path: ['endTime'],
  });
export type UpdateTimetableSlotDto = z.infer<typeof UpdateTimetableSlotSchema>;

/** A timetable slot, with class/course/teacher/room names resolved via the bus. */
export interface TimetableSlotResponse {
  id: string;
  classId: string;
  className: string | null;
  courseName: string | null;
  teacherName: string | null;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  roomId: string | null;
  roomName: string | null;
  term: string | null;
  /** 'all' = every week; 'even'/'odd' = alternating weeks (semaine paire/impaire). */
  weekParity: WeekParity;
  /** The scheduling__academic_year this slot belongs to (null when un-scoped). */
  academicYearId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Daily planning ("cahier de texte" day sheet) for one calendar date. */
export const DailyPlanningSchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
export type DailyPlanningDto = z.infer<typeof DailyPlanningSchema>;

export const GetTimetableByClassSchema = z.object({ classId: z.string().min(1), term: z.string().optional() });
export type GetTimetableByClassDto = z.infer<typeof GetTimetableByClassSchema>;

export const GetTimetableByTeacherSchema = z.object({ teacherId: z.string().min(1), term: z.string().optional() });
export type GetTimetableByTeacherDto = z.infer<typeof GetTimetableByTeacherSchema>;

export const GetTimetableByRoomSchema = z.object({ roomId: z.string().min(1), term: z.string().optional() });
export type GetTimetableByRoomDto = z.infer<typeof GetTimetableByRoomSchema>;

/** A timetable payload plus the day labels for rendering a weekly grid. */
export interface TimetableGridResponse {
  slots: TimetableSlotResponse[];
  days: string[];
}

/**
 * Ask whether a proposed slot conflicts. Provide any of classId / teacherId /
 * roomId (the dimensions to check) plus the day + time window. `excludeSlotId`
 * omits a slot from the check (used when editing that slot).
 */
export const CheckConflictSchema = z
  .object({
    classId: z.string().min(1).optional(),
    teacherId: z.string().min(1).optional(),
    roomId: z.string().min(1).optional(),
    dayOfWeek: z.number().int().min(0).max(6),
    startTime: z.string().min(1),
    endTime: z.string().min(1),
    excludeSlotId: z.string().min(1).optional(),
  })
  .refine((v) => v.startTime < v.endTime, { message: 'startTime must be before endTime', path: ['endTime'] });
export type CheckConflictDto = z.infer<typeof CheckConflictSchema>;

export interface ConflictCheckResponse {
  hasConflict: boolean;
  conflicts: TimetableSlotResponse[];
}
