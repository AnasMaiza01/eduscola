import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  RoomResponse,
  CalendarEventResponse,
  CalendarEventType,
  AcademicYearResponse,
  CreateRoomSchema,
  UpdateRoomSchema,
  CreateCalendarEventSchema,
  UpdateCalendarEventSchema,
  GetCalendarEventsSchema,
  AcademicYearSchema,
  UpdateAcademicYearSchema,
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
  created_at: string;
  updated_at: string;
}
const EVENT_COLUMNS = `id, title, date::text AS date, type, description,
  to_char(start_time, 'HH24:MI') AS start_time, to_char(end_time, 'HH24:MI') AS end_time,
  color, created_at, updated_at`;
const toEvent = (r: EventRow): CalendarEventResponse => ({
  id: r.id,
  title: r.title,
  date: r.date,
  type: r.type,
  description: r.description,
  startTime: r.start_time,
  endTime: r.end_time,
  color: r.color,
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
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO scheduling__calendar_event (title, date, type, description, start_time, end_time, color)
           VALUES ($1,$2::date,$3,$4,$5::time,$6::time,$7) RETURNING id`,
          [e.title.trim(), e.date, e.type, e.description?.trim() ?? null, e.startTime ?? null, e.endTime ?? null, e.color?.trim() ?? null],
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

    reg.onEvent('scheduling.room.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: room.created', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default scheduling;
