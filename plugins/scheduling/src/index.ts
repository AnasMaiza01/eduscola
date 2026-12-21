import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  RoomResponse,
  CalendarEventResponse,
  CalendarEventType,
  AcademicYearResponse,
  TimetableSlotResponse,
  CreateRoomSchema,
  UpdateRoomSchema,
  GetRoomsSchema,
  CreateCalendarEventSchema,
  UpdateCalendarEventSchema,
  GetCalendarEventsSchema,
  AcademicYearSchema,
  UpdateAcademicYearSchema,
  CreateTimetableSlotSchema,
  DailyPlanningSchema,
  UpdateTimetableSlotSchema,
  GetTimetableByClassSchema,
  GetTimetableByTeacherSchema,
  GetTimetableByRoomSchema,
  CheckConflictSchema,
  GetSlotsSchema,
  GenerateTimetableSchema,
  GetRoomAvailabilitySchema,
  TIMETABLE_DAYS,
  SCHEDULE_TYPES,
  ROOM_TYPES,
  timetableDayOfWeek,
  WeekParity,
  ScheduleType,
} from '@eduscola/contracts';

/**
 * Scheduling — foundational data for the timetable builder (Phase 8 Step 1).
 *
 * Owns tables in each tenant schema, self-contained (no cross-plugin
 * references yet — those arrive in Step 2):
 *  - scheduling__room           : physical rooms (code unique per tenant).
 *  - scheduling__calendar_event : holidays / exams / breaks / events.
 *  - scheduling__academic_year  : academic years, at most ONE active per tenant.
 *
 * The academic-year sub-feature drives the global year selector: every
 * year-scoped list/create across the app resolves its `academic_year_id`
 * through the selected year (or `getActiveYear` when a create omits it).
 * `resolveActiveYearId()` below is the best-effort "which year by default"
 * lookup used when a create payload carries no explicit year.
 *
 * Isolation is by SCHEMA. Times are stored as TIME and returned 'HH:MM'; dates
 * as DATE returned 'YYYY-MM-DD'; equipment as a JSONB string array.
 */

// ------------------------------------------------------------------ rooms ----
interface RoomRow {
  id: string;
  name: string;
  code: string;
  capacity: number;
  equipment: string[] | null;
  description: string | null;
  type: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}
const ROOM_COLUMNS = `id, name, code, capacity, equipment, description, type, is_active, created_at, updated_at`;
const toRoom = (r: RoomRow): RoomResponse => ({
  id: r.id,
  name: r.name,
  code: r.code,
  capacity: r.capacity,
  equipment: r.equipment ?? [],
  description: r.description,
  type: (ROOM_TYPES as readonly string[]).includes(r.type ?? '') ? (r.type as RoomResponse['type']) : null,
  isActive: r.is_active,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

// -------------------------------------------------------- calendar events ----
interface EventRow {
  id: string;
  title: string;
  date: string;
  end_date: string | null;
  type: CalendarEventType;
  description: string | null;
  start_time: string | null;
  end_time: string | null;
  color: string | null;
  academic_year_id: string | null;
  created_at: string;
  updated_at: string;
}
const EVENT_COLUMNS = `id, title, date::text AS date, end_date::text AS end_date, type, description,
  to_char(start_time, 'HH24:MI') AS start_time, to_char(end_time, 'HH24:MI') AS end_time,
  color, academic_year_id::text AS academic_year_id, created_at, updated_at`;
const toEvent = (r: EventRow): CalendarEventResponse => ({
  id: r.id,
  title: r.title,
  date: r.date,
  endDate: r.end_date ?? null,
  type: r.type,
  description: r.description,
  startTime: r.start_time,
  endTime: r.end_time,
  color: r.color,
  academicYearId: r.academic_year_id ?? null,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

// ---------------------------------------------------------- academic year ----
interface YearRow {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}
const YEAR_COLUMNS = `id, name, start_date::text AS start_date, end_date::text AS end_date, is_active, created_at, updated_at`;
const toYear = (r: YearRow): AcademicYearResponse => ({
  id: r.id,
  name: r.name,
  startDate: r.start_date,
  endDate: r.end_date,
  isActive: r.is_active,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

// ------------------------------------------------------------- timetable ----
interface SlotRow {
  id: string;
  class_id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  room_id: string | null;
  term: string | null;
  week_parity: 'all' | 'even' | 'odd';
  course_id: string | null;
  teacher_id: string | null;
  specific_date: string | null;
  schedule_type: 'regular' | 'exam' | 'catch-up' | null;
  valid_from: string | null;
  valid_to: string | null;
  academic_year_id: string | null;
  created_at: string;
  updated_at: string;
}
const SLOT_COLUMNS = `id, class_id, day_of_week,
  to_char(start_time, 'HH24:MI') AS start_time, to_char(end_time, 'HH24:MI') AS end_time,
  room_id, term, week_parity, course_id, teacher_id, specific_date::text AS specific_date,
  schedule_type, valid_from::text AS valid_from, valid_to::text AS valid_to,
  academic_year_id::text AS academic_year_id, created_at, updated_at`;

/** Class info (name/course/teacher) resolved from the Classes plugin over the bus. */
interface ClassInfo {
  className: string | null;
  courseName: string | null;
  teacherName: string | null;
  teacherId: string | null;
}

/** Resolve class info for a set of class ids over the bus (classes.getById, deduped). */
async function classInfoMap(ctx: PluginExecutionContext, classIds: string[]): Promise<Map<string, ClassInfo>> {
  const map = new Map<string, ClassInfo>();
  for (const id of new Set(classIds.filter((x) => !!x))) {
    const res = await ctx.request('classes', 'getById', 1, { id });
    const cls = res.ok
      ? (res.payload as { class?: { name?: string; course_name?: string | null; teacher_name?: string | null; teacher_id?: string | null } }).class
      : null;
    map.set(id, {
      className: cls?.name ?? null,
      courseName: cls?.course_name ?? null,
      teacherName: cls?.teacher_name ?? null,
      teacherId: cls?.teacher_id ?? null,
    });
  }
  return map;
}

/** Resolve room names from THIS plugin's own scheduling__room table (same plugin — a plain query). */
async function roomNameMap(ctx: PluginExecutionContext, roomIds: Array<string | null>): Promise<Map<string, string>> {
  const ids = [...new Set(roomIds.filter((x): x is string => !!x))];
  const map = new Map<string, string>();
  if (!ids.length) return map;
  const rows = await ctx.db.query<{ id: string; name: string }>(
    `SELECT id::text AS id, name FROM scheduling__room WHERE id::text = ANY($1::text[])`,
    [ids],
  );
  for (const r of rows) map.set(String(r.id), r.name);
  return map;
}

/** Resolve course names from the Courses plugin over the bus (deduped). */
async function courseNameMap(ctx: PluginExecutionContext, courseIds: Array<string | null>): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (const id of new Set(courseIds.filter((x): x is string => !!x))) {
    const res = await ctx.request('courses', 'getById', 1, { id });
    const course = res.ok ? (res.payload as { course?: { name?: unknown } }).course : null;
    if (course?.name != null) map.set(id, String(course.name));
  }
  return map;
}

/** Resolve teacher names from the Teachers plugin over the bus (deduped). */
async function teacherNameMap(ctx: PluginExecutionContext, teacherIds: Array<string | null>): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (const id of new Set(teacherIds.filter((x): x is string => !!x))) {
    const res = await ctx.request('teachers', 'getById', 1, { id });
    const teacher = res.ok ? (res.payload as { teacher?: { name?: unknown } }).teacher : null;
    if (teacher?.name != null) map.set(id, String(teacher.name));
  }
  return map;
}

async function resolveSlots(ctx: PluginExecutionContext, rows: SlotRow[]): Promise<TimetableSlotResponse[]> {
  const classes = await classInfoMap(ctx, rows.map((r) => r.class_id));
  const rooms = await roomNameMap(ctx, rows.map((r) => r.room_id));
  const courses = await courseNameMap(ctx, rows.map((r) => r.course_id));
  const teachers = await teacherNameMap(ctx, rows.map((r) => r.teacher_id));
  return rows.map((r) => {
    const info = classes.get(r.class_id);
    return {
      id: r.id,
      classId: r.class_id,
      className: info?.className ?? null,
      courseId: r.course_id ?? null,
      // An explicit course/teacher on the slot wins over the class-derived one
      // (exams, substitutes). Absent fields fall back to the class's own.
      courseName: r.course_id ? courses.get(r.course_id) ?? null : info?.courseName ?? null,
      teacherId: r.teacher_id ?? null,
      teacherName: r.teacher_id ? teachers.get(r.teacher_id) ?? null : info?.teacherName ?? null,
      dayOfWeek: r.day_of_week,
      startTime: r.start_time,
      endTime: r.end_time,
      roomId: r.room_id,
      roomName: r.room_id ? rooms.get(String(r.room_id)) ?? null : null,
      term: r.term,
      weekParity: r.week_parity,
      scheduleType: (SCHEDULE_TYPES as readonly string[]).includes(r.schedule_type ?? '')
        ? (r.schedule_type as ScheduleType)
        : 'regular',
      specificDate: r.specific_date ?? null,
      validFrom: r.valid_from ?? null,
      validTo: r.valid_to ?? null,
      academicYearId: r.academic_year_id ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });
}

const fetchSlot = (ctx: PluginExecutionContext, id: string) =>
  ctx.db.query<SlotRow>(`SELECT ${SLOT_COLUMNS} FROM scheduling__timetable_slot WHERE id = $1`, [id]).then((r) => r[0] ?? null);

/**
 * Find existing slots that CONFLICT with a proposed slot — i.e. overlap it on the
 * same day (existing.start < new.end AND existing.end > new.start; adjacent/touching
 * is NOT a conflict) AND share the same class, teacher, or room. The teacher is
 * derived from each slot's class over the bus (deduped), falling back to an
 * explicit `teacher_id` on the slot when present. `excludeSlotId` omits a slot
 * (used when editing it).
 *
 * Week intersection: an 'even' and an 'odd' slot never meet, and a one-off
 * `specificDate` slot only clashes with the same-date one-offs plus the regular
 * slots running on that date's weekday AND parity.
 */
async function findConflicts(
  ctx: PluginExecutionContext,
  args: {
    classId?: string;
    teacherId?: string;
    roomId?: string;
    dayOfWeek: number;
    startTime: string;
    endTime: string;
    weekParity?: WeekParity;
    specificDate?: string;
    excludeSlotId?: string;
  },
): Promise<SlotRow[]> {
  // A one-off slot pins its date; the weekday/parity it "runs on" derive from it.
  const specific = args.specificDate;
  const day = specific != null ? weekdayForDate(specific) : args.dayOfWeek;
  const parity: WeekParity = args.weekParity ?? (specific != null ? weekParityForDate(specific) : 'all');
  let candidates = await ctx.db.query<SlotRow>(
    `SELECT ${SLOT_COLUMNS} FROM scheduling__timetable_slot
      WHERE day_of_week = $1 AND start_time < $3::time AND end_time > $2::time
        ${args.excludeSlotId ? 'AND id <> $4' : ''}`,
    args.excludeSlotId ? [day, args.startTime, args.endTime, args.excludeSlotId] : [day, args.startTime, args.endTime],
  );
  // Only candidates that actually RUN on the proposed weeks can clash.
  candidates = candidates.filter((c) => {
    if (specific != null) {
      if (c.specific_date === specific) return true; // same one-off date
      if (c.specific_date != null) return false; // different one-off date
      const cParity = c.week_parity;
      return cParity === 'all' || cParity === parity; // regular slot, parity match
    }
    if (c.specific_date != null) {
      // A one-off runs only on its own date's parity — and only if that date
      // falls on the proposed day-of-week (guaranteed: we matched day_of_week).
      const cParity = weekParityForDate(c.specific_date);
      return parity === 'all' || cParity === parity;
    }
    const cParity = c.week_parity;
    return parity === 'all' || cParity === 'all' || cParity === parity;
  });
  if (!candidates.length) return [];
  // Resolve the teacher of the proposed class + every candidate class (deduped).
  const classIds = [...(args.classId ? [args.classId] : []), ...candidates.map((c) => c.class_id)];
  const classes = await classInfoMap(ctx, classIds);
  const proposedTeacher = args.teacherId ?? (args.classId ? classes.get(args.classId)?.teacherId ?? null : null);
  return candidates.filter((c) => {
    if (args.classId && c.class_id === args.classId) return true; // same class
    if (args.roomId && c.room_id && String(c.room_id) === String(args.roomId)) return true; // same room
    const ct = c.teacher_id ?? classes.get(c.class_id)?.teacherId ?? null;
    return !!(proposedTeacher && ct && String(ct) === String(proposedTeacher)); // same teacher
  });
}

/** The tenant's active academic year, best-effort (also lives in other plugins). */
async function resolveActiveYearId(ctx: PluginExecutionContext): Promise<string | null> {
  const res = await ctx.request('scheduling', 'getActiveYear', 1, {});
  const year = res.ok ? (res.payload as { year?: { id?: unknown } }).year : null;
  return year?.id != null ? String(year.id) : null;
}

/** ISO 8601 week parity ("semaine paire / impaire") of a YYYY-MM-DD date. */
function weekParityForDate(date: string): 'even' | 'odd' {
  const d = new Date(`${date}T00:00:00Z`);
  const target = new Date(d);
  target.setUTCDate(target.getUTCDate() + 3 - ((target.getUTCDay() + 6) % 7));
  const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
  firstThursday.setUTCDate(firstThursday.getUTCDate() + 3 - ((firstThursday.getUTCDay() + 6) % 7));
  const isoWeek = 1 + Math.round((target.getTime() - firstThursday.getTime()) / (7 * 24 * 3600 * 1000));
  return isoWeek % 2 === 0 ? 'even' : 'odd';
}

/** Weekday (0 = Monday … 6 = Sunday) of a YYYY-MM-DD date. */
// Weekday derivation lives in @eduscola/contracts (day-of-week.ts), shared
// with the planning plugin's séances — see that file for why.
const weekdayForDate = timetableDayOfWeek;

/**
 * Room preference order per course type, used by generateTimetable:
 * practical (TP) sessions get labs first, TD get teaching rooms, CM get
 * amphitheatres; anything else just needs a room. Rooms outside the preferred
 * list are only used when the preferred ones are all busy.
 */
const ROOM_PREFERENCE: Record<string, string[]> = {
  TP: ['tp_lab', 'td_room', 'salle'],
  TD: ['td_room', 'salle', 'amphi'],
  CM: ['amphi', 'salle'],
  '': ['salle', 'td_room', 'amphi', 'tp_lab'],
};

const scheduling: PluginModule = {
  manifest: {
    id: 'scheduling',
    name: 'Scheduling',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'scheduling' },
    publishes: [
      { type: 'scheduling.room.created', version: 1 },
      { type: 'scheduling.room.updated', version: 1 },
      { type: 'scheduling.room.deleted', version: 1 },
      // NB: event-type is exactly 3 hyphenated segments — hence 'calendar-event'
      // and 'academic-year' rather than dotted 'calendar.event'/'academic.year'.
      { type: 'scheduling.calendar-event.created', version: 1 },
      { type: 'scheduling.calendar-event.updated', version: 1 },
      { type: 'scheduling.calendar-event.deleted', version: 1 },
      { type: 'scheduling.academic-year.set-active', version: 1 },
      // 3-segment rule again: 'timetable-slot', not dotted 'timetable.slot'.
      { type: 'scheduling.timetable-slot.created', version: 1 },
      { type: 'scheduling.timetable-slot.updated', version: 1 },
      { type: 'scheduling.timetable-slot.deleted', version: 1 },
    ],
    subscribes: ['scheduling.room.created.v1'],
    rpc: [
      { operation: 'createRoom', version: 1 },
      { operation: 'listRooms', version: 1 },
      { operation: 'getRoom', version: 1 },
      { operation: 'updateRoom', version: 1 },
      { operation: 'deleteRoom', version: 1 },
      { operation: 'createEvent', version: 1 },
      { operation: 'listEvents', version: 1 },
      { operation: 'getEvent', version: 1 },
      { operation: 'updateEvent', version: 1 },
      { operation: 'deleteEvent', version: 1 },
      { operation: 'createYear', version: 1 },
      { operation: 'listYears', version: 1 },
      { operation: 'getYear', version: 1 },
      { operation: 'updateYear', version: 1 },
      { operation: 'deleteYear', version: 1 },
      { operation: 'getActiveYear', version: 1 },
      { operation: 'createSlot', version: 1 },
      { operation: 'listSlots', version: 1 },
      { operation: 'getSlot', version: 1 },
      { operation: 'updateSlot', version: 1 },
      { operation: 'deleteSlot', version: 1 },
      { operation: 'slotsByClass', version: 1 },
      { operation: 'slotsByTeacher', version: 1 },
      { operation: 'slotsByRoom', version: 1 },
      { operation: 'checkConflicts', version: 1 },
      { operation: 'dailyPlanning', version: 1 },
      { operation: 'generateTimetable', version: 1 },
      { operation: 'getRoomAvailability', version: 1 },
    ],
    entitlement: 'scheduling',
    marketplace: {
      displayName: 'Room & Calendar Scheduling',
      description: 'Manage rooms, academic calendars and scheduling resources.',
      category: 'academic',
      subscriptionFeature: 'timetabling',
    },
    migrations: [
      {
        id: '0001_scheduling',
        up: `
          CREATE TABLE IF NOT EXISTS scheduling__room (
            id          BIGSERIAL PRIMARY KEY,
            name        TEXT NOT NULL,
            code        TEXT NOT NULL,
            capacity    INTEGER NOT NULL,
            equipment   JSONB NOT NULL DEFAULT '[]'::jsonb,
            description TEXT,
            created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (code)
          );
          CREATE TABLE IF NOT EXISTS scheduling__calendar_event (
            id          BIGSERIAL PRIMARY KEY,
            title       TEXT NOT NULL,
            date        DATE NOT NULL,
            type        TEXT NOT NULL,
            description TEXT,
            start_time  TIME,
            end_time    TIME,
            color       TEXT,
            created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE TABLE IF NOT EXISTS scheduling__academic_year (
            id         BIGSERIAL PRIMARY KEY,
            name       TEXT NOT NULL,
            start_date DATE NOT NULL,
            end_date   DATE NOT NULL,
            is_active  BOOLEAN NOT NULL DEFAULT false,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
          );`,
      },
      {
        // Timetable slots (Phase 8 Step 2). class_id/room_id are references stored
        // as plain strings — room_id points at this plugin's own scheduling__room,
        // class_id at the Classes plugin (resolved over the bus). No DB FK.
        id: '0002_timetable_slot',
        up: `
          CREATE TABLE IF NOT EXISTS scheduling__timetable_slot (
            id          BIGSERIAL PRIMARY KEY,
            class_id    TEXT NOT NULL,
            day_of_week INTEGER NOT NULL,
            start_time  TIME NOT NULL,
            end_time    TIME NOT NULL,
            room_id     TEXT,
            term        TEXT,
            created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
          );`,
      },
      {
        id: '0003_slot_week_parity',
        up: `ALTER TABLE scheduling__timetable_slot ADD COLUMN IF NOT EXISTS week_parity TEXT NOT NULL DEFAULT 'all';`,
        down: `ALTER TABLE scheduling__timetable_slot DROP COLUMN IF EXISTS week_parity;`,
      },
      {
        // Year-scoped calendars/timetables: events and slots carry the academic
        // year they belong to (matches scheduling__academic_year ids). Already
        // present on Prisma-migrated tenants; declared here for runtime ones.
        id: '0004_event_academic_year',
        up: `
          ALTER TABLE scheduling__calendar_event ADD COLUMN IF NOT EXISTS academic_year_id TEXT;
          CREATE INDEX IF NOT EXISTS idx_scheduling__calendar_event_academic_year ON scheduling__calendar_event (academic_year_id);`,
        down: `ALTER TABLE scheduling__calendar_event DROP COLUMN IF EXISTS academic_year_id;`,
      },
      {
        id: '0005_slot_academic_year',
        up: `
          ALTER TABLE scheduling__timetable_slot ADD COLUMN IF NOT EXISTS academic_year_id TEXT;
          CREATE INDEX IF NOT EXISTS idx_scheduling__timetable_slot_academic_year ON scheduling__timetable_slot (academic_year_id);`,
        down: `ALTER TABLE scheduling__timetable_slot DROP COLUMN IF EXISTS academic_year_id;`,
      },
      {
        // Room kinds + activation (timetable generation matches tp_lab/td_room/
        // amphi rooms to course types; inactive rooms are never assigned).
        id: '0006_room_type_active',
        up: `
          ALTER TABLE scheduling__room ADD COLUMN IF NOT EXISTS type TEXT;
          ALTER TABLE scheduling__room ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
          ALTER TABLE scheduling__room ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;`,
        down: `ALTER TABLE scheduling__room DROP COLUMN IF EXISTS type, DROP COLUMN IF EXISTS is_active, DROP COLUMN IF EXISTS deleted_at;`,
      },
      {
        // Slot details: explicit course/teacher, one-off dates, schedule kind,
        // validity window — mirrors the iteam-fidelity columns already on
        // Prisma-migrated tenants (declared idempotently for runtime ones).
        id: '0007_slot_details',
        up: `
          ALTER TABLE scheduling__timetable_slot ADD COLUMN IF NOT EXISTS course_id TEXT;
          ALTER TABLE scheduling__timetable_slot ADD COLUMN IF NOT EXISTS teacher_id TEXT;
          ALTER TABLE scheduling__timetable_slot ADD COLUMN IF NOT EXISTS specific_date DATE;
          ALTER TABLE scheduling__timetable_slot ADD COLUMN IF NOT EXISTS schedule_type TEXT NOT NULL DEFAULT 'regular';
          ALTER TABLE scheduling__timetable_slot ADD COLUMN IF NOT EXISTS valid_from DATE;
          ALTER TABLE scheduling__timetable_slot ADD COLUMN IF NOT EXISTS valid_to DATE;
          CREATE INDEX IF NOT EXISTS idx_scheduling__timetable_slot_class ON scheduling__timetable_slot (class_id);
          CREATE INDEX IF NOT EXISTS idx_scheduling__timetable_slot_room ON scheduling__timetable_slot (room_id);
          CREATE INDEX IF NOT EXISTS idx_scheduling__timetable_slot_day ON scheduling__timetable_slot (day_of_week, start_time);`,
        down: `ALTER TABLE scheduling__timetable_slot DROP COLUMN IF EXISTS course_id, DROP COLUMN IF EXISTS teacher_id, DROP COLUMN IF EXISTS specific_date, DROP COLUMN IF EXISTS schedule_type, DROP COLUMN IF EXISTS valid_from, DROP COLUMN IF EXISTS valid_to;`,
      },
      {
        // iteam parity (database-parity-report.md §D): soft-delete on academic years.
        id: '0008_academic_year_soft_delete',
        up: `ALTER TABLE scheduling__academic_year ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;`,
        down: `ALTER TABLE scheduling__academic_year DROP COLUMN IF EXISTS deleted_at;`,
      },
      {
        // iteam parity (database-parity-report.md §C.1): equipment catalogue + room links.
        id: '0009_equipment',
        up: `
          CREATE TABLE IF NOT EXISTS scheduling__equipment (
            id           BIGSERIAL PRIMARY KEY,
            name         TEXT NOT NULL,
            description  TEXT,
            category     TEXT NOT NULL DEFAULT 'other',
            is_available BOOLEAN NOT NULL DEFAULT true,
            deleted_at   TIMESTAMPTZ,
            created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE TABLE IF NOT EXISTS scheduling__room_equipment (
            room_id      BIGINT NOT NULL REFERENCES scheduling__room(id) ON DELETE CASCADE,
            equipment_id BIGINT NOT NULL REFERENCES scheduling__equipment(id) ON DELETE CASCADE,
            created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
            PRIMARY KEY (room_id, equipment_id)
          );`,
        down: `
          DROP TABLE IF EXISTS scheduling__room_equipment;
          DROP TABLE IF EXISTS scheduling__equipment;`,
      },
      {
        // Feedback #504 — a calendar event can be a PERIOD (DS/exam weeks, a break, a multi-day
        // holiday): `end_date` is its last day, inclusive. NULL = a single day. Already present
        // on Prisma-migrated tenants (iteam fidelity); declared here for runtime-provisioned ones.
        id: '0010_event_end_date',
        up: `ALTER TABLE scheduling__calendar_event ADD COLUMN IF NOT EXISTS end_date DATE;`,
        down: `ALTER TABLE scheduling__calendar_event DROP COLUMN IF EXISTS end_date;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    // =====================================================================
    // Rooms
    // =====================================================================
    const fetchRoom = (ctx: PluginExecutionContext, id: string) =>
      ctx.db.query<RoomRow>(`SELECT ${ROOM_COLUMNS} FROM scheduling__room WHERE id = $1`, [id]).then((r) => r[0] ?? null);

    reg.onRequest('createRoom', 1, async (payload, ctx) => {
      const parsed = CreateRoomSchema.safeParse(payload);
      if (!parsed.success) throw new Error('name and a positive capacity are required');
      const r = parsed.data;
      const type = r.type ?? null;
      const id = await ctx.tx(async (t) => {
        let code = r.code?.trim() ?? '';
        if (code) {
          const dup = await t.query('SELECT 1 FROM scheduling__room WHERE code = $1', [code]);
          if (dup.length) throw new Error(`a room with code "${code}" already exists`);
        } else {
          // No code given: derive one from the name, suffixed until it is free.
          const base = r.name
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toUpperCase()
            .replace(/[^A-Z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '') || 'SALLE';
          code = base;
          for (let n = 2; (await t.query('SELECT 1 FROM scheduling__room WHERE code = $1', [code])).length; n++) code = `${base}-${n}`;
        }
        const rows = await t.query<{ id: string }>(
          `INSERT INTO scheduling__room (name, code, capacity, equipment, description, type, is_active)
           VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7) RETURNING id`,
          [r.name.trim(), code, r.capacity, JSON.stringify(r.equipment ?? []), r.description?.trim() ?? null, type, r.isActive ?? true],
        );
        t.emit('scheduling.room.created', 1, { id: rows[0].id, code });
        return rows[0].id;
      });
      ctx.logger.info('room created', { id });
      return { room: toRoom((await fetchRoom(ctx, id))!) };
    });

    reg.onRequest('listRooms', 1, async (payload, ctx) => {
      const parsed = GetRoomsSchema.safeParse(payload ?? {});
      const f = parsed.success ? parsed.data : {};
      const where: string[] = ['deleted_at IS NULL'];
      const params: unknown[] = [];
      if (typeof f.search === 'string' && f.search.trim()) {
        params.push(`%${f.search.trim()}%`);
        const i = params.length;
        where.push(`(name ILIKE $${i} OR code ILIKE $${i})`);
      }
      if (typeof f.minCapacity === 'number' && f.minCapacity > 0) { params.push(f.minCapacity); where.push(`capacity >= $${params.length}`); }
      if (f.type) { params.push(f.type); where.push(`type = $${params.length}`); }
      if (f.equipment && f.equipment.length) { params.push(JSON.stringify(f.equipment)); where.push(`equipment @> $${params.length}::jsonb`); }
      if (f.isActive !== undefined) { params.push(f.isActive); where.push(`is_active = $${params.length}`); }
      const whereSql = 'WHERE ' + where.join(' AND ');
      let tail = ' ORDER BY code ASC, id DESC';
      if (typeof f.limit === 'number' && f.limit > 0) { params.push(f.limit); tail += ` LIMIT $${params.length}`; }
      if (typeof f.offset === 'number' && f.offset > 0) { params.push(f.offset); tail += ` OFFSET $${params.length}`; }
      const rows = await ctx.db.query<RoomRow>(`SELECT ${ROOM_COLUMNS} FROM scheduling__room ${whereSql}${tail}`, params);
      return { rooms: rows.map(toRoom) };
    });

    reg.onRequest('getRoom', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await ctx.db
        .query<RoomRow>(`SELECT ${ROOM_COLUMNS} FROM scheduling__room WHERE id = $1 AND deleted_at IS NULL`, [id])
        .then((r) => r[0] ?? null);
      return { room: row ? toRoom(row) : null };
    });

    reg.onRequest('updateRoom', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateRoomSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required');
      const p = parsed.data;
      await ctx.tx(async (t) => {
        if (p.code !== undefined) {
          const clash = await t.query<{ id: string }>('SELECT id FROM scheduling__room WHERE code = $1 AND id <> $2', [p.code.trim(), id]);
          if (clash.length) throw new Error(`a room with code "${p.code}" already exists`);
        }
        const rows = await t.query<{ id: string }>(
          `UPDATE scheduling__room
              SET name        = COALESCE($2, name),
                  code        = COALESCE($3, code),
                  capacity    = COALESCE($4, capacity),
                  equipment   = COALESCE($5::jsonb, equipment),
                  description = CASE WHEN $6::boolean THEN $7 ELSE description END,
                  type        = CASE WHEN $8::boolean THEN $9 ELSE type END,
                  is_active   = COALESCE($10, is_active),
                  updated_at  = now()
            WHERE id = $1
          RETURNING id`,
          [
            id,
            p.name ?? null,
            p.code ?? null,
            p.capacity ?? null,
            p.equipment !== undefined ? JSON.stringify(p.equipment) : null,
            p.description !== undefined,
            p.description ?? null,
            p.type !== undefined,
            p.type ?? null,
            p.isActive ?? null,
          ],
        );
        if (!rows[0]) throw new Error('room not found');
        t.emit('scheduling.room.updated', 1, { id });
      });
      ctx.logger.info('room updated', { id });
      return { room: toRoom((await fetchRoom(ctx, id))!) };
    });

    reg.onRequest('deleteRoom', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      // Soft delete: the room keeps its id (slots reference it by text), it just
      // disappears from lists/availability and is never assigned again.
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          'UPDATE scheduling__room SET deleted_at = now(), updated_at = now(), is_active = false WHERE id = $1 AND deleted_at IS NULL RETURNING id',
          [id],
        );
        if (!rows[0]) throw new Error('room not found');
        t.emit('scheduling.room.deleted', 1, { id: rows[0].id });
        return rows[0].id;
      });
      ctx.logger.info('room deleted', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    // =====================================================================
    // Calendar events
    // =====================================================================
    const fetchEvent = (ctx: PluginExecutionContext, id: string) =>
      ctx.db.query<EventRow>(`SELECT ${EVENT_COLUMNS} FROM scheduling__calendar_event WHERE id = $1`, [id]).then((r) => r[0] ?? null);

    reg.onRequest('createEvent', 1, async (payload, ctx) => {
      const parsed = CreateCalendarEventSchema.safeParse(payload);
      if (!parsed.success) throw new Error('title, date and a valid type are required');
      const e = parsed.data;
      if (e.endDate && e.endDate < e.date) throw new Error('endDate must not be before date');
      const academicYearId = payload.academicYearId != null ? String(payload.academicYearId).trim() || null : await resolveActiveYearId(ctx);
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO scheduling__calendar_event (title, date, end_date, type, description, start_time, end_time, color, academic_year_id)
           VALUES ($1,$2::date,$3::date,$4,$5,$6::time,$7::time,$8,$9) RETURNING id`,
          [e.title.trim(), e.date, e.endDate && e.endDate !== e.date ? e.endDate : null, e.type, e.description?.trim() ?? null, e.startTime ?? null, e.endTime ?? null, e.color?.trim() ?? null, academicYearId],
        );
        t.emit('scheduling.calendar-event.created', 1, { id: rows[0].id, type: e.type, title: e.title.trim(), date: e.date, endDate: e.endDate ?? null });
        return rows[0].id;
      });
      ctx.logger.info('calendar event created', { id });
      return { event: toEvent((await fetchEvent(ctx, id))!) };
    });

    reg.onRequest('listEvents', 1, async (payload, ctx) => {
      const parsed = GetCalendarEventsSchema.safeParse(payload ?? {});
      const f = parsed.success ? parsed.data : {};
      const where: string[] = [];
      const params: unknown[] = [];
      // A period overlaps the window when it ends on/after `from` and starts on/before `to`.
      if (f.from) { params.push(f.from); where.push(`COALESCE(end_date, date) >= $${params.length}::date`); }
      if (f.to) { params.push(f.to); where.push(`date <= $${params.length}::date`); }
      if (f.type) { params.push(f.type); where.push(`type = $${params.length}`); }
      if (f.academicYearId) { params.push(f.academicYearId); where.push(`academic_year_id = $${params.length}`); }
      const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
      let tail = ' ORDER BY date ASC, start_time ASC NULLS FIRST, id ASC';
      if (f.limit) { params.push(f.limit); tail += ` LIMIT $${params.length}`; }
      if (f.offset) { params.push(f.offset); tail += ` OFFSET $${params.length}`; }
      const rows = await ctx.db.query<EventRow>(`SELECT ${EVENT_COLUMNS} FROM scheduling__calendar_event ${whereSql}${tail}`, params);
      return { events: rows.map(toEvent) };
    });

    reg.onRequest('getEvent', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchEvent(ctx, id);
      return { event: row ? toEvent(row) : null };
    });

    reg.onRequest('updateEvent', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateCalendarEventSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required');
      const p = parsed.data;
      let moved = false;
      {
        // The period must stay valid after the edit: check against the stored values it does not change.
        const cur = await fetchEvent(ctx, id);
        if (!cur) throw new Error('event not found');
        const start = p.date ?? cur.date;
        const end = p.endDate !== undefined ? p.endDate : cur.end_date;
        if (end && end < start) throw new Error('endDate must not be before date');
        moved = start !== cur.date || (end ?? start) !== (cur.end_date ?? cur.date);
      }
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE scheduling__calendar_event
              SET title       = COALESCE($2, title),
                  date        = COALESCE($3::date, date),
                  end_date    = CASE WHEN $13::boolean THEN $14::date ELSE end_date END,
                  type        = COALESCE($4, type),
                  description = CASE WHEN $5::boolean THEN $6 ELSE description END,
                  start_time  = CASE WHEN $7::boolean THEN $8::time ELSE start_time END,
                  end_time    = CASE WHEN $9::boolean THEN $10::time ELSE end_time END,
                  color       = CASE WHEN $11::boolean THEN $12 ELSE color END,
                  updated_at  = now()
            WHERE id = $1
          RETURNING id`,
          [
            id,
            p.title ?? null,
            p.date ?? null,
            p.type ?? null,
            p.description !== undefined,
            p.description ?? null,
            p.startTime !== undefined,
            p.startTime ?? null,
            p.endTime !== undefined,
            p.endTime ?? null,
            p.color !== undefined,
            p.color ?? null,
            p.endDate !== undefined,
            p.endDate ?? null,
          ],
        );
        if (!rows[0]) throw new Error('event not found');
        t.emit('scheduling.calendar-event.updated', 1, { id, moved });
      });
      ctx.logger.info('calendar event updated', { id });
      return { event: toEvent((await fetchEvent(ctx, id))!) };
    });

    reg.onRequest('deleteEvent', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string; title: string; date: string; end_date: string | null }>(
          'DELETE FROM scheduling__calendar_event WHERE id = $1 RETURNING id, title, date::text AS date, end_date::text AS end_date', [id]);
        if (!rows[0]) throw new Error('event not found');
        t.emit('scheduling.calendar-event.deleted', 1, { id: rows[0].id, title: rows[0].title, date: rows[0].date, endDate: rows[0].end_date });
        return rows[0].id;
      });
      ctx.logger.info('calendar event deleted', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    // =====================================================================
    // Academic year (at most one active per tenant)
    // =====================================================================
    // NB: `deleted_at IS NULL` — the table gained a soft-delete column
    // (migration 0008) after this feature was first removed, so every read
    // must exclude soft-deleted years or a "deleted" year would resurface.
    const fetchYear = (ctx: PluginExecutionContext, id: string) =>
      ctx.db
        .query<YearRow>(`SELECT ${YEAR_COLUMNS} FROM scheduling__academic_year WHERE id = $1 AND deleted_at IS NULL`, [id])
        .then((r) => r[0] ?? null);

    reg.onRequest('createYear', 1, async (payload, ctx) => {
      const parsed = AcademicYearSchema.safeParse(payload);
      if (!parsed.success) throw new Error('name and a valid date range (startDate before endDate) are required');
      const y = parsed.data;
      const active = y.isActive === true;
      const id = await ctx.tx(async (t) => {
        // Only one active year per tenant: deactivate the rest first.
        if (active) await t.query('UPDATE scheduling__academic_year SET is_active = false WHERE is_active = true');
        const rows = await t.query<{ id: string }>(
          `INSERT INTO scheduling__academic_year (name, start_date, end_date, is_active)
           VALUES ($1,$2::date,$3::date,$4) RETURNING id`,
          [y.name.trim(), y.startDate, y.endDate, active],
        );
        if (active) t.emit('scheduling.academic-year.set-active', 1, { id: rows[0].id });
        return rows[0].id;
      });
      ctx.logger.info('academic year created', { id, active });
      return { year: toYear((await fetchYear(ctx, id))!) };
    });

    reg.onRequest('listYears', 1, async (_payload, ctx) => {
      const rows = await ctx.db.query<YearRow>(
        `SELECT ${YEAR_COLUMNS} FROM scheduling__academic_year WHERE deleted_at IS NULL ORDER BY start_date DESC, id DESC`,
      );
      return { years: rows.map(toYear) };
    });

    reg.onRequest('getYear', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchYear(ctx, id);
      return { year: row ? toYear(row) : null };
    });

    reg.onRequest('getActiveYear', 1, async (_payload, ctx) => {
      const rows = await ctx.db.query<YearRow>(
        `SELECT ${YEAR_COLUMNS} FROM scheduling__academic_year WHERE is_active = true AND deleted_at IS NULL ORDER BY id DESC LIMIT 1`,
      );
      return { year: rows[0] ? toYear(rows[0]) : null };
    });

    reg.onRequest('updateYear', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateAcademicYearSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required (startDate before endDate)');
      const p = parsed.data;
      // If activating this year, deactivate every other one first (single active).
      const activating = p.isActive === true;
      await ctx.tx(async (t) => {
        const cur = await t.query<{ start_date: string; end_date: string }>(
          'SELECT start_date::text AS start_date, end_date::text AS end_date FROM scheduling__academic_year WHERE id = $1 AND deleted_at IS NULL',
          [id],
        );
        if (!cur[0]) throw new Error('academic year not found');
        // Validate the effective date range after the patch.
        const startDate = p.startDate ?? cur[0].start_date;
        const endDate = p.endDate ?? cur[0].end_date;
        if (startDate >= endDate) throw new Error('startDate must be before endDate');

        if (activating) await t.query('UPDATE scheduling__academic_year SET is_active = false WHERE is_active = true AND id <> $1', [id]);
        const rows = await t.query<{ id: string }>(
          `UPDATE scheduling__academic_year
              SET name       = COALESCE($2, name),
                  start_date = COALESCE($3::date, start_date),
                  end_date   = COALESCE($4::date, end_date),
                  is_active  = COALESCE($5, is_active),
                  updated_at = now()
            WHERE id = $1
          RETURNING id`,
          [id, p.name ?? null, p.startDate ?? null, p.endDate ?? null, p.isActive ?? null],
        );
        if (!rows[0]) throw new Error('academic year not found');
        if (activating) t.emit('scheduling.academic-year.set-active', 1, { id });
      });
      ctx.logger.info('academic year updated', { id });
      return { year: toYear((await fetchYear(ctx, id))!) };
    });

    reg.onRequest('deleteYear', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        // Soft delete (the table has deleted_at); a hard DELETE would orphan
        // every row keyed on this academic_year_id across the other plugins.
        const rows = await t.query<{ id: string }>(
          'UPDATE scheduling__academic_year SET is_active = false, deleted_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id',
          [id],
        );
        if (!rows[0]) throw new Error('academic year not found');
        return rows[0].id;
      });
      ctx.logger.info('academic year deleted', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    // =====================================================================
    // Timetable slots (with class/teacher/room conflict prevention)
    // =====================================================================
    const DAYS = [...TIMETABLE_DAYS];

    reg.onRequest('createSlot', 1, async (payload, ctx) => {
      const parsed = CreateTimetableSlotSchema.safeParse(payload);
      if (!parsed.success) throw new Error('classId, dayOfWeek (0-6), startTime and endTime (start before end) are required');
      const s = parsed.data;
      const academicYearId = payload.academicYearId != null ? String(payload.academicYearId).trim() || null : await resolveActiveYearId(ctx);
      // A one-off slot derives its weekday from the date (dayOfWeek stays the
      // stored weekday so the grid and daily-planning keep working uniformly).
      const specificDate = s.specificDate ?? null;
      const dayOfWeek = specificDate != null ? weekdayForDate(specificDate) : s.dayOfWeek;
      const weekParity: WeekParity = s.weekParity ?? (specificDate != null ? weekParityForDate(specificDate) : 'all');
      // Referenced entities must exist: class over the bus, room in our own table,
      // course/teacher (when given explicitly) over the bus.
      const clsRes = await ctx.request('classes', 'getById', 1, { id: s.classId });
      if (!(clsRes.ok && (clsRes.payload as { class?: unknown }).class)) throw new Error('class not found');
      if (s.roomId && !(await ctx.db.query('SELECT 1 FROM scheduling__room WHERE id = $1 AND deleted_at IS NULL', [s.roomId])).length) {
        throw new Error('room not found');
      }
      if (s.courseId && !((await ctx.request('courses', 'getById', 1, { id: s.courseId })).ok)) throw new Error('course not found');
      if (s.teacherId && !((await ctx.request('teachers', 'getById', 1, { id: s.teacherId })).ok)) throw new Error('teacher not found');
      // Conflict check (bus calls happen here — BEFORE opening the tx).
      const conflicts = await findConflicts(ctx, {
        classId: s.classId,
        teacherId: s.teacherId,
        roomId: s.roomId,
        dayOfWeek,
        startTime: s.startTime,
        endTime: s.endTime,
        weekParity,
        specificDate: specificDate ?? undefined,
      });
      if (conflicts.length) throw new Error(`conflict: overlaps ${conflicts.length} existing slot(s) for the same class, teacher or room`);

      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO scheduling__timetable_slot
            (class_id, day_of_week, start_time, end_time, room_id, term, week_parity, academic_year_id, course_id, teacher_id, specific_date, schedule_type, valid_from, valid_to)
           VALUES ($1,$2,$3::time,$4::time,$5,$6,$7,$8,$9,$10,$11::date,$12,$13::date,$14::date) RETURNING id`,
          [
            s.classId,
            dayOfWeek,
            s.startTime,
            s.endTime,
            s.roomId ?? null,
            s.term ?? null,
            weekParity,
            academicYearId,
            s.courseId ?? null,
            s.teacherId ?? null,
            specificDate,
            s.scheduleType ?? 'regular',
            s.validFrom ?? null,
            s.validTo ?? null,
          ],
        );
        t.emit('scheduling.timetable-slot.created', 1, { id: rows[0].id, classId: s.classId });
        return rows[0].id;
      });
      ctx.logger.info('timetable slot created', { id });
      return { slot: (await resolveSlots(ctx, [(await fetchSlot(ctx, id))!]))[0] };
    });

    reg.onRequest('listSlots', 1, async (payload, ctx) => {
      const parsed = GetSlotsSchema.safeParse(payload ?? {});
      const f = parsed.success ? parsed.data : {};
      const where: string[] = [];
      const params: unknown[] = [];
      if (f.academicYearId) { params.push(f.academicYearId); where.push(`academic_year_id = $${params.length}`); }
      if (f.classId) { params.push(f.classId); where.push(`class_id = $${params.length}`); }
      if (f.teacherId) { params.push(f.teacherId); where.push(`teacher_id = $${params.length}`); }
      if (f.roomId) { params.push(f.roomId); where.push(`room_id = $${params.length}`); }
      if (f.courseId) { params.push(f.courseId); where.push(`course_id = $${params.length}`); }
      if (f.dayOfWeek !== undefined) { params.push(f.dayOfWeek); where.push(`day_of_week = $${params.length}`); }
      if (f.scheduleType) { params.push(f.scheduleType); where.push(`schedule_type = $${params.length}`); }
      if (f.term) { params.push(f.term); where.push(`term = $${params.length}`); }
      if (f.from) { params.push(f.from); where.push(`specific_date >= $${params.length}::date`); }
      if (f.to) { params.push(f.to); where.push(`specific_date <= $${params.length}::date`); }
      const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
      const rows = await ctx.db.query<SlotRow>(
        `SELECT ${SLOT_COLUMNS} FROM scheduling__timetable_slot ${whereSql} ORDER BY day_of_week ASC, start_time ASC, id ASC`,
        params,
      );
      return { slots: await resolveSlots(ctx, rows), days: DAYS };
    });

    reg.onRequest('getSlot', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchSlot(ctx, id);
      return { slot: row ? (await resolveSlots(ctx, [row]))[0] : null };
    });

    reg.onRequest('slotsByClass', 1, async (payload, ctx) => {
      const parsed = GetTimetableByClassSchema.safeParse(payload);
      if (!parsed.success) throw new Error('classId is required');
      const { classId, term } = parsed.data;
      const params: unknown[] = [classId];
      let extra = '';
      if (term) { params.push(term); extra = ` AND term = $${params.length}`; }
      const rows = await ctx.db.query<SlotRow>(
        `SELECT ${SLOT_COLUMNS} FROM scheduling__timetable_slot WHERE class_id = $1${extra} ORDER BY day_of_week ASC, start_time ASC`,
        params,
      );
      return { slots: await resolveSlots(ctx, rows), days: DAYS };
    });

    reg.onRequest('slotsByRoom', 1, async (payload, ctx) => {
      const parsed = GetTimetableByRoomSchema.safeParse(payload);
      if (!parsed.success) throw new Error('roomId is required');
      const { roomId, term } = parsed.data;
      const params: unknown[] = [roomId];
      let extra = '';
      if (term) { params.push(term); extra = ` AND term = $${params.length}`; }
      const rows = await ctx.db.query<SlotRow>(
        `SELECT ${SLOT_COLUMNS} FROM scheduling__timetable_slot WHERE room_id = $1${extra} ORDER BY day_of_week ASC, start_time ASC`,
        params,
      );
      return { slots: await resolveSlots(ctx, rows), days: DAYS };
    });

    // Teacher's timetable: slots whose assigned teacher matches (explicit
    // teacher_id on the slot OR via the classes the teacher teaches over the bus).
    reg.onRequest('slotsByTeacher', 1, async (payload, ctx) => {
      const parsed = GetTimetableByTeacherSchema.safeParse(payload);
      if (!parsed.success) throw new Error('teacherId is required');
      const { teacherId, term } = parsed.data;
      const listRes = await ctx.request('classes', 'list', 1, {});
      const classes = listRes.ok ? (listRes.payload as { classes?: Array<{ id: string; teacher_id: string }> }).classes ?? [] : [];
      const classIds = classes.filter((c) => String(c.teacher_id) === String(teacherId)).map((c) => String(c.id));
      const params: unknown[] = [teacherId];
      let extra = '';
      if (classIds.length) { params.push(classIds); extra = ` OR class_id = ANY($${params.length}::text[])`; }
      if (term) { params.push(term); extra += ` AND term = $${params.length}`; }
      const rows = await ctx.db.query<SlotRow>(
        `SELECT ${SLOT_COLUMNS} FROM scheduling__timetable_slot
          WHERE teacher_id = $1${extra}
          ORDER BY day_of_week ASC, start_time ASC`,
        params,
      );
      return { slots: await resolveSlots(ctx, rows), days: DAYS };
    });

    reg.onRequest('checkConflicts', 1, async (payload, ctx) => {
      const parsed = CheckConflictSchema.safeParse(payload);
      if (!parsed.success) throw new Error('dayOfWeek (0-6), startTime and endTime (start before end) are required');
      const c = parsed.data;
      const conflicts = await findConflicts(ctx, {
        classId: c.classId,
        teacherId: c.teacherId,
        roomId: c.roomId,
        dayOfWeek: c.dayOfWeek,
        startTime: c.startTime,
        endTime: c.endTime,
        weekParity: c.weekParity,
        specificDate: c.specificDate,
        excludeSlotId: c.excludeSlotId,
      });
      return { hasConflict: conflicts.length > 0, conflicts: await resolveSlots(ctx, conflicts) };
    });

    // Daily planning ("cahier de texte" day sheet): the slots that actually run
    // on one calendar DATE — day-of-week + ISO-week parity filtered — plus any
    // calendar events covering that date (a holiday empties the day).
    reg.onRequest('dailyPlanning', 1, async (payload, ctx) => {
      const parsed = DailyPlanningSchema.safeParse(payload);
      if (!parsed.success) throw new Error('date (YYYY-MM-DD) is required');
      const { date } = parsed.data;
      const d = new Date(`${date}T00:00:00Z`);
      if (Number.isNaN(d.getTime())) throw new Error('invalid date');
      const dayOfWeek = (d.getUTCDay() + 6) % 7; // Mon=0 … Sun=6, matching the timetable
      // ISO 8601 week number → parity ("semaine paire / impaire").
      const target = new Date(d);
      target.setUTCDate(target.getUTCDate() + 3 - ((target.getUTCDay() + 6) % 7));
      const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
      firstThursday.setUTCDate(firstThursday.getUTCDate() + 3 - ((firstThursday.getUTCDay() + 6) % 7));
      const isoWeek = 1 + Math.round((target.getTime() - firstThursday.getTime()) / (7 * 24 * 3600 * 1000));
      const weekParity: 'even' | 'odd' = isoWeek % 2 === 0 ? 'even' : 'odd';

      const events = await ctx.db.query<{ id: string; title: string; type: string }>(
        `SELECT id, title, type FROM scheduling__calendar_event WHERE date <= $1::date AND COALESCE(end_date, date) >= $1::date ORDER BY id`,
        [date],
      );
      const holiday = events.find((e) => e.type === 'holiday' || e.type === 'break') ?? null;

      const rows = holiday
        ? []
        : await ctx.db.query<SlotRow>(
            `SELECT ${SLOT_COLUMNS} FROM scheduling__timetable_slot
              WHERE day_of_week = $1 AND (week_parity = 'all' OR week_parity = $2)
              ORDER BY start_time ASC, id ASC`,
            [dayOfWeek, weekParity],
          );
      return {
        date,
        dayOfWeek,
        isoWeek,
        weekParity,
        holiday: holiday ? { id: holiday.id, title: holiday.title, type: holiday.type } : null,
        events,
        slots: await resolveSlots(ctx, rows),
      };
    });

    // Automatic timetable generation (Phase 9). Reads every class's assigned
    // course + teacher (Classes plugin) and each course's weekly hours, then
    // places the required number of 2h sessions on a Mon–Fri grid spread across
    // days, checking teacher AND room availability at every placement via the
    // same findConflicts used by the manual editor. TP courses get tp_lab rooms
    // first. Never force-overrides: an unresolvable class is skipped and
    // reported, the timetable is never double-booked.
    reg.onRequest('generateTimetable', 1, async (payload, ctx) => {
      const parsed = GenerateTimetableSchema.safeParse(payload);
      if (!parsed.success) throw new Error('generateTimetable: invalid options');
      const g = parsed.data;
      const startHour = g.startHour ?? 8;
      const endHour = g.endHour ?? 18;
      if (startHour >= endHour) throw new Error('startHour must be before endHour');
      const academicYearId = g.academicYearId ?? (await resolveActiveYearId(ctx));
      const term = g.term ?? null;
      const sessionMinutes = Math.min(Math.max(g.sessionMinutes ?? 120, 30), 240);
      const days = g.days ?? [0, 1, 2, 3, 4];
      if (!days.length) throw new Error('days must not be empty');
      const timeSlots = Math.max(1, Math.floor((endHour - startHour) / (sessionMinutes / 60)));

      const classesRes = await ctx.request('classes', 'list', 1, {});
      const allClasses = (classesRes.ok ? (classesRes.payload as { classes?: Array<Record<string, unknown>> }).classes : undefined) ?? [];
      const coursesRes = await ctx.request('courses', 'list', 1, {});
      const allCourses = (coursesRes.ok ? (coursesRes.payload as { courses?: Array<Record<string, unknown>> }).courses : undefined) ?? [];
      const courses = new Map<string, { type: string | null; hoursPerWeek: number }>();
      for (const c of allCourses) courses.set(String(c.id), { type: c.type ? String(c.type) : null, hoursPerWeek: Number(c.hours_per_week ?? 0) });

      let yearRange: { start: string; end: string } | null = null;
      if (academicYearId) {
        const yres = await ctx.request('scheduling', 'getYear', 1, { id: academicYearId });
        const year = yres.ok ? (yres.payload as { year?: { startDate?: string; endDate?: string } }).year : null;
        if (year?.startDate) yearRange = { start: String(year.startDate).slice(0, 10), end: String(year.endDate).slice(0, 10) };
      }
      const classInYear = (c: Record<string, unknown>): boolean => {
        if (!yearRange) return true;
        if (c.academic_year_id) return String(c.academic_year_id) === academicYearId;
        const cs = String(c.start_date ?? '').slice(0, 10);
        const ce = String(c.end_date ?? '').slice(0, 10);
        return !!(cs && ce && cs <= yearRange.end && ce >= yearRange.start);
      };

      const rooms = await ctx.db.query<RoomRow>(
        `SELECT ${ROOM_COLUMNS} FROM scheduling__room WHERE is_active = true AND deleted_at IS NULL ORDER BY COALESCE(type, 'salle'), code ASC`,
      );
      const roomOrder = (type: string | null): RoomRow[] => {
        const pref = ROOM_PREFERENCE[type ?? ''] ?? ROOM_PREFERENCE[''];
        return [...pref.map((t) => rooms.filter((r) => r.type === t)), rooms.filter((r) => !pref.includes(r.type ?? ''))].flat();
      };

      const created: string[] = [];
      let scheduledClasses = 0;
      const skipped: Array<{ classId: string; className: string | null; reason: string }> = [];
      const conflictIds = new Set<string>();
      const skippedClasses = new Set<string>();
      const fromMinutes = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

      const insertGenerated = async (classId: string, day: number, startTime: string, endTime: string, roomId: string | null, courseId: string | null, teacherId: string | null): Promise<SlotRow> => {
        const id = await ctx.tx(async (t) => {
          const rows = await t.query<{ id: string }>(
            `INSERT INTO scheduling__timetable_slot (class_id, day_of_week, start_time, end_time, room_id, term, week_parity, academic_year_id, course_id, teacher_id, schedule_type)
             VALUES ($1, $2, $3::time, $4::time, $5, $6, 'all', $7, $8, $9, 'regular')
             RETURNING id`,
            [classId, day, startTime, endTime, roomId, term, academicYearId, courseId, teacherId],
          );
          t.emit('scheduling.timetable-slot.created', 1, { id: rows[0].id, classId, generated: true });
          return rows[0].id;
        });
        created.push(id);
        const row = await fetchSlot(ctx, id);
        return row as SlotRow;
      };

      for (const c of allClasses) {
        const classId = String(c.id ?? '');
        if (!classId || !c.course_id || !c.teacher_id || !classInYear(c)) continue;
        const className = c.name ? String(c.name) : null;
        const course = courses.get(String(c.course_id));
        const weeklyHours = Math.max(Number(c.hours_per_week ?? 0), course?.hoursPerWeek ?? 0);
        if (!(weeklyHours > 0)) {
          if (!skippedClasses.has(classId)) skipped.push({ classId, className, reason: 'no weekly hours set' });
          skippedClasses.add(classId);
          continue;
        }
        const sessions = Math.min(Math.max(1, Math.round(weeklyHours / (sessionMinutes / 60))), 10);

        if (g.replaceExisting) {
          await ctx.db.query('DELETE FROM scheduling__timetable_slot WHERE class_id = $1', [classId]);
        } else {
          const existing = await ctx.db.query<{ id: string }>('SELECT id FROM scheduling__timetable_slot WHERE class_id = $1 LIMIT 1', [classId]);
          if (existing.length) {
            skipped.push({ classId, className, reason: 'already has slots (use replaceExisting to regenerate)' });
            skippedClasses.add(classId);
            continue;
          }
        }

        const startDayOffset = allClasses.indexOf(c) % days.length;
        let placed = 0;
        for (let n = 0; n < sessions && placed < sessions; n++) {
          let done = false;
          for (let step = 0; step < days.length * timeSlots && !done; step++) {
            const day = days[(startDayOffset + step) % days.length];
            const slotIdx = Math.floor(step / days.length) % timeSlots;
            const startMin = startHour * 60 + slotIdx * sessionMinutes;
            const endMin = startMin + sessionMinutes;
            if (endMin > endHour * 60) continue;
            const startTime = fromMinutes(startMin);
            const endTime = fromMinutes(endMin);
            const teacherClash = await findConflicts(ctx, {
              classId,
              teacherId: String(c.teacher_id),
              dayOfWeek: day,
              startTime,
              endTime,
              weekParity: 'all',
            });
            if (teacherClash.length) {
              for (const s of teacherClash) conflictIds.add(s.id);
              continue;
            }
            let roomId: string | null = null;
            if (g.assignRooms && rooms.length) {
              for (const r of roomOrder(course?.type ?? null)) {
                const roomClash = await findConflicts(ctx, { roomId: String(r.id), dayOfWeek: day, startTime, endTime, weekParity: 'all' });
                if (!roomClash.length) { roomId = String(r.id); break; }
              }
              if (!roomId) {
                skipped.push({ classId, className, reason: 'no free room for a session' });
                skippedClasses.add(classId);
                done = true;
                break;
              }
            }
            await insertGenerated(classId, day, startTime, endTime, roomId, String(c.course_id), String(c.teacher_id));
            placed++;
            done = true;
          }
          if (!done && !skippedClasses.has(classId)) {
            skipped.push({ classId, className, reason: 'no conflict-free time found' });
            skippedClasses.add(classId);
          }
        }
        if (placed > 0) scheduledClasses++;
      }

      return {
        created: created.length,
        classes: scheduledClasses,
        skipped,
        conflicts: await resolveSlots(ctx, (await ctx.db.query<SlotRow>(`SELECT ${SLOT_COLUMNS} FROM scheduling__timetable_slot`)).filter((r) => conflictIds.has(r.id))),
      };
    });

    // Room availability check used by the web Rooms page / timetable editor.
    reg.onRequest('getRoomAvailability', 1, async (payload, ctx) => {
      const roomId = String((payload as { roomId?: unknown }).roomId ?? '').trim();
      if (!roomId) throw new Error('roomId is required');
      const parsed = GetRoomAvailabilitySchema.safeParse(payload);
      if (!parsed.success) throw new Error('roomId, dayOfWeek (0-6), startTime and endTime (start before end) are required');
      const room = await ctx.db.query<{ id: string }>('SELECT id FROM scheduling__room WHERE id = $1 AND deleted_at IS NULL', [roomId]).then((r) => r[0] ?? null);
      if (!room) throw new Error('room not found');
      const a = parsed.data;
      const conflicts = await findConflicts(ctx, {
        roomId,
        dayOfWeek: a.dayOfWeek,
        startTime: a.startTime,
        endTime: a.endTime,
        weekParity: a.weekParity,
        specificDate: a.specificDate,
        excludeSlotId: a.excludeSlotId,
      });
      return { roomId, available: conflicts.length === 0, conflicts: await resolveSlots(ctx, conflicts) };
    });

    reg.onRequest('updateSlot', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateTimetableSlotSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required (startTime before endTime)');
      const p = parsed.data;
      const cur = await fetchSlot(ctx, id);
      if (!cur) throw new Error('slot not found');

      // Effective values after the patch (nullable fields may be cleared).
      const classId = p.classId ?? cur.class_id;
      const dayOfWeek = p.dayOfWeek ?? cur.day_of_week;
      const startTime = p.startTime ?? cur.start_time;
      const endTime = p.endTime ?? cur.end_time;
      const roomId = p.roomId !== undefined ? p.roomId : cur.room_id;
      const weekParity = p.weekParity ?? cur.week_parity;
      const specificDate = p.specificDate !== undefined ? (p.specificDate ?? null) : cur.specific_date;
      const teacherId = p.teacherId !== undefined ? p.teacherId : cur.teacher_id;
      if (startTime >= endTime) throw new Error('startTime must be before endTime');

      if (p.classId !== undefined) {
        const clsRes = await ctx.request('classes', 'getById', 1, { id: classId });
        if (!(clsRes.ok && (clsRes.payload as { class?: unknown }).class)) throw new Error('class not found');
      }
      if (p.roomId && !(await ctx.db.query('SELECT 1 FROM scheduling__room WHERE id = $1 AND deleted_at IS NULL', [p.roomId])).length) {
        throw new Error('room not found');
      }
      if (p.courseId && !((await ctx.request('courses', 'getById', 1, { id: p.courseId })).ok)) throw new Error('course not found');
      if (p.teacherId && !((await ctx.request('teachers', 'getById', 1, { id: p.teacherId })).ok)) throw new Error('teacher not found');
      const conflicts = await findConflicts(ctx, {
        classId,
        teacherId: teacherId ?? undefined,
        roomId: roomId ?? undefined,
        dayOfWeek,
        startTime,
        endTime,
        weekParity,
        specificDate: specificDate ?? undefined,
        excludeSlotId: id,
      });
      if (conflicts.length) throw new Error(`conflict: overlaps ${conflicts.length} existing slot(s) for the same class, teacher or room`);

      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE scheduling__timetable_slot
              SET class_id       = COALESCE($2, class_id),
                  day_of_week    = COALESCE($3, day_of_week),
                  start_time     = COALESCE($4::time, start_time),
                  end_time       = COALESCE($5::time, end_time),
                  room_id        = CASE WHEN $6::boolean THEN $7 ELSE room_id END,
                  term           = CASE WHEN $8::boolean THEN $9 ELSE term END,
                  week_parity    = COALESCE($10, week_parity),
                  course_id      = CASE WHEN $11::boolean THEN $12 ELSE course_id END,
                  teacher_id     = CASE WHEN $13::boolean THEN $14 ELSE teacher_id END,
                  specific_date  = CASE WHEN $15::boolean THEN $16::date ELSE specific_date END,
                  schedule_type  = CASE WHEN $17::boolean THEN $18 ELSE schedule_type END,
                  valid_from     = CASE WHEN $19::boolean THEN $20::date ELSE valid_from END,
                  valid_to       = CASE WHEN $21::boolean THEN $22::date ELSE valid_to END,
                  academic_year_id = COALESCE($23, academic_year_id),
                  updated_at     = now()
            WHERE id = $1
          RETURNING id`,
          [
            id,
            p.classId ?? null,
            p.dayOfWeek ?? null,
            p.startTime ?? null,
            p.endTime ?? null,
            p.roomId !== undefined,
            p.roomId ?? null,
            p.term !== undefined,
            p.term ?? null,
            p.weekParity ?? null,
            p.courseId !== undefined,
            p.courseId ?? null,
            p.teacherId !== undefined,
            p.teacherId ?? null,
            p.specificDate !== undefined,
            p.specificDate ?? null,
            p.scheduleType !== undefined,
            p.scheduleType ?? null,
            p.validFrom !== undefined,
            p.validFrom ?? null,
            p.validTo !== undefined,
            p.validTo ?? null,
            p.academicYearId ?? null,
          ],
        );
        if (!rows[0]) throw new Error('slot not found');
        t.emit('scheduling.timetable-slot.updated', 1, { id });
      });
      ctx.logger.info('timetable slot updated', { id });
      return { slot: (await resolveSlots(ctx, [(await fetchSlot(ctx, id))!]))[0] };
    });

    reg.onRequest('deleteSlot', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM scheduling__timetable_slot WHERE id = $1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('slot not found');
        t.emit('scheduling.timetable-slot.deleted', 1, { id: rows[0].id });
        return rows[0].id;
      });
      ctx.logger.info('timetable slot deleted', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    reg.onEvent('scheduling.room.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: room.created', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default scheduling;
