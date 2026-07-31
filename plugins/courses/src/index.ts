import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  CourseResponse,
  CreateCourseSchema,
  UpdateCourseSchema,
} from '@eduscola/contracts';

/**
 * Courses — a CRUD business plugin with CROSS-MODULE resolution.
 *
 * A course may reference a teacher by id. Courses does NOT import the Teachers
 * plugin and holds no DB foreign key to it; instead it resolves the teacher's
 * name at read time over the bus (ctx.request('teachers','getById',...)). If the
 * teacher is missing or the Teachers plugin isn't enabled for the tenant, the
 * name simply resolves to null — loose coupling, exactly like two microservices.
 *
 * Isolation is by SCHEMA, like Students/Teachers: rows live in
 * t_<tenant>.courses__course; no tenant_id column is needed.
 */

/** Raw DB row shape (credits cast to float8 → JS number in SQL). */
interface CourseRow {
  id: string;
  name: string;
  code: string;
  description: string | null;
  credits: number;
  teacher_id: string | null;
  program_id: string | null;
  module_id: string | null;
  academic_year_id: string | null;
  created_at: string;
  updated_at: string;
}

/** The tenant's active academic year, best-effort over the bus (see programs). */
async function resolveActiveYearId(ctx: PluginExecutionContext): Promise<string | null> {
  const res = await ctx.request('scheduling', 'getActiveYear', 1, {});
  const year = res.ok ? (res.payload as { year?: { id?: unknown } }).year : null;
  return year?.id != null ? String(year.id) : null;
}

/** Resolve a teacher's name over the bus. Best-effort: null if unresolvable. */
async function resolveTeacherName(
  ctx: PluginExecutionContext,
  teacherId: string | null,
): Promise<string | null> {
  if (!teacherId) return null;
  const res = await ctx.request('teachers', 'getById', 1, { id: teacherId });
  if (!res.ok) return null;
  const teacher = (res.payload as { teacher?: { name?: string } } | undefined)?.teacher;
  return teacher?.name ?? null;
}

const toResponse = (row: CourseRow, teacherName: string | null): CourseResponse => ({
  id: row.id,
  name: row.name,
  code: row.code,
  description: row.description,
  credits: row.credits,
  teacher_id: row.teacher_id,
  teacher_name: teacherName,
  program_id: row.program_id,
  module_id: row.module_id,
  academic_year_id: row.academic_year_id ?? null,
  created_at: row.created_at,
  updated_at: row.updated_at,
});

const COLUMNS =
  'id, name, code, description, credits::float8 AS credits, teacher_id, program_id, module_id, academic_year_id::text AS academic_year_id, created_at, updated_at';

const courses: PluginModule = {
  manifest: {
    id: 'courses',
    name: 'Courses',
    version: '0.1.0',
    dependencies: [], // teachers is resolved best-effort over the bus, not required
    data: { namespace: 'courses' },
    publishes: [
      { type: 'courses.course.created', version: 1 },
      { type: 'courses.course.updated', version: 1 },
      { type: 'courses.course.deleted', version: 1 },
    ],
    subscribes: ['courses.course.created.v1'],
    rpc: [
      { operation: 'list', version: 1 },
      { operation: 'create', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'update', version: 1 },
      { operation: 'delete', version: 1 },
      { operation: 'getCountByProgram', version: 1 },
      { operation: 'getCountByModule', version: 1 },
    ],
    entitlement: 'courses',
    migrations: [
      {
        id: '0001_course',
        up: `CREATE TABLE IF NOT EXISTS courses__course (
               id          BIGSERIAL PRIMARY KEY,
               name        TEXT NOT NULL,
               code        TEXT NOT NULL,
               description TEXT,
               credits     NUMERIC NOT NULL DEFAULT 0,
               teacher_id  TEXT,
               created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
               updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
             );`,
      },
      {
        // Optional link to a Program (Filière). No DB FK — cross-plugin reference.
        id: '0002_course_program',
        up: `ALTER TABLE courses__course ADD COLUMN IF NOT EXISTS program_id TEXT;`,
      },
      {
        // Optional link to a Module (UE). No DB FK — cross-plugin reference.
        id: '0003_course_module',
        up: `ALTER TABLE courses__course ADD COLUMN IF NOT EXISTS module_id TEXT;`,
      },
      {
        // The academic year a course belongs to (matches scheduling__academic_year
        // ids). Already present on Prisma-migrated tenants; declared here for
        // runtime-provisioned ones. Indexed because year-scoped lists scan it.
        id: '0004_course_academic_year',
        up: `
          ALTER TABLE courses__course ADD COLUMN IF NOT EXISTS academic_year_id TEXT;
          CREATE INDEX IF NOT EXISTS idx_courses__course_academic_year ON courses__course (academic_year_id);`,
        down: `ALTER TABLE courses__course DROP COLUMN IF EXISTS academic_year_id;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    // Create a course, then announce it. Teacher name is resolved AFTER commit
    // (a bus call must never run inside the DB transaction).
    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateCourseSchema.safeParse(payload);
      if (!parsed.success) throw new Error('name, code and credits are required');
      const { name, code, description, credits, teacherId, programId, moduleId } = parsed.data;
      const academicYearId = payload.academicYearId != null ? String(payload.academicYearId).trim() || null : await resolveActiveYearId(ctx);

      const row = await ctx.tx(async (t) => {
        const rows = await t.query<CourseRow>(
          `INSERT INTO courses__course (name, code, description, credits, teacher_id, program_id, module_id, academic_year_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${COLUMNS}`,
          [name.trim(), code.trim(), description?.trim() ?? null, credits, teacherId ?? null, programId ?? null, moduleId ?? null, academicYearId],
        );
        const created = rows[0];
        t.emit('courses.course.created', 1, { id: created.id, name: created.name, code: created.code });
        return created;
      });
      const teacherName = await resolveTeacherName(ctx, row.teacher_id);
      ctx.logger.info('course created', { id: row.id, teacher_id: row.teacher_id });
      return { course: toResponse(row, teacherName) };
    });

    // List this tenant's courses (newest first), optionally year-scoped, resolving each unique teacher once.
    reg.onRequest('list', 1, async (payload, ctx) => {
      const academicYearId = (payload as { academicYearId?: unknown }).academicYearId;
      const params: unknown[] = [];
      const where: string[] = [];
      if (academicYearId != null && String(academicYearId).trim()) {
        params.push(String(academicYearId));
        where.push(`academic_year_id = $${params.length}`);
      }
      const rows = await ctx.db.query<CourseRow>(
        `SELECT ${COLUMNS} FROM courses__course ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC`,
        params,
      );
      const names = new Map<string, string | null>();
      for (const id of new Set(rows.map((r) => r.teacher_id).filter((x): x is string => !!x))) {
        names.set(id, await resolveTeacherName(ctx, id));
      }
      const courses = rows.map((r) => toResponse(r, r.teacher_id ? names.get(r.teacher_id) ?? null : null));
      return { courses };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<CourseRow>(
        `SELECT ${COLUMNS} FROM courses__course WHERE id = $1`,
        [id],
      );
      const row = rows[0];
      if (!row) return { course: null };
      return { course: toResponse(row, await resolveTeacherName(ctx, row.teacher_id)) };
    });

    // Patch a course (only provided fields), then announce it.
    reg.onRequest('update', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateCourseSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required');
      const p = parsed.data;

      const row = await ctx.tx(async (t) => {
        const rows = await t.query<CourseRow>(
          `UPDATE courses__course
              SET name        = COALESCE($2, name),
                  code        = COALESCE($3, code),
                  description = CASE WHEN $4::boolean THEN $5 ELSE description END,
                  credits     = COALESCE($6, credits),
                  teacher_id  = CASE WHEN $7::boolean THEN $8 ELSE teacher_id END,
                  program_id  = CASE WHEN $9::boolean THEN $10 ELSE program_id END,
                  module_id   = CASE WHEN $11::boolean THEN $12 ELSE module_id END,
                  updated_at  = now()
            WHERE id = $1
          RETURNING ${COLUMNS}`,
          [
            id,
            p.name ?? null,
            p.code ?? null,
            p.description !== undefined,
            p.description ?? null,
            p.credits ?? null,
            p.teacherId !== undefined,
            p.teacherId ?? null,
            p.programId !== undefined,
            p.programId ?? null,
            p.moduleId !== undefined,
            p.moduleId ?? null,
          ],
        );
        const updated = rows[0];
        if (!updated) throw new Error('course not found');
        t.emit('courses.course.updated', 1, { id: updated.id, name: updated.name, code: updated.code });
        return updated;
      });
      const teacherName = await resolveTeacherName(ctx, row.teacher_id);
      ctx.logger.info('course updated', { id: row.id });
      return { course: toResponse(row, teacherName) };
    });

    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          'DELETE FROM courses__course WHERE id = $1 RETURNING id',
          [id],
        );
        const rowDel = rows[0];
        if (!rowDel) throw new Error('course not found');
        t.emit('courses.course.deleted', 1, { id: rowDel.id });
        return rowDel.id;
      });
      ctx.logger.info('course deleted', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    // Count courses linked to a given program (used by the Programs plugin over the bus).
    reg.onRequest('getCountByProgram', 1, async (payload, ctx) => {
      const programId = String((payload as { programId?: unknown }).programId ?? '').trim();
      if (!programId) return { count: 0 };
      const rows = await ctx.db.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM courses__course WHERE program_id = $1',
        [programId],
      );
      return { count: rows[0]?.count ?? 0 };
    });

    // Count courses linked to a given module (used by the Modules plugin over the bus).
    reg.onRequest('getCountByModule', 1, async (payload, ctx) => {
      const moduleId = String((payload as { moduleId?: unknown }).moduleId ?? '').trim();
      if (!moduleId) return { count: 0 };
      const rows = await ctx.db.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM courses__course WHERE module_id = $1',
        [moduleId],
      );
      return { count: rows[0]?.count ?? 0 };
    });

    // Consume our own created event — proof the backbone delivers it.
    reg.onEvent('courses.course.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: course.created', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default courses;
