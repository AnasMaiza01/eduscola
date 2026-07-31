import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  SessionResponse,
  AttendanceRecordEntry,
  AttendanceStatus,
  CreateSessionSchema,
  MarkAttendanceSchema,
  UpdateAttendanceSchema,
  GetSessionsByClassSchema,
  GetSessionsByStudentSchema,
  GetTodaySessionsSchema,
} from '@eduscola/contracts';

/**
 * Attendance — class sessions + present/absent records.
 *
 * Two OWN tables: attendance__session and attendance__record (FK record→session,
 * within this plugin, ON DELETE CASCADE). A session is unique per (class, date).
 * Bulk marking pulls the class roster over the bus (classes.getStudents) so
 * everyone not in the "present" list is recorded absent. Class/course/teacher/
 * student names are resolved over the bus at read time — no cross-plugin FK,
 * no imports. Isolation is by SCHEMA: rows live in t_<tenant>.attendance__*.
 */

interface SessionRow {
  id: string;
  class_id: string;
  date: string;
  time: string | null;
  teacher_id: string | null;
  academic_year_id: string | null;
  created_at: string;
  updated_at: string;
}
interface RecordRow {
  session_id: string;
  student_id: string;
  status: AttendanceStatus;
}

const SESSION_COLS = `id, class_id, date::text AS date, to_char(time, 'HH24:MI') AS time, teacher_id, academic_year_id::text AS academic_year_id, created_at, updated_at`;

/** The tenant's active academic year, best-effort over the bus (see programs). */
async function resolveActiveYearId(ctx: PluginExecutionContext): Promise<string | null> {
  const res = await ctx.request('scheduling', 'getActiveYear', 1, {});
  const year = res.ok ? (res.payload as { year?: { id?: unknown } }).year : null;
  return year?.id != null ? String(year.id) : null;
}

/** Resolve class + student names for a set of sessions (deduped) and attach records. */
async function resolveSessions(
  ctx: PluginExecutionContext,
  sessions: SessionRow[],
  recordsBySession: Map<string, RecordRow[]>,
): Promise<SessionResponse[]> {
  const classInfo = new Map<string, { className: string | null; courseName: string | null; teacherName: string | null }>();
  for (const cid of new Set(sessions.map((s) => s.class_id))) {
    const res = await ctx.request('classes', 'getById', 1, { id: cid });
    const cls = res.ok ? (res.payload as { class?: { name?: string; course_name?: string | null; teacher_name?: string | null } }).class : null;
    classInfo.set(cid, { className: cls?.name ?? null, courseName: cls?.course_name ?? null, teacherName: cls?.teacher_name ?? null });
  }

  const studentNames = new Map<string, string>();
  const sres = await ctx.request('students', 'list', 1, {});
  if (sres.ok) {
    for (const s of (sres.payload as { students?: Array<{ id: string; name: string }> }).students ?? []) {
      studentNames.set(String(s.id), s.name);
    }
  }

  return sessions.map((s) => {
    const recs = recordsBySession.get(String(s.id)) ?? [];
    const records: AttendanceRecordEntry[] = recs.map((r) => ({
      studentId: r.student_id,
      studentName: studentNames.get(String(r.student_id)) ?? null,
      status: r.status,
    }));
    const info = classInfo.get(s.class_id);
    return {
      id: s.id,
      classId: s.class_id,
      className: info?.className ?? null,
      courseName: info?.courseName ?? null,
      teacherName: info?.teacherName ?? null,
      academicYearId: s.academic_year_id ?? null,
      date: s.date,
      time: s.time,
      records,
      presentCount: records.filter((r) => r.status === 'present').length,
      absentCount: records.filter((r) => r.status === 'absent').length,
    };
  });
}

const attendance: PluginModule = {
  manifest: {
    id: 'attendance',
    name: 'Attendance',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'attendance' },
    publishes: [
      { type: 'attendance.session.created', version: 1 },
      { type: 'attendance.record.marked', version: 1 },
      { type: 'attendance.record.updated', version: 1 },
    ],
    subscribes: ['attendance.session.created.v1'],
    rpc: [
      { operation: 'createSession', version: 1 },
      { operation: 'markAttendance', version: 1 },
      { operation: 'updateRecord', version: 1 },
      { operation: 'listSessions', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'getByStudent', version: 1 },
      { operation: 'getToday', version: 1 },
    ],
    entitlement: 'attendance',
    migrations: [
      {
        id: '0001_attendance',
        up: `
          CREATE TABLE IF NOT EXISTS attendance__session (
            id         BIGSERIAL PRIMARY KEY,
            class_id   TEXT NOT NULL,
            date       DATE NOT NULL,
            time       TIME,
            teacher_id TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (class_id, date)
          );
          CREATE TABLE IF NOT EXISTS attendance__record (
            session_id BIGINT NOT NULL REFERENCES attendance__session(id) ON DELETE CASCADE,
            student_id TEXT NOT NULL,
            status     TEXT NOT NULL DEFAULT 'absent',
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            PRIMARY KEY (session_id, student_id)
          );`,
      },
      {
        // The academic year a session belongs to (matches scheduling__academic_year
        // ids). Already present on Prisma-migrated tenants; declared here for
        // runtime-provisioned ones. Indexed because year-scoped lists scan it.
        id: '0002_attendance_academic_year',
        up: `
          ALTER TABLE attendance__session ADD COLUMN IF NOT EXISTS academic_year_id TEXT;
          CREATE INDEX IF NOT EXISTS idx_attendance__session_academic_year ON attendance__session (academic_year_id);`,
        down: `ALTER TABLE attendance__session DROP COLUMN IF EXISTS academic_year_id;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    const fetchSession = (ctx: PluginExecutionContext, id: string) =>
      ctx.db.query<SessionRow>(`SELECT ${SESSION_COLS} FROM attendance__session WHERE id = $1`, [id]).then((r) => r[0] ?? null);

    const loadRecords = async (ctx: PluginExecutionContext, sessionIds: string[]): Promise<Map<string, RecordRow[]>> => {
      const m = new Map<string, RecordRow[]>();
      if (sessionIds.length === 0) return m;
      const rows = await ctx.db.query<RecordRow>(
        'SELECT session_id, student_id, status FROM attendance__record WHERE session_id = ANY($1::bigint[]) ORDER BY student_id',
        [sessionIds],
      );
      for (const r of rows) {
        const arr = m.get(String(r.session_id)) ?? [];
        arr.push(r);
        m.set(String(r.session_id), arr);
      }
      return m;
    };

    const oneResolved = async (ctx: PluginExecutionContext, id: string): Promise<SessionResponse | null> => {
      const s = await fetchSession(ctx, id);
      if (!s) return null;
      return (await resolveSessions(ctx, [s], await loadRecords(ctx, [id])))[0];
    };

    reg.onRequest('createSession', 1, async (payload, ctx) => {
      const parsed = CreateSessionSchema.safeParse(payload);
      if (!parsed.success) throw new Error('classId and date are required');
      const { classId, date, time, teacherId } = parsed.data;
      const academicYearId = payload.academicYearId != null ? String(payload.academicYearId).trim() || null : await resolveActiveYearId(ctx);
      const id = await ctx.tx(async (t) => {
        const dup = await t.query('SELECT 1 FROM attendance__session WHERE class_id = $1 AND date = $2::date', [classId, date]);
        if (dup.length) throw new Error('a session already exists for this class on this date');
        const rows = await t.query<{ id: string }>(
          `INSERT INTO attendance__session (class_id, date, time, teacher_id, academic_year_id)
           VALUES ($1, $2::date, $3::time, $4, $5) RETURNING id`,
          [classId, date, time ?? null, teacherId ?? null, academicYearId],
        );
        t.emit('attendance.session.created', 1, { id: rows[0].id, classId, date });
        return rows[0].id;
      });
      ctx.logger.info('attendance session created', { id, classId, date });
      return { session: await oneResolved(ctx, id) };
    });

    // Bulk mark: present list → present, everyone else on the roster → absent.
    reg.onRequest('markAttendance', 1, async (payload, ctx) => {
      const parsed = MarkAttendanceSchema.safeParse(payload);
      if (!parsed.success) throw new Error('sessionId and presentStudentIds are required');
      const { sessionId, presentStudentIds } = parsed.data;

      const session = await fetchSession(ctx, sessionId);
      if (!session) throw new Error('session not found');

      // Roster from the Classes plugin over the bus; union with any explicit present ids.
      const rosterRes = await ctx.request('classes', 'getStudents', 1, { id: session.class_id });
      const roster = rosterRes.ok ? ((rosterRes.payload as { students?: Array<{ id: string }> }).students ?? []).map((s) => String(s.id)) : [];
      const present = new Set(presentStudentIds.map(String));
      const everyone = new Set<string>([...roster, ...present]);

      await ctx.tx(async (t) => {
        for (const studentId of everyone) {
          const status: AttendanceStatus = present.has(studentId) ? 'present' : 'absent';
          await t.query(
            `INSERT INTO attendance__record (session_id, student_id, status) VALUES ($1, $2, $3)
             ON CONFLICT (session_id, student_id) DO UPDATE SET status = EXCLUDED.status, updated_at = now()`,
            [sessionId, studentId, status],
          );
        }
        t.emit('attendance.record.marked', 1, { sessionId, present: present.size, total: everyone.size });
      });
      ctx.logger.info('attendance marked', { sessionId, present: present.size, total: everyone.size });
      return { session: await oneResolved(ctx, sessionId) };
    });

    reg.onRequest('updateRecord', 1, async (payload, ctx) => {
      const parsed = UpdateAttendanceSchema.safeParse(payload);
      if (!parsed.success) throw new Error('sessionId, studentId and status (present|absent) are required');
      const { sessionId, studentId, status } = parsed.data;
      const session = await fetchSession(ctx, sessionId);
      if (!session) throw new Error('session not found');
      await ctx.tx(async (t) => {
        await t.query(
          `INSERT INTO attendance__record (session_id, student_id, status) VALUES ($1, $2, $3)
           ON CONFLICT (session_id, student_id) DO UPDATE SET status = EXCLUDED.status, updated_at = now()`,
          [sessionId, studentId, status],
        );
        t.emit('attendance.record.updated', 1, { sessionId, studentId, status });
      });
      ctx.logger.info('attendance record updated', { sessionId, studentId, status });
      return { session: await oneResolved(ctx, sessionId) };
    });

    reg.onRequest('listSessions', 1, async (payload, ctx) => {
      const parsed = GetSessionsByClassSchema.partial().safeParse(payload ?? {});
      const f = parsed.success ? parsed.data : {};
      const where: string[] = [];
      const params: unknown[] = [];
      if (f.classId) { params.push(f.classId); where.push(`class_id = $${params.length}`); }
      if (f.academicYearId) { params.push(f.academicYearId); where.push(`academic_year_id = $${params.length}`); }
      if (f.from) { params.push(f.from); where.push(`date >= $${params.length}::date`); }
      if (f.to) { params.push(f.to); where.push(`date <= $${params.length}::date`); }
      const sql = `SELECT ${SESSION_COLS} FROM attendance__session ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY date DESC, id DESC`;
      const sessions = await ctx.db.query<SessionRow>(sql, params);
      return { sessions: await resolveSessions(ctx, sessions, await loadRecords(ctx, sessions.map((s) => s.id))) };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      return { session: await oneResolved(ctx, id) };
    });

    reg.onRequest('getByStudent', 1, async (payload, ctx) => {
      const parsed = GetSessionsByStudentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId is required');
      const { studentId, from, to, academicYearId } = parsed.data;
      const params: unknown[] = [studentId];
      const extra: string[] = [];
      if (academicYearId) { params.push(academicYearId); extra.push(`AND s.academic_year_id = $${params.length}`); }
      if (from) { params.push(from); extra.push(`AND s.date >= $${params.length}::date`); }
      if (to) { params.push(to); extra.push(`AND s.date <= $${params.length}::date`); }
      const sessions = await ctx.db.query<SessionRow>(
        `SELECT s.id, s.class_id, s.date::text AS date, to_char(s.time, 'HH24:MI') AS time, s.teacher_id, s.academic_year_id::text AS academic_year_id, s.created_at, s.updated_at
           FROM attendance__session s
          WHERE EXISTS (SELECT 1 FROM attendance__record r WHERE r.session_id = s.id AND r.student_id = $1) ${extra.join(' ')}
          ORDER BY s.date DESC, s.id DESC`,
        params,
      );
      return { sessions: await resolveSessions(ctx, sessions, await loadRecords(ctx, sessions.map((s) => s.id))) };
    });

    reg.onRequest('getToday', 1, async (payload, ctx) => {
      const parsed = GetTodaySessionsSchema.safeParse(payload ?? {});
      const teacherId = parsed.success ? parsed.data.teacherId : undefined;
      const params: unknown[] = [];
      let where = 'date = CURRENT_DATE';
      if (teacherId) { params.push(teacherId); where += ` AND teacher_id = $${params.length}`; }
      const sessions = await ctx.db.query<SessionRow>(`SELECT ${SESSION_COLS} FROM attendance__session WHERE ${where} ORDER BY id DESC`, params);
      return { sessions: await resolveSessions(ctx, sessions, await loadRecords(ctx, sessions.map((s) => s.id))) };
    });

    reg.onEvent('attendance.session.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: session.created', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default attendance;
