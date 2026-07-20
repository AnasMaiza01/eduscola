import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  ClassResponse,
  EnrolledStudent,
  CreateClassSchema,
  UpdateClassSchema,
  EnrollStudentSchema,
  GetTotalHoursByTeacherSchema,
} from '@eduscola/contracts';

/**
 * Classes — the most connected business plugin. A class references a course AND
 * a teacher, and owns a student roster (a junction table). It imports NO other
 * plugin and holds NO cross-plugin DB foreign key: course/teacher/student names
 * are all resolved at read time over the bus. The only DB FK is class_student →
 * class, which is WITHIN this plugin's own namespace (so deleting a class
 * cascades its enrollments).
 *
 * Isolation is by SCHEMA, like every other module: rows live in
 * t_<tenant>.classes__class and t_<tenant>.classes__class_student.
 */

interface ClassRow {
  id: string;
  course_id: string;
  teacher_id: string;
  name: string;
  start_date: string;
  end_date: string;
  room: string;
  capacity: number;
  schedule: string | null;
  hours_per_week: number;
  student_count: number;
  created_at: string;
  updated_at: string;
}

/** Resolve an entity's name from another plugin over the bus (best-effort → null). */
async function resolveName(
  ctx: PluginExecutionContext,
  plugin: string,
  id: string | null,
  key: 'course' | 'teacher',
): Promise<string | null> {
  if (!id) return null;
  const res = await ctx.request(plugin, 'getById', 1, { id });
  if (!res.ok) return null;
  const entity = (res.payload as Record<string, { name?: string } | undefined>)[key];
  return entity?.name ?? null;
}

const toResponse = (row: ClassRow, courseName: string | null, teacherName: string | null): ClassResponse => ({
  id: row.id,
  course_id: row.course_id,
  teacher_id: row.teacher_id,
  name: row.name,
  start_date: row.start_date,
  end_date: row.end_date,
  room: row.room,
  capacity: row.capacity,
  schedule: row.schedule,
  hours_per_week: row.hours_per_week,
  course_name: courseName,
  teacher_name: teacherName,
  student_count: row.student_count,
  created_at: row.created_at,
  updated_at: row.updated_at,
});

// SELECT with a correlated roster count, dates as text, alias `c`.
const SELECT_CLASS = `
  SELECT c.id, c.course_id, c.teacher_id, c.name,
         c.start_date::text AS start_date, c.end_date::text AS end_date,
         c.room, c.capacity, c.schedule, c.hours_per_week::float8 AS hours_per_week,
         c.created_at, c.updated_at,
         (SELECT count(*)::int FROM classes__class_student cs WHERE cs.class_id = c.id) AS student_count
    FROM classes__class c`;

const classes: PluginModule = {
  manifest: {
    id: 'classes',
    name: 'Classes',
    version: '0.1.0',
    dependencies: [], // course/teacher/student are resolved best-effort over the bus
    data: { namespace: 'classes' },
    publishes: [
      { type: 'classes.class.created', version: 1 },
      { type: 'classes.class.updated', version: 1 },
      { type: 'classes.class.deleted', version: 1 },
      { type: 'classes.class.enrolled', version: 1 },
      { type: 'classes.class.unenrolled', version: 1 },
    ],
    subscribes: ['classes.class.created.v1'],
    rpc: [
      { operation: 'list', version: 1 },
      { operation: 'create', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'update', version: 1 },
      { operation: 'delete', version: 1 },
      { operation: 'enroll', version: 1 },
      { operation: 'unenroll', version: 1 },
      { operation: 'getStudents', version: 1 },
      { operation: 'getTotalHoursByTeacher', version: 1 },
      { operation: 'getByTeacher', version: 1 },
      { operation: 'getByStudent', version: 1 },
      { operation: 'listCohorts', version: 1 },
    ],
    entitlement: 'classes',
    migrations: [
      {
        id: '0001_class',
        up: `
          CREATE TABLE IF NOT EXISTS classes__class (
            id          BIGSERIAL PRIMARY KEY,
            course_id   TEXT NOT NULL,
            teacher_id  TEXT NOT NULL,
            name        TEXT NOT NULL,
            start_date  DATE NOT NULL,
            end_date    DATE NOT NULL,
            room        TEXT NOT NULL,
            capacity    INTEGER NOT NULL,
            schedule    TEXT,
            created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE TABLE IF NOT EXISTS classes__class_student (
            class_id    BIGINT NOT NULL REFERENCES classes__class(id) ON DELETE CASCADE,
            student_id  TEXT NOT NULL,
            enrolled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            PRIMARY KEY (class_id, student_id)
          );`,
      },
      {
        // Weekly teaching hours per class — feeds the Teacher Payments calculation.
        // Additive & non-breaking: existing rows default to 0.
        id: '0002_class_hours',
        up: `ALTER TABLE classes__class ADD COLUMN IF NOT EXISTS hours_per_week NUMERIC NOT NULL DEFAULT 0;`,
      },
      {
        /**
         * Cohorts ("L1 Info A") — the iTeam notion of a *classe*, i.e. a stable
         * group a student belongs to for a year. eduscola2's classes__class is a
         * course SECTION (course + teacher + room), a different concept, so the
         * two coexist; students__student.class_id points here.
         *
         * The table already exists in prisma/tenant/schema.prisma (ClassesCohort);
         * this declares it for runtime-provisioned tenants. `id` is NOT generated:
         * imported cohorts keep their source ids so student references survive.
         */
        id: '0003_cohort',
        up: `
          CREATE TABLE IF NOT EXISTS classes__cohort (
            id               BIGINT PRIMARY KEY,
            name             TEXT NOT NULL,
            program_id       TEXT,
            level            TEXT,
            year             TEXT,
            capacity         INTEGER,
            academic_year_id TEXT,
            pv_validated     BOOLEAN NOT NULL DEFAULT false,
            created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
            deleted_at       TIMESTAMPTZ
          );`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    // Re-fetch one class row (with roster count) by id.
    const fetchRow = (ctx: PluginExecutionContext, id: string) =>
      ctx.db.query<ClassRow>(`${SELECT_CLASS} WHERE c.id = $1`, [id]).then((r) => r[0] ?? null);

    const resolved = async (ctx: PluginExecutionContext, row: ClassRow): Promise<ClassResponse> =>
      toResponse(
        row,
        await resolveName(ctx, 'courses', row.course_id, 'course'),
        await resolveName(ctx, 'teachers', row.teacher_id, 'teacher'),
      );

    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateClassSchema.safeParse(payload);
      if (!parsed.success) throw new Error('courseId, teacherId, name, startDate, endDate, room and capacity are required');
      const c = parsed.data;
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO classes__class (course_id, teacher_id, name, start_date, end_date, room, capacity, schedule, hours_per_week)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
          [c.courseId, c.teacherId, c.name.trim(), c.startDate, c.endDate, c.room.trim(), c.capacity, c.schedule?.trim() ?? null, c.hoursPerWeek],
        );
        const created = rows[0];
        t.emit('classes.class.created', 1, { id: created.id, name: c.name, courseId: c.courseId });
        return created.id;
      });
      const row = await fetchRow(ctx, id);
      ctx.logger.info('class created', { id });
      return { class: await resolved(ctx, row) };
    });

    reg.onRequest('list', 1, async (_payload, ctx) => {
      const rows = await ctx.db.query<ClassRow>(`${SELECT_CLASS} ORDER BY c.id DESC`);
      // Resolve each unique course/teacher once.
      const courseNames = new Map<string, string | null>();
      const teacherNames = new Map<string, string | null>();
      for (const cid of new Set(rows.map((r) => r.course_id))) courseNames.set(cid, await resolveName(ctx, 'courses', cid, 'course'));
      for (const tid of new Set(rows.map((r) => r.teacher_id))) teacherNames.set(tid, await resolveName(ctx, 'teachers', tid, 'teacher'));
      const classes = rows.map((r) => toResponse(r, courseNames.get(r.course_id) ?? null, teacherNames.get(r.teacher_id) ?? null));
      return { classes };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchRow(ctx, id);
      if (!row) return { class: null };
      return { class: await resolved(ctx, row) };
    });

    // Resolve course/teacher names for a set of class rows (deduped) — used by the
    // teacher/student "my classes" views.
    const resolveMany = async (ctx: PluginExecutionContext, rows: ClassRow[]): Promise<ClassResponse[]> => {
      const courseNames = new Map<string, string | null>();
      const teacherNames = new Map<string, string | null>();
      for (const cid of new Set(rows.map((r) => r.course_id))) courseNames.set(cid, await resolveName(ctx, 'courses', cid, 'course'));
      for (const tid of new Set(rows.map((r) => r.teacher_id))) teacherNames.set(tid, await resolveName(ctx, 'teachers', tid, 'teacher'));
      return rows.map((r) => toResponse(r, courseNames.get(r.course_id) ?? null, teacherNames.get(r.teacher_id) ?? null));
    };

    // Classes taught by a teacher (teacher portal / My Classes).
    reg.onRequest('getByTeacher', 1, async (payload, ctx) => {
      const teacherId = String((payload as { teacherId?: unknown }).teacherId ?? '').trim();
      if (!teacherId) throw new Error('teacherId is required');
      const rows = await ctx.db.query<ClassRow>(`${SELECT_CLASS} WHERE c.teacher_id = $1 ORDER BY c.id DESC`, [teacherId]);
      return { classes: await resolveMany(ctx, rows) };
    });

    // Classes a student is enrolled in (student portal / My Classes).
    reg.onRequest('getByStudent', 1, async (payload, ctx) => {
      const studentId = String((payload as { studentId?: unknown }).studentId ?? '').trim();
      if (!studentId) throw new Error('studentId is required');
      const rows = await ctx.db.query<ClassRow>(
        `${SELECT_CLASS} WHERE c.id IN (SELECT class_id FROM classes__class_student WHERE student_id = $1) ORDER BY c.id DESC`,
        [studentId],
      );
      return { classes: await resolveMany(ctx, rows) };
    });

    /**
     * Cohorts, for resolving students__student.class_id to a human name.
     * Soft-deleted cohorts are INCLUDED: a student may still reference one, and
     * showing "Cohort 1087" instead of its name would lose information. Callers
     * can tell them apart via `deleted_at`.
     */
    reg.onRequest('listCohorts', 1, async (_payload, ctx) => {
      const cohorts = await ctx.db.query(
        `SELECT id, name, program_id, level, year, capacity, academic_year_id, deleted_at
           FROM classes__cohort ORDER BY name`,
      );
      return { cohorts };
    });

    reg.onRequest('update', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateClassSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required');
      const p = parsed.data;
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE classes__class
              SET course_id  = COALESCE($2, course_id),
                  teacher_id = COALESCE($3, teacher_id),
                  name       = COALESCE($4, name),
                  start_date = COALESCE($5::date, start_date),
                  end_date   = COALESCE($6::date, end_date),
                  room       = COALESCE($7, room),
                  capacity   = COALESCE($8, capacity),
                  schedule   = CASE WHEN $9::boolean THEN $10 ELSE schedule END,
                  hours_per_week = COALESCE($11, hours_per_week),
                  updated_at = now()
            WHERE id = $1
          RETURNING id`,
          [
            id,
            p.courseId ?? null,
            p.teacherId ?? null,
            p.name ?? null,
            p.startDate ?? null,
            p.endDate ?? null,
            p.room ?? null,
            p.capacity ?? null,
            p.schedule !== undefined,
            p.schedule ?? null,
            p.hoursPerWeek ?? null,
          ],
        );
        if (!rows[0]) throw new Error('class not found');
        t.emit('classes.class.updated', 1, { id });
      });
      const row = await fetchRow(ctx, id);
      ctx.logger.info('class updated', { id });
      return { class: await resolved(ctx, row) };
    });

    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        // Enrollments cascade-delete via the FK.
        const rows = await t.query<{ id: string }>('DELETE FROM classes__class WHERE id = $1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('class not found');
        t.emit('classes.class.deleted', 1, { id: rows[0].id });
        return rows[0].id;
      });
      ctx.logger.info('class deleted', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    // Enroll a student — enforces capacity + no duplicates, atomically.
    reg.onRequest('enroll', 1, async (payload, ctx) => {
      const classId = String((payload as { id?: unknown }).id ?? '').trim();
      if (!classId) throw new Error('id is required');
      const parsed = EnrollStudentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId is required');
      const studentId = parsed.data.studentId;

      await ctx.tx(async (t) => {
        const cls = await t.query<{ capacity: number }>('SELECT capacity FROM classes__class WHERE id = $1', [classId]);
        if (!cls[0]) throw new Error('class not found');
        const dup = await t.query('SELECT 1 FROM classes__class_student WHERE class_id = $1 AND student_id = $2', [classId, studentId]);
        if (dup.length) throw new Error('student already enrolled');
        const count = await t.query<{ c: number }>('SELECT count(*)::int AS c FROM classes__class_student WHERE class_id = $1', [classId]);
        if (Number(count[0].c) >= cls[0].capacity) throw new Error('class is full');
        await t.query('INSERT INTO classes__class_student (class_id, student_id) VALUES ($1, $2)', [classId, studentId]);
        t.emit('classes.class.enrolled', 1, { classId, studentId });
      });
      ctx.logger.info('student enrolled', { classId, studentId });
      return { classId, studentId, enrolled: true };
    });

    reg.onRequest('unenroll', 1, async (payload, ctx) => {
      const classId = String((payload as { id?: unknown }).id ?? '').trim();
      const studentId = String((payload as { studentId?: unknown }).studentId ?? '').trim();
      if (!classId || !studentId) throw new Error('id and studentId are required');
      await ctx.tx(async (t) => {
        const rows = await t.query('DELETE FROM classes__class_student WHERE class_id = $1 AND student_id = $2 RETURNING student_id', [classId, studentId]);
        if (!rows.length) throw new Error('student not enrolled');
        t.emit('classes.class.unenrolled', 1, { classId, studentId });
      });
      ctx.logger.info('student unenrolled', { classId, studentId });
      return { classId, studentId, unenrolled: true };
    });

    // Roster: enrolled students with names resolved via students.list (no getById there).
    reg.onRequest('getStudents', 1, async (payload, ctx) => {
      const classId = String((payload as { id?: unknown }).id ?? '').trim();
      if (!classId) throw new Error('id is required');
      const rows = await ctx.db.query<{ student_id: string; enrolled_at: string }>(
        'SELECT student_id, enrolled_at::text AS enrolled_at FROM classes__class_student WHERE class_id = $1 ORDER BY enrolled_at',
        [classId],
      );
      const res = await ctx.request('students', 'list', 1, {});
      const list = (res.ok ? ((res.payload as { students?: Array<{ id: string; name: string; email: string }> }).students ?? []) : []);
      const byId = new Map(list.map((s) => [String(s.id), s]));
      const students: EnrolledStudent[] = rows.map((r) => {
        const s = byId.get(String(r.student_id));
        return { id: r.student_id, name: s?.name ?? null, email: s?.email ?? null, enrolled_at: r.enrolled_at };
      });
      return { students };
    });

    // Total teaching hours for a teacher across [from, to]: for each of the
    // teacher's classes, hours_per_week × (weeks the class is active within the
    // period). Weeks = overlap days / 7 (never negative). Used by the Teacher
    // Payments plugin over the bus — no cross-plugin import, no FK.
    reg.onRequest('getTotalHoursByTeacher', 1, async (payload, ctx) => {
      const parsed = GetTotalHoursByTeacherSchema.safeParse(payload);
      if (!parsed.success) throw new Error('teacherId, from and to are required');
      const { teacherId, from, to } = parsed.data;
      const rows = await ctx.db.query<{ total_hours: number }>(
        `SELECT COALESCE(SUM(
                  hours_per_week::numeric
                  * GREATEST(0, (LEAST(end_date, $3::date) - GREATEST(start_date, $2::date)))::numeric
                  / 7.0
                ), 0)::float8 AS total_hours
           FROM classes__class
          WHERE teacher_id = $1`,
        [teacherId, from, to],
      );
      return { teacherId, from, to, totalHours: rows[0]?.total_hours ?? 0 };
    });

    reg.onEvent('classes.class.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: class.created', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default classes;
