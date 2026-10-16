import { z } from 'zod';
import { blankToUndefined } from './zod-optional-id';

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

// --- shared timetable primitives --------------------------------------------

/** Day labels, index 0 = Monday … 6 = Sunday (dayOfWeek stored 0-6). */
export const TIMETABLE_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

export const WEEK_PARITIES = ['all', 'even', 'odd'] as const;
export type WeekParity = (typeof WEEK_PARITIES)[number];

/** What kind of session a slot is — regular teaching vs. one-off events. */
export const SCHEDULE_TYPES = ['regular', 'exam', 'catch-up'] as const;
export type ScheduleType = (typeof SCHEDULE_TYPES)[number];

// --- rooms ------------------------------------------------------------------

/** Room kinds — `tp_lab` gets priority for practical (TP) courses at generation. */
export const ROOM_TYPES = ['amphi', 'salle', 'tp_lab', 'td_room'] as const;
export type RoomType = (typeof ROOM_TYPES)[number];

/** Common equipment tags used by the timetable generator's room matching. */
export const ROOM_EQUIPMENT_TYPES = ['projector', 'whiteboard', 'computers', 'screen', 'sound', 'air_conditioning'] as const;

export const CreateRoomSchema = blankToUndefined(
  z.object({
  name: z.string().min(1),
  // Optional (feedback #483): the form no longer asks for it. Omitted → the plugin
  // derives a unique code from the name; an explicit one is still checked for duplicates.
  code: z.string().min(1).optional(),
  capacity: z.number().int().positive(), // must be > 0
  equipment: z.array(z.string().min(1)).optional(),
  description: z.string().min(1).optional(),
  type: z.enum(ROOM_TYPES).optional(),
  isActive: z.boolean().optional(),
}),
);
export type CreateRoomDto = z.infer<typeof CreateRoomSchema>;

export const UpdateRoomSchema = z
  .object({
    name: z.string().min(1).optional(),
    code: z.string().min(1).optional(),
    capacity: z.number().int().positive().optional(),
    equipment: z.array(z.string().min(1)).optional(),
    description: z.string().min(1).nullable().optional(),
    type: z.enum(ROOM_TYPES).nullable().optional(),
    isActive: z.boolean().optional(),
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
  type: RoomType | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export const GetRoomsSchema = z.object({
  search: z.string().optional(),
  minCapacity: z.number().int().positive().optional(),
  type: z.enum(ROOM_TYPES).optional(),
  equipment: z.array(z.string().min(1)).optional(),
  isActive: z.boolean().optional(),
  limit: z.number().int().positive().optional(),
  offset: z.number().int().nonnegative().optional(),
});
export type GetRoomsDto = z.infer<typeof GetRoomsSchema>;

/** Ask whether a room is free for a proposed weekly (or one-off) slot. */
export const GetRoomAvailabilitySchema = z
  .object({
    dayOfWeek: z.number().int().min(0).max(6),
    startTime: z.string().min(1),
    endTime: z.string().min(1),
    weekParity: z.enum(WEEK_PARITIES).optional(),
    specificDate: z.string().min(1).optional(), // 'YYYY-MM-DD' (one-off check)
    excludeSlotId: z.string().min(1).optional(),
  })
  .refine((v) => v.startTime < v.endTime, { message: 'startTime must be before endTime', path: ['endTime'] });
export type GetRoomAvailabilityDto = z.infer<typeof GetRoomAvailabilitySchema>;

export interface RoomAvailabilityResponse {
  roomId: string;
  available: boolean;
  conflicts: TimetableSlotResponse[];
}

// --- calendar events --------------------------------------------------------

export const CALENDAR_EVENT_TYPES = ['holiday', 'exam', 'break', 'event'] as const;
export type CalendarEventType = (typeof CALENDAR_EVENT_TYPES)[number];

export const CreateCalendarEventSchema = blankToUndefined(
  z.object({
  title: z.string().min(1),
  date: z.string().min(1),
  /** Last day of a PERIOD (DS/exam weeks, a break, a multi-day holiday), inclusive. Omitted = a single day. */
  endDate: z.string().min(1).optional(),
  type: z.enum(CALENDAR_EVENT_TYPES),
  description: z.string().min(1).optional(),
  startTime: z.string().min(1).optional(),
  endTime: z.string().min(1).optional(),
  color: z.string().min(1).optional(),
  academicYearId: z.string().min(1).optional(), // scheduling__academic_year id
}),
);
export type CreateCalendarEventDto = z.infer<typeof CreateCalendarEventSchema>;

export const UpdateCalendarEventSchema = z
  .object({
    title: z.string().min(1).optional(),
    date: z.string().min(1).optional(),
    endDate: z.string().min(1).nullable().optional(),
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
  /** First day (the only day for a single-day event). */
  date: string;
  /** Last day of a period, inclusive; null for a single-day event. */
  endDate: string | null;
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

export const CreateTimetableSlotSchema = blankToUndefined(
  z
  .object({
    classId: z.string().min(1),
    dayOfWeek: z.number().int().min(0).max(6),
    startTime: z.string().min(1),
    endTime: z.string().min(1),
    roomId: z.string().min(1).optional(),
    term: z.string().min(1).optional(),
    weekParity: z.enum(WEEK_PARITIES).default('all'),
    academicYearId: z.string().min(1).optional(), // scheduling__academic_year id
    // Optional overrides: when absent the slot inherits the class's own course
    // and teacher (resolved over the bus). Stored on the slot so an exam or a
    // substitute teacher does not rewrite the class.
    courseId: z.string().min(1).optional(),
    teacherId: z.string().min(1).optional(),
    // One-off sessions (exams, catch-ups) pin a date instead of a weekday.
    specificDate: z.string().min(1).optional(),
    scheduleType: z.enum(SCHEDULE_TYPES).optional(),
    validFrom: z.string().min(1).optional(),
    validTo: z.string().min(1).optional(),
  })
  .refine((v) => v.startTime < v.endTime, { message: 'startTime must be before endTime', path: ['endTime'] }),
);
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
    courseId: z.string().min(1).nullable().optional(),
    teacherId: z.string().min(1).nullable().optional(),
    specificDate: z.string().min(1).nullable().optional(),
    scheduleType: z.enum(SCHEDULE_TYPES).nullable().optional(),
    validFrom: z.string().min(1).nullable().optional(),
    validTo: z.string().min(1).nullable().optional(),
    // Settable so a slot imported without a year can be tagged with one. Create
    // already defaults to the active year; only legacy rows lack it, and until
    // now nothing could set it — exactly the gap UpdatePaymentSchema closed for
    // the same reason (a NULL year makes the row invisible under every header
    // year, since the list filter is `academic_year_id = $1`).
    academicYearId: z.string().min(1).optional(),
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
  courseId: string | null;
  courseName: string | null;
  teacherId: string | null;
  teacherName: string | null;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  roomId: string | null;
  roomName: string | null;
  term: string | null;
  /** 'all' = every week; 'even'/'odd' = alternating weeks (semaine paire/impaire). */
  weekParity: WeekParity;
  scheduleType: ScheduleType;
  /** One-off date (exams/catch-ups). When set, dayOfWeek/weekParity derive from it. */
  specificDate: string | null;
  validFrom: string | null;
  validTo: string | null;
  /** The scheduling__academic_year this slot belongs to (null when un-scoped). */
  academicYearId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Filters accepted by listSlots: any combination, ANDed together. */
export const GetSlotsSchema = z.object({
  classId: z.string().min(1).optional(),
  teacherId: z.string().min(1).optional(),
  roomId: z.string().min(1).optional(),
  courseId: z.string().min(1).optional(),
  dayOfWeek: z.number().int().min(0).max(6).optional(),
  scheduleType: z.enum(SCHEDULE_TYPES).optional(),
  term: z.string().min(1).optional(),
  academicYearId: z.string().min(1).optional(),
  from: z.string().min(1).optional(), // specificDate >= from
  to: z.string().min(1).optional(), // specificDate <= to
});
export type GetSlotsDto = z.infer<typeof GetSlotsSchema>;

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
 * omits a slot from the check (used when editing that slot). `specificDate`
 * checks a one-off slot (it clashes with same-date one-offs and with regular
 * slots on that date's weekday/parity).
 */
export const CheckConflictSchema = z
  .object({
    classId: z.string().min(1).optional(),
    teacherId: z.string().min(1).optional(),
    roomId: z.string().min(1).optional(),
    dayOfWeek: z.number().int().min(0).max(6),
    startTime: z.string().min(1),
    endTime: z.string().min(1),
    weekParity: z.enum(WEEK_PARITIES).optional(),
    specificDate: z.string().min(1).optional(),
    excludeSlotId: z.string().min(1).optional(),
  })
  .refine((v) => v.startTime < v.endTime, { message: 'startTime must be before endTime', path: ['endTime'] });
export type CheckConflictDto = z.infer<typeof CheckConflictSchema>;

export interface ConflictCheckResponse {
  hasConflict: boolean;
  conflicts: TimetableSlotResponse[];
}

// --- timetable: automatic generation ----------------------------------------

/**
 * Automatic timetable generation. For every class that still needs slots (or
 * every class when `replaceExisting`), plan one 2-hour session per 2 weekly
 * teaching hours across the working week, spread deterministically and placed
 * only where the class's teacher is free. When `assignRooms` is set, each
 * session also gets the best matching FREE room — practical (TP) courses prefer
 * `tp_lab` rooms, TD prefer `td_room`, CM prefer `amphi` (see ROOM_PREFERENCE
 * in the scheduling plugin). Anything that cannot be placed is reported, never
 * forced: the server refuses to create a conflicting slot.
 */
export const GenerateTimetableSchema = z.object({
  academicYearId: z.string().min(1).optional(),
  term: z.string().min(1).optional(),
  assignRooms: z.boolean().default(true),
  /** Delete the targeted classes' existing slots first (re-generate from scratch). */
  replaceExisting: z.boolean().default(false),
  /** Session length in minutes (default 120). */
  sessionMinutes: z.number().int().min(30).max(480).optional(),
  /** Days to schedule on (0=Mon … 6=Sun; default Mon–Fri). */
  days: z.array(z.number().int().min(0).max(6)).optional(),
  /** First hour of the day to place sessions (default 8). */
  startHour: z.number().int().min(0).max(23).optional(),
  /** Last hour of the day to place sessions (exclusive, default 18). */
  endHour: z.number().int().min(0).max(23).optional(),
});
export type GenerateTimetableDto = z.infer<typeof GenerateTimetableSchema>;

export interface TimetableGenerationResponse {
  created: number;
  classes: number;
  /** Classes that could not be fully placed — every one is a human decision. */
  skipped: Array<{ classId: string; className: string | null; reason: string }>;
  conflicts: TimetableSlotResponse[];
}

// --- timetable: exports ------------------------------------------------------

/** Export formats for the class/teacher/room timetable views. */
export const TIMETABLE_EXPORT_FORMATS = ['ical', 'csv'] as const;
export type TimetableExportFormat = (typeof TIMETABLE_EXPORT_FORMATS)[number];
