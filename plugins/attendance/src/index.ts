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
  GetAttendanceHistorySchema,
  GetAttendanceStatsSchema,
  StatsScopeSchema,
  withStatsTimeout,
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
  seance_id: string | null;
  created_at: string;
  updated_at: string;
}
interface RecordRow {
  session_id: string;
  student_id: string;
  status: AttendanceStatus;
  justified: boolean;
  notes: string | null;
  duration: string | null;
}

const SESSION_COLS = `id, class_id, date::text AS date, to_char(time, 'HH24:MI') AS time, teacher_id, academic_year_id::text AS academic_year_id, seance_id, created_at, updated_at`;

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
  const sres = await ctx.request('students', 'getBasics', 1, { ids: [...recordsBySession.values()].flat().map((r) => r.student_id) });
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
      justified: r.justified,
      notes: r.notes,
      duration: r.duration,
    }));
    const info = classInfo.get(s.class_id);
    return {
      id: s.id,
      classId: s.class_id,
      className: info?.className ?? null,
      courseName: info?.courseName ?? null,
      teacherName: info?.teacherName ?? null,
      academicYearId: s.academic_year_id ?? null,
      seanceId: s.seance_id ?? null,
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
      { operation: 'getHistory', version: 1 },
      { operation: 'getStats', version: 1 },
      { operation: 'statsAttendance', version: 1 },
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
      {
        // iteam parity (database-parity-report.md §D). `justified` is a plain
        // pass/fail flag, `notes`/`duration` are free text — the status enum
        // itself (present/absent/late/excused) needs no schema change, the
        // column is already free-text.
        id: '0003_record_details',
        up: `
          ALTER TABLE attendance__record
            ADD COLUMN IF NOT EXISTS justified BOOLEAN NOT NULL DEFAULT false,
            ADD COLUMN IF NOT EXISTS notes VARCHAR,
            ADD COLUMN IF NOT EXISTS duration VARCHAR;`,
        down: `
          ALTER TABLE attendance__record
            DROP COLUMN IF EXISTS justified,
            DROP COLUMN IF EXISTS notes,
            DROP COLUMN IF EXISTS duration;`,
      },
      {
        // Roll call PER SÉANCE (teacher "Faire l'appel"): a class with three
        // séances on a Monday needs three sessions that day, which the original
        // UNIQUE (class_id, date) refused. The key becomes (class, date, séance)
        // with a NULL séance still counting as "the class's one session that
        // day" (COALESCE), so every existing screen behaves exactly as before.
        // An EXPRESSION index — like the partial ones — is not declared in the
        // Prisma template; it lives here and in the migration folder.
        id: '0004_session_per_seance',
        up: `
          ALTER TABLE attendance__session ADD COLUMN IF NOT EXISTS seance_id TEXT;
          ALTER TABLE attendance__session DROP CONSTRAINT IF EXISTS attendance__session_class_id_date_key;
          CREATE UNIQUE INDEX IF NOT EXISTS uniq_attendance__session_class_date_seance
            ON attendance__session (class_id, date, COALESCE(seance_id, ''));`,
      },
      {
        // 0004 dropped the CONSTRAINT form of the old (class_id, date)
        // uniqueness, which is what runtime-provisioned tenants have — but a
        // Prisma-built tenant has it as a unique INDEX of the same name (the
        // template's @@unique), which DROP CONSTRAINT does not touch. Appended
        // rather than editing 0004, which was already in migration_ledger.
        id: '0005_drop_session_class_date_index',
        up: `DROP INDEX IF EXISTS attendance__session_class_id_date_key;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    /**
     * Statistics: attendance of one academic year, without any student-level
     * row. Rate = present / (present + absent); a JUSTIFIED absence is still an
     * absence (the register's own rule — `justified` is a flag on an absent
     * record, the same counting getStats does), reported beside it. Sessions of
     * demo groups and records of demo students are left out.
     */
    reg.onRequest('statsAttendance', 1, async (payload, ctx) => withStatsTimeout(ctx, async (db) => {
      const scope = StatsScopeSchema.parse(payload ?? {});
      const params = [scope.academicYearId, scope.exclude.groupIds, scope.exclude.studentIds];
      const from = `FROM attendance__record r JOIN attendance__session s ON s.id = r.session_id
                    WHERE s.academic_year_id = $1 AND NOT (s.class_id = ANY($2::text[])) AND NOT (r.student_id = ANY($3::text[]))`;
      const totals = await db.query<{ sessions: number; present: number; absent: number; justified: number }>(
        `SELECT count(DISTINCT s.id)::int AS sessions,
                count(*) FILTER (WHERE r.status = 'present')::int AS present,
                count(*) FILTER (WHERE r.status = 'absent')::int AS absent,
                count(*) FILTER (WHERE r.status = 'absent' AND r.justified)::int AS justified
           ${from}`,
        params,
      );
      const byGroup = await db.query<{ id: string; present: number; absent: number }>(
        `SELECT s.class_id AS id, count(*) FILTER (WHERE r.status = 'present')::int AS present,
                count(*) FILTER (WHERE r.status = 'absent')::int AS absent
           ${from} GROUP BY s.class_id ORDER BY count(*) DESC`,
        params,
      );
      const byMonth = await db.query<{ month: string; present: number; absent: number }>(
        `SELECT to_char(date_trunc('month', s.date), 'YYYY-MM') AS month,
                count(*) FILTER (WHERE r.status = 'present')::int AS present,
                count(*) FILTER (WHERE r.status = 'absent')::int AS absent
           ${from} GROUP BY 1 ORDER BY 1`,
        params,
      );
      const t = totals[0];
      return { sessions: t?.sessions ?? 0, present: t?.present ?? 0, absent: t?.absent ?? 0, justified: t?.justified ?? 0, byGroup, byMonth };
    }));

    const fetchSession = (ctx: PluginExecutionContext, id: string) =>
      ctx.db.query<SessionRow>(`SELECT ${SESSION_COLS} FROM attendance__session WHERE id = $1`, [id]).then((r) => r[0] ?? null);

    const loadRecords = async (ctx: PluginExecutionContext, sessionIds: string[]): Promise<Map<string, RecordRow[]>> => {
      const m = new Map<string, RecordRow[]>();
      if (sessionIds.length === 0) return m;
      const rows = await ctx.db.query<RecordRow>(
        'SELECT session_id, student_id, status, justified, notes, duration FROM attendance__record WHERE session_id = ANY($1::bigint[]) ORDER BY student_id',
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
      const { classId, date, time, teacherId, seanceId } = parsed.data;
      const academicYearId = payload.academicYearId != null ? String(payload.academicYearId).trim() || null : await resolveActiveYearId(ctx);
      const id = await ctx.tx(async (t) => {
        const dup = await t.query(
          'SELECT 1 FROM attendance__session WHERE class_id = $1 AND date = $2::date AND seance_id IS NOT DISTINCT FROM $3',
          [classId, date, seanceId ?? null],
        );
        if (dup.length) throw new Error(seanceId ? 'a session already exists for this séance on this date' : 'a session already exists for this class on this date');
        const rows = await t.query<{ id: string }>(
          `INSERT INTO attendance__session (class_id, date, time, teacher_id, academic_year_id, seance_id)
           VALUES ($1, $2::date, $3::time, $4, $5, $6) RETURNING id`,
          [classId, date, time ?? null, teacherId ?? null, academicYearId, seanceId ?? null],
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
      if (!parsed.success) throw new Error('sessionId and studentId are required, plus at least one of status/justified/notes/duration');
      const { sessionId, studentId, status, justified, notes, duration } = parsed.data;
      const session = await fetchSession(ctx, sessionId);
      if (!session) throw new Error('session not found');
      await ctx.tx(async (t) => {
        // The row may not exist yet (a student added to the roster after the
        // session was first marked) — insert with the given fields, defaulting
        // status to 'absent' like the bulk-mark path does.
        await t.query(
          `INSERT INTO attendance__record (session_id, student_id, status, justified, notes, duration)
           VALUES ($1, $2, COALESCE($3, 'absent'), COALESCE($4, false), $5, $6)
           ON CONFLICT (session_id, student_id) DO UPDATE SET
             status     = COALESCE($3, attendance__record.status),
             justified  = COALESCE($4, attendance__record.justified),
             notes      = CASE WHEN $7::boolean THEN $5 ELSE attendance__record.notes END,
             duration   = CASE WHEN $8::boolean THEN $6 ELSE attendance__record.duration END,
             updated_at = now()`,
          [sessionId, studentId, status ?? null, justified ?? null, notes ?? null, duration ?? null, notes !== undefined, duration !== undefined],
        );
        t.emit('attendance.record.updated', 1, { sessionId, studentId, status, justified });
      });
      ctx.logger.info('attendance record updated', { sessionId, studentId, status, justified });
      return { session: await oneResolved(ctx, sessionId) };
    });

    /** The searchable absence log: record-shaped, defaults to absences, across classes/dates. */
    reg.onRequest('getHistory', 1, async (payload, ctx) => {
      const parsed = GetAttendanceHistorySchema.safeParse(payload ?? {});
      const f = parsed.success ? parsed.data : {};
      const where: string[] = [`r.status = 'absent'`];
      const params: unknown[] = [];
      if (f.classId) { params.push(f.classId); where.push(`s.class_id = $${params.length}`); }
      if (f.from) { params.push(f.from); where.push(`s.date >= $${params.length}::date`); }
      if (f.to) { params.push(f.to); where.push(`s.date <= $${params.length}::date`); }
      if (f.justified !== undefined) { params.push(f.justified); where.push(`r.justified = $${params.length}`); }
      const rows = await ctx.db.query<{
        session_id: string; student_id: string; status: AttendanceStatus; justified: boolean; notes: string | null; duration: string | null;
        class_id: string; date: string; time: string | null;
      }>(
        `SELECT r.session_id, r.student_id, r.status, r.justified, r.notes, r.duration,
                s.class_id, s.date::text AS date, to_char(s.time, 'HH24:MI') AS time
           FROM attendance__record r
           JOIN attendance__session s ON s.id = r.session_id
          WHERE ${where.join(' AND ')}
          ORDER BY s.date DESC, r.session_id DESC`,
        params,
      );

      const classNames = new Map<string, string | null>();
      for (const cid of new Set(rows.map((r) => r.class_id))) {
        const res = await ctx.request('classes', 'getById', 1, { id: cid });
        classNames.set(cid, res.ok ? ((res.payload as { class?: { name?: string } }).class?.name ?? null) : null);
      }
      const studentNames = new Map<string, string>();
      const sres = await ctx.request('students', 'getBasics', 1, { ids: rows.map((r) => r.student_id) });
      if (sres.ok) {
        for (const s of (sres.payload as { students?: Array<{ id: string; name: string }> }).students ?? []) {
          studentNames.set(String(s.id), s.name);
        }
      }

      let entries = rows.map((r) => ({
        sessionId: r.session_id,
        studentId: r.student_id,
        studentName: studentNames.get(String(r.student_id)) ?? null,
        classId: r.class_id,
        className: classNames.get(r.class_id) ?? null,
        date: r.date,
        time: r.time,
        status: r.status,
        justified: r.justified,
        notes: r.notes,
        duration: r.duration,
      }));
      if (f.search) {
        const needle = f.search.trim().toLowerCase();
        entries = entries.filter((e) => (e.studentName ?? '').toLowerCase().includes(needle));
      }
      return { entries };
    });

    /**
     * Attendance analytics: trend, status distribution, day-of-week and
     * per-class/course breakdowns, at-risk + perfect-attendance leaderboards.
     * All aggregation happens in SQL over this plugin's OWN tables; class and
     * student names are resolved over the bus, same as everywhere else here —
     * no cross-plugin DB access.
     */
    reg.onRequest('getStats', 1, async (payload, ctx) => {
      const parsed = GetAttendanceStatsSchema.safeParse(payload ?? {});
      const f = parsed.success ? parsed.data : {};
      const where: string[] = [];
      const params: unknown[] = [];
      if (f.classId) { params.push(f.classId); where.push(`s.class_id = $${params.length}`); }
      if (f.academicYearId) { params.push(f.academicYearId); where.push(`s.academic_year_id = $${params.length}`); }
      if (f.from) { params.push(f.from); where.push(`s.date >= $${params.length}::date`); }
      if (f.to) { params.push(f.to); where.push(`s.date <= $${params.length}::date`); }
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const join = `FROM attendance__record r JOIN attendance__session s ON s.id = r.session_id ${whereSql}`;

      const totalSessionsRow = await ctx.db.query<{ c: number }>(
        `SELECT count(*)::int AS c FROM attendance__session s ${whereSql}`,
        params,
      );

      const statusRows = await ctx.db.query<{ status: AttendanceStatus; c: number }>(
        `SELECT r.status, count(*)::int AS c ${join} GROUP BY r.status`,
        params,
      );
      const statusDistribution = { present: 0, absent: 0 };
      let totalRecords = 0;
      for (const row of statusRows) {
        statusDistribution[row.status] = row.c;
        totalRecords += row.c;
      }
      const overallRate = totalRecords > 0 ? statusDistribution.present / totalRecords : null;

      const monthlyRows = await ctx.db.query<{ month: string; status: AttendanceStatus; c: number }>(
        `SELECT to_char(date_trunc('month', s.date), 'YYYY-MM') AS month, r.status, count(*)::int AS c
           ${join} GROUP BY month, r.status ORDER BY month`,
        params,
      );
      const monthlyMap = new Map<string, { present: number; absent: number }>();
      for (const row of monthlyRows) {
        const m = monthlyMap.get(row.month) ?? { present: 0, absent: 0 };
        m[row.status] = row.c;
        monthlyMap.set(row.month, m);
      }
      const monthlyTrend = [...monthlyMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, v]) => ({ month, ...v }));

      const dowRows = await ctx.db.query<{ dow: number; status: AttendanceStatus; c: number }>(
        `SELECT EXTRACT(DOW FROM s.date)::int AS dow, r.status, count(*)::int AS c
           ${join} GROUP BY dow, r.status ORDER BY dow`,
        params,
      );
      const dowMap = new Map<number, { present: number; absent: number }>();
      for (const row of dowRows) {
        const d = dowMap.get(row.dow) ?? { present: 0, absent: 0 };
        d[row.status] = row.c;
        dowMap.set(row.dow, d);
      }
      const dayOfWeekBreakdown = [...dowMap.entries()].sort(([a], [b]) => a - b).map(([dow, v]) => ({ dow, ...v }));

      const classRows = await ctx.db.query<{ class_id: string; status: AttendanceStatus; c: number }>(
        `SELECT s.class_id, r.status, count(*)::int AS c ${join} GROUP BY s.class_id, r.status`,
        params,
      );
      const classMap = new Map<string, { present: number; absent: number }>();
      for (const row of classRows) {
        const c = classMap.get(row.class_id) ?? { present: 0, absent: 0 };
        c[row.status] = row.c;
        classMap.set(row.class_id, c);
      }
      // ONE bus call for every class label (was one classes.getById per class).
      const classInfo = new Map<string, { className: string | null; courseName: string | null }>();
      if (classMap.size) {
        const res = await ctx.request('classes', 'statsMeta', 1, { ids: [...classMap.keys()] });
        const meta = res.ok ? (res.payload as { names?: Record<string, string>; courseNames?: Record<string, string | null> }) : {};
        for (const cid of classMap.keys()) {
          classInfo.set(cid, { className: meta.names?.[cid] ?? null, courseName: meta.courseNames?.[cid] ?? null });
        }
      }
      const byClass = [...classMap.entries()].map(([classId, v]) => ({
        classId,
        className: classInfo.get(classId)?.className ?? null,
        present: v.present,
        absent: v.absent,
        rate: v.present + v.absent > 0 ? v.present / (v.present + v.absent) : null,
      }));
      const courseMap = new Map<string, { present: number; absent: number }>();
      for (const [classId, v] of classMap) {
        const courseName = classInfo.get(classId)?.courseName ?? 'Unassigned';
        const c = courseMap.get(courseName) ?? { present: 0, absent: 0 };
        c.present += v.present;
        c.absent += v.absent;
        courseMap.set(courseName, c);
      }
      const byCourse = [...courseMap.entries()].map(([courseName, v]) => ({
        courseName,
        present: v.present,
        absent: v.absent,
        rate: v.present + v.absent > 0 ? v.present / (v.present + v.absent) : null,
      }));

      const studentRows = await ctx.db.query<{ student_id: string; absent_count: number; total_count: number }>(
        `SELECT r.student_id, count(*) FILTER (WHERE r.status = 'absent')::int AS absent_count, count(*)::int AS total_count
           ${join} GROUP BY r.student_id HAVING count(*) >= 3`,
        params,
      );
      const studentNames = new Map<string, string>();
      const sres = await ctx.request('students', 'getBasics', 1, { ids: studentRows.map((r) => r.student_id) });
      if (sres.ok) {
        for (const s of (sres.payload as { students?: Array<{ id: string; name: string }> }).students ?? []) {
          studentNames.set(String(s.id), s.name);
        }
      }
      const withRate = studentRows.map((r) => ({
        studentId: r.student_id,
        studentName: studentNames.get(String(r.student_id)) ?? null,
        absentCount: r.absent_count,
        totalCount: r.total_count,
        rate: r.absent_count / r.total_count,
      }));
      const atRisk = withRate.filter((s) => s.rate >= 0.2).sort((a, b) => b.rate - a.rate).slice(0, 10);
      const perfectAttendance = withRate
        .filter((s) => s.absentCount === 0)
        .map((s) => ({ studentId: s.studentId, studentName: s.studentName, totalCount: s.totalCount }))
        .sort((a, b) => b.totalCount - a.totalCount)
        .slice(0, 10);

      return {
        stats: {
          totalSessions: totalSessionsRow[0]?.c ?? 0,
          totalRecords,
          overallRate,
          statusDistribution,
          monthlyTrend,
          dayOfWeekBreakdown,
          byClass,
          byCourse,
          atRisk,
          perfectAttendance,
        },
      };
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
      if (f.seanceId) { params.push(f.seanceId); where.push(`seance_id = $${params.length}`); }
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
