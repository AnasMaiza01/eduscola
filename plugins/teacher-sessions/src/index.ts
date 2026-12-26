import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  TeacherSessionResponse,
  TeacherSessionType,
  TeacherSessionStatus,
  TeacherAttendanceResponse,
  TeacherAttendanceStatus,
  CreateTeacherSessionSchema,
  SessionClockSchema,
  MarkTeacherAttendanceSchema,
} from '@eduscola/contracts';

/**
 * Teacher sessions — live teaching-session tracking + teacher attendance
 * (iteam/Audexy parity).
 *
 * Two OWN tables. A session is planned, then STARTED (actual_start stamp) and
 * ENDED (actual_end stamp) — actual_hours = the clocked span, the basis for
 * hourly teacher pay (teacher-payments calls getHoursSummary over the bus).
 * start/end accept an optional explicit timestamp for manual correction.
 * A session with planned times runs by itself: see `runDueSessions`.
 * Teacher attendance is one row per (teacher, day), upserted, with
 * present/absent/late/justified + justification. teacherId is validated over
 * the bus BEFORE any tx. Isolation is by SCHEMA: t_<tenant>.teacher_sessions__*.
 */

interface SessionRow {
  id: string;
  teacher_id: string;
  class_id: string | null;
  course_id: string | null;
  date: string;
  planned_start: string | null;
  planned_end: string | null;
  actual_start: string | null;
  actual_end: string | null;
  session_type: TeacherSessionType;
  status: TeacherSessionStatus;
  actual_hours: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}
interface AttendanceRow {
  id: string;
  teacher_id: string;
  date: string;
  status: TeacherAttendanceStatus;
  justification: string | null;
  class_id: string | null;
  replacement_teacher_id: string | null;
  created_at: string;
  updated_at: string;
}

const ATTENDANCE_COLUMNS = `id, teacher_id, date::text AS date, status, justification, class_id, replacement_teacher_id, created_at, updated_at`;

const SESSION_COLUMNS = `id, teacher_id, class_id, course_id, date::text AS date,
  to_char(planned_start,'HH24:MI') AS planned_start, to_char(planned_end,'HH24:MI') AS planned_end,
  actual_start::text AS actual_start, actual_end::text AS actual_end,
  session_type, status, actual_hours::float8 AS actual_hours, notes, created_at, updated_at`;

const teacherSessions: PluginModule = {
  manifest: {
    id: 'teacher-sessions',
    name: 'Teacher Sessions',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'teacher_sessions' },
    publishes: [
      { type: 'teacher-sessions.session.created', version: 1 },
      { type: 'teacher-sessions.session.started', version: 1 },
      { type: 'teacher-sessions.session.ended', version: 1 },
      { type: 'teacher-sessions.session.cancelled', version: 1 },
      { type: 'teacher-sessions.attendance.marked', version: 1 },
    ],
    subscribes: [],
    rpc: [
      { operation: 'createSession', version: 1 },
      { operation: 'listSessions', version: 1 },
      { operation: 'getSessionById', version: 1 },
      { operation: 'startSession', version: 1 },
      { operation: 'endSession', version: 1 },
      { operation: 'cancelSession', version: 1 },
      { operation: 'deleteSession', version: 1 },
      { operation: 'getToday', version: 1 },
      { operation: 'getHoursSummary', version: 1 },
      { operation: 'markAttendance', version: 1 },
      { operation: 'listAttendance', version: 1 },
      { operation: 'attendanceStats', version: 1 },
    ],
    entitlement: 'teacher-sessions',
    marketplace: {
      displayName: 'Teacher Sessions',
      description: 'Track teacher sessions and attendance.',
      category: 'academic',
      subscriptionFeature: 'teacher-portal',
    },
    migrations: [
      {
        id: '0001_teacher_sessions',
        up: `
          CREATE TABLE IF NOT EXISTS teacher_sessions__session (
            id            BIGSERIAL PRIMARY KEY,
            teacher_id    TEXT NOT NULL,
            class_id      TEXT,
            date          DATE NOT NULL,
            planned_start TIME,
            planned_end   TIME,
            actual_start  TIMESTAMPTZ,
            actual_end    TIMESTAMPTZ,
            session_type  TEXT NOT NULL DEFAULT 'course',
            status        TEXT NOT NULL DEFAULT 'planned',
            actual_hours  NUMERIC,
            notes         TEXT,
            created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE TABLE IF NOT EXISTS teacher_sessions__attendance (
            id            BIGSERIAL PRIMARY KEY,
            teacher_id    TEXT NOT NULL,
            date          DATE NOT NULL,
            status        TEXT NOT NULL DEFAULT 'present',
            justification TEXT,
            created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (teacher_id, date)
          );`,
        down: 'DROP TABLE IF EXISTS teacher_sessions__attendance; DROP TABLE IF EXISTS teacher_sessions__session;',
      },
      {
        /**
         * Pédagogiques (Phase 30) — "affected class" and an optional replacement
         * teacher on a teacher absence record, so covering a class is recorded
         * alongside the absence itself instead of only in free-text notes.
         */
        id: '0002_teacher_attendance_coverage',
        up: `
          ALTER TABLE teacher_sessions__attendance
            ADD COLUMN IF NOT EXISTS class_id TEXT,
            ADD COLUMN IF NOT EXISTS replacement_teacher_id TEXT;`,
        down: `
          ALTER TABLE teacher_sessions__attendance
            DROP COLUMN IF EXISTS replacement_teacher_id,
            DROP COLUMN IF EXISTS class_id;`,
      },
      {
        // iteam parity (database-parity-report.md §D). `justified` is a plain
        // pass/fail flag, distinct from the existing free-text `justification`.
        id: '0003_attendance_extras',
        up: `
          ALTER TABLE teacher_sessions__attendance
            ADD COLUMN IF NOT EXISTS course_id TEXT,
            ADD COLUMN IF NOT EXISTS academic_year_id TEXT,
            ADD COLUMN IF NOT EXISTS duration TEXT,
            ADD COLUMN IF NOT EXISTS justified BOOLEAN NOT NULL DEFAULT false,
            ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;`,
        down: `
          ALTER TABLE teacher_sessions__attendance
            DROP COLUMN IF EXISTS deleted_at,
            DROP COLUMN IF EXISTS justified,
            DROP COLUMN IF EXISTS duration,
            DROP COLUMN IF EXISTS academic_year_id,
            DROP COLUMN IF EXISTS course_id;`,
      },
      {
        // iteam parity (database-parity-report.md §D): link back to the
        // specific timetable slot / course this session instantiates.
        id: '0004_session_links',
        up: `
          ALTER TABLE teacher_sessions__session
            ADD COLUMN IF NOT EXISTS schedule_id TEXT,
            ADD COLUMN IF NOT EXISTS course_id TEXT;`,
        down: `
          ALTER TABLE teacher_sessions__session
            DROP COLUMN IF EXISTS schedule_id,
            DROP COLUMN IF EXISTS course_id;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    const fetchSession = async (ctx: PluginExecutionContext, id: string): Promise<SessionRow | null> =>
      (await ctx.db.query<SessionRow>(`SELECT ${SESSION_COLUMNS} FROM teacher_sessions__session WHERE id = $1`, [id]))[0] ?? null;

    /** Resolve teacher + class names, deduped per unique id, over the bus. */
    const resolveSessions = async (ctx: PluginExecutionContext, rows: SessionRow[]): Promise<TeacherSessionResponse[]> => {
      const teacherIds = [...new Set(rows.map((r) => r.teacher_id))];
      const classIds = [...new Set(rows.map((r) => r.class_id).filter(Boolean))] as string[];
      const teachers = new Map<string, string>();
      for (const id of teacherIds) {
        const res = await ctx.request('teachers', 'getById', 1, { id });
        const t = res.ok ? (res.payload as { teacher?: { name?: string } }).teacher : null;
        if (t?.name) teachers.set(id, t.name);
      }
      const classes = new Map<string, string>();
      for (const id of classIds) {
        const res = await ctx.request('classes', 'getById', 1, { id });
        const c = res.ok ? (res.payload as { class?: { name?: string } }).class : null;
        if (c?.name) classes.set(id, c.name);
      }
      const courses = new Map<string, string>();
      for (const id of new Set(rows.map((r) => r.course_id).filter((x): x is string => !!x))) {
        const res = await ctx.request('courses', 'getById', 1, { id });
        const c = res.ok ? (res.payload as { course?: { name?: string } }).course : null;
        if (c?.name) courses.set(id, c.name);
      }
      return rows.map((r) => ({
        id: r.id,
        teacherId: r.teacher_id,
        teacherName: teachers.get(r.teacher_id) ?? null,
        classId: r.class_id,
        className: r.class_id ? (classes.get(r.class_id) ?? null) : null,
        courseId: r.course_id,
        courseName: r.course_id ? (courses.get(r.course_id) ?? null) : null,
        date: r.date,
        plannedStart: r.planned_start,
        plannedEnd: r.planned_end,
        actualStart: r.actual_start,
        actualEnd: r.actual_end,
        sessionType: r.session_type,
        status: r.status,
        actualHours: r.actual_hours,
        notes: r.notes,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
    };
    const resolveOne = async (ctx: PluginExecutionContext, row: SessionRow) => (await resolveSessions(ctx, [row]))[0];

    const resolveAttendance = async (ctx: PluginExecutionContext, rows: AttendanceRow[]): Promise<TeacherAttendanceResponse[]> => {
      const teacherIds = [...new Set([...rows.map((r) => r.teacher_id), ...rows.map((r) => r.replacement_teacher_id).filter((x): x is string => x != null)])];
      const teachers = new Map<string, string>();
      for (const id of teacherIds) {
        const res = await ctx.request('teachers', 'getById', 1, { id });
        const t = res.ok ? (res.payload as { teacher?: { name?: string } }).teacher : null;
        if (t?.name) teachers.set(id, t.name);
      }
      const classIds = [...new Set(rows.map((r) => r.class_id).filter((x): x is string => x != null))];
      const classes = new Map<string, string>();
      for (const id of classIds) {
        const res = await ctx.request('classes', 'getById', 1, { id });
        const c = res.ok ? (res.payload as { class?: { name?: string } }).class : null;
        if (c?.name) classes.set(id, c.name);
      }
      return rows.map((r) => ({
        id: r.id,
        teacherId: r.teacher_id,
        teacherName: teachers.get(r.teacher_id) ?? null,
        date: r.date,
        status: r.status,
        justification: r.justification,
        classId: r.class_id,
        className: r.class_id ? classes.get(r.class_id) ?? null : null,
        replacementTeacherId: r.replacement_teacher_id,
        replacementTeacherName: r.replacement_teacher_id ? teachers.get(r.replacement_teacher_id) ?? null : null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
    };

    const assertTeacher = async (ctx: PluginExecutionContext, teacherId: string): Promise<void> => {
      const res = await ctx.request('teachers', 'getById', 1, { id: teacherId });
      if (!res.ok || !(res.payload as { teacher?: unknown }).teacher) throw new Error('teacher not found');
    };

    /**
     * Sessions run by themselves (feedback #764): a session with planned times is in progress from
     * its planned start and completed at its planned end, in the school's timezone. Applied when
     * sessions or hours are read, so every reader (pay included) sees the same state and nothing has
     * to be scheduled. A start clocked by hand is kept and still ends at the planned end, unless it
     * was clocked after that end. A teacher marked absent or justified that day is left alone:
     * completing the session would pay hours that were not taught.
     */
    const runDueSessions = async (ctx: PluginExecutionContext): Promise<void> => {
      try {
        const res = await ctx.request('core', 'getTenantById', 1, { id: ctx.tenantId });
        const timezone = res.ok ? (res.payload as { tenant?: { timezone?: string } | null }).tenant?.timezone : null;
        if (!timezone) return;
        const present = `NOT EXISTS (
              SELECT 1 FROM teacher_sessions__attendance a
               WHERE a.teacher_id = s.teacher_id AND a.date = s.date AND a.status IN ('absent', 'justified'))`;
        await ctx.tx(async (t) => {
          const ended = await t.query<{ id: string; actual_hours: number }>(
            `UPDATE teacher_sessions__session s
                SET status = 'completed',
                    actual_start = COALESCE(s.actual_start, (s.date + s.planned_start) AT TIME ZONE $1),
                    actual_end = (s.date + s.planned_end) AT TIME ZONE $1,
                    actual_hours = round(EXTRACT(EPOCH FROM ((s.date + s.planned_end) AT TIME ZONE $1
                      - COALESCE(s.actual_start, (s.date + s.planned_start) AT TIME ZONE $1)))::numeric / 3600, 2),
                    updated_at = now()
              WHERE s.status IN ('planned', 'in-progress')
                AND s.planned_end > s.planned_start
                AND (s.date + s.planned_end) AT TIME ZONE $1 <= now()
                AND (s.actual_start IS NULL OR s.actual_start < (s.date + s.planned_end) AT TIME ZONE $1)
                AND ${present}
            RETURNING s.id, s.actual_hours::float8 AS actual_hours`,
            [timezone],
          );
          const started = await t.query<{ id: string }>(
            `UPDATE teacher_sessions__session s
                SET status = 'in-progress', actual_start = (s.date + s.planned_start) AT TIME ZONE $1, updated_at = now()
              WHERE s.status = 'planned'
                AND s.planned_end > s.planned_start
                AND (s.date + s.planned_start) AT TIME ZONE $1 <= now()
                AND (s.date + s.planned_end) AT TIME ZONE $1 > now()
                AND ${present}
            RETURNING s.id`,
            [timezone],
          );
          for (const r of started) t.emit('teacher-sessions.session.started', 1, { id: r.id });
          for (const r of ended) t.emit('teacher-sessions.session.ended', 1, { id: r.id, actualHours: r.actual_hours });
        });
      } catch (e) {
        // The list must still open; the next read tries again.
        ctx.logger.warn('due teacher sessions not run', { message: (e as Error).message });
      }
    };

    // --------------------------------------------------------- sessions ----
    reg.onRequest('createSession', 1, async (payload, ctx) => {
      const parsed = CreateTeacherSessionSchema.safeParse(payload);
      if (!parsed.success) throw new Error('teacherId and date are required');
      const p = parsed.data;
      if (p.plannedStart && p.plannedEnd && p.plannedEnd <= p.plannedStart) throw new Error('plannedEnd must be after plannedStart');
      await assertTeacher(ctx, p.teacherId);
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO teacher_sessions__session (teacher_id, class_id, date, planned_start, planned_end, session_type, notes, course_id)
           VALUES ($1,$2,$3::date,$4::time,$5::time,$6,$7,$8) RETURNING id`,
          [p.teacherId, p.classId ?? null, p.date, p.plannedStart ?? null, p.plannedEnd ?? null, p.sessionType, p.notes?.trim() ?? null, p.courseId ?? null],
        );
        t.emit('teacher-sessions.session.created', 1, { id: rows[0].id, teacherId: p.teacherId });
        return rows[0].id;
      });
      ctx.logger.info('teacher session created', { id });
      return { session: await resolveOne(ctx, (await fetchSession(ctx, id))!) };
    });

    reg.onRequest('listSessions', 1, async (payload, ctx) => {
      const { teacherId, from, to, status } = payload as { teacherId?: string; from?: string; to?: string; status?: string };
      await runDueSessions(ctx);
      const params: unknown[] = [];
      const conds: string[] = [];
      if (teacherId) { params.push(teacherId); conds.push(`teacher_id = $${params.length}`); }
      if (from) { params.push(from); conds.push(`date >= $${params.length}::date`); }
      if (to) { params.push(to); conds.push(`date <= $${params.length}::date`); }
      if (status) { params.push(status); conds.push(`status = $${params.length}`); }
      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const rows = await ctx.db.query<SessionRow>(
        `SELECT ${SESSION_COLUMNS} FROM teacher_sessions__session ${where} ORDER BY date DESC, id DESC`,
        params,
      );
      return { sessions: await resolveSessions(ctx, rows) };
    });

    reg.onRequest('getSessionById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchSession(ctx, id);
      if (!row) throw new Error('session not found');
      return { session: await resolveOne(ctx, row) };
    });

    reg.onRequest('startSession', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const clock = SessionClockSchema.safeParse(payload);
      const at = clock.success && clock.data.at ? clock.data.at : null;
      await ctx.tx(async (t) => {
        const cur = await t.query<{ status: string }>('SELECT status FROM teacher_sessions__session WHERE id = $1', [id]);
        if (!cur[0]) throw new Error('session not found');
        if (cur[0].status !== 'planned') throw new Error(`cannot start a ${cur[0].status} session`);
        await t.query(
          `UPDATE teacher_sessions__session
              SET status = 'in-progress', actual_start = COALESCE($2::timestamptz, now()), updated_at = now()
            WHERE id = $1`,
          [id, at],
        );
        t.emit('teacher-sessions.session.started', 1, { id });
      });
      ctx.logger.info('teacher session started', { id });
      return { session: await resolveOne(ctx, (await fetchSession(ctx, id))!) };
    });

    reg.onRequest('endSession', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const clock = SessionClockSchema.safeParse(payload);
      const at = clock.success && clock.data.at ? clock.data.at : null;
      await ctx.tx(async (t) => {
        const cur = await t.query<{ status: string; actual_start: string | null }>(
          'SELECT status, actual_start::text AS actual_start FROM teacher_sessions__session WHERE id = $1',
          [id],
        );
        if (!cur[0]) throw new Error('session not found');
        if (cur[0].status !== 'in-progress') throw new Error(`cannot end a ${cur[0].status} session`);
        const order = await t.query<{ ok: boolean }>(
          `SELECT COALESCE($2::timestamptz, now()) >= actual_start AS ok FROM teacher_sessions__session WHERE id = $1`,
          [id, at],
        );
        if (!order[0]?.ok) throw new Error('end time must be after the session start');
        // actual_hours = clocked span in hours, rounded to 2 decimals (a quick
        // start/stop can legitimately round to 0.00).
        const updated = await t.query<{ actual_hours: number }>(
          `UPDATE teacher_sessions__session
              SET status = 'completed',
                  actual_end = COALESCE($2::timestamptz, now()),
                  actual_hours = round(EXTRACT(EPOCH FROM (COALESCE($2::timestamptz, now()) - actual_start))::numeric / 3600, 2),
                  updated_at = now()
            WHERE id = $1
          RETURNING actual_hours::float8 AS actual_hours`,
          [id, at],
        );
        t.emit('teacher-sessions.session.ended', 1, { id, actualHours: updated[0].actual_hours });
      });
      ctx.logger.info('teacher session ended', { id });
      return { session: await resolveOne(ctx, (await fetchSession(ctx, id))!) };
    });

    reg.onRequest('cancelSession', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      await ctx.tx(async (t) => {
        const cur = await t.query<{ status: string }>('SELECT status FROM teacher_sessions__session WHERE id = $1', [id]);
        if (!cur[0]) throw new Error('session not found');
        if (cur[0].status === 'completed') throw new Error('cannot cancel a completed session');
        await t.query(`UPDATE teacher_sessions__session SET status = 'cancelled', updated_at = now() WHERE id = $1`, [id]);
        t.emit('teacher-sessions.session.cancelled', 1, { id });
      });
      return { session: await resolveOne(ctx, (await fetchSession(ctx, id))!) };
    });

    reg.onRequest('deleteSession', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<{ id: string }>('DELETE FROM teacher_sessions__session WHERE id = $1 RETURNING id', [id]);
      if (!rows[0]) throw new Error('session not found');
      return { id, deleted: true };
    });

    reg.onRequest('getToday', 1, async (payload, ctx) => {
      const teacherId = String((payload as { teacherId?: unknown }).teacherId ?? '').trim();
      await runDueSessions(ctx);
      const params: unknown[] = [];
      let cond = 'date = CURRENT_DATE';
      if (teacherId) { params.push(teacherId); cond += ` AND teacher_id = $1`; }
      const rows = await ctx.db.query<SessionRow>(
        `SELECT ${SESSION_COLUMNS} FROM teacher_sessions__session WHERE ${cond} ORDER BY planned_start NULLS LAST, id`,
        params,
      );
      return { sessions: await resolveSessions(ctx, rows) };
    });

    // Basis for hourly pay: total clocked hours per teacher over a period.
    reg.onRequest('getHoursSummary', 1, async (payload, ctx) => {
      const { teacherId, from, to } = payload as { teacherId?: string; from?: string; to?: string };
      if (!teacherId) throw new Error('teacherId is required');
      await runDueSessions(ctx);
      const params: unknown[] = [teacherId];
      const conds = [`teacher_id = $1`, `status = 'completed'`];
      if (from) { params.push(from); conds.push(`date >= $${params.length}::date`); }
      if (to) { params.push(to); conds.push(`date <= $${params.length}::date`); }
      const rows = await ctx.db.query<{ total_hours: number; session_count: number }>(
        `SELECT COALESCE(SUM(actual_hours), 0)::float8 AS total_hours, count(*)::int AS session_count
           FROM teacher_sessions__session WHERE ${conds.join(' AND ')}`,
        params,
      );
      return { totalHours: rows[0]?.total_hours ?? 0, sessionCount: rows[0]?.session_count ?? 0 };
    });

    // ------------------------------------------------------- attendance ----
    reg.onRequest('markAttendance', 1, async (payload, ctx) => {
      const parsed = MarkTeacherAttendanceSchema.safeParse(payload);
      if (!parsed.success) throw new Error('teacherId, date and a valid status are required');
      const p = parsed.data;
      await assertTeacher(ctx, p.teacherId);
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO teacher_sessions__attendance (teacher_id, date, status, justification, class_id, replacement_teacher_id)
           VALUES ($1,$2::date,$3,$4,$5,$6)
           ON CONFLICT (teacher_id, date)
           DO UPDATE SET status = EXCLUDED.status, justification = EXCLUDED.justification,
                         class_id = EXCLUDED.class_id, replacement_teacher_id = EXCLUDED.replacement_teacher_id, updated_at = now()
           RETURNING id`,
          [p.teacherId, p.date, p.status, p.justification?.trim() ?? null, p.classId ?? null, p.replacementTeacherId ?? null],
        );
        t.emit('teacher-sessions.attendance.marked', 1, { id: rows[0].id, teacherId: p.teacherId, date: p.date, status: p.status });
        return rows[0].id;
      });
      const row = (await ctx.db.query<AttendanceRow>(
        `SELECT ${ATTENDANCE_COLUMNS} FROM teacher_sessions__attendance WHERE id = $1`,
        [id],
      ))[0];
      return { attendance: (await resolveAttendance(ctx, [row]))[0] };
    });

    reg.onRequest('listAttendance', 1, async (payload, ctx) => {
      const { teacherId, from, to } = payload as { teacherId?: string; from?: string; to?: string };
      const params: unknown[] = [];
      const conds: string[] = [];
      if (teacherId) { params.push(teacherId); conds.push(`teacher_id = $${params.length}`); }
      if (from) { params.push(from); conds.push(`date >= $${params.length}::date`); }
      if (to) { params.push(to); conds.push(`date <= $${params.length}::date`); }
      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const rows = await ctx.db.query<AttendanceRow>(
        `SELECT ${ATTENDANCE_COLUMNS} FROM teacher_sessions__attendance ${where} ORDER BY date DESC, id DESC`,
        params,
      );
      return { attendance: await resolveAttendance(ctx, rows) };
    });

    reg.onRequest('attendanceStats', 1, async (payload, ctx) => {
      const teacherId = String((payload as { teacherId?: unknown }).teacherId ?? '').trim();
      const params: unknown[] = [];
      let where = '';
      if (teacherId) { params.push(teacherId); where = 'WHERE teacher_id = $1'; }
      const rows = await ctx.db.query<{ present: number; absent: number; late: number; justified: number }>(
        `SELECT count(*) FILTER (WHERE status = 'present')::int   AS present,
                count(*) FILTER (WHERE status = 'absent')::int    AS absent,
                count(*) FILTER (WHERE status = 'late')::int      AS late,
                count(*) FILTER (WHERE status = 'justified')::int AS justified
           FROM teacher_sessions__attendance ${where}`,
        params,
      );
      const r = rows[0];
      return { stats: { present: r?.present ?? 0, absent: r?.absent ?? 0, late: r?.late ?? 0, justified: r?.justified ?? 0 } };
    });
  },
};

export default teacherSessions;
