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

interface CourseTeacherRow {
  id: string;
  class_id: string;
  course_id: string;
  teacher_id: string;
  cc_formula: string | null;
  semester: string | null;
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

/** A class's programme (filière/specialité) + level, as resolved onto a class row. */
interface CourseProgramInfo {
  programId: string | null;
  programName: string | null;
  level: string | null;
}

const NO_PROGRAM: CourseProgramInfo = { programId: null, programName: null, level: null };

/**
 * A `classes__class` row has no programme column of its own — it is a section
 * of a COURSE, and courses already carry an optional `program_id` + `level`
 * (see courses.ts). This resolves that once per unique course id, batching the
 * same way `resolveNames` does: past a small threshold it asks `courses.list`
 * ONCE and indexes it, falling back to per-id `getById` for anything the list
 * did not carry.
 */
async function resolveCoursePrograms(ctx: PluginExecutionContext, courseIds: Array<string | null>): Promise<Map<string, CourseProgramInfo>> {
  const out = new Map<string, CourseProgramInfo>();
  const unique = [...new Set(courseIds.filter((id): id is string => !!id))];
  if (unique.length === 0) return out;
  const asInfo = (course: { program_id?: unknown; program_name?: unknown; level?: unknown } | undefined): CourseProgramInfo => ({
    programId: course?.program_id == null ? null : String(course.program_id),
    programName: course?.program_name == null ? null : String(course.program_name),
    level: course?.level == null ? null : String(course.level),
  });
  if (unique.length > 2) {
    const res = await ctx.request('courses', 'list', 1, {});
    if (res.ok) {
      const all = (res.payload as { courses?: Array<{ id?: unknown; program_id?: unknown; program_name?: unknown; level?: unknown }> } | undefined)?.courses ?? [];
      const byId = new Map(all.map((c) => [String(c.id), asInfo(c)]));
      for (const id of unique) if (byId.has(id)) out.set(id, byId.get(id)!);
    }
  }
  for (const id of unique) {
    if (out.has(id)) continue;
    const res = await ctx.request('courses', 'getById', 1, { id });
    out.set(id, res.ok ? asInfo((res.payload as { course?: Record<string, unknown> }).course) : NO_PROGRAM);
  }
  return out;
}

/**
 * Programme NAMES for a set of cohort program_ids. Unlike courses, a cohort
 * already stores program_id + level as plain columns (imported alongside the
 * group) — only the name needs resolving, over the bus to the programs plugin.
 * Same batching shape as resolveCoursePrograms.
 */
async function resolveProgramNames(ctx: PluginExecutionContext, programIds: Array<string | null>): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const unique = [...new Set(programIds.filter((id): id is string => !!id))];
  if (unique.length === 0) return out;
  if (unique.length > 2) {
    const res = await ctx.request('programs', 'list', 1, {});
    if (res.ok) {
      const all = (res.payload as { programs?: Array<{ id?: unknown; name?: unknown }> } | undefined)?.programs ?? [];
      const byId = new Map(all.map((p) => [String(p.id), p.name == null ? null : String(p.name)]));
      for (const id of unique) if (byId.has(id)) out.set(id, byId.get(id) ?? null);
    }
  }
  for (const id of unique) {
    if (out.has(id)) continue;
    const res = await ctx.request('programs', 'getById', 1, { id });
    out.set(id, res.ok ? ((res.payload as { program?: { name?: string } }).program?.name ?? null) : null);
  }
  return out;
}

/**
 * Bulk name lookup for the tenant-wide affectation listing.
 *
 * `resolveName` costs one bus round-trip per id, and the listing resolves TWO
 * per row — 112 assignments in iteam_university is 224 sequential calls for a
 * single page load. Past a small threshold this asks the plugin for its whole
 * list ONCE and indexes it, exactly as the courses plugin's
 * `resolveTeacherNames` does. Anything the list did not carry (a soft-deleted
 * course an assignment still points at) still falls back to a per-id lookup, so
 * a name is degraded to null rather than silently lost.
 */
async function resolveNames(
  ctx: PluginExecutionContext,
  plugin: 'courses' | 'teachers',
  ids: string[],
  key: 'course' | 'teacher',
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const unique = [...new Set(ids.filter((id) => !!id))];
  if (unique.length === 0) return out;
  if (unique.length > 2) {
    const res = await ctx.request(plugin, 'list', 1, {});
    if (res.ok) {
      const all = (res.payload as Record<string, { id?: unknown; name?: unknown }[] | undefined>)[`${key}s`] ?? [];
      const byId = new Map(all.map((r) => [String(r.id), r.name == null ? null : String(r.name)]));
      for (const id of unique) if (byId.has(id)) out.set(id, byId.get(id) ?? null);
    }
  }
  for (const id of unique) if (!out.has(id)) out.set(id, await resolveName(ctx, plugin, id, key));
  return out;
}

/**
 * Names for the classes an assignment points at. `class_id` may name a row in
 * EITHER classes__class or classes__cohort (independent id spaces, same
 * convention as getGradingFormula), so both are asked and a real class wins —
 * the order the rest of the plugin resolves them in. Local queries, no bus.
 */
async function resolveClassNames(ctx: PluginExecutionContext, ids: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const unique = [...new Set(ids.filter((id) => !!id))];
  if (unique.length === 0) return out;
  const cohorts = await ctx.db.query<{ id: string; name: string | null }>(
    `SELECT id::text AS id, name FROM classes__cohort WHERE id::text = ANY($1::text[]) AND deleted_at IS NULL`,
    [unique],
  );
  for (const r of cohorts) out.set(r.id, r.name);
  const classes = await ctx.db.query<{ id: string; name: string | null }>(
    // classes__class has no deleted_at — it hard-deletes (see SELECT_CLASS).
    `SELECT id::text AS id, name FROM classes__class WHERE id::text = ANY($1::text[])`,
    [unique],
  );
  for (const r of classes) out.set(r.id, r.name);
  return out;
}

const toResponse = (row: ClassRow, courseName: string | null, teacherName: string | null, program: CourseProgramInfo = NO_PROGRAM): ClassResponse => ({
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
  academic_year_id: null, // classes__class scopes by date range, not a year id
  program_id: program.programId,
  program_name: program.programName,
  level: program.level,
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

/**
 * ------------------------------------------------------------------ cohorts --
 *
 * Some tenants never create a `classes__class` row: iTeam's import models a
 * student group as a COHORT, and every one of its timetable slots, grades and
 * student records references `classes__cohort` instead. For those tenants the
 * Classes module was simply empty, and anything built on it (the timetable
 * builder's class palette, slot names, the grading-formula editor) had nothing
 * to work with.
 *
 * So `list`/`getById` FALL BACK to cohorts — but only when `classes__class` is
 * completely empty, never merged. That predicate is doing real work:
 *
 *  - the two tables have independent BIGSERIAL/BIGINT id spaces, so id `5` can
 *    exist in BOTH. Merging would make `getById('5')` ambiguous and could hand a
 *    caller the wrong group's roster. With an empty-table fallback exactly one
 *    source is ever live, so ids stay unique;
 *  - tenants that DO use classes (every eduscola2 tenant, every e2e fixture) see
 *    byte-identical behaviour — the fallback is unreachable for them.
 *
 * A cohort carries no course, teacher, room or date range, so those come back
 * empty rather than invented. That is load-bearing downstream: `teacher_id: ''`
 * matches no teacher, so `slotsByTeacher` and ScopeService's teacher-authority
 * lookup correctly find nothing rather than wrongly granting authority.
 */
interface CohortRow {
  id: string;
  name: string;
  capacity: number | null;
  academic_year_id: string | null;
  program_id: string | null;
  level: string | null;
  created_at: string;
  updated_at: string;
}

const SELECT_COHORT = `
  SELECT c.id::text AS id, c.name, c.capacity, c.academic_year_id::text AS academic_year_id,
         c.program_id, c.level,
         c.created_at, c.updated_at, c.deleted_at
    FROM classes__cohort c`;

const cohortToResponse = (row: CohortRow, studentCount: number, programName: string | null = null): ClassResponse => ({
  id: String(row.id),
  course_id: '',
  teacher_id: '',
  name: row.name,
  start_date: '',
  end_date: '',
  room: '',
  capacity: row.capacity ?? 0,
  schedule: null,
  hours_per_week: 0,
  course_name: null,
  teacher_name: null,
  student_count: studentCount,
  // The cohort's imported year (matches a scheduling__academic_year id) — lets
  // the UI narrow a 100+-cohort list to the selected academic year.
  academic_year_id: row.academic_year_id ?? null,
  // Imported alongside the cohort itself (see the 0003 migration) — only the
  // name needs a bus round-trip.
  program_id: row.program_id ?? null,
  program_name: programName,
  level: row.level ?? null,
  created_at: row.created_at,
  updated_at: row.updated_at,
});

/**
 * Roster sizes for cohorts. Enrollment for a cohort is the student's own
 * `class_id`, which lives in the students plugin — so this is a bus call, not a
 * join. Best-effort: a missing students plugin yields zero counts, never an error
 * that would take the whole class list down.
 */
async function cohortStudentCounts(ctx: PluginExecutionContext, ids: string[]): Promise<Record<string, number>> {
  if (!ids.length) return {};
  const res = await ctx.request('students', 'getCountsByClass', 1, { classIds: ids });
  if (!res.ok) return {};
  return ((res.payload as { counts?: Record<string, number> }).counts) ?? {};
}

/** True when this tenant has no classes__class rows at all — cohorts stand in. */
async function cohortMode(ctx: PluginExecutionContext): Promise<boolean> {
  const rows = await ctx.db.query<{ present: boolean }>('SELECT EXISTS(SELECT 1 FROM classes__class) AS present');
  return !(rows[0]?.present ?? false);
}

/**
 * Read cohorts, tolerating the table not being there.
 *
 * `classes__cohort` arrived in manifest migration 0003, so a tenant still at
 * 0002 has `classes__class` but no cohort table. Without this guard such a
 * tenant would get a 500 from a query for a table that does not exist — where
 * before the fallback existed it simply saw an empty class list. Degrading to
 * "no cohorts" keeps the fallback strictly additive: it can only ever ADD rows
 * for tenants that have the table, never take a working list away.
 */
async function selectCohorts(ctx: PluginExecutionContext, where: string, params: unknown[]): Promise<CohortRow[]> {
  try {
    return await ctx.db.query<CohortRow>(`${SELECT_COHORT} ${where}`, params);
  } catch (err) {
    ctx.logger.warn('cohort fallback skipped', { reason: (err as Error).message });
    return [];
  }
}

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
      { type: 'classes.course-teacher.assigned', version: 1 },
      { type: 'classes.course-teacher.removed', version: 1 },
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
      { operation: 'deleteCohort', version: 1 },
      { operation: 'getGradingFormula', version: 1 },
      { operation: 'setGradingFormula', version: 1 },
      { operation: 'listCourseTeachers', version: 1 },
      { operation: 'assignCourseTeacher', version: 1 },
      { operation: 'removeCourseTeacher', version: 1 },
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
      {
        /**
         * Per-class grading weights, overriding the program-level formula.
         *
         * On BOTH tables on purpose. A grade's `class_id` points at whichever
         * concept the tenant actually uses: eduscola2 tenants grade against
         * classes__class (a course section), while every one of iTeam's 1940
         * imported grades points at classes__cohort. Putting the columns on only
         * one of them would leave the feature inert for half the installed base.
         *
         * NULL means "no override" — fall back to the program's grade_formula.
         * They are stored as two integers rather than a 'CC_40_EX_60' string
         * because the UI edits them as two numbers and the sum must be checked;
         * parsing a string to validate it would be work for nothing.
         */
        id: '0004_class_grading_weights',
        up: `
          ALTER TABLE classes__class  ADD COLUMN IF NOT EXISTS cc_weight   INTEGER,
                                      ADD COLUMN IF NOT EXISTS exam_weight INTEGER;
          ALTER TABLE classes__cohort ADD COLUMN IF NOT EXISTS cc_weight   INTEGER,
                                      ADD COLUMN IF NOT EXISTS exam_weight INTEGER;`,
      },
      {
        // Year-scoped cohort lists filter on academic_year_id.
        id: '0005_cohort_academic_year_index',
        up: `CREATE INDEX IF NOT EXISTS idx_classes__cohort_academic_year ON classes__cohort (academic_year_id);`,
      },
      {
        // iteam parity (database-parity-report.md §D): class_course_teacher previously
        // existed only via the Prisma baseline, never via a runtime migration — this
        // backfills its creation for runtime-provisioned tenants too, plus the missing
        // updated_at column and the one-teacher-per-course-per-class uniqueness iTeam enforces.
        id: '0006_class_course_teacher_integrity',
        up: `
          CREATE TABLE IF NOT EXISTS classes__class_course_teacher (
            id         BIGINT PRIMARY KEY,
            class_id   TEXT,
            course_id  TEXT,
            teacher_id TEXT,
            cc_formula TEXT,
            semester   TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          ALTER TABLE classes__class_course_teacher ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
          CREATE UNIQUE INDEX IF NOT EXISTS classes__class_course_teacher_class_course_key
            ON classes__class_course_teacher (class_id, course_id);`,
        down: `
          DROP INDEX IF EXISTS classes__class_course_teacher_class_course_key;
          ALTER TABLE classes__class_course_teacher DROP COLUMN IF EXISTS updated_at;`,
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
        (await resolveCoursePrograms(ctx, [row.course_id])).get(row.course_id) ?? NO_PROGRAM,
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

    /**
     * List classes, falling back to cohorts (see the block comment above).
     *
     * `rows.length` from the query this already runs IS the "classes__class is
     * empty" predicate, so a tenant that uses classes pays no extra round-trip
     * and takes the original code path unchanged.
     *
     * Soft-deleted cohorts are EXCLUDED here — an archived group should not be
     * offered as something to schedule or enroll into. `getById` still resolves
     * them, so an existing slot pointing at one keeps its name.
     */
    reg.onRequest('list', 1, async (payload, ctx) => {
      const academicYearId = (payload as { academicYearId?: unknown }).academicYearId;
      const rows = await ctx.db.query<ClassRow>(`${SELECT_CLASS} ORDER BY c.id DESC`);
      if (rows.length) {
        // Resolve each unique course/teacher/programme once.
        const courseNames = new Map<string, string | null>();
        const teacherNames = new Map<string, string | null>();
        for (const cid of new Set(rows.map((r) => r.course_id))) courseNames.set(cid, await resolveName(ctx, 'courses', cid, 'course'));
        for (const tid of new Set(rows.map((r) => r.teacher_id))) teacherNames.set(tid, await resolveName(ctx, 'teachers', tid, 'teacher'));
        const programs = await resolveCoursePrograms(ctx, rows.map((r) => r.course_id));
        return {
          classes: rows.map((r) =>
            toResponse(r, courseNames.get(r.course_id) ?? null, teacherNames.get(r.teacher_id) ?? null, programs.get(r.course_id) ?? NO_PROGRAM),
          ),
        };
      }
      // classes__class has no academic_year_id — the year filter applies to the
      // cohort fallback only (a cohort's imported year IS a scheduling year id).
      const yearId = academicYearId != null ? String(academicYearId).trim() : '';
      const whereSql = yearId ? 'WHERE c.deleted_at IS NULL AND c.academic_year_id = $1 ORDER BY c.name' : 'WHERE c.deleted_at IS NULL ORDER BY c.name';
      const cohorts = await selectCohorts(ctx, whereSql, yearId ? [yearId] : []);
      if (!cohorts.length) return { classes: [] };
      const counts = await cohortStudentCounts(ctx, cohorts.map((c) => String(c.id)));
      const programNames = await resolveProgramNames(ctx, cohorts.map((c) => c.program_id));
      return {
        classes: cohorts.map((c) => cohortToResponse(c, counts[String(c.id)] ?? 0, c.program_id ? programNames.get(c.program_id) ?? null : null)),
      };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchRow(ctx, id);
      if (row) return { class: await resolved(ctx, row) };
      // Gated on cohortMode, not just "no class row with this id": in a tenant
      // that uses classes, an id free in classes__class must keep resolving to
      // null. Otherwise every caller that validates an id by calling getById
      // (createSlot, ScopeService) would start accepting cohort ids as classes.
      if (!(await cohortMode(ctx))) return { class: null };
      // No deleted_at filter — a slot or grade may still point at an archived
      // cohort, and "Cohort #1039" tells the user less than its name does.
      const cohort = await selectCohorts(ctx, 'WHERE c.id::text = $1', [id]);
      if (!cohort[0]) return { class: null };
      const counts = await cohortStudentCounts(ctx, [id]);
      const programName = cohort[0].program_id ? (await resolveProgramNames(ctx, [cohort[0].program_id])).get(cohort[0].program_id) ?? null : null;
      return { class: cohortToResponse(cohort[0], counts[id] ?? 0, programName) };
    });

    // Resolve course/teacher names for a set of class rows (deduped) — used by the
    // teacher/student "my classes" views.
    const resolveMany = async (ctx: PluginExecutionContext, rows: ClassRow[]): Promise<ClassResponse[]> => {
      const courseNames = new Map<string, string | null>();
      const teacherNames = new Map<string, string | null>();
      for (const cid of new Set(rows.map((r) => r.course_id))) courseNames.set(cid, await resolveName(ctx, 'courses', cid, 'course'));
      for (const tid of new Set(rows.map((r) => r.teacher_id))) teacherNames.set(tid, await resolveName(ctx, 'teachers', tid, 'teacher'));
      const programs = await resolveCoursePrograms(ctx, rows.map((r) => r.course_id));
      return rows.map((r) =>
        toResponse(r, courseNames.get(r.course_id) ?? null, teacherNames.get(r.teacher_id) ?? null, programs.get(r.course_id) ?? NO_PROGRAM),
      );
    };

    // Classes taught by a teacher (teacher portal / My Classes) — also feeds
    // ScopeService's class/course authority for the Teacher role, so an empty
    // result here means a teacher sees NOTHING of their own, tenant-wide.
    reg.onRequest('getByTeacher', 1, async (payload, ctx) => {
      const teacherId = String((payload as { teacherId?: unknown }).teacherId ?? '').trim();
      if (!teacherId) throw new Error('teacherId is required');
      const rows = await ctx.db.query<ClassRow>(`${SELECT_CLASS} WHERE c.teacher_id = $1 ORDER BY c.id DESC`, [teacherId]);
      if (rows.length || !(await cohortMode(ctx))) return { classes: await resolveMany(ctx, rows) };

      /**
       * Cohort fallback: a cohort carries no `teacher_id` of its own (see the
       * block comment above `CohortRow`), so a cohort tenant's per-course
       * teacher assignments live in `classes__class_course_teacher`
       * (class_id/course_id/teacher_id) instead — the same table the
       * Affectation tab's per-course teacher list already reads. Without
       * this, a teacher who genuinely teaches a cohort's course resolves
       * ZERO classes here, which is what left every teacher's dashboard,
       * roster and grade entry empty on classes__class-less tenants.
       */
      const links = await ctx.db.query<{ class_id: string }>(
        'SELECT DISTINCT class_id FROM classes__class_course_teacher WHERE teacher_id = $1',
        [teacherId],
      );
      if (!links.length) return { classes: [] };
      const cohorts = await selectCohorts(ctx, 'WHERE c.id::text = ANY($1::text[])', [links.map((r) => r.class_id)]);
      const counts = await cohortStudentCounts(ctx, cohorts.map((c) => String(c.id)));
      const programNames = await resolveProgramNames(ctx, cohorts.map((c) => c.program_id));
      return {
        classes: cohorts.map((c) => cohortToResponse(c, counts[String(c.id)] ?? 0, c.program_id ? programNames.get(c.program_id) ?? null : null)),
      };
    });

    // Classes a student is enrolled in (student portal / My Classes) — also
    // feeds ScopeService's Student authority.
    reg.onRequest('getByStudent', 1, async (payload, ctx) => {
      const studentId = String((payload as { studentId?: unknown }).studentId ?? '').trim();
      if (!studentId) throw new Error('studentId is required');
      const rows = await ctx.db.query<ClassRow>(
        `${SELECT_CLASS} WHERE c.id IN (SELECT class_id FROM classes__class_student WHERE student_id = $1) ORDER BY c.id DESC`,
        [studentId],
      );
      if (rows.length || !(await cohortMode(ctx))) return { classes: await resolveMany(ctx, rows) };

      /**
       * Cohort fallback, mirroring getStudents' own (a cohort has no
       * classes__class_student rows — membership IS the student's own
       * `class_id`, which lives in the students plugin). Best-effort: a
       * missing/unreachable students plugin degrades to "no classes", never
       * an error that would break the whole portal dashboard.
       */
      const res = await ctx.request('students', 'get', 1, { id: studentId });
      const classId = res.ok ? (res.payload as { student?: { class_id?: unknown } }).student?.class_id : null;
      if (classId == null) return { classes: [] };
      const cohort = await selectCohorts(ctx, 'WHERE c.id::text = $1', [String(classId)]);
      if (!cohort[0]) return { classes: [] };
      const counts = await cohortStudentCounts(ctx, [String(cohort[0].id)]);
      const programName = cohort[0].program_id
        ? (await resolveProgramNames(ctx, [cohort[0].program_id])).get(cohort[0].program_id) ?? null
        : null;
      return { classes: [cohortToResponse(cohort[0], counts[String(cohort[0].id)] ?? 0, programName)] };
    });

    /**
     * Cohorts, for resolving students__student.class_id to a human name.
     * Soft-deleted cohorts are INCLUDED: a student may still reference one, and
     * showing "Cohort 1087" instead of its name would lose information. Callers
     * can tell them apart via `deleted_at`.
     */
    reg.onRequest('listCohorts', 1, async (payload, ctx) => {
      const academicYearId = (payload as { academicYearId?: unknown }).academicYearId;
      const yearId = academicYearId != null ? String(academicYearId).trim() : '';
      const where = yearId ? 'WHERE academic_year_id = $1 ORDER BY name' : 'ORDER BY name';
      const cohorts = await ctx.db.query(
        `SELECT id, name, program_id, level, year, capacity, academic_year_id, deleted_at
           FROM classes__cohort ${where}`,
        yearId ? [yearId] : [],
      );
      return { cohorts };
    });

    /**
     * SOFT-delete a cohort. Never a hard DELETE: unlike `classes__class`,
     * cohort rows are referenced from attendance/grades/exams/deliberation/
     * scheduling/teacher_sessions/planning as free TEXT ids with no FK — a
     * hard delete would silently orphan every one of those rows with no
     * database error to catch it. `listCohorts`/the class `list` fallback
     * already treat `deleted_at` as "gone" (they're what made this operation
     * previously need hand-written SQL: no RPC existed to set that column).
     * Idempotent from the caller's perspective — deleting an already-deleted
     * or nonexistent id both answer "not found" rather than silently no-oping.
     */
    reg.onRequest('deleteCohort', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<{ id: string }>(
        'UPDATE classes__cohort SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id',
        [id],
      );
      if (!rows[0]) throw new Error('cohort not found');
      ctx.logger.info('cohort deleted', { id: rows[0].id });
      return { id: rows[0].id, deleted: true };
    });

    /**
     * Grading weights for a class id, looked up in BOTH tables because a grade's
     * class_id may point at either (see the 0004 migration). Returns nulls when
     * no override is set — the caller then falls back to the program formula.
     */
    reg.onRequest('getGradingFormula', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<{ cc_weight: number | null; exam_weight: number | null }>(
        `SELECT cc_weight, exam_weight FROM classes__class  WHERE id = $1
         UNION ALL
         SELECT cc_weight, exam_weight FROM classes__cohort WHERE id = $1`,
        [id],
      );
      const hit = rows.find((r) => r.cc_weight !== null && r.exam_weight !== null) ?? rows[0];
      return { ccWeight: hit?.cc_weight ?? null, examWeight: hit?.exam_weight ?? null };
    });

    /**
     * Set or clear the override. Both null clears it (back to the program
     * formula); otherwise the two must be whole numbers summing to exactly 100 —
     * a 30/60 split would silently lose 10% of every mark.
     */
    reg.onRequest('setGradingFormula', 1, async (payload, ctx) => {
      const p = (payload ?? {}) as { id?: unknown; ccWeight?: unknown; examWeight?: unknown };
      const id = String(p.id ?? '').trim();
      if (!id) throw new Error('id is required');
      const clearing = p.ccWeight === null && p.examWeight === null;
      let cc: number | null = null;
      let exam: number | null = null;
      if (!clearing) {
        cc = Number(p.ccWeight);
        exam = Number(p.examWeight);
        if (!Number.isInteger(cc) || !Number.isInteger(exam) || cc < 0 || exam < 0) {
          throw new Error('ccWeight and examWeight must be whole numbers');
        }
        if (cc + exam !== 100) throw new Error('ccWeight and examWeight must sum to 100');
      }
      // The id belongs to exactly one of the two tables; update both and check
      // that something was actually hit, rather than guessing which one first.
      const a = await ctx.db.query('UPDATE classes__class  SET cc_weight = $2, exam_weight = $3 WHERE id = $1 RETURNING id', [id, cc, exam]);
      const b = await ctx.db.query('UPDATE classes__cohort SET cc_weight = $2, exam_weight = $3 WHERE id = $1 RETURNING id', [id, cc, exam]);
      if (a.length === 0 && b.length === 0) throw new Error('class not found');
      ctx.logger.info('class grading formula set', { id, cc, exam });
      return { ccWeight: cc, examWeight: exam };
    });

    /**
     * Course-teacher assignments (iteam parity, database-parity-report.md
     * §C's classes__class_course_teacher gap) — who teaches which course for
     * a class/cohort, plus an optional per-course CC-average formula and
     * semester override. Most useful for COHORTS: a cohort has no single
     * course/teacher of its own (see cohortToResponse above), so this is how
     * "L1 Info A takes Algorithms with Ada and Databases with Alan" gets
     * expressed. class_id is a plain string — no FK — because it may point
     * at either classes__class or classes__cohort (independent id spaces,
     * same convention as getGradingFormula/setGradingFormula above).
     *
     * `id` on this table has NO auto-increment default (it doubles as an
     * iteam-import id-preservation column, like classes__cohort's own id) —
     * so new rows compute their own next id here rather than via a DB
     * sequence. A rare concurrent-insert collision surfaces as a normal
     * "already exists" error (id is the primary key) rather than corrupting
     * data; this table sees low-frequency admin writes, so no retry loop.
     */
    /**
     * `classId` is OPTIONAL: given one, this is the per-class list the class
     * page has always used; omitted, it returns EVERY assignment in the tenant.
     *
     * The tenant-wide form exists because "show me the current affectations"
     * had no answer short of one request per class — 104 cohorts in
     * iteam_university, against a gateway that allows ~100 authenticated
     * requests a minute. Names are resolved in BULK for the same reason (see
     * resolveNames); `className` is returned in both forms, since a list
     * spanning classes is unreadable without it.
     */
    reg.onRequest('listCourseTeachers', 1, async (payload, ctx) => {
      const classId = String((payload as { classId?: unknown }).classId ?? '').trim();
      const rows = classId
        ? await ctx.db.query<CourseTeacherRow>(
            `SELECT id, class_id, course_id, teacher_id, cc_formula, semester, created_at, updated_at
               FROM classes__class_course_teacher WHERE class_id = $1 ORDER BY id ASC`,
            [classId],
          )
        : await ctx.db.query<CourseTeacherRow>(
            `SELECT id, class_id, course_id, teacher_id, cc_formula, semester, created_at, updated_at
               FROM classes__class_course_teacher ORDER BY id ASC`,
          );
      const [courseNames, teacherNames, classNames] = await Promise.all([
        resolveNames(ctx, 'courses', rows.map((r) => r.course_id), 'course'),
        resolveNames(ctx, 'teachers', rows.map((r) => r.teacher_id), 'teacher'),
        resolveClassNames(ctx, rows.map((r) => r.class_id)),
      ]);
      const assignments = rows.map((r) => ({
        id: r.id,
        classId: r.class_id,
        className: classNames.get(String(r.class_id)) ?? null,
        courseId: r.course_id,
        courseName: courseNames.get(String(r.course_id)) ?? null,
        teacherId: r.teacher_id,
        teacherName: teacherNames.get(String(r.teacher_id)) ?? null,
        ccFormula: r.cc_formula,
        semester: r.semester,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
      return { assignments };
    });

    reg.onRequest('assignCourseTeacher', 1, async (payload, ctx) => {
      const p = (payload ?? {}) as { classId?: unknown; courseId?: unknown; teacherId?: unknown; ccFormula?: unknown; semester?: unknown };
      const classId = String(p.classId ?? '').trim();
      const courseId = String(p.courseId ?? '').trim();
      const teacherId = String(p.teacherId ?? '').trim();
      if (!classId || !courseId || !teacherId) throw new Error('classId, courseId and teacherId are required');
      const ccFormula = p.ccFormula == null ? null : String(p.ccFormula).trim() || null;
      const semester = p.semester == null ? null : String(p.semester).trim() || null;
      const id = await ctx.tx(async (t) => {
        // One teacher per course per class: upsert on (class_id, course_id).
        const existing = await t.query<{ id: string }>(
          `SELECT id FROM classes__class_course_teacher WHERE class_id = $1 AND course_id = $2`,
          [classId, courseId],
        );
        if (existing[0]) {
          await t.query(
            `UPDATE classes__class_course_teacher
                SET teacher_id = $2, cc_formula = $3, semester = $4, updated_at = now()
              WHERE id = $1`,
            [existing[0].id, teacherId, ccFormula, semester],
          );
          t.emit('classes.course-teacher.assigned', 1, { id: existing[0].id, classId, courseId, teacherId });
          return existing[0].id;
        }
        const inserted = await t.query<{ id: string }>(
          `INSERT INTO classes__class_course_teacher (id, class_id, course_id, teacher_id, cc_formula, semester, created_at, updated_at)
           SELECT COALESCE(MAX(id), 0) + 1, $1, $2, $3, $4, $5, now(), now() FROM classes__class_course_teacher
           RETURNING id`,
          [classId, courseId, teacherId, ccFormula, semester],
        );
        t.emit('classes.course-teacher.assigned', 1, { id: inserted[0].id, classId, courseId, teacherId });
        return inserted[0].id;
      });
      const row = (await ctx.db.query<{
        id: string; class_id: string; course_id: string; teacher_id: string; cc_formula: string | null; semester: string | null; created_at: string; updated_at: string;
      }>(`SELECT id, class_id, course_id, teacher_id, cc_formula, semester, created_at, updated_at FROM classes__class_course_teacher WHERE id = $1`, [id]))[0];
      ctx.logger.info('course-teacher assigned', { id, classId, courseId, teacherId });
      return {
        assignment: {
          id: row.id,
          classId: row.class_id,
          className: (await resolveClassNames(ctx, [row.class_id])).get(String(row.class_id)) ?? null,
          courseId: row.course_id,
          courseName: await resolveName(ctx, 'courses', row.course_id, 'course'),
          teacherId: row.teacher_id,
          teacherName: await resolveName(ctx, 'teachers', row.teacher_id, 'teacher'),
          ccFormula: row.cc_formula,
          semester: row.semester,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        },
      };
    });

    reg.onRequest('removeCourseTeacher', 1, async (payload, ctx) => {
      const classId = String((payload as { classId?: unknown }).classId ?? '').trim();
      const courseId = String((payload as { courseId?: unknown }).courseId ?? '').trim();
      if (!classId || !courseId) throw new Error('classId and courseId are required');
      const deleted = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `DELETE FROM classes__class_course_teacher WHERE class_id = $1 AND course_id = $2 RETURNING id`,
          [classId, courseId],
        );
        if (!rows[0]) throw new Error('assignment not found');
        t.emit('classes.course-teacher.removed', 1, { id: rows[0].id, classId, courseId });
        return rows[0].id;
      });
      ctx.logger.info('course-teacher assignment removed', { id: deleted, classId, courseId });
      return { id: deleted, deleted: true };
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
      if (rows.length) {
        const students: EnrolledStudent[] = rows.map((r) => {
          const s = byId.get(String(r.student_id));
          return { id: r.student_id, name: s?.name ?? null, email: s?.email ?? null, enrolled_at: r.enrolled_at };
        });
        return { students };
      }

      /**
       * Cohort roster — the third arm of the cohort fallback (see the block
       * comment at the top of this file). A cohort has no rows in
       * classes__class_student: membership IS the student's own `class_id`.
       *
       * Gated on cohortMode so a genuinely EMPTY class keeps returning an empty
       * roster rather than accidentally matching students by id collision.
       *
       * This is what makes the deliberation printables (PV / lauréat /
       * rattrapage) non-empty for a cohort tenant — they are all built from
       * this roster.
       */
      if (!(await cohortMode(ctx))) return { students: [] };
      const members = (list as Array<{ id: string; name?: string; email?: string; class_id?: string | null; created_at?: string }>)
        .filter((s) => String(s.class_id ?? '') === classId);
      return {
        students: members.map<EnrolledStudent>((s) => ({
          id: String(s.id),
          name: s.name ?? null,
          email: s.email ?? null,
          // A cohort records no enrolment date; the student's own creation date
          // is the closest true fact rather than inventing "today".
          enrolled_at: s.created_at ?? '',
        })),
      };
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
