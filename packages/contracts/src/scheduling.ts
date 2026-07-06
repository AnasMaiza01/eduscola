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
  createdAt: string;
  updatedAt: string;
}

export const GetCalendarEventsSchema = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  type: z.enum(CALENDAR_EVENT_TYPES).optional(),
  limit: z.number().int().positive().optional(),
  offset: z.number().int().nonnegative().optional(),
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
