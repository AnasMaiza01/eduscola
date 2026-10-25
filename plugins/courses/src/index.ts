import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  CourseResponse,
  CourseTeacherRef,
  CreateCourseSchema,
  UpdateCourseSchema,
  GetCoursesSchema,
  zodMessage,
  DEMO_MARKERS,
  StatsMetaSchema,
} from '@eduscola/contracts';

/**
 * Courses — a CRUD business plugin with CROSS-MODULE resolution.
 *
 * A course may reference teachers by id. Courses does NOT import the Teachers
 * plugin and holds no DB foreign key to it; instead it resolves their names at
 * read time over the bus (ctx.request('teachers',...)). If a teacher is missing
 * or the Teachers plugin isn't enabled for the tenant, the name simply resolves
 * to null — loose coupling, exactly like two microservices.
 *
 * **A course is taught by a SET of teachers (0..N)**, held in
 * `courses__course_teacher` — which is the ONE source of truth for the answer.
 * The legacy scalar `courses__course.teacher_id` is kept in sync as the FIRST
 * member of that set (never read back as the authority) so that the many
 * single-teacher consumers — the fiche-matière PDF, the timetable, importers —
 * keep showing a name instead of null. It is not dropped because a DROP in the
 * Prisma template align diff makes `scripts/prisma-migrate-tenants.sh` refuse,
 * which stalls every deploy (prisma/README.md).
 *
 * Isolation is by SCHEMA, like Students/Teachers: rows live in
 * t_<tenant>.courses__course; no tenant_id column is needed.
 */

/** Minimal query surface shared by `ctx.db` and a `ctx.tx` transaction handle. */
type Querier = { query<T>(sql: string, params?: unknown[]): Promise<T[]> };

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
  hours_per_week: number | null;
  type: string | null;
  coefficient: number | null;
  academic_year_id: string | null;
  semester: string | null;
  level: string | null;
  heures_cours: number | null;
  heures_tp: number | null;
  heures_projet: number | null;
  heures_travail_personnel: number | null;
  regime: string | null;
  objectives: string | null;
  learning_outcomes: string | null;
  teaching_methods: string | null;
  bibliography: string | null;
  created_at: string;
  updated_at: string;
}

/** Cross-module names resolved over the bus at read time (module + its program). */
interface ResolvedNames {
  moduleName: string | null;
  programName: string | null;
}

/** The tenant's active academic year, best-effort over the bus (see programs). */
async function resolveActiveYearId(ctx: PluginExecutionContext): Promise<string | null> {
  const res = await ctx.request('scheduling', 'getActiveYear', 1, {});
  const year = res.ok ? (res.payload as { year?: { id?: unknown } }).year : null;
  return year?.id != null ? String(year.id) : null;
}

/** Resolve one teacher's name over the bus. Best-effort: null if unresolvable. */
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

/**
 * Names for a SET of teacher ids, best-effort (an id that resolves to nothing
 * keeps its place with `name: null`, exactly as a dangling `teacher_id` did —
 * the teachers plugin hard-deletes, so links do go stale).
 *
 * The teachers plugin has no bulk `getByIds`, so there are two ways to ask and
 * the cheaper one depends on how many are wanted: one `getById` per id, or a
 * single unfiltered `list`. Once a course list spans more than a couple of
 * distinct teachers the per-id loop is a sequential N+1 over the bus — with
 * 240 teachers on the largest tenant that is 240 round-trips for one
 * `GET /courses` — so past a small threshold this asks `list` once instead and
 * falls back to `getById` only for ids that list did not return.
 */
async function resolveTeacherNames(
  ctx: PluginExecutionContext,
  teacherIds: string[],
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const unique = [...new Set(teacherIds)];
  if (unique.length === 0) return out;

  if (unique.length > 2) {
    const res = await ctx.request('teachers', 'list', 1, {});
    if (res.ok) {
      const all = (res.payload as { teachers?: { id?: unknown; name?: unknown }[] } | undefined)?.teachers ?? [];
      const byId = new Map(all.map((t) => [String(t.id), t.name == null ? null : String(t.name)]));
      for (const id of unique) if (byId.has(id)) out.set(id, byId.get(id) ?? null);
    }
  }
  for (const id of unique) {
    if (!out.has(id)) out.set(id, await resolveTeacherName(ctx, id));
  }
  return out;
}

/**
 * Resolve a module's name + its program's name over the bus. One call to
 * modules.getById returns both (ModuleResponse carries programName). This is a
 * leaf call — the modules plugin does NOT resolve courses back, so there is no
 * bus cycle (unlike programs.getById → modules.getByProgram → programs.getById).
 */
async function resolveModuleNames(ctx: PluginExecutionContext, moduleId: string | null): Promise<{ moduleName: string | null; programName: string | null }> {
  if (!moduleId) return { moduleName: null, programName: null };
  const res = await ctx.request('modules', 'getById', 1, { id: moduleId });
  if (!res.ok) return { moduleName: null, programName: null };
  const mod = (res.payload as { module?: { name?: string; programName?: string | null } | null } | undefined)?.module;
  return { moduleName: mod?.name ?? null, programName: mod?.programName ?? null };
}

/**
 * The teacher ids of each of `courseIds`, keyed by course id.
 *
 * `courses__course_teacher.course_id` is TEXT while `courses__course.id` is a
 * BIGSERIAL, hence the `::text` on every join between them.
 */
async function loadTeacherIds(db: Querier, courseIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (courseIds.length === 0) return out;
  const rows = await db.query<{ course_id: string; teacher_id: string }>(
    `SELECT course_id, teacher_id FROM courses__course_teacher
      WHERE course_id = ANY($1::text[])
      ORDER BY course_id, teacher_id`,
    [courseIds],
  );
  for (const r of rows) {
    const list = out.get(r.course_id);
    if (list) list.push(r.teacher_id);
    else out.set(r.course_id, [r.teacher_id]);
  }
  return out;
}

/**
 * Put the legacy `courses__course.teacher_id` first, so `teachers[0]` — which
 * is what the back-compat `teacher_id`/`teacher_name` fields report — is the
 * teacher that was picked first rather than whichever id sorts lowest.
 */
function primaryFirst(ids: string[], primary: string | null): string[] {
  if (!primary || !ids.includes(primary)) return ids;
  return [primary, ...ids.filter((x) => x !== primary)];
}

/**
 * Replace a course's whole set of teachers. Idempotent, so the UI can send the
 * set it wants without diffing; an empty set clears it (a course may be taught
 * by nobody). Must run inside the caller's transaction alongside the
 * `courses__course.teacher_id` write that mirrors `ids[0]`.
 */
async function setCourseTeachers(t: Querier, courseId: string, ids: string[]): Promise<void> {
  await t.query(
    `DELETE FROM courses__course_teacher
      WHERE course_id = $1 AND NOT (teacher_id = ANY($2::text[]))`,
    [courseId, ids],
  );
  if (ids.length > 0) {
    await t.query(
      `INSERT INTO courses__course_teacher (course_id, teacher_id)
       SELECT $1, x FROM unnest($2::text[]) AS x
       ON CONFLICT DO NOTHING`,
      [courseId, ids],
    );
  }
}

/**
 * The teacher set a create/update payload asks for, or `undefined` for "leave
 * it alone". `teacherIds` wins when both spellings are sent, and the singular
 * `teacherId` is just a one-element set (`null` → clear), which is what keeps
 * every pre-existing caller — four assignment UIs, the Playwright seed, the
 * e2e suites — working unchanged.
 */
function requestedTeacherIds(p: {
  teacherIds?: string[];
  teacherId?: string | null;
}): string[] | undefined {
  const raw = p.teacherIds !== undefined
    ? p.teacherIds
    : p.teacherId !== undefined
      ? (p.teacherId ? [p.teacherId] : [])
      : undefined;
  if (raw === undefined) return undefined;
  return [...new Set(raw.map((x) => String(x).trim()).filter(Boolean))];
}

const toResponse = (row: CourseRow, resolved: ResolvedNames, teachers: CourseTeacherRef[]): CourseResponse => ({
  id: row.id,
  name: row.name,
  code: row.code,
  description: row.description,
  credits: row.credits,
  teachers,
  // Derived from the set, never read back off the column — one source of truth.
  teacher_id: teachers[0]?.id ?? null,
  teacher_name: teachers[0]?.name ?? null,
  program_id: row.program_id,
  module_id: row.module_id,
  module_name: resolved.moduleName,
  program_name: resolved.programName,
  hours_per_week: row.hours_per_week,
  type: row.type,
  coefficient: row.coefficient,
  academic_year_id: row.academic_year_id ?? null,
  semester: row.semester,
  level: row.level,
  heures_cours: row.heures_cours,
  heures_tp: row.heures_tp,
  heures_projet: row.heures_projet,
  heures_travail_personnel: row.heures_travail_personnel,
  regime: row.regime,
  objectives: row.objectives,
  learning_outcomes: row.learning_outcomes,
  teaching_methods: row.teaching_methods,
  bibliography: row.bibliography,
  created_at: row.created_at,
  updated_at: row.updated_at,
});

const COLUMNS =
  'id, name, code, description, credits::float8 AS credits, teacher_id, program_id, module_id, hours_per_week::float8 AS hours_per_week, type, coefficient::float8 AS coefficient, academic_year_id::text AS academic_year_id, ' +
  'semester, level, heures_cours::float8 AS heures_cours, heures_tp::float8 AS heures_tp, heures_projet::float8 AS heures_projet, heures_travail_personnel::float8 AS heures_travail_personnel, regime, ' +
  'objectives, learning_outcomes, teaching_methods, bibliography, created_at, updated_at';

/** Resolve module (+ its program) names for a set of rows, each unique id once. */
async function resolveNames(
  ctx: PluginExecutionContext,
  rows: CourseRow[],
): Promise<Map<string, ResolvedNames>> {
  const out = new Map<string, ResolvedNames>();
  for (const id of new Set(rows.map((r) => r.module_id).filter((x): x is string => !!x))) {
    out.set(id, await resolveModuleNames(ctx, id));
  }
  return out;
}

/**
 * The `teachers` array for ONE course, primary first — used by the paths that
 * return a single course (create/getById/update). List has its own batched
 * version so it does not re-ask per row.
 */
async function teachersOf(ctx: PluginExecutionContext, row: CourseRow): Promise<CourseTeacherRef[]> {
  const ids = primaryFirst((await loadTeacherIds(ctx.db, [row.id])).get(row.id) ?? [], row.teacher_id);
  const names = await resolveTeacherNames(ctx, ids);
  return ids.map((id) => ({ id, name: names.get(id) ?? null }));
}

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
      { operation: 'getCountsByModules', version: 1 },
      { operation: 'statsMeta', version: 1 },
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
      {
        // Academic hierarchy management (Phase 3): session metadata (hours per
        // week, type, coefficient — heures_cours/heures_tp/heures_projet already
        // exist on Prisma-migrated tenants) + soft-delete tombstone.
        id: '0005_course_management',
        up: `
          ALTER TABLE courses__course ADD COLUMN IF NOT EXISTS hours_per_week NUMERIC;
          ALTER TABLE courses__course ADD COLUMN IF NOT EXISTS type TEXT;
          ALTER TABLE courses__course ADD COLUMN IF NOT EXISTS coefficient NUMERIC;
          ALTER TABLE courses__course ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;`,
        down: `ALTER TABLE courses__course DROP COLUMN IF EXISTS hours_per_week, DROP COLUMN IF EXISTS type, DROP COLUMN IF EXISTS coefficient, DROP COLUMN IF EXISTS deleted_at;`,
      },
      {
        /**
         * Pédagogiques (Phase 30). semester/level/heures_cours/heures_tp/
         * heures_projet/heures_travail_personnel/regime already exist on every
         * CURRENT tenant (iteam fidelity columns that reached every schema via a
         * past `prisma:migrate:tenants` additive sync — but were never in this
         * manifest, so a brand-new tenant provisioned before this migration
         * lacked them). Declaring them here (idempotent) is what makes them
         * actually reach a NEW tenant at provision time, and this plugin can now
         * finally SELECT/bind them (previously present in the DB but invisible
         * to every RPC). objectives/learning_outcomes/teaching_methods/
         * bibliography are genuinely new — the "fiche matière" fields.
         */
        id: '0006_course_pedagogiques',
        up: `
          ALTER TABLE courses__course
            ADD COLUMN IF NOT EXISTS semester                 TEXT,
            ADD COLUMN IF NOT EXISTS level                     TEXT,
            ADD COLUMN IF NOT EXISTS heures_cours               NUMERIC,
            ADD COLUMN IF NOT EXISTS heures_tp                  NUMERIC,
            ADD COLUMN IF NOT EXISTS heures_projet               NUMERIC,
            ADD COLUMN IF NOT EXISTS heures_travail_personnel    NUMERIC,
            ADD COLUMN IF NOT EXISTS regime                    TEXT,
            ADD COLUMN IF NOT EXISTS objectives                TEXT,
            ADD COLUMN IF NOT EXISTS learning_outcomes          TEXT,
            ADD COLUMN IF NOT EXISTS teaching_methods           TEXT,
            ADD COLUMN IF NOT EXISTS bibliography               TEXT;`,
        down: `
          ALTER TABLE courses__course
            DROP COLUMN IF EXISTS bibliography,
            DROP COLUMN IF EXISTS teaching_methods,
            DROP COLUMN IF EXISTS learning_outcomes,
            DROP COLUMN IF EXISTS objectives,
            DROP COLUMN IF EXISTS regime,
            DROP COLUMN IF EXISTS heures_travail_personnel,
            DROP COLUMN IF EXISTS heures_projet,
            DROP COLUMN IF EXISTS heures_tp,
            DROP COLUMN IF EXISTS heures_cours,
            DROP COLUMN IF EXISTS level,
            DROP COLUMN IF EXISTS semester;`,
      },
      {
        // iteam parity (database-parity-report.md §C.2): a course may have
        // several teachers, independent of any class. Cross-plugin reference
        // (teachers is a different plugin) — plain columns, no FK, matching
        // this schema's convention for cross-plugin references.
        id: '0007_course_teacher',
        up: `
          CREATE TABLE IF NOT EXISTS courses__course_teacher (
            course_id  TEXT NOT NULL,
            teacher_id TEXT NOT NULL,
            PRIMARY KEY (course_id, teacher_id)
          );`,
        down: `DROP TABLE IF EXISTS courses__course_teacher;`,
      },
      {
        /**
         * Put 0007's table to work. It was created for iteam parity and then
         * read by nothing at all for months, while every read and write kept
         * using the single scalar `courses__course.teacher_id` — so this
         * backfills the set from that column and indexes the reverse lookup.
         *
         * The reverse direction — "which courses does this teacher teach" — is
         * asked on EVERY scoped request (ScopeService builds a teacher's course
         * authority from `courses.list { teacherId }`), and the composite PK
         * only indexes the `course_id` prefix, so without this index that
         * lookup is a sequential scan per request.
         */
        id: '0008_course_teacher_backfill',
        up: `
          CREATE INDEX IF NOT EXISTS idx_courses__course_teacher_teacher
            ON courses__course_teacher (teacher_id);
          INSERT INTO courses__course_teacher (course_id, teacher_id)
          SELECT id::text, teacher_id FROM courses__course WHERE teacher_id IS NOT NULL
          ON CONFLICT DO NOTHING;`,
        down: `DROP INDEX IF EXISTS idx_courses__course_teacher_teacher;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    /**
     * Statistics: names for the given ids, plus the demo world's ids — rows the
     * demo seeder created, recognised by its own markers (`DEMO-` code or
     * `[DEMO]` name prefix), never by resemblance.
     */
    reg.onRequest('statsMeta', 1, async (payload, ctx) => {
      const { ids } = StatsMetaSchema.parse(payload ?? {});
      const named = ids.length
        ? await ctx.db.query<{ id: string; name: string }>(
            'SELECT id::text AS id, name FROM courses__course WHERE id::text = ANY($1::text[])', [ids],
          )
        : [];
      const demo = await ctx.db.query<{ id: string }>(
        'SELECT id::text AS id FROM courses__course WHERE code LIKE $1 OR name LIKE $2',
        [`${DEMO_MARKERS.codePrefix}%`, `${DEMO_MARKERS.namePrefix}%`],
      );
      return { names: Object.fromEntries(named.map((r) => [r.id, r.name])), demoIds: demo.map((r) => r.id) };
    });

    // Create a course, then announce it. Teacher name is resolved AFTER commit
    // (a bus call must never run inside the DB transaction).
    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateCourseSchema.safeParse(payload);
      if (!parsed.success) throw new Error(zodMessage(parsed.error, 'name, code and credits are required'));
      const {
        name, code, description, credits, programId, moduleId, hoursPerWeek, type, coefficient,
        semester, level, heuresCours, heuresTp, heuresProjet, heuresTravailPersonnel, regime,
        objectives, learningOutcomes, teachingMethods, bibliography,
      } = parsed.data;
      // null = permanent (every year); omitted = the active year; string = that year.
      const academicYearId =
        payload.academicYearId === null ? null : payload.academicYearId != null ? String(payload.academicYearId).trim() || null : await resolveActiveYearId(ctx);
      // The set the caller asked for; a bare `teacherId` is a one-element set.
      const teacherIds = requestedTeacherIds(parsed.data) ?? [];

      const row = await ctx.tx(async (t) => {
        const rows = await t.query<CourseRow>(
          `INSERT INTO courses__course (
             name, code, description, credits, teacher_id, program_id, module_id, hours_per_week, type, coefficient, academic_year_id,
             semester, level, heures_cours, heures_tp, heures_projet, heures_travail_personnel, regime,
             objectives, learning_outcomes, teaching_methods, bibliography
           )
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING ${COLUMNS}`,
          [
            name.trim(), code.trim(), description?.trim() ?? null, credits, teacherIds[0] ?? null, programId ?? null, moduleId ?? null, hoursPerWeek ?? null, type ?? null, coefficient ?? null, academicYearId,
            semester ?? null, level ?? null, heuresCours ?? null, heuresTp ?? null, heuresProjet ?? null, heuresTravailPersonnel ?? null, regime ?? null,
            objectives ?? null, learningOutcomes ?? null, teachingMethods ?? null, bibliography ?? null,
          ],
        );
        const created = rows[0];
        await setCourseTeachers(t, created.id, teacherIds);
        t.emit('courses.course.created', 1, { id: created.id, name: created.name, code: created.code });
        return created;
      });
      const [teachers, { moduleName, programName }] = await Promise.all([
        teachersOf(ctx, row),
        resolveModuleNames(ctx, row.module_id),
      ]);
      ctx.logger.info('course created', { id: row.id, teachers: teacherIds.length });
      return { course: toResponse(row, { moduleName, programName }, teachers) };
    });

    // List this tenant's courses, optionally filtered (name/type/module/teacher/
    // year), resolving each unique teacher + module once. Soft-deleted rows are
    // excluded.
    reg.onRequest('list', 1, async (payload, ctx) => {
      const parsed = GetCoursesSchema.safeParse(payload ?? {});
      const f = parsed.success ? parsed.data : {};
      const params: unknown[] = [];
      const where: string[] = [];
      if (f.name) {
        params.push(`%${f.name}%`);
        where.push(`(name ILIKE $${params.length} OR code ILIKE $${params.length})`);
      }
      if (f.type) {
        params.push(f.type);
        where.push(`type = $${params.length}`);
      }
      if (f.moduleId) {
        params.push(f.moduleId);
        where.push(`module_id = $${params.length}`);
      }
      if (f.teacherId) {
        // ANY of the course's teachers, not just the first — this is also what
        // ScopeService asks to build a teacher's course authority, so matching
        // only the legacy column would silently hide co-taught courses from
        // the very teacher who teaches them.
        params.push(f.teacherId);
        where.push(
          `EXISTS (SELECT 1 FROM courses__course_teacher ct
                    WHERE ct.course_id = courses__course.id::text AND ct.teacher_id = $${params.length})`,
        );
      }
      if (f.academicYearId != null && String(f.academicYearId).trim()) {
        // A NULL academic_year_id matches EVERY year rather than none — same
        // rule as classes__class's list and the modules plugin's mirror of it.
        params.push(String(f.academicYearId));
        where.push(`(academic_year_id = $${params.length} OR academic_year_id IS NULL)`);
      }
      where.push('deleted_at IS NULL');
      let sql = `SELECT ${COLUMNS} FROM courses__course ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC`;
      if (f.limit !== undefined) { params.push(f.limit); sql += ` LIMIT $${params.length}`; }
      if (f.offset !== undefined) { params.push(f.offset); sql += ` OFFSET $${params.length}`; }
      const rows = await ctx.db.query<CourseRow>(sql, params);
      // Teacher sets for the whole page in one query, then every distinct
      // teacher name in one pass — never one round-trip per row.
      const teacherIdsByCourse = await loadTeacherIds(ctx.db, rows.map((r) => r.id));
      const ordered = new Map(
        rows.map((r) => [r.id, primaryFirst(teacherIdsByCourse.get(r.id) ?? [], r.teacher_id)] as const),
      );
      const [names, teacherNames] = await Promise.all([
        resolveNames(ctx, rows),
        resolveTeacherNames(ctx, [...ordered.values()].flat()),
      ]);
      const courses = rows.map((r) =>
        toResponse(
          r,
          {
            moduleName: r.module_id ? names.get(r.module_id)?.moduleName ?? null : null,
            programName: r.module_id ? names.get(r.module_id)?.programName ?? null : null,
          },
          (ordered.get(r.id) ?? []).map((id) => ({ id, name: teacherNames.get(id) ?? null })),
        ),
      );
      return { courses };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<CourseRow>(
        `SELECT ${COLUMNS} FROM courses__course WHERE id = $1 AND deleted_at IS NULL`,
        [id],
      );
      const row = rows[0];
      if (!row) return { course: null };
      const [teachers, { moduleName, programName }] = await Promise.all([
        teachersOf(ctx, row),
        resolveModuleNames(ctx, row.module_id),
      ]);
      return { course: toResponse(row, { moduleName, programName }, teachers) };
    });

    // Patch a course (only provided fields), then announce it.
    reg.onRequest('update', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateCourseSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required');
      const p = parsed.data;
      // undefined = "don't touch the teachers"; [] = "this course has none".
      const teacherIds = requestedTeacherIds(p);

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
                  hours_per_week = CASE WHEN $13::boolean THEN $14 ELSE hours_per_week END,
                  type        = CASE WHEN $15::boolean THEN $16 ELSE type END,
                  coefficient = CASE WHEN $17::boolean THEN $18 ELSE coefficient END,
                  semester    = CASE WHEN $19::boolean THEN $20 ELSE semester END,
                  level       = CASE WHEN $21::boolean THEN $22 ELSE level END,
                  heures_cours = CASE WHEN $23::boolean THEN $24 ELSE heures_cours END,
                  heures_tp    = CASE WHEN $25::boolean THEN $26 ELSE heures_tp END,
                  heures_projet = CASE WHEN $27::boolean THEN $28 ELSE heures_projet END,
                  heures_travail_personnel = CASE WHEN $29::boolean THEN $30 ELSE heures_travail_personnel END,
                  regime      = CASE WHEN $31::boolean THEN $32 ELSE regime END,
                  objectives  = CASE WHEN $33::boolean THEN $34 ELSE objectives END,
                  learning_outcomes = CASE WHEN $35::boolean THEN $36 ELSE learning_outcomes END,
                  teaching_methods  = CASE WHEN $37::boolean THEN $38 ELSE teaching_methods END,
                  bibliography = CASE WHEN $39::boolean THEN $40 ELSE bibliography END,
                  updated_at  = now()
            WHERE id = $1 AND deleted_at IS NULL
          RETURNING ${COLUMNS}`,
          [
            id,
            p.name ?? null,
            p.code ?? null,
            p.description !== undefined,
            p.description ?? null,
            p.credits ?? null,
            // The column mirrors the FIRST of the set, so it moves with it.
            teacherIds !== undefined,
            teacherIds?.[0] ?? null,
            p.programId !== undefined,
            p.programId ?? null,
            p.moduleId !== undefined,
            p.moduleId ?? null,
            p.hoursPerWeek !== undefined,
            p.hoursPerWeek ?? null,
            p.type !== undefined,
            p.type ?? null,
            p.coefficient !== undefined,
            p.coefficient ?? null,
            p.semester !== undefined,
            p.semester ?? null,
            p.level !== undefined,
            p.level ?? null,
            p.heuresCours !== undefined,
            p.heuresCours ?? null,
            p.heuresTp !== undefined,
            p.heuresTp ?? null,
            p.heuresProjet !== undefined,
            p.heuresProjet ?? null,
            p.heuresTravailPersonnel !== undefined,
            p.heuresTravailPersonnel ?? null,
            p.regime !== undefined,
            p.regime ?? null,
            p.objectives !== undefined,
            p.objectives ?? null,
            p.learningOutcomes !== undefined,
            p.learningOutcomes ?? null,
            p.teachingMethods !== undefined,
            p.teachingMethods ?? null,
            p.bibliography !== undefined,
            p.bibliography ?? null,
          ],
        );
        const updated = rows[0];
        if (!updated) throw new Error('course not found');
        if (teacherIds !== undefined) await setCourseTeachers(t, updated.id, teacherIds);
        t.emit('courses.course.updated', 1, { id: updated.id, name: updated.name, code: updated.code });
        return updated;
      });
      const [teachers, { moduleName, programName }] = await Promise.all([
        teachersOf(ctx, row),
        resolveModuleNames(ctx, row.module_id),
      ]);
      ctx.logger.info('course updated', { id: row.id });
      return { course: toResponse(row, { moduleName, programName }, teachers) };
    });

    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          'UPDATE courses__course SET deleted_at = now(), updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id',
          [id],
        );
        const rowDel = rows[0];
        if (!rowDel) throw new Error('course not found');
        t.emit('courses.course.deleted', 1, { id: rowDel.id });
        return rowDel.id;
      });
      ctx.logger.info('course deleted (soft)', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    // Count courses linked to a given program (used by the Programs plugin over the bus).
    reg.onRequest('getCountByProgram', 1, async (payload, ctx) => {
      const programId = String((payload as { programId?: unknown }).programId ?? '').trim();
      if (!programId) return { count: 0 };
      const rows = await ctx.db.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM courses__course WHERE program_id = $1 AND deleted_at IS NULL',
        [programId],
      );
      return { count: rows[0]?.count ?? 0 };
    });

    // Count courses linked to a given module (used by the Modules plugin over the bus).
    reg.onRequest('getCountByModule', 1, async (payload, ctx) => {
      const moduleId = String((payload as { moduleId?: unknown }).moduleId ?? '').trim();
      if (!moduleId) return { count: 0 };
      const rows = await ctx.db.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM courses__course WHERE module_id = $1 AND deleted_at IS NULL',
        [moduleId],
      );
      return { count: rows[0]?.count ?? 0 };
    });

    // The same count for MANY modules in one round trip (a list of 700 modules was 700 bus calls).
    reg.onRequest('getCountsByModules', 1, async (payload, ctx) => {
      const ids = ((payload as { moduleIds?: unknown }).moduleIds ?? []) as unknown[];
      const moduleIds = [...new Set(ids.map((x) => String(x ?? '').trim()).filter(Boolean))];
      if (!moduleIds.length) return { counts: {} };
      const rows = await ctx.db.query<{ module_id: string; count: number }>(
        'SELECT module_id, count(*)::int AS count FROM courses__course WHERE module_id = ANY($1::text[]) AND deleted_at IS NULL GROUP BY module_id',
        [moduleIds],
      );
      return { counts: Object.fromEntries(rows.map((r) => [String(r.module_id), r.count])) };
    });

    // Consume our own created event — proof the backbone delivers it.
    reg.onEvent('courses.course.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: course.created', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default courses;
