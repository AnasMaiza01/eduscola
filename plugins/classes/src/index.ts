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
  DEMO_MARKERS,
  StatsScopeSchema,
  StatsMetaSchema,
  withStatsTimeout,
  PluginTransaction,
} from '@eduscola/contracts';

/**
 * Feedback #633: a filière holds ONE group per name in a given year, so two
 * classes "ING GLSI 2 Sopra 1" in the same filière and year are a mistake
 * (a second create instead of an edit), never a real second group. Compared
 * case- and space-insensitively. The advisory lock serialises the check with
 * the INSERT/UPDATE that follows in the same transaction, so two simultaneous
 * submits cannot both pass it.
 */
const CLASS_NAME_TAKEN = 'a class with this name already exists in this filière for this year';

async function assertClassNameFree(
  t: PluginTransaction,
  name: string,
  programId: string | null,
  yearId: string | null,
  exceptId: string | null,
): Promise<void> {
  await t.query(`SELECT pg_advisory_xact_lock(hashtext('classes__class:name'))`);
  const clash = await t.query<{ id: string }>(
    `SELECT id::text AS id FROM classes__class
      WHERE lower(btrim(name)) = lower(btrim($1))
        AND program_id::text IS NOT DISTINCT FROM $2
        AND academic_year_id::text IS NOT DISTINCT FROM $3
        AND ($4::text IS NULL OR id::text <> $4)
      LIMIT 1`,
    [name, programId, yearId, exceptId],
  );
  if (clash[0]) throw new Error(CLASS_NAME_TAKEN);
}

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
  capacity: number;
  schedule: string | null;
  hours_per_week: number;
  student_count: number;
  course_count: number;
  academic_year_id: string | null;
  program_id: string | null;
  level: string | null;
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

/**
 * Programme NAMES for a set of program_ids. Both `classes__class` and
 * `classes__cohort` store `program_id` + `level` as plain columns of their
 * own (a class is not tied to one subject, so this is never derived from
 * courseId) — only the NAME needs resolving, over the bus to the programs
 * plugin. Same batching shape as `resolveNames`: past a small threshold ask
 * `programs.list` ONCE and index it, falling back to per-id `getById` for
 * anything the list did not carry.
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
    // includeDeleted: a class still following a soft-deleted filière shows its
    // name, not its id (feedback #385).
    const res = await ctx.request('programs', 'getById', 1, { id, includeDeleted: true });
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

/** The tenant's active academic year, best-effort over the bus (same as every other plugin). */
async function resolveActiveYearId(ctx: PluginExecutionContext): Promise<string | null> {
  const res = await ctx.request('scheduling', 'getActiveYear', 1, {});
  const year = res.ok ? (res.payload as { year?: { id?: unknown } }).year : null;
  return year?.id != null ? String(year.id) : null;
}

/**
 * The start/end dates of an academic year, for the NOT NULL date columns the
 * form no longer asks for. Best-effort: an unresolvable year (scheduling
 * disabled, no year created yet) falls back to today, which is what the column
 * would have held anyway — never a fabricated span that contradicts a real year.
 */
async function resolveYearRange(ctx: PluginExecutionContext, yearId: string | null): Promise<{ start: string; end: string }> {
  const today = new Date().toISOString().slice(0, 10);
  if (!yearId) return { start: today, end: today };
  const res = await ctx.request('scheduling', 'getYear', 1, { id: yearId });
  const year = res.ok ? (res.payload as { year?: { startDate?: unknown; endDate?: unknown } }).year : null;
  const start = year?.startDate != null ? String(year.startDate).slice(0, 10) : today;
  const end = year?.endDate != null ? String(year.endDate).slice(0, 10) : today;
  return { start, end };
}

const toResponse = (row: ClassRow, courseName: string | null, teacherName: string | null, programName: string | null = null): ClassResponse => ({
  id: row.id,
  course_id: row.course_id,
  teacher_id: row.teacher_id,
  name: row.name,
  start_date: row.start_date,
  end_date: row.end_date,
  capacity: row.capacity,
  schedule: row.schedule,
  hours_per_week: row.hours_per_week,
  course_name: courseName,
  teacher_name: teacherName,
  student_count: row.student_count,
  course_count: row.course_count ?? 0,
  academic_year_id: row.academic_year_id ?? null,
  program_id: row.program_id,
  program_name: programName,
  level: row.level,
  created_at: row.created_at,
  updated_at: row.updated_at,
});

// SELECT with a correlated roster count, dates as text, alias `c`.
const SELECT_CLASS = `
  SELECT c.id, c.course_id, c.teacher_id, c.name,
         c.start_date::text AS start_date, c.end_date::text AS end_date,
         c.capacity, c.schedule, c.hours_per_week::float8 AS hours_per_week,
         c.program_id, c.level, c.academic_year_id,
         c.created_at, c.updated_at,
         (SELECT count(*)::int FROM classes__class_student cs WHERE cs.class_id = c.id) AS student_count,
         (SELECT count(*)::int FROM classes__class_course_teacher ct WHERE ct.class_id = c.id::text) AS course_count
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
  capacity: row.capacity ?? 0,
  schedule: null,
  hours_per_week: 0,
  course_name: null,
  teacher_name: null,
  student_count: studentCount,
  // A cohort's subjects live in the same class_course_teacher table, keyed by
  // its id — but the count is resolved by the caller (selectCohorts does not
  // join), so a cohort reports 0 rather than a wrong number.
  course_count: 0,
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

/* ------------------------------------------------------------------ */
/* Class membership — the ONE write path                               */
/* ------------------------------------------------------------------ */

/**
 * Where a student's class membership is decided, for every door in the app.
 *
 * THE PROBLEM THIS SOLVES. Membership used to be written to two stores that
 * never spoke to each other: `classes__class_student` (this plugin's
 * enroll/unenroll, i.e. Classes → Gérer la classe → Roster) and
 * `students__student.class_id` (the students plugin's update/register/
 * enrollStudent, i.e. the student record, Scolarité, re-enrolment,
 * assign-batch). A student assigned from one door was invisible to the other:
 * on the day this was unified, EVERY roster row in a real-class tenant had a
 * NULL `class_id` on the student record (`scripts/class-membership-report.mjs`).
 *
 * THE MODEL. Two modes, one function:
 *   • REAL CLASS  — `classId` names a `classes__class` row. That table is
 *     canonical (it carries capacity and the enrolment date); `class_id` on the
 *     student is its mirror.
 *   • COHORT      — `classId` names a `classes__cohort` row. The join table
 *     CANNOT hold it (its FK targets `classes__class`), so the student's own
 *     `class_id` is canonical and the join table stays empty. This is the state
 *     of `iteam_university` and it is why the roster modal there could not
 *     enrol anyone: `enroll` demanded a `classes__class` row that never exists.
 *
 * WHY THE MIRROR IS A BUS CALL AND NOT PART OF THE TRANSACTION. The two stores
 * belong to two plugins, and a plugin may not touch another's tables (the
 * boundaries gate). So the primary write commits first, then the mirror is
 * requested over the bus. A failed mirror is logged, never thrown: the students
 * plugin being unavailable must not make a class unusable — the same
 * best-effort rule every other cross-plugin call here follows. The mismatch
 * report is the safety net for that window.
 *
 * NO RECURSION BY CONSTRUCTION. `students.update` mirrors back into this
 * function; this function mirrors into `students.update`. Each carries
 * `syncMembership: false` on its outbound hop, so a write is always exactly two
 * hops and can never loop, whichever door it entered by.
 */
interface MembershipResult {
  studentId: string;
  classId: string | null;
  mode: 'class' | 'cohort' | 'cleared';
  /** True when the student was already exactly where they were asked to be. */
  unchanged: boolean;
}

/** Cohort row lookup that tolerates a tenant still on classes migration 0002 (no cohort table). */
async function findCohort(ctx: PluginExecutionContext, id: string): Promise<{ id: string; capacity: number | null } | null> {
  try {
    const rows = await ctx.db.query<{ id: string; capacity: number | null }>(
      'SELECT id::text AS id, capacity FROM classes__cohort WHERE id::text = $1 AND deleted_at IS NULL',
      [id],
    );
    return rows[0] ?? null;
  } catch {
    return null; // table absent — treated as "not a cohort"
  }
}

async function applyMembership(
  ctx: PluginExecutionContext,
  input: { studentId: string; classId: string | null; mirror?: boolean; strict?: boolean },
): Promise<MembershipResult> {
  const studentId = String(input.studentId ?? '').trim();
  if (!studentId) throw new Error('studentId is required');
  const classId = input.classId == null || String(input.classId).trim() === '' ? null : String(input.classId).trim();
  const strict = input.strict === true;
  const mirror = input.mirror !== false;

  /** Mirror onto the student record. Best-effort by design — see the block comment. */
  /** The programme (filière) the class follows, real class or cohort — null when it has none. */
  const programOf = async (id: string): Promise<string | null> => {
    try {
      const real = await ctx.db.query<{ program_id: string | null }>('SELECT program_id FROM classes__class WHERE id::text = $1', [id]);
      if (real[0]) return real[0].program_id ?? null;
      const coh = await ctx.db.query<{ program_id: string | null }>('SELECT program_id FROM classes__cohort WHERE id::text = $1 AND deleted_at IS NULL', [id]);
      return coh[0]?.program_id ?? null;
    } catch {
      return null; // cohort table absent / not readable — leave the filière alone
    }
  };

  const mirrorToStudent = async (value: string | null): Promise<void> => {
    if (!mirror) return;
    // A student's filière is the one of the class they are in (feedback #488): it is
    // stamped with the class, so the record, the lists, exports and the documents
    // that print "Libellé du programme" can never disagree with the class. Leaving a
    // class (value null) or joining one without a filière changes nothing.
    const programId = value ? await programOf(value) : null;
    const res = await ctx.request('students', 'update', 1, {
      id: studentId,
      classId: value ?? '',
      ...(programId ? { programId } : {}),
      // Stops the students plugin calling straight back into this function.
      syncMembership: false,
    });
    if (!res.ok) {
      ctx.logger.warn('class membership: student mirror failed', {
        studentId, classId: value, reason: res.error?.message ?? 'unknown',
      });
    }
  };

  // ---- clearing -----------------------------------------------------------
  if (classId === null) {
    const removed = await ctx.tx(async (t) => {
      const rows = await t.query<{ class_id: string }>(
        'DELETE FROM classes__class_student WHERE student_id = $1 RETURNING class_id::text AS class_id', [studentId]);
      for (const r of rows) t.emit('classes.class.unenrolled', 1, { classId: r.class_id, studentId });
      return rows;
    });
    await mirrorToStudent(null);
    ctx.logger.info('class membership cleared', { studentId, removed: removed.length });
    return { studentId, classId: null, mode: 'cleared', unchanged: removed.length === 0 };
  }

  // ---- a real class -------------------------------------------------------
  const real = (await ctx.db.query<{ id: string; capacity: number }>(
    'SELECT id::text AS id, capacity FROM classes__class WHERE id::text = $1', [classId]))[0];

  if (real) {
    const outcome = await ctx.tx(async (t) => {
      const already = await t.query('SELECT 1 FROM classes__class_student WHERE class_id = $1 AND student_id = $2', [classId, studentId]);
      if (already.length) {
        // Idempotent for every caller EXCEPT the enroll endpoint, whose 409 is
        // part of its published contract.
        if (strict) throw new Error('student already enrolled');
        return { unchanged: true as const };
      }
      const count = await t.query<{ c: number }>('SELECT count(*)::int AS c FROM classes__class_student WHERE class_id = $1', [classId]);
      if (Number(count[0].c) >= real.capacity) throw new Error('class is full');

      // A student belongs to ONE class: moving them leaves no stale roster row
      // behind. Without this the join table's (class_id, student_id) PK happily
      // holds the same student in several classes at once — 1 such row existed
      // in production when this shipped.
      const moved = await t.query<{ class_id: string }>(
        'DELETE FROM classes__class_student WHERE student_id = $1 AND class_id <> $2 RETURNING class_id::text AS class_id',
        [studentId, classId]);
      for (const m of moved) t.emit('classes.class.unenrolled', 1, { classId: m.class_id, studentId });

      await t.query('INSERT INTO classes__class_student (class_id, student_id) VALUES ($1, $2)', [classId, studentId]);
      t.emit('classes.class.enrolled', 1, { classId, studentId });
      return { unchanged: false as const };
    });
    await mirrorToStudent(classId);
    if (!outcome.unchanged) ctx.logger.info('student enrolled', { classId, studentId });
    return { studentId, classId, mode: 'class', unchanged: outcome.unchanged };
  }

  // ---- a cohort -----------------------------------------------------------
  const cohort = await findCohort(ctx, classId);
  if (!cohort) throw new Error('class not found');

  // Capacity applies to a cohort too, but its roster lives in the students
  // plugin, so the count comes over the bus. A failed count does NOT block the
  // enrolment — refusing to enrol because another plugin is unreachable is the
  // worse failure, and capacity is an administrative limit, not an invariant.
  if (cohort.capacity != null && cohort.capacity > 0) {
    const counts = await cohortStudentCounts(ctx, [classId]);
    const current = counts[classId] ?? 0;
    const isMember = await ctx.request('students', 'get', 1, { id: studentId });
    const currentClass = isMember.ok
      ? String((isMember.payload as { student?: { class_id?: unknown } }).student?.class_id ?? '')
      : '';
    if (currentClass === classId) {
      if (strict) throw new Error('student already enrolled');
      return { studentId, classId, mode: 'cohort', unchanged: true };
    }
    if (current >= cohort.capacity) throw new Error('class is full');
  }

  // Defensive: a cohort id can never be in the join table (FK), but a stale row
  // from a PREVIOUS real-class membership must not survive the move.
  await ctx.tx(async (t) => {
    const stale = await t.query<{ class_id: string }>(
      'DELETE FROM classes__class_student WHERE student_id = $1 RETURNING class_id::text AS class_id', [studentId]);
    for (const r of stale) t.emit('classes.class.unenrolled', 1, { classId: r.class_id, studentId });
  });
  await mirrorToStudent(classId);
  ctx.logger.info('student enrolled in cohort', { classId, studentId });
  return { studentId, classId, mode: 'cohort', unchanged: false };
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
      { operation: 'setStudentClass', version: 1 },
      { operation: 'getStudents', version: 1 },
      { operation: 'getTotalHoursByTeacher', version: 1 },
      { operation: 'getByTeacher', version: 1 },
      { operation: 'getByStudent', version: 1 },
      { operation: 'listCohorts', version: 1 },
      { operation: 'listLevelLabels', version: 1 },
      { operation: 'deleteCohort', version: 1 },
      { operation: 'getGradingFormula', version: 1 },
      { operation: 'setGradingFormula', version: 1 },
      { operation: 'listCourseTeachers', version: 1 },
      { operation: 'assignCourseTeacher', version: 1 },
      { operation: 'removeCourseTeacher', version: 1 },
      { operation: 'statsAssignments', version: 1 },
      { operation: 'statsMeta', version: 1 },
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
      {
        /**
         * A `classes__class` row's programme (filière) + year level, as its
         * OWN columns — mirroring classes__cohort (see 0003_cohort) instead
         * of being derived from courseId. A class is a course SECTION, but
         * the programme/level it belongs to is a fact about the class, not
         * about whichever course it happens to be teaching; deriving it from
         * courseId conflated the two. No data backfill here — a plugin
         * migration has no bus access to the programs catalogue, so existing
         * rows are filled by `scripts/backfill-class-programs.mjs` instead
         * (dry-run by default, drives the HTTP API, same convention as
         * scripts/backfill-payment-academic-year.mjs).
         */
        id: '0007_class_program_level',
        up: `
          ALTER TABLE classes__class ADD COLUMN IF NOT EXISTS program_id TEXT,
                                     ADD COLUMN IF NOT EXISTS level      TEXT;`,
        down: `ALTER TABLE classes__class DROP COLUMN IF EXISTS program_id, DROP COLUMN IF EXISTS level;`,
      },
      {
        /**
         * The academic YEAR a class belongs to, as its own column — mirroring
         * classes__cohort, which has had one since 0003.
         *
         * Until now a `classes__class` row was placed in a year only by its
         * start_date/end_date range, which is why the form asked for both. The
         * global header year selector is the real scoping control, so the dates
         * became a second, hand-maintained source of the same fact.
         *
         * Deliberately ADD-only: start_date/end_date/course_id/teacher_id stay
         * NOT NULL and are filled by `create` (dates from the chosen year, the
         * two ids as a mirror of the first assigned subject). Making them
         * nullable would emit `ALTER TABLE … DROP NOT NULL` into the Prisma
         * align diff, which `scripts/prisma-migrate-tenants.sh` REFUSES
         * (`^\s*(DROP|ALTER TABLE .* DROP)`) — that is what stalls a deploy.
         */
        id: '0008_class_academic_year',
        up: `
          ALTER TABLE classes__class ADD COLUMN IF NOT EXISTS academic_year_id TEXT;
          CREATE INDEX IF NOT EXISTS idx_classes__class_academic_year ON classes__class (academic_year_id);`,
        down: `
          DROP INDEX IF EXISTS idx_classes__class_academic_year;
          ALTER TABLE classes__class DROP COLUMN IF EXISTS academic_year_id;`,
      },
      {
        // A class GROUP has no room of its own (feedback #432): the room belongs
        // to a séance (planning) or an exam, each of which carries it. The
        // column was already off the class form and empty on every real
        // tenant, so it goes.
        id: '0009_drop_class_room',
        up: `ALTER TABLE classes__class DROP COLUMN IF EXISTS room;`,
        down: `ALTER TABLE classes__class ADD COLUMN IF NOT EXISTS room TEXT NOT NULL DEFAULT '';`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    /**
     * Statistics: subject-teacher assignments of one academic year.
     *
     * The year's GROUPS are its classes__class rows plus its live cohorts —
     * both, not whichever cohortMode() picks: a tenant that created a few
     * classes on top of its imported cohorts (iteam_university since
     * 2026-10-14) still has its enrolments and assignments on the cohorts, and
     * counting only the classes would erase them from the figures. Demo groups
     * (passed in `exclude.groupIds`) never count.
     *
     * A classes__class_course_teacher row means "this (group, subject) HAS a
     * teacher"; the subjects a group SHOULD have are derived on read from the
     * programme plan, so the missing pairs cannot be counted here — only the
     * groups with no assignment at all, which is exact.
     */
    reg.onRequest('statsAssignments', 1, async (payload, ctx) => withStatsTimeout(ctx, async (db) => {
      const scope = StatsScopeSchema.parse(payload ?? {});
      const includePairs = (payload as { includePairs?: unknown }).includePairs === true;
      // A tenant still at classes migration 0002 has no cohort table (see selectCohorts).
      const groupsSql = async (): Promise<string> => {
        const probe = await db.query<{ present: boolean }>(`SELECT to_regclass('classes__cohort') IS NOT NULL AS present`);
        return probe[0]?.present
          ? `SELECT id::text AS id FROM classes__class WHERE academic_year_id = $1
             UNION SELECT id::text AS id FROM classes__cohort WHERE academic_year_id = $1 AND deleted_at IS NULL`
          : 'SELECT id::text AS id FROM classes__class WHERE academic_year_id = $1';
      };
      const cte = `WITH g AS (SELECT id FROM (${await groupsSql()}) all_groups WHERE NOT (id = ANY($2::text[]))),
                        a AS (SELECT a.class_id, a.course_id, a.teacher_id FROM classes__class_course_teacher a
                               JOIN g ON g.id = a.class_id WHERE a.teacher_id IS NOT NULL)`;
      const params = [scope.academicYearId, scope.exclude.groupIds];
      const totals = await db.query<{ groups_in_year: number; groups_without: number; pairs: number; teachers_assigned: number }>(
        `${cte} SELECT (SELECT count(*) FROM g)::int AS groups_in_year,
                       (SELECT count(*) FROM g WHERE NOT EXISTS (SELECT 1 FROM a WHERE a.class_id = g.id))::int AS groups_without,
                       (SELECT count(*) FROM (SELECT DISTINCT class_id, course_id FROM a) p)::int AS pairs,
                       (SELECT count(DISTINCT teacher_id) FROM a)::int AS teachers_assigned`,
        params,
      );
      const perTeacher = await db.query<{ bucket: string; teachers: number }>(
        `${cte} SELECT CASE WHEN n = 1 THEN '1' WHEN n = 2 THEN '2' WHEN n <= 4 THEN '3-4' ELSE '5+' END AS bucket,
                       count(*)::int AS teachers
                  FROM (SELECT teacher_id, count(DISTINCT (class_id, course_id)) AS n FROM a GROUP BY teacher_id) t
                 GROUP BY 1`,
        params,
      );
      const pairs = includePairs
        ? await db.query<{ classId: string; courseId: string }>(
            `${cte} SELECT DISTINCT class_id AS "classId", course_id AS "courseId" FROM a WHERE course_id IS NOT NULL LIMIT 5000`,
            params,
          )
        : undefined;
      const t = totals[0];
      return {
        groupsInYear: t?.groups_in_year ?? 0,
        groupsWithoutAssignment: t?.groups_without ?? 0,
        pairs: t?.pairs ?? 0,
        teachersAssigned: t?.teachers_assigned ?? 0,
        perTeacher,
        ...(pairs ? { pairList: pairs } : {}),
      };
    }));

    /**
     * Statistics: labels for group ids — a class or a cohort, whichever holds
     * the id — plus every demo group id (the seed's `[DEMO]` name prefix).
     * Also what attendance.getStats uses to label its classes in ONE call.
     */
    reg.onRequest('statsMeta', 1, async (payload, ctx) => {
      const { ids } = StatsMetaSchema.parse(payload ?? {});
      const prefix = `${DEMO_MARKERS.namePrefix}%`;
      const names: Record<string, string> = {};
      const courseNames: Record<string, string | null> = {};
      const demoIds: string[] = [];
      const fromCohorts = async <T>(fn: () => Promise<T[]>): Promise<T[]> => {
        try { return await fn(); } catch { return []; } // tenant without the cohort table
      };
      if (ids.length) {
        for (const r of await fromCohorts(() =>
          ctx.db.query<{ id: string; name: string }>('SELECT id::text AS id, name FROM classes__cohort WHERE id::text = ANY($1::text[])', [ids]))) {
          names[r.id] = r.name;
          courseNames[r.id] = null;
        }
        // A class wins over a cohort with the same id: classes are what the app shows outside cohort mode.
        const cls = await ctx.db.query<{ id: string; name: string; course_id: string | null }>(
          'SELECT id::text AS id, name, course_id FROM classes__class WHERE id::text = ANY($1::text[])', [ids],
        );
        for (const r of cls) names[r.id] = r.name;
        const courseIds = [...new Set(cls.map((r) => r.course_id).filter((x): x is string => !!x))];
        const courseLabels = courseIds.length ? await ctx.request('courses', 'statsMeta', 1, { ids: courseIds }) : null;
        const labels = courseLabels?.ok ? (courseLabels.payload as { names?: Record<string, string> }).names ?? {} : {};
        for (const r of cls) courseNames[r.id] = r.course_id ? labels[r.course_id] ?? null : null;
      }
      for (const r of await ctx.db.query<{ id: string }>('SELECT id::text AS id FROM classes__class WHERE name LIKE $1', [prefix])) demoIds.push(r.id);
      for (const r of await fromCohorts(() =>
        ctx.db.query<{ id: string }>('SELECT id::text AS id FROM classes__cohort WHERE name LIKE $1', [prefix]))) demoIds.push(r.id);
      return { names, courseNames, demoIds: [...new Set(demoIds)] };
    });

    // Re-fetch one class row (with roster count) by id.
    const fetchRow = (ctx: PluginExecutionContext, id: string) =>
      ctx.db.query<ClassRow>(`${SELECT_CLASS} WHERE c.id = $1`, [id]).then((r) => r[0] ?? null);

    const resolved = async (ctx: PluginExecutionContext, row: ClassRow): Promise<ClassResponse> =>
      toResponse(
        row,
        await resolveName(ctx, 'courses', row.course_id, 'course'),
        await resolveName(ctx, 'teachers', row.teacher_id, 'teacher'),
        row.program_id ? (await resolveProgramNames(ctx, [row.program_id])).get(row.program_id) ?? null : null,
      );

    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateClassSchema.safeParse(payload);
      if (!parsed.success) throw new Error('name and capacity are required');
      const c = parsed.data;
      // The year is the class's scope now (the header selector), so it defaults
      // to the active one like every other module's rows.
      const yearId = c.academicYearId ?? (await resolveActiveYearId(ctx));
      // start_date/end_date are NOT NULL and no longer asked for: fill them
      // from the year itself, so the date range a legacy reader sees always
      // AGREES with the year rather than being a second, stale answer.
      const range = await resolveYearRange(ctx, yearId);
      const id = await ctx.tx(async (t) => {
        await assertClassNameFree(t, c.name, c.programId ?? null, yearId ?? null, null);
        const rows = await t.query<{ id: string }>(
          `INSERT INTO classes__class (course_id, teacher_id, name, start_date, end_date, capacity, schedule, hours_per_week, program_id, level, academic_year_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
          [
            // '' rather than NULL: the columns stay NOT NULL (see 0008) and are
            // a MIRROR of the first assigned subject, written by
            // assignCourseTeacher — never the authority.
            c.courseId ?? '', c.teacherId ?? '', c.name.trim(),
            c.startDate ?? range.start, c.endDate ?? range.end,
            c.capacity,
            c.schedule?.trim() ?? null, c.hoursPerWeek, c.programId ?? null, c.level ?? null, yearId,
          ],
        );
        const created = rows[0];
        t.emit('classes.class.created', 1, { id: created.id, name: c.name, courseId: c.courseId ?? null });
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
      const all = await ctx.db.query<ClassRow>(`${SELECT_CLASS} ORDER BY c.id DESC`);
      const yearId = academicYearId != null ? String(academicYearId).trim() : '';
      if (all.length) {
        /*
         * The year filter is applied HERE, in JS, not in the SQL above: the
         * cohort fallback below is gated on "classes__class is COMPLETELY
         * empty" (see the block comment), and filtering in SQL would turn that
         * into "no class matches this year" — a tenant with classes in 2025/26
         * would silently start listing cohorts the moment 2026/27 was selected.
         *
         * A NULL academic_year_id (every row created before 0008) matches EVERY
         * year rather than none: those classes are still real, and hiding them
         * from all years is the worse failure.
         */
        const rows = yearId ? all.filter((r) => !r.academic_year_id || r.academic_year_id === yearId) : all;
        // Resolve each unique course/teacher/programme once.
        // Batched (one list call per plugin past two ids), not one bus round trip
        // per distinct course/teacher — that N+1 was ~85% of GET /classes.
        const [courseNames, teacherNames] = await Promise.all([
          resolveNames(ctx, 'courses', rows.map((r) => r.course_id), 'course'),
          resolveNames(ctx, 'teachers', rows.map((r) => r.teacher_id), 'teacher'),
        ]);
        const programNames = await resolveProgramNames(ctx, rows.map((r) => r.program_id));
        return {
          classes: rows.map((r) =>
            toResponse(r, courseNames.get(r.course_id) ?? null, teacherNames.get(r.teacher_id) ?? null, r.program_id ? programNames.get(r.program_id) ?? null : null),
          ),
        };
      }
      // Cohort fallback — a cohort's imported year IS a scheduling year id.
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
      const [courseNames, teacherNames] = await Promise.all([
        resolveNames(ctx, 'courses', rows.map((r) => r.course_id), 'course'),
        resolveNames(ctx, 'teachers', rows.map((r) => r.teacher_id), 'teacher'),
      ]);
      const programNames = await resolveProgramNames(ctx, rows.map((r) => r.program_id));
      return rows.map((r) =>
        toResponse(r, courseNames.get(r.course_id) ?? null, teacherNames.get(r.teacher_id) ?? null, r.program_id ? programNames.get(r.program_id) ?? null : null),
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
     * Every (programme, level label) written on a class, in any academic year: what Scolarité ›
     * level progression offers to configure. Same source as `list`: cohorts only when the school
     * has no `classes__class` row at all.
     */
    reg.onRequest('listLevelLabels', 1, async (_payload, ctx) => {
      const db = ctx.db.allYears();
      const pick = (table: 'classes__class' | 'classes__cohort') =>
        table === 'classes__class'
          ? db.query<{ programId: string; level: string }>(
              `SELECT DISTINCT program_id AS "programId", btrim(level) AS level FROM classes__class
                WHERE program_id IS NOT NULL AND btrim(coalesce(level, '')) <> ''`,
            )
          : db.query<{ programId: string; level: string }>(
              `SELECT DISTINCT program_id AS "programId", btrim(level) AS level FROM classes__cohort
                WHERE deleted_at IS NULL AND program_id IS NOT NULL AND btrim(coalesce(level, '')) <> ''`,
            );
      const present = await db.query<{ present: boolean }>('SELECT EXISTS(SELECT 1 FROM classes__class) AS present');
      if (present[0]?.present) return { labels: await pick('classes__class') };
      try {
        return { labels: await pick('classes__cohort') };
      } catch {
        return { labels: [] }; // a tenant from before the cohort table
      }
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
      // `teacherId` is what ScopeService asks for: the subjects this teacher was
      // assigned PER CLASS. Without it a teacher's course authority came only
      // from the course-level teacher list, so being made responsible for a
      // subject *for one class* granted nothing — not even uploading its files.
      const teacherId = String((payload as { teacherId?: unknown }).teacherId ?? '').trim();
      // `courseId` is the course page's question ("who teaches THIS subject").
      // Filtering here avoids downloading every assignment in the school and
      // then dropping them in the browser — a large school was showing
      // "no teacher" when that download failed (feedback #735).
      const courseId = String((payload as { courseId?: unknown }).courseId ?? '').trim();
      const where: string[] = [];
      const params: string[] = [];
      if (classId) {
        params.push(classId);
        where.push(`class_id = $${params.length}`);
      }
      if (teacherId) {
        params.push(teacherId);
        where.push(`teacher_id = $${params.length}`);
      }
      if (courseId) {
        params.push(courseId);
        where.push(`course_id = $${params.length}`);
      }
      const rows = await ctx.db.query<CourseTeacherRow>(
        `SELECT id, class_id, course_id, teacher_id, cc_formula, semester, created_at, updated_at
           FROM classes__class_course_teacher
           ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id ASC`,
        params,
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
          /*
           * An OMITTED ccFormula/semester keeps what is stored; only an explicit
           * value (null included) overwrites it. The class page now sends the
           * teacher alone — both other fields come from the programme (feedback
           * #443) — and changing who teaches a subject must not blank a formula
           * somebody recorded earlier.
           */
          await t.query(
            `UPDATE classes__class_course_teacher
                SET teacher_id = $2,
                    cc_formula = CASE WHEN $5::boolean THEN $3 ELSE cc_formula END,
                    semester   = CASE WHEN $6::boolean THEN $4 ELSE semester END,
                    updated_at = now()
              WHERE id = $1`,
            [existing[0].id, teacherId, ccFormula, semester, p.ccFormula !== undefined, p.semester !== undefined],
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
        /*
         * Mirror the FIRST subject onto the class's legacy scalars, exactly as
         * Phase 39 mirrors a course's first teacher onto courses__course.
         * They are NOT NULL and a programme-shaped class is created with them
         * empty, so without this every single-course consumer that was never
         * touched — exams' resolveCourseId, teacher-payments, the timetable,
         * ScopeService.indexClasses — would resolve '' instead of a real
         * subject. Only filled while empty: it is a mirror, never a second
         * answer that can disagree once several subjects exist.
         */
        await t.query(
          `UPDATE classes__class
              SET course_id  = CASE WHEN COALESCE(course_id, '')  = '' THEN $2 ELSE course_id  END,
                  teacher_id = CASE WHEN COALESCE(teacher_id, '') = '' THEN $3 ELSE teacher_id END,
                  updated_at = now()
            WHERE id::text = $1`,
          [classId, courseId, teacherId],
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
        // Re-point the mirror at whatever subject is now first — a scalar left
        // naming a subject the class no longer takes is worse than an empty one.
        await t.query(
          `UPDATE classes__class c
              SET course_id  = COALESCE((SELECT ct.course_id  FROM classes__class_course_teacher ct WHERE ct.class_id = $1 ORDER BY ct.id ASC LIMIT 1), ''),
                  teacher_id = COALESCE((SELECT ct.teacher_id FROM classes__class_course_teacher ct WHERE ct.class_id = $1 ORDER BY ct.id ASC LIMIT 1), ''),
                  updated_at = now()
            WHERE c.id::text = $1 AND c.course_id = $2`,
          [classId, courseId],
        );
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
        // Only a change of name or filière can create a clash; the year is not
        // editable here, so the row's own year is the one to compare in.
        if (p.name !== undefined || p.programId !== undefined) {
          const cur = (await t.query<{ name: string; program_id: string | null; academic_year_id: string | null }>(
            'SELECT name, program_id::text AS program_id, academic_year_id::text AS academic_year_id FROM classes__class WHERE id::text = $1',
            [id],
          ))[0];
          if (!cur) throw new Error('class not found');
          await assertClassNameFree(
            t,
            p.name ?? cur.name,
            p.programId !== undefined ? p.programId ?? null : cur.program_id,
            cur.academic_year_id,
            id,
          );
        }
        const rows = await t.query<{ id: string }>(
          `UPDATE classes__class
              SET course_id  = COALESCE($2, course_id),
                  teacher_id = COALESCE($3, teacher_id),
                  name       = COALESCE($4, name),
                  start_date = COALESCE($5::date, start_date),
                  end_date   = COALESCE($6::date, end_date),
                  capacity   = COALESCE($7, capacity),
                  schedule   = CASE WHEN $8::boolean THEN $9 ELSE schedule END,
                  hours_per_week = COALESCE($10, hours_per_week),
                  program_id = CASE WHEN $11::boolean THEN $12 ELSE program_id END,
                  level      = CASE WHEN $13::boolean THEN $14 ELSE level END,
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
            p.capacity ?? null,
            p.schedule !== undefined,
            p.schedule ?? null,
            p.hoursPerWeek ?? null,
            p.programId !== undefined,
            p.programId ?? null,
            p.level !== undefined,
            p.level ?? null,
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

    /**
     * Enroll a student. Capacity + duplicate rules are unchanged (both still
     * 409 through the gateway); what changed is that the student record is now
     * kept in step, and a COHORT id is accepted instead of being rejected as
     * "class not found" — which is what made the roster modal unusable on
     * every cohort-mode tenant. See applyMembership.
     */
    reg.onRequest('enroll', 1, async (payload, ctx) => {
      const classId = String((payload as { id?: unknown }).id ?? '').trim();
      if (!classId) throw new Error('id is required');
      const parsed = EnrollStudentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId is required');
      await applyMembership(ctx, { studentId: parsed.data.studentId, classId, strict: true });
      return { classId, studentId: parsed.data.studentId, enrolled: true };
    });

    /**
     * The single membership use-case, exposed so the students plugin can mirror
     * back into it. `mirror: false` marks that inbound hop, which is what makes
     * the two-way sync terminate.
     */
    reg.onRequest('setStudentClass', 1, async (payload, ctx) => {
      const p = (payload ?? {}) as { studentId?: unknown; classId?: unknown; mirror?: unknown };
      const r = await applyMembership(ctx, {
        studentId: String(p.studentId ?? ''),
        classId: p.classId == null ? null : String(p.classId),
        mirror: p.mirror !== false,
      });
      return { studentId: r.studentId, classId: r.classId, mode: r.mode, unchanged: r.unchanged };
    });

    /**
     * Unenroll. Removing the roster row now also clears the student record's
     * `class_id` — leaving it set was how an unenrolled student kept showing a
     * class on their own file. In cohort mode there is no roster row to delete,
     * so membership IS that field and clearing it is the whole operation.
     */
    reg.onRequest('unenroll', 1, async (payload, ctx) => {
      const classId = String((payload as { id?: unknown }).id ?? '').trim();
      const studentId = String((payload as { studentId?: unknown }).studentId ?? '').trim();
      if (!classId || !studentId) throw new Error('id and studentId are required');

      const joined = await ctx.db.query(
        'SELECT 1 FROM classes__class_student WHERE class_id::text = $1 AND student_id = $2', [classId, studentId]);
      if (!joined.length) {
        // Not on the roster: only a cohort member of THIS class may still be
        // unenrolled (their membership is the field, not a row). Anything else
        // is the 404 the endpoint has always returned.
        const res = await ctx.request('students', 'get', 1, { id: studentId });
        const own = res.ok ? String((res.payload as { student?: { class_id?: unknown } }).student?.class_id ?? '') : '';
        if (own !== classId) throw new Error('student not enrolled');
      }
      await applyMembership(ctx, { studentId, classId: null });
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
      if (rows.length) {
        const res = await ctx.request('students', 'getBasics', 1, { ids: rows.map((r) => r.student_id) });
        const list = (res.ok ? ((res.payload as { students?: Array<{ id: string; name: string; email: string; first_name?: string | null; last_name?: string | null }> }).students ?? []) : []);
        const byId = new Map(list.map((s) => [String(s.id), s]));
        const students: EnrolledStudent[] = rows.map((r) => {
          const s = byId.get(String(r.student_id));
          return { id: r.student_id, name: s?.name ?? null, email: s?.email ?? null, enrolled_at: r.enrolled_at, first_name: s?.first_name ?? null, last_name: s?.last_name ?? null };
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
      // Only this cohort's members (filtered in SQL), not every student of the school.
      const res = await ctx.request('students', 'list', 1, { classId });
      const list = res.ok ? ((res.payload as { students?: unknown[] }).students ?? []) : [];
      const members = (list as Array<{ id: string; name?: string; email?: string; class_id?: string | null; created_at?: string; first_name?: string | null; last_name?: string | null }>)
        .filter((s) => String(s.class_id ?? '') === classId);
      return {
        students: members.map<EnrolledStudent>((s) => ({
          id: String(s.id),
          name: s.name ?? null,
          email: s.email ?? null,
          // A cohort records no enrolment date; the student's own creation date
          // is the closest true fact rather than inventing "today".
          enrolled_at: s.created_at ?? '',
          first_name: s.first_name ?? null,
          last_name: s.last_name ?? null,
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
