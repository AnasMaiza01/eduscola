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
  TIMETABLE_DAYS,
} from '@eduscola/contracts';

/**
 * Scheduling — foundational data for the timetable builder (Phase 8 Step 1).
 *
 * Owns THREE tables in each tenant schema, all self-contained (no cross-plugin
 * references yet — those arrive in Step 2):
 *  - scheduling__room           : physical rooms (code unique per tenant).
 *  - scheduling__calendar_event : holidays / exams / breaks / events.
 *  - scheduling__academic_year  : academic years, at most ONE active per tenant.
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
  created_at: string;
  updated_at: string;
}
const ROOM_COLUMNS = `id, name, code, capacity, equipment, description, created_at, updated_at`;
const toRoom = (r: RoomRow): RoomResponse => ({
  id: r.id,
  name: r.name,
  code: r.code,
  capacity: r.capacity,
  equipment: r.equipment ?? [],
  description: r.description,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

// -------------------------------------------------------- calendar events ----
interface EventRow {
  id: string;
  title: string;
  date: string;
  type: CalendarEventType;
  description: string | null;
  start_time: string | null;
  end_time: string | null;
  color: string | null;
  academic_year_id: string | null;
  created_at: string;
  updated_at: string;
}
const EVENT_COLUMNS = `id, title, date::text AS date, type, description,
  to_char(start_time, 'HH24:MI') AS start_time, to_char(end_time, 'HH24:MI') AS end_time,
  color, academic_year_id::text AS academic_year_id, created_at, updated_at`;
const toEvent = (r: EventRow): CalendarEventResponse => ({
  id: r.id,
  title: r.title,
  date: r.date,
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
  academic_year_id: string | null;
  created_at: string;
  updated_at: string;
}
const SLOT_COLUMNS = `id, class_id, day_of_week,
  to_char(start_time, 'HH24:MI') AS start_time, to_char(end_time, 'HH24:MI') AS end_time,
  room_id, term, week_parity, academic_year_id::text AS academic_year_id, created_at, updated_at`;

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

async function resolveSlots(ctx: PluginExecutionContext, rows: SlotRow[]): Promise<TimetableSlotResponse[]> {
  const classes = await classInfoMap(ctx, rows.map((r) => r.class_id));
  const rooms = await roomNameMap(ctx, rows.map((r) => r.room_id));
  return rows.map((r) => {
    const info = classes.get(r.class_id);
    return {
      id: r.id,
      classId: r.class_id,
      className: info?.className ?? null,
      courseName: info?.courseName ?? null,
      teacherName: info?.teacherName ?? null,
      dayOfWeek: r.day_of_week,
      startTime: r.start_time,
      endTime: r.end_time,
      roomId: r.room_id,
      roomName: r.room_id ? rooms.get(String(r.room_id)) ?? null : null,
      term: r.term,
      weekParity: r.week_parity,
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
 * derived from each slot's class over the bus (deduped). `excludeSlotId` omits a
 * slot (used when editing it).
 */
async function findConflicts(
  ctx: PluginExecutionContext,
  args: { classId?: string; teacherId?: string; roomId?: string; dayOfWeek: number; startTime: string; endTime: string; weekParity?: 'all' | 'even' | 'odd'; excludeSlotId?: string },
): Promise<SlotRow[]> {
  let candidates = await ctx.db.query<SlotRow>(
    `SELECT ${SLOT_COLUMNS} FROM scheduling__timetable_slot
      WHERE day_of_week = $1 AND start_time < $3::time AND end_time > $2::time
        ${args.excludeSlotId ? 'AND id <> $4' : ''}`,
    args.excludeSlotId ? [args.dayOfWeek, args.startTime, args.endTime, args.excludeSlotId] : [args.dayOfWeek, args.startTime, args.endTime],
  );
  // Week parity: an 'even' and an 'odd' slot never meet — only same-parity or
  // 'all' (every week) slots can actually clash.
  const parity = args.weekParity ?? 'all';
  if (parity !== 'all') candidates = candidates.filter((c) => c.week_parity === 'all' || c.week_parity === parity);
  if (!candidates.length) return [];
  // Resolve the teacher of the proposed class + every candidate class (deduped).
  const classIds = [...(args.classId ? [args.classId] : []), ...candidates.map((c) => c.class_id)];
  const classes = await classInfoMap(ctx, classIds);
  const proposedTeacher = args.teacherId ?? (args.classId ? classes.get(args.classId)?.teacherId ?? null : null);
  return candidates.filter((c) => {
    if (args.classId && c.class_id === args.classId) return true; // same class
    if (args.roomId && c.room_id && String(c.room_id) === String(args.roomId)) return true; // same room
    const ct = classes.get(c.class_id)?.teacherId ?? null;
    return !!(proposedTeacher && ct && String(ct) === String(proposedTeacher)); // same teacher
  });
}

/** The tenant's active academic year, best-effort (also lives in other plugins). */
async function resolveActiveYearId(ctx: PluginExecutionContext): Promise<string | null> {
  const res = await ctx.request('scheduling', 'getActiveYear', 1, {});
  const year = res.ok ? (res.payload as { year?: { id?: unknown } }).year : null;
  return year?.id != null ? String(year.id) : null;
}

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
    ],
    entitlement: 'scheduling',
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
      if (!parsed.success) throw new Error('name, code and a positive capacity are required');
      const r = parsed.data;
      const id = await ctx.tx(async (t) => {
        const dup = await t.query('SELECT 1 FROM scheduling__room WHERE code = $1', [r.code.trim()]);
        if (dup.length) throw new Error(`a room with code "${r.code}" already exists`);
        const rows = await t.query<{ id: string }>(
          `INSERT INTO scheduling__room (name, code, capacity, equipment, description)
           VALUES ($1,$2,$3,$4::jsonb,$5) RETURNING id`,
          [r.name.trim(), r.code.trim(), r.capacity, JSON.stringify(r.equipment ?? []), r.description?.trim() ?? null],
        );
        t.emit('scheduling.room.created', 1, { id: rows[0].id, code: r.code });
        return rows[0].id;
      });
      ctx.logger.info('room created', { id });
      return { room: toRoom((await fetchRoom(ctx, id))!) };
    });

    reg.onRequest('listRooms', 1, async (payload, ctx) => {
      const p = (payload ?? {}) as { search?: unknown; minCapacity?: unknown; limit?: unknown; offset?: unknown };
      const where: string[] = [];
      const params: unknown[] = [];
      if (typeof p.search === 'string' && p.search.trim()) {
        params.push(`%${p.search.trim()}%`);
        const i = params.length;
        where.push(`(name ILIKE $${i} OR code ILIKE $${i})`);
      }
      if (typeof p.minCapacity === 'number' && p.minCapacity > 0) { params.push(p.minCapacity); where.push(`capacity >= $${params.length}`); }
      const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
      let tail = ' ORDER BY code ASC, id DESC';
      if (typeof p.limit === 'number' && p.limit > 0) { params.push(p.limit); tail += ` LIMIT $${params.length}`; }
      if (typeof p.offset === 'number' && p.offset > 0) { params.push(p.offset); tail += ` OFFSET $${params.length}`; }
      const rows = await ctx.db.query<RoomRow>(`SELECT ${ROOM_COLUMNS} FROM scheduling__room ${whereSql}${tail}`, params);
      return { rooms: rows.map(toRoom) };
    });

    reg.onRequest('getRoom', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchRoom(ctx, id);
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
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM scheduling__room WHERE id = $1 RETURNING id', [id]);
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
      const academicYearId = payload.academicYearId != null ? String(payload.academicYearId).trim() || null : await resolveActiveYearId(ctx);
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO scheduling__calendar_event (title, date, type, description, start_time, end_time, color, academic_year_id)
           VALUES ($1,$2::date,$3,$4,$5::time,$6::time,$7,$8) RETURNING id`,
          [e.title.trim(), e.date, e.type, e.description?.trim() ?? null, e.startTime ?? null, e.endTime ?? null, e.color?.trim() ?? null, academicYearId],
        );
        t.emit('scheduling.calendar-event.created', 1, { id: rows[0].id, type: e.type, date: e.date });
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
      if (f.from) { params.push(f.from); where.push(`date >= $${params.length}::date`); }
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
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE scheduling__calendar_event
              SET title       = COALESCE($2, title),
                  date        = COALESCE($3::date, date),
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
          ],
        );
        if (!rows[0]) throw new Error('event not found');
        t.emit('scheduling.calendar-event.updated', 1, { id });
      });
      ctx.logger.info('calendar event updated', { id });
      return { event: toEvent((await fetchEvent(ctx, id))!) };
    });

    reg.onRequest('deleteEvent', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM scheduling__calendar_event WHERE id = $1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('event not found');
        t.emit('scheduling.calendar-event.deleted', 1, { id: rows[0].id });
        return rows[0].id;
      });
      ctx.logger.info('calendar event deleted', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    // =====================================================================
    // Academic year (at most one active per tenant)
    // =====================================================================
    const fetchYear = (ctx: PluginExecutionContext, id: string) =>
      ctx.db.query<YearRow>(`SELECT ${YEAR_COLUMNS} FROM scheduling__academic_year WHERE id = $1`, [id]).then((r) => r[0] ?? null);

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
      const rows = await ctx.db.query<YearRow>(`SELECT ${YEAR_COLUMNS} FROM scheduling__academic_year ORDER BY start_date DESC, id DESC`);
      return { years: rows.map(toYear) };
    });

    reg.onRequest('getYear', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchYear(ctx, id);
      return { year: row ? toYear(row) : null };
    });

    reg.onRequest('getActiveYear', 1, async (_payload, ctx) => {
      const rows = await ctx.db.query<YearRow>(`SELECT ${YEAR_COLUMNS} FROM scheduling__academic_year WHERE is_active = true ORDER BY id DESC LIMIT 1`);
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
          'SELECT start_date::text AS start_date, end_date::text AS end_date FROM scheduling__academic_year WHERE id = $1',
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
        const rows = await t.query<{ id: string }>('DELETE FROM scheduling__academic_year WHERE id = $1 RETURNING id', [id]);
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
      // Referenced entities must exist: class over the bus, room in our own table.
      const clsRes = await ctx.request('classes', 'getById', 1, { id: s.classId });
      if (!(clsRes.ok && (clsRes.payload as { class?: unknown }).class)) throw new Error('class not found');
      if (s.roomId && !(await ctx.db.query('SELECT 1 FROM scheduling__room WHERE id = $1', [s.roomId])).length) {
        throw new Error('room not found');
      }
      // Conflict check (bus calls happen here — BEFORE opening the tx).
      const conflicts = await findConflicts(ctx, { classId: s.classId, roomId: s.roomId, dayOfWeek: s.dayOfWeek, startTime: s.startTime, endTime: s.endTime, weekParity: s.weekParity });
      if (conflicts.length) throw new Error(`conflict: overlaps ${conflicts.length} existing slot(s) for the same class, teacher or room`);

      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO scheduling__timetable_slot (class_id, day_of_week, start_time, end_time, room_id, term, week_parity, academic_year_id)
           VALUES ($1,$2,$3::time,$4::time,$5,$6,$7,$8) RETURNING id`,
          [s.classId, s.dayOfWeek, s.startTime, s.endTime, s.roomId ?? null, s.term ?? null, s.weekParity, academicYearId],
        );
        t.emit('scheduling.timetable-slot.created', 1, { id: rows[0].id, classId: s.classId });
        return rows[0].id;
      });
      ctx.logger.info('timetable slot created', { id });
      return { slot: (await resolveSlots(ctx, [(await fetchSlot(ctx, id))!]))[0] };
    });

    reg.onRequest('listSlots', 1, async (payload, ctx) => {
      const academicYearId = (payload as { academicYearId?: unknown }).academicYearId;
      const yearId = academicYearId != null ? String(academicYearId).trim() : '';
      const where = yearId ? 'WHERE academic_year_id = $1' : '';
      const rows = await ctx.db.query<SlotRow>(
        `SELECT ${SLOT_COLUMNS} FROM scheduling__timetable_slot ${where} ORDER BY day_of_week ASC, start_time ASC, id ASC`,
        yearId ? [yearId] : [],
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

    // Teacher's timetable: resolve which classes the teacher teaches (over the bus),
    // then return the slots for those classes.
    reg.onRequest('slotsByTeacher', 1, async (payload, ctx) => {
      const parsed = GetTimetableByTeacherSchema.safeParse(payload);
      if (!parsed.success) throw new Error('teacherId is required');
      const { teacherId, term } = parsed.data;
      const listRes = await ctx.request('classes', 'list', 1, {});
      const classes = listRes.ok ? (listRes.payload as { classes?: Array<{ id: string; teacher_id: string }> }).classes ?? [] : [];
      const classIds = classes.filter((c) => String(c.teacher_id) === String(teacherId)).map((c) => String(c.id));
      if (!classIds.length) return { slots: [], days: DAYS };
      const params: unknown[] = [classIds];
      let extra = '';
      if (term) { params.push(term); extra = ` AND term = $${params.length}`; }
      const rows = await ctx.db.query<SlotRow>(
        `SELECT ${SLOT_COLUMNS} FROM scheduling__timetable_slot WHERE class_id = ANY($1::text[])${extra} ORDER BY day_of_week ASC, start_time ASC`,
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
        `SELECT id, title, type FROM scheduling__calendar_event WHERE date = $1::date ORDER BY id`,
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

    reg.onRequest('updateSlot', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateTimetableSlotSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required (startTime before endTime)');
      const p = parsed.data;
      const cur = await fetchSlot(ctx, id);
      if (!cur) throw new Error('slot not found');

      // Effective values after the patch (roomId may be explicitly set to null to clear).
      const classId = p.classId ?? cur.class_id;
      const dayOfWeek = p.dayOfWeek ?? cur.day_of_week;
      const startTime = p.startTime ?? cur.start_time;
      const endTime = p.endTime ?? cur.end_time;
      const roomId = p.roomId !== undefined ? p.roomId : cur.room_id;
      const weekParity = p.weekParity ?? cur.week_parity;
      if (startTime >= endTime) throw new Error('startTime must be before endTime');

      if (p.classId !== undefined) {
        const clsRes = await ctx.request('classes', 'getById', 1, { id: classId });
        if (!(clsRes.ok && (clsRes.payload as { class?: unknown }).class)) throw new Error('class not found');
      }
      if (p.roomId && !(await ctx.db.query('SELECT 1 FROM scheduling__room WHERE id = $1', [p.roomId])).length) {
        throw new Error('room not found');
      }
      const conflicts = await findConflicts(ctx, { classId, roomId: roomId ?? undefined, dayOfWeek, startTime, endTime, weekParity, excludeSlotId: id });
      if (conflicts.length) throw new Error(`conflict: overlaps ${conflicts.length} existing slot(s) for the same class, teacher or room`);

      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE scheduling__timetable_slot
              SET class_id    = COALESCE($2, class_id),
                  day_of_week = COALESCE($3, day_of_week),
                  start_time  = COALESCE($4::time, start_time),
                  end_time    = COALESCE($5::time, end_time),
                  room_id     = CASE WHEN $6::boolean THEN $7 ELSE room_id END,
                  term        = CASE WHEN $8::boolean THEN $9 ELSE term END,
                  week_parity = COALESCE($10, week_parity),
                  updated_at  = now()
            WHERE id = $1
          RETURNING id`,
          [id, p.classId ?? null, p.dayOfWeek ?? null, p.startTime ?? null, p.endTime ?? null, p.roomId !== undefined, p.roomId ?? null, p.term !== undefined, p.term ?? null, p.weekParity ?? null],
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
