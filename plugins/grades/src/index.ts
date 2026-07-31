import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  GradeResponse,
  CreateGradeSchema,
  UpdateGradeSchema,
  BulkGradeSchema,
} from '@eduscola/contracts';

/**
 * Grades — assessment marks per student, per class.
 *
 * The most resolution-heavy module: for each grade it resolves the CLASS name
 * and (through the class) the COURSE name, the STUDENT name, and the grade's
 * TEACHER name — all over the bus, all deduped per request. It imports no other
 * plugin and holds no cross-plugin DB FK. `classes.getById` already returns the
 * course name, so one call to Classes yields both className and courseName.
 *
 * Isolation is by SCHEMA: rows live in t_<tenant>.grades__grade.
 */

interface GradeRow {
  id: string;
  class_id: string;
  student_id: string;
  value: number;
  type: string | null;
  coefficient: number;
  date: string;
  teacher_id: string | null;
  category: 'cc' | 'exam' | 'rattrapage' | 'project';
  academic_year_id: string | null;
  created_at: string;
  updated_at: string;
}

const COLUMNS = `id, class_id, student_id, value::float8 AS value, type, category,
  coefficient::float8 AS coefficient, date::text AS date, teacher_id,
  academic_year_id::text AS academic_year_id, created_at, updated_at`;

/**
 * The tenant's active academic year, best-effort over the bus. Used as the
 * default year when a create payload omits academicYearId. A missing scheduling
 * plugin (or a tenant with no years) yields null — the row is created
 * un-scoped rather than failing.
 */
async function resolveActiveYearId(ctx: PluginExecutionContext): Promise<string | null> {
  const res = await ctx.request('scheduling', 'getActiveYear', 1, {});
  const year = res.ok ? (res.payload as { year?: { id?: unknown } }).year : null;
  return year?.id != null ? String(year.id) : null;
}

/**
 * Resolve every cross-module name for a set of grade rows, deduped: each unique
 * class and teacher is fetched once, and the student list is fetched once.
 */
async function resolveGrades(ctx: PluginExecutionContext, rows: GradeRow[]): Promise<GradeResponse[]> {
  const classInfo = new Map<string, { className: string | null; courseName: string | null }>();
  for (const id of new Set(rows.map((r) => r.class_id))) {
    const res = await ctx.request('classes', 'getById', 1, { id });
    const cls = res.ok ? (res.payload as { class?: { name?: string; course_name?: string | null } }).class : null;
    classInfo.set(id, { className: cls?.name ?? null, courseName: cls?.course_name ?? null });
  }

  const teacherNames = new Map<string, string | null>();
  for (const id of new Set(rows.map((r) => r.teacher_id).filter((x): x is string => !!x))) {
    const res = await ctx.request('teachers', 'getById', 1, { id });
    teacherNames.set(id, res.ok ? ((res.payload as { teacher?: { name?: string } }).teacher?.name ?? null) : null);
  }

  const studentNames = new Map<string, string>();
  const sres = await ctx.request('students', 'list', 1, {});
  if (sres.ok) {
    for (const s of (sres.payload as { students?: Array<{ id: string; name: string }> }).students ?? []) {
      studentNames.set(String(s.id), s.name);
    }
  }

  return rows.map((r) => ({
    id: r.id,
    class_id: r.class_id,
    student_id: r.student_id,
    value: r.value,
    type: r.type,
    category: r.category,
    coefficient: r.coefficient,
    date: r.date,
    teacher_id: r.teacher_id,
    class_name: classInfo.get(r.class_id)?.className ?? null,
    course_name: classInfo.get(r.class_id)?.courseName ?? null,
    student_name: studentNames.get(String(r.student_id)) ?? null,
    teacher_name: r.teacher_id ? teacherNames.get(r.teacher_id) ?? null : null,
    academic_year_id: r.academic_year_id ?? null,
    created_at: r.created_at,
    updated_at: r.updated_at,
  }));
}

const grades: PluginModule = {
  manifest: {
    id: 'grades',
    name: 'Grades',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'grades' },
    publishes: [
      { type: 'grades.grade.created', version: 1 },
      { type: 'grades.grade.updated', version: 1 },
      { type: 'grades.grade.deleted', version: 1 },
    ],
    subscribes: ['grades.grade.created.v1'],
    rpc: [
      { operation: 'list', version: 1 },
      { operation: 'create', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'update', version: 1 },
      { operation: 'delete', version: 1 },
      { operation: 'bulkCreate', version: 1 },
      { operation: 'getByClass', version: 1 },
      { operation: 'getByStudent', version: 1 },
    ],
    entitlement: 'grades',
    migrations: [
      // 0002 below is ADDITIVE (never edit an applied migration).
      {
        id: '0001_grade',
        up: `CREATE TABLE IF NOT EXISTS grades__grade (
               id          BIGSERIAL PRIMARY KEY,
               class_id    TEXT NOT NULL,
               student_id  TEXT NOT NULL,
               value       NUMERIC NOT NULL,
               type        TEXT,
               coefficient NUMERIC NOT NULL DEFAULT 1,
               date        TIMESTAMPTZ NOT NULL DEFAULT now(),
               teacher_id  TEXT,
               created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
               updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
             );`,
      },
      {
        id: '0002_grade_category',
        up: `ALTER TABLE grades__grade ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'cc';`,
        down: `ALTER TABLE grades__grade DROP COLUMN IF EXISTS category;`,
      },
      {
        // The academic year a grade belongs to (matches scheduling__academic_year
        // ids). Already present on Prisma-migrated tenants; declared here for
        // runtime-provisioned ones. Indexed because year-scoped lists scan it.
        id: '0003_grade_academic_year',
        up: `
          ALTER TABLE grades__grade ADD COLUMN IF NOT EXISTS academic_year_id TEXT;
          CREATE INDEX IF NOT EXISTS idx_grades__grade_academic_year ON grades__grade (academic_year_id);`,
        down: `ALTER TABLE grades__grade DROP COLUMN IF EXISTS academic_year_id;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    const fetchRow = (ctx: PluginExecutionContext, id: string) =>
      ctx.db.query<GradeRow>(`SELECT ${COLUMNS} FROM grades__grade WHERE id = $1`, [id]).then((r) => r[0] ?? null);

    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateGradeSchema.safeParse(payload);
      if (!parsed.success) throw new Error('classId, studentId and value are required');
      const g = parsed.data;
      const academicYearId = payload.academicYearId != null ? String(payload.academicYearId).trim() || null : await resolveActiveYearId(ctx);
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO grades__grade (class_id, student_id, value, type, category, coefficient, date, teacher_id, academic_year_id)
           VALUES ($1,$2,$3,$4,COALESCE($5,'cc'),COALESCE($6,1),COALESCE($7::timestamptz, now()),$8,$9) RETURNING id`,
          [g.classId, g.studentId, g.value, g.type ?? null, g.category ?? null, g.coefficient ?? null, g.date ?? null, g.teacherId ?? null, academicYearId],
        );
        t.emit('grades.grade.created', 1, { id: rows[0].id, classId: g.classId, studentId: g.studentId });
        return rows[0].id;
      });
      const row = await fetchRow(ctx, id);
      ctx.logger.info('grade created', { id });
      return { grade: (await resolveGrades(ctx, [row]))[0] };
    });

    // Bulk entry: many grades for one class in a single transaction.
    reg.onRequest('bulkCreate', 1, async (payload, ctx) => {
      const parsed = BulkGradeSchema.safeParse(payload);
      if (!parsed.success) throw new Error('classId and a non-empty grades array are required');
      const b = parsed.data;
      const academicYearId = payload.academicYearId != null ? String(payload.academicYearId).trim() || null : await resolveActiveYearId(ctx);
      const ids = await ctx.tx(async (t) => {
        const out: string[] = [];
        for (const item of b.grades) {
          const rows = await t.query<{ id: string }>(
            `INSERT INTO grades__grade (class_id, student_id, value, type, category, coefficient, teacher_id, academic_year_id)
             VALUES ($1,$2,$3,$4,COALESCE($5,'cc'),COALESCE($6,1),$7,$8) RETURNING id`,
            [b.classId, item.studentId, item.value, b.type ?? null, b.category ?? null, item.coefficient ?? null, b.teacherId ?? null, academicYearId],
          );
          t.emit('grades.grade.created', 1, { id: rows[0].id, classId: b.classId, studentId: item.studentId });
          out.push(rows[0].id);
        }
        return out;
      });
      const rows = (
        await Promise.all(ids.map((id) => fetchRow(ctx, id)))
      ).filter((r): r is GradeRow => !!r);
      ctx.logger.info('grades bulk-created', { count: ids.length, classId: b.classId });
      return { grades: await resolveGrades(ctx, rows), count: ids.length };
    });

    reg.onRequest('list', 1, async (payload, ctx) => {
      const academicYearId = (payload as { academicYearId?: unknown }).academicYearId;
      const yearId = academicYearId != null ? String(academicYearId).trim() : '';
      const where = yearId ? 'WHERE academic_year_id = $1' : '';
      const rows = await ctx.db.query<GradeRow>(`SELECT ${COLUMNS} FROM grades__grade ${where} ORDER BY id DESC`, yearId ? [yearId] : []);
      return { grades: await resolveGrades(ctx, rows) };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchRow(ctx, id);
      if (!row) return { grade: null };
      return { grade: (await resolveGrades(ctx, [row]))[0] };
    });

    reg.onRequest('getByClass', 1, async (payload, ctx) => {
      const classId = String((payload as { classId?: unknown }).classId ?? '').trim();
      if (!classId) throw new Error('classId is required');
      const academicYearId = (payload as { academicYearId?: unknown }).academicYearId;
      const yearId = academicYearId != null ? String(academicYearId).trim() : '';
      const where = yearId ? 'WHERE class_id = $1 AND academic_year_id = $2' : 'WHERE class_id = $1';
      const rows = await ctx.db.query<GradeRow>(
        `SELECT ${COLUMNS} FROM grades__grade ${where} ORDER BY id DESC`,
        yearId ? [classId, yearId] : [classId],
      );
      return { grades: await resolveGrades(ctx, rows) };
    });

    reg.onRequest('getByStudent', 1, async (payload, ctx) => {
      const studentId = String((payload as { studentId?: unknown }).studentId ?? '').trim();
      if (!studentId) throw new Error('studentId is required');
      const academicYearId = (payload as { academicYearId?: unknown }).academicYearId;
      const yearId = academicYearId != null ? String(academicYearId).trim() : '';
      const where = yearId ? 'WHERE student_id = $1 AND academic_year_id = $2' : 'WHERE student_id = $1';
      const rows = await ctx.db.query<GradeRow>(
        `SELECT ${COLUMNS} FROM grades__grade ${where} ORDER BY id DESC`,
        yearId ? [studentId, yearId] : [studentId],
      );
      return { grades: await resolveGrades(ctx, rows) };
    });

    reg.onRequest('update', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateGradeSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required');
      const p = parsed.data;
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE grades__grade
              SET class_id    = COALESCE($2, class_id),
                  student_id  = COALESCE($3, student_id),
                  value       = COALESCE($4, value),
                  type        = CASE WHEN $5::boolean THEN $6 ELSE type END,
                  coefficient = COALESCE($7, coefficient),
                  date        = COALESCE($8::timestamptz, date),
                  teacher_id  = CASE WHEN $9::boolean THEN $10 ELSE teacher_id END,
                  category    = COALESCE($11, category),
                  updated_at  = now()
            WHERE id = $1
          RETURNING id`,
          [
            id,
            p.classId ?? null,
            p.studentId ?? null,
            p.value ?? null,
            p.type !== undefined,
            p.type ?? null,
            p.coefficient ?? null,
            p.date ?? null,
            p.teacherId !== undefined,
            p.teacherId ?? null,
            p.category ?? null,
          ],
        );
        if (!rows[0]) throw new Error('grade not found');
        t.emit('grades.grade.updated', 1, { id });
      });
      const row = await fetchRow(ctx, id);
      ctx.logger.info('grade updated', { id });
      return { grade: (await resolveGrades(ctx, [row]))[0] };
    });

    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM grades__grade WHERE id = $1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('grade not found');
        t.emit('grades.grade.deleted', 1, { id: rows[0].id });
        return rows[0].id;
      });
      ctx.logger.info('grade deleted', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    reg.onEvent('grades.grade.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: grade.created', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default grades;
