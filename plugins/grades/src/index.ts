import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  GradeResponse,
  StudentAveragesResponse,
  AverageEntry,
  ClassAverageResponse,
  PublicationResponse,
  CreateGradeSchema,
  UpdateGradeSchema,
  BulkGradeSchema,
  GetGradesSchema,
  GetGradesByStudentSchema,
  CalculateAveragesSchema,
  CalculateClassAverageSchema,
  GetSubjectSheetSchema,
  SubjectSheetResponse,
  GetStudentSubjectMarksSchema,
  StudentSubjectMarks,
  GradeFormulaWeights,
  computeGradeAverages,
  PublishResultsSchema,
  parseGradeFormula,
  DEFAULT_GRADE_FORMULA,
  isGradeFormula,
  normalizeModuleRegime,
  parseCcRegimeFormula,
  CC_DEFAULT_WEIGHTS,
  PROJECT_REGIME_WEIGHTS,
  StatsScopeSchema,
  withStatsTimeout,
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
 * Since migration 0004 a grade also carries the class's COURSE (denormalized at
 * create time), a SEMESTER, absences (exam/ds), a validated/draft flag and
 * per-CC breakdown (cc_details); deleting is a SOFT delete. Results publication
 * is a per-class flag (grades__publication) honoured ONLY by student-facing
 * reads (getByStudent?publishedOnly=true). Averages are COMPUTED on request —
 * never stored as rows — using the configurable grade formula
 * ('CC_40_EX_60' / 'CC_30_TP_30_EX_40', class override then program formula).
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
  category: 'cc' | 'tp' | 'exam' | 'rattrapage' | 'project' | 'final';
  academic_year_id: string | null;
  course_id: string | null;
  semester: string | null;
  cc_details: Record<string, number | string> | null;
  exam_absent: boolean;
  exam_absence_reason: string | null;
  ds_absent: boolean;
  ds_absence_reason: string | null;
  validated: boolean;
  created_at: string;
  updated_at: string;
}

const COLUMNS = `id, class_id, student_id, value::float8 AS value, type, category,
  coefficient::float8 AS coefficient, date::text AS date, teacher_id,
  academic_year_id::text AS academic_year_id, course_id, semester,
  cc_details, exam_absent, exam_absence_reason, ds_absent, ds_absence_reason, validated,
  created_at, updated_at`;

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

/** Resolve the class's course id (used to denormalize course_id at create time). */
async function resolveCourseId(ctx: PluginExecutionContext, classId: string): Promise<string | null> {
  const res = await ctx.request('classes', 'getById', 1, { id: classId });
  const cls = res.ok ? (res.payload as { class?: { course_id?: string } }).class : null;
  return cls?.course_id ?? null;
}

/**
 * Resolve every cross-module name for a set of grade rows, deduped: each unique
 * class and teacher is fetched once, and the student list is fetched once.
 */
async function resolveGrades(ctx: PluginExecutionContext, rows: GradeRow[]): Promise<GradeResponse[]> {
  const classInfo = new Map<string, { className: string | null; courseName: string | null }>();
  // The grade's OWN subject wins over the class's legacy single course: since
  // #439 a mark is entered per (class, matière), and a cohort has no course.
  const courseNames = new Map<string, string | null>();
  const teacherNames = new Map<string, string | null>();
  const studentNames = new Map<string, string>();

  // Independent lookups, each unique id asked once — all in flight together instead of one after the other.
  await Promise.all([
    ...[...new Set(rows.map((r) => r.class_id))].map(async (id) => {
      const res = await ctx.request('classes', 'getById', 1, { id });
      const cls = res.ok ? (res.payload as { class?: { name?: string; course_name?: string | null } }).class : null;
      classInfo.set(id, { className: cls?.name ?? null, courseName: cls?.course_name ?? null });
    }),
    ...[...new Set(rows.map((r) => r.course_id).filter((x): x is string => !!x))].map(async (id) => {
      const res = await ctx.request('courses', 'getById', 1, { id });
      courseNames.set(id, res.ok ? ((res.payload as { course?: { name?: string } }).course?.name ?? null) : null);
    }),
    ...[...new Set(rows.map((r) => r.teacher_id).filter((x): x is string => !!x))].map(async (id) => {
      const res = await ctx.request('teachers', 'getById', 1, { id });
      teacherNames.set(id, res.ok ? ((res.payload as { teacher?: { name?: string } }).teacher?.name ?? null) : null);
    }),
    // Only the students these rows are about — not the whole school's list.
    (async () => {
      const ids = [...new Set(rows.map((r) => String(r.student_id)))];
      if (!ids.length) return;
      const sres = await ctx.request('students', 'getBasics', 1, { ids });
      if (!sres.ok) return;
      for (const s of (sres.payload as { students?: Array<{ id: string; name: string }> }).students ?? []) studentNames.set(String(s.id), s.name);
    })(),
  ]);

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
    course_name: (r.course_id ? courseNames.get(r.course_id) : null) ?? classInfo.get(r.class_id)?.courseName ?? null,
    student_name: studentNames.get(String(r.student_id)) ?? null,
    teacher_name: r.teacher_id ? teacherNames.get(r.teacher_id) ?? null : null,
    academic_year_id: r.academic_year_id ?? null,
    course_id: r.course_id ?? null,
    semester: r.semester ?? null,
    cc_details: r.cc_details ?? null,
    exam_absent: r.exam_absent,
    exam_absence_reason: r.exam_absence_reason ?? null,
    ds_absent: r.ds_absent,
    ds_absence_reason: r.ds_absence_reason ?? null,
    validated: r.validated,
    created_at: r.created_at,
    updated_at: r.updated_at,
  }));
}

// ----------------------------------------------------------------------------
// Average calculation helpers (pure — no bus, no DB).
// ----------------------------------------------------------------------------

const round2 = (n: number) => Math.round(n * 100) / 100;

interface CalcGrade {
  value: number;
  coefficient: number;
  category: string;
}

/**
 * A student's averages for one class given their marks and the formula weights — the SHARED
 * computation (contracts `computeGradeAverages`, also used by deliberation), so the PV and the
 * averages can never disagree. A retake replaces the exam component when better.
 */
function computeFinal(grades: CalcGrade[], weights: GradeFormulaWeights): {
  cc: number | null;
  tp: number | null;
  ds: number | null;
  exam: number | null;
  rattrapage: number | null;
  principale: number | null;
  final: number | null;
} {
  return computeGradeAverages(grades, weights);
}

/** Class → (ccWeight, examWeight) override (the per-class grading formula). */
async function classWeightsOf(ctx: PluginExecutionContext, classId: string): Promise<GradeFormulaWeights | null> {
  const cfRes = await ctx.request('classes', 'getGradingFormula', 1, { id: classId });
  const cf = cfRes.ok ? (cfRes.payload as { ccWeight?: number | null; examWeight?: number | null }) : null;
  if (cf && cf.ccWeight !== null && cf.ccWeight !== undefined && cf.examWeight !== null && cf.examWeight !== undefined) {
    // The per-class override is a CC/Exam split only: TP and DS do not count under it.
    return { cc: Number(cf.ccWeight), tp: 0, ds: 0, exam: Number(cf.examWeight) };
  }
  return null;
}

/** Program formula per class (program_id from students.list, deduped). */
async function formulaByClassMap(
  ctx: PluginExecutionContext,
  classIds: string[],
): Promise<Map<string, string>> {
  // A few classes: only their own students are read. This ran `students.list {}` — every student of
  // the school — once per subject sheet, so a PV of 24 subjects read the school 24 times (feedback #715).
  // Same rows in the same order as the whole list filtered by class, so the same first student decides.
  type Row = { id: string; program_id?: string | null; class_id?: string | null };
  const listed = async (payload: Record<string, unknown>): Promise<Row[]> => {
    const res = await ctx.request('students', 'list', 1, payload);
    return res.ok ? ((res.payload as { students?: Row[] }).students ?? []) : [];
  };
  const students: Row[] = [];
  if (classIds.length <= 8) for (const cid of new Set(classIds)) students.push(...(await listed({ classId: cid })));
  else students.push(...(await listed({})));
  // The program is a property of the STUDENT (their enrolment), not the class —
  // but a class is single-course, and averaging is per student, so resolve the
  // formula per (student, class) through the student's program. We simplify to
  // per-CLASS here by taking the first student's program for that class.
  const programByClass = new Map<string, string | null>();
  for (const g of students) {
    if (g.class_id && !programByClass.has(String(g.class_id)) && g.program_id) {
      programByClass.set(String(g.class_id), g.program_id);
    }
  }
  const formulaByClass = new Map<string, string>();
  for (const pid of new Set([...programByClass.values()].filter(Boolean) as string[])) {
    const res = await ctx.request('programs', 'getById', 1, { id: pid });
    const program = res.ok ? (res.payload as { program?: { gradeFormula?: string } }).program : null;
    if (program?.gradeFormula) {
      for (const [cid, p] of programByClass) {
        if (p === pid) formulaByClass.set(cid, program.gradeFormula as string);
      }
    }
  }
  return formulaByClass;
}

/** The effective weights for a class: override wins, else the program formula. */
async function weightsForClass(ctx: PluginExecutionContext, classId: string, formulasByClass: Map<string, string>): Promise<GradeFormulaWeights & { formula: string }> {
  const override = await classWeightsOf(ctx, classId);
  if (override) return { ...override, formula: `CC_${override.cc}_EX_${override.exam}` };
  const programFormula = formulasByClass.get(classId) ?? DEFAULT_GRADE_FORMULA;
  const w = parseGradeFormula(programFormula);
  return { ...w, formula: programFormula };
}

type SubjectWeights = GradeFormulaWeights & { formula: string; regime: 'MX' | 'CC' | 'P' | null };

/**
 * The weights for ONE subject of a class (feedback #543): the subject's module decides first,
 * and otherwise the class weights stand (class override, else the filière formula).
 * A Contrôle Continu subject is CC + DS, no exam (feedback #549), weighted by its written rule —
 * the subject's own, else its filière's CC rule — read as "CC %, then DS %".
 * A Mixte subject with its own formula uses it. A Projet subject is its one mark, 100 %.
 */
async function weightsForSubject(ctx: PluginExecutionContext, courseId: string, classWeights: GradeFormulaWeights & { formula: string }): Promise<SubjectWeights> {
  const fallback: SubjectWeights = { ...classWeights, regime: null };
  const cr = await ctx.request('courses', 'getById', 1, { id: courseId });
  const moduleId = cr.ok ? (cr.payload as { course?: { module_id?: string | null } }).course?.module_id : null;
  if (!moduleId) return fallback;
  const mr = await ctx.request('modules', 'getById', 1, { id: moduleId });
  const mod = mr.ok ? (mr.payload as { module?: { regime?: string | null; gradeFormula?: string | null; programId?: string } | null }).module : null;
  if (!mod) return fallback;
  const regime = normalizeModuleRegime(mod.regime);
  if (regime === 'P') return { ...PROJECT_REGIME_WEIGHTS, formula: 'Projet 100 %', regime };
  if (regime === 'CC') {
    let rule = mod.gradeFormula ?? null;
    if (!rule && mod.programId) {
      const pr = await ctx.request('programs', 'getById', 1, { id: mod.programId });
      rule = pr.ok ? (pr.payload as { program?: { ccGradeFormula?: string | null } }).program?.ccGradeFormula ?? null : null;
    }
    const w = parseCcRegimeFormula(rule) ?? CC_DEFAULT_WEIGHTS;
    return { cc: w.cc, tp: 0, ds: w.ds, exam: 0, formula: rule ?? `CC ${w.cc} % · DS ${w.ds} %`, regime };
  }
  if (mod.gradeFormula && isGradeFormula(mod.gradeFormula)) return { ...parseGradeFormula(mod.gradeFormula), formula: mod.gradeFormula, regime };
  return { ...classWeights, regime };
}

/** Whether the class's results are published, i.e. whether its students can already see the mark. */
async function isPublished(t: { query<T>(sql: string, params?: unknown[]): Promise<T[]> }, classId: string): Promise<boolean> {
  return (await t.query<{ published: boolean }>('SELECT published FROM grades__publication WHERE class_id = $1', [classId]))[0]?.published === true;
}

const grades: PluginModule = {
  manifest: {
    id: 'grades',
    name: 'Grades',
    version: '0.2.0',
    dependencies: [],
    data: { namespace: 'grades' },
    publishes: [
      { type: 'grades.grade.created', version: 1 },
      { type: 'grades.grade.updated', version: 1 },
      { type: 'grades.grade.deleted', version: 1 },
      { type: 'grades.results.published', version: 1 },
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
      { operation: 'calculateAverages', version: 1 },
      { operation: 'calculateClassAverage', version: 1 },
      { operation: 'getSubjectSheet', version: 1 },
      { operation: 'getStudentSubjectMarks', version: 1 },
      { operation: 'publishResults', version: 1 },
      { operation: 'getPublication', version: 1 },
      { operation: 'statsCcCoverage', version: 1 },
    ],
    entitlement: 'grades',
    migrations: [
      // 0004 below is ADDITIVE (never edit an applied migration).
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
      {
        // iteam fidelity: course link (denormalized from the class), semester,
        // CC breakdown + absence flags + validated/draft + soft delete, and the
        // per-class RESULTS PUBLICATION table. All idempotent.
        id: '0004_grade_details',
        up: `
          ALTER TABLE grades__grade ADD COLUMN IF NOT EXISTS course_id TEXT;
          ALTER TABLE grades__grade ADD COLUMN IF NOT EXISTS semester TEXT;
          ALTER TABLE grades__grade ADD COLUMN IF NOT EXISTS cc_details JSONB;
          ALTER TABLE grades__grade ADD COLUMN IF NOT EXISTS exam_absent BOOLEAN NOT NULL DEFAULT false;
          ALTER TABLE grades__grade ADD COLUMN IF NOT EXISTS exam_absence_reason TEXT;
          ALTER TABLE grades__grade ADD COLUMN IF NOT EXISTS ds_absent BOOLEAN NOT NULL DEFAULT false;
          ALTER TABLE grades__grade ADD COLUMN IF NOT EXISTS ds_absence_reason TEXT;
          ALTER TABLE grades__grade ADD COLUMN IF NOT EXISTS validated BOOLEAN NOT NULL DEFAULT false;
          ALTER TABLE grades__grade ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
          CREATE INDEX IF NOT EXISTS idx_grades__grade_course ON grades__grade (course_id);
          CREATE TABLE IF NOT EXISTS grades__publication (
            class_id     TEXT PRIMARY KEY,
            published    BOOLEAN NOT NULL DEFAULT false,
            published_at TIMESTAMPTZ,
            updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
          );`,
        down: `DROP TABLE IF EXISTS grades__publication;
               ALTER TABLE grades__grade DROP COLUMN IF EXISTS course_id;
               ALTER TABLE grades__grade DROP COLUMN IF EXISTS semester;
               ALTER TABLE grades__grade DROP COLUMN IF EXISTS cc_details;
               ALTER TABLE grades__grade DROP COLUMN IF EXISTS exam_absent;
               ALTER TABLE grades__grade DROP COLUMN IF EXISTS exam_absence_reason;
               ALTER TABLE grades__grade DROP COLUMN IF EXISTS ds_absent;
               ALTER TABLE grades__grade DROP COLUMN IF EXISTS ds_absence_reason;
               ALTER TABLE grades__grade DROP COLUMN IF EXISTS validated;
               ALTER TABLE grades__grade DROP COLUMN IF EXISTS deleted_at;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    /**
     * Statistics: CC assessment coverage and the CC note distribution of one
     * academic year.
     *
     * A CC note is per (student, group, subject): Σ(value × coefficient) /
     * Σ coefficient over its `cc` and `project` marks — exactly the CC column
     * of Saisie des notes (StudentMarksTable.tsx), so the two never disagree. Bins are
     * [0,4) [4,8) [8,12) [12,16) [16,20]: lower bound inclusive, the last one
     * closed, so a 12.00 lands in 12–16 and nothing is counted twice.
     *
     * `pairs` are the year's recorded (group, subject) assignments, handed over
     * by the composer from classes.statsAssignments; pair coverage is measured
     * against them only. Demo groups / subjects / students are excluded.
     */
    reg.onRequest('statsCcCoverage', 1, async (payload, ctx) => withStatsTimeout(ctx, async (db) => {
      const scope = StatsScopeSchema.parse(payload ?? {});
      const rawPairs = (payload as { pairs?: unknown }).pairs;
      const pairs = Array.isArray(rawPairs)
        ? rawPairs.slice(0, 5000).map((p) => p as { classId?: unknown; courseId?: unknown })
            .filter((p) => p.classId != null && p.courseId != null)
            .map((p) => ({ classId: String(p.classId), courseId: String(p.courseId) }))
        : [];
      const base = `WITH g AS (
          SELECT student_id, class_id, course_id, category, value::float8 AS value, coefficient::float8 AS coefficient
            FROM grades__grade
           WHERE academic_year_id = $1 AND deleted_at IS NULL
             AND NOT (class_id = ANY($2::text[]))
             AND NOT (COALESCE(course_id, '') = ANY($3::text[]))
             AND NOT (student_id = ANY($4::text[]))
        )`;
      const params = [scope.academicYearId, scope.exclude.groupIds, scope.exclude.courseIds, scope.exclude.studentIds];
      const notes = await db.query<{ bin: number; count: number; total: number }>(
        `${base}, notes AS (
            SELECT SUM(value * coefficient) / NULLIF(SUM(coefficient), 0) AS note
              FROM g WHERE category IN ('cc', 'project')
             GROUP BY student_id, class_id, course_id
         )
         SELECT LEAST(floor(GREATEST(note, 0) / 4), 4)::int AS bin, count(*)::int AS count, SUM(note)::float8 AS total
           FROM notes WHERE note IS NOT NULL GROUP BY 1 ORDER BY 1`,
        params,
      );
      const counts = await db.query<{ students_with_cc: number; exam_marks: number }>(
        `${base} SELECT count(DISTINCT student_id) FILTER (WHERE category IN ('cc', 'project'))::int AS students_with_cc,
                        count(*) FILTER (WHERE category = 'exam')::int AS exam_marks FROM g`,
        params,
      );
      let pairsWithCc = 0;
      if (pairs.length) {
        const rows = await db.query<{ c: number }>(
          `${base} SELECT count(*)::int AS c
             FROM unnest($5::text[], $6::text[]) AS p(class_id, course_id)
            WHERE EXISTS (SELECT 1 FROM g WHERE g.class_id = p.class_id AND g.course_id = p.course_id AND g.category IN ('cc', 'project'))`,
          [...params, pairs.map((p) => p.classId), pairs.map((p) => p.courseId)],
        );
        pairsWithCc = rows[0]?.c ?? 0;
      }
      const n = notes.reduce((s, r) => s + r.count, 0);
      return {
        bins: [0, 1, 2, 3, 4].map((bin) => notes.find((r) => r.bin === bin)?.count ?? 0),
        notes: n,
        mean: n > 0 ? notes.reduce((s, r) => s + r.total, 0) / n : null,
        studentsWithCc: counts[0]?.students_with_cc ?? 0,
        examMarks: counts[0]?.exam_marks ?? 0,
        pairs: pairs.length,
        pairsWithCc,
      };
    }));

    const fetchRow = (ctx: PluginExecutionContext, id: string) =>
      ctx.db
        .query<GradeRow>(`SELECT ${COLUMNS} FROM grades__grade WHERE id = $1 AND deleted_at IS NULL`, [id])
        .then((r) => r[0] ?? null);

    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateGradeSchema.safeParse(payload);
      if (!parsed.success) {
        // A specific issue (e.g. the 0-20 grade range) is more useful than the
        // generic message, which was swallowing it (import/bulk-entry rows
        // failed with "…are required" even when every field was PRESENT but
        // out of range).
        const specific = parsed.error.issues.find((i) => i.message !== 'Required');
        throw new Error(specific?.message ?? 'classId, studentId and value are required');
      }
      const g = parsed.data;
      const academicYearId = payload.academicYearId != null ? String(payload.academicYearId).trim() || null : await resolveActiveYearId(ctx);
      const courseId = g.courseId != null ? String(g.courseId).trim() || null : await resolveCourseId(ctx, g.classId);
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO grades__grade
             (class_id, student_id, value, type, category, coefficient, date, teacher_id, academic_year_id,
              course_id, semester, cc_details, exam_absent, exam_absence_reason, ds_absent, ds_absence_reason, validated)
           VALUES ($1,$2,$3,$4,COALESCE($5,'cc'),COALESCE($6,1),COALESCE($7::timestamptz, now()),$8,$9,
                   $10,$11,$12::jsonb,COALESCE($13,false),$14,COALESCE($15,false),$16,COALESCE($17,false)) RETURNING id`,
          [
            g.classId,
            g.studentId,
            g.value,
            g.type ?? null,
            g.category ?? null,
            g.coefficient ?? null,
            g.date ?? null,
            g.teacherId ?? null,
            academicYearId,
            courseId,
            g.semester ?? null,
            g.ccDetails !== undefined ? JSON.stringify(g.ccDetails) : null,
            g.examAbsent ?? null,
            g.examAbsenceReason ?? null,
            g.dsAbsent ?? null,
            g.dsAbsenceReason ?? null,
            g.validated ?? null,
          ],
        );
        t.emit('grades.grade.created', 1, { id: rows[0].id, classId: g.classId, studentId: g.studentId, published: await isPublished(t, g.classId) });
        return rows[0].id;
      });
      const row = await fetchRow(ctx, id);
      ctx.logger.info('grade created', { id });
      return { grade: (await resolveGrades(ctx, [row]))[0] };
    });

    // Bulk entry: many grades for one class in a single transaction.
    reg.onRequest('bulkCreate', 1, async (payload, ctx) => {
      const parsed = BulkGradeSchema.safeParse(payload);
      if (!parsed.success) {
        const specific = parsed.error.issues.find((i) => i.message !== 'Required');
        throw new Error(specific?.message ?? 'classId and a non-empty grades array are required');
      }
      const b = parsed.data;
      const academicYearId = payload.academicYearId != null ? String(payload.academicYearId).trim() || null : await resolveActiveYearId(ctx);
      const courseId = b.courseId ?? (await resolveCourseId(ctx, b.classId));
      const ids = await ctx.tx(async (t) => {
        const out: string[] = [];
        const published = await isPublished(t, b.classId);
        for (const item of b.grades) {
          const rows = await t.query<{ id: string }>(
            `INSERT INTO grades__grade
               (class_id, student_id, value, type, category, coefficient, teacher_id, academic_year_id, course_id, semester, exam_absent, ds_absent, validated)
             VALUES ($1,$2,$3,$4,COALESCE($5,'cc'),COALESCE($6,1),$7,$8,$9,$10,COALESCE($11,false),COALESCE($12,false),false) RETURNING id`,
            [b.classId, item.studentId, item.value, b.type ?? null, b.category ?? null, item.coefficient ?? null, b.teacherId ?? null, academicYearId, courseId, b.semester ?? null, b.examAbsent ?? null, b.dsAbsent ?? null],
          );
          t.emit('grades.grade.created', 1, { id: rows[0].id, classId: b.classId, studentId: item.studentId, published });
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
      const f = GetGradesSchema.safeParse(payload ?? {});
      const filters = f.success ? f.data : {};
      const where: string[] = ['deleted_at IS NULL'];
      const params: unknown[] = [];
      if (filters.studentId) { params.push(filters.studentId); where.push(`student_id = $${params.length}`); }
      if (filters.classId) { params.push(filters.classId); where.push(`class_id = $${params.length}`); }
      if (filters.courseId) { params.push(filters.courseId); where.push(`course_id = $${params.length}`); }
      if (filters.type) { params.push(filters.type); where.push(`type = $${params.length}`); }
      if (filters.category) { params.push(filters.category); where.push(`category = $${params.length}`); }
      if (filters.semester) { params.push(filters.semester); where.push(`semester = $${params.length}`); }
      if (filters.academicYearId) { params.push(filters.academicYearId); where.push(`academic_year_id = $${params.length}`); }
      const rows = await ctx.db.query<GradeRow>(
        `SELECT ${COLUMNS} FROM grades__grade ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC`,
        params,
      );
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
      const where = yearId ? 'WHERE class_id = $1 AND academic_year_id = $2 AND deleted_at IS NULL' : 'WHERE class_id = $1 AND deleted_at IS NULL';
      const rows = await ctx.db.query<GradeRow>(
        `SELECT ${COLUMNS} FROM grades__grade ${where} ORDER BY id DESC`,
        yearId ? [classId, yearId] : [classId],
      );
      return { grades: await resolveGrades(ctx, rows) };
    });

    reg.onRequest('getByStudent', 1, async (payload, ctx) => {
      const parsed = GetGradesByStudentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId is required');
      const { studentId, publishedOnly } = parsed.data;
      const academicYearId = (payload as { academicYearId?: unknown }).academicYearId;
      const yearId = academicYearId != null ? String(academicYearId).trim() : '';
      const where = [`student_id = $1`, 'deleted_at IS NULL'];
      const params: unknown[] = [studentId];
      if (yearId) { params.push(yearId); where.push(`academic_year_id = $${params.length}`); }
      // Publication gate: students only ever see classes whose results have been
      // published. Staff reads pass publishedOnly=false/absent and see everything.
      if (publishedOnly) {
        params.push(studentId);
        where.push(
          `class_id IN (SELECT p.class_id FROM grades__publication p
                         WHERE p.published = true AND p.class_id IN (SELECT class_id FROM grades__grade WHERE student_id = $${params.length} AND deleted_at IS NULL))`,
        );
      }
      const rows = await ctx.db.query<GradeRow>(
        `SELECT ${COLUMNS} FROM grades__grade WHERE ${where.join(' AND ')} ORDER BY id DESC`,
        params,
      );
      return { grades: await resolveGrades(ctx, rows) };
    });

    reg.onRequest('update', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateGradeSchema.safeParse(payload);
      if (!parsed.success) {
        const specific = parsed.error.issues.find((i) => i.message !== 'Required');
        throw new Error(specific?.message ?? 'at least one field is required');
      }
      const p = parsed.data;
      await ctx.tx(async (t) => {
        const mark = `class_id, student_id, value::float8 AS value, coefficient::float8 AS coefficient, category, exam_absent, ds_absent`;
        const before = (await t.query<Record<string, unknown>>(`SELECT ${mark} FROM grades__grade WHERE id = $1 FOR UPDATE`, [id]))[0];
        const rows = await t.query<Record<string, unknown>>(
          `UPDATE grades__grade
              SET class_id    = COALESCE($2, class_id),
                  student_id  = COALESCE($3, student_id),
                  value       = COALESCE($4, value),
                  type        = CASE WHEN $5::boolean THEN $6 ELSE type END,
                  coefficient = COALESCE($7, coefficient),
                  date        = COALESCE($8::timestamptz, date),
                  teacher_id  = CASE WHEN $9::boolean THEN $10 ELSE teacher_id END,
                  category    = COALESCE($11, category),
                  semester    = CASE WHEN $12::boolean THEN $13 ELSE semester END,
                  cc_details  = CASE WHEN $14::boolean THEN $15::jsonb ELSE cc_details END,
                  exam_absent = COALESCE($16, exam_absent),
                  exam_absence_reason = CASE WHEN $17::boolean THEN $18 ELSE exam_absence_reason END,
                  ds_absent   = COALESCE($19, ds_absent),
                  ds_absence_reason = CASE WHEN $20::boolean THEN $21 ELSE ds_absence_reason END,
                  validated   = COALESCE($22, validated),
                  updated_at  = now()
            WHERE id = $1
          RETURNING ${mark}`,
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
            p.semester !== undefined,
            p.semester ?? null,
            p.ccDetails !== undefined,
            p.ccDetails !== undefined ? JSON.stringify(p.ccDetails) : null,
            p.examAbsent ?? null,
            p.examAbsenceReason !== undefined,
            p.examAbsenceReason ?? null,
            p.dsAbsent ?? null,
            p.dsAbsenceReason !== undefined,
            p.dsAbsenceReason ?? null,
            p.validated ?? null,
          ],
        );
        if (!rows[0]) throw new Error('grade not found');
        // The marks sheet saves every line back, changed or not: only a real change counts.
        const now = rows[0];
        const changed = Object.keys(now).some((k) => now[k] !== before?.[k]);
        const classId = String(now.class_id);
        t.emit('grades.grade.updated', 1, { id, classId, studentId: String(now.student_id), changed, published: await isPublished(t, classId) });
      });
      const row = await fetchRow(ctx, id);
      ctx.logger.info('grade updated', { id });
      return { grade: (await resolveGrades(ctx, [row]))[0] };
    });

    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      // SOFT delete — the row survives for audit, but no read path returns it.
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string; class_id: string; student_id: string }>(
          `UPDATE grades__grade SET deleted_at = now(), updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id, class_id, student_id`,
          [id],
        );
        if (!rows[0]) throw new Error('grade not found');
        t.emit('grades.grade.deleted', 1, { id: rows[0].id, classId: rows[0].class_id, studentId: rows[0].student_id, published: await isPublished(t, rows[0].class_id) });
        return rows[0].id;
      });
      ctx.logger.info('grade deleted', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    // --------------------------------------------------- average calculation ---

    /**
     * A student's averages across their classes (optionally scoped to a year /
     * semester). Components come from grade CATEGORIES; the final average uses
     * the class's grading formula (per-class override, else the student's
     * program formula, else the platform default). Averages are computed on
     * request and never stored — a stored average row would double-count when
     * the same grades are aggregated again.
     */
    reg.onRequest('calculateAverages', 1, async (payload, ctx) => {
      const parsed = CalculateAveragesSchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId is required');
      const { studentId, academicYearId, semester } = parsed.data;

      const rows = await ctx.db.query<GradeRow & { category: string }>(
        `SELECT ${COLUMNS} FROM grades__grade
          WHERE student_id = $1 AND deleted_at IS NULL
            ${academicYearId ? 'AND academic_year_id = $2' : ''}
            ${semester ? (academicYearId ? 'AND semester = $3' : 'AND semester = $2') : ''}
          ORDER BY id`,
        academicYearId ? (semester ? [studentId, academicYearId, semester] : [studentId, academicYearId]) : semester ? [studentId, semester] : [studentId],
      );

      const byClass = new Map<string, GradeRow[]>();
      for (const r of rows) {
        const arr = byClass.get(String(r.class_id)) ?? [];
        arr.push(r);
        byClass.set(String(r.class_id), arr);
      }

      const classInfo = new Map<string, { className: string | null; courseName: string | null; courseId: string | null }>();
      for (const cid of byClass.keys()) {
        const res = await ctx.request('classes', 'getById', 1, { id: cid });
        const cls = res.ok ? (res.payload as { class?: { name?: string; course_name?: string | null; course_id?: string } }).class : null;
        classInfo.set(cid, { className: cls?.name ?? null, courseName: cls?.course_name ?? null, courseId: cls?.course_id ?? null });
      }
      const formulas = await formulaByClassMap(ctx, [...byClass.keys()]);

      const perClass: AverageEntry[] = [];
      for (const [classId, gs] of byClass) {
        const weights = await weightsForClass(ctx, classId, formulas);
        const info = classInfo.get(classId);
        const calc = computeFinal(
          gs.map((g) => ({ value: g.value, coefficient: g.coefficient, category: g.category })),
          weights,
        );
        const classSemester = semester ?? gs.find((g) => g.semester)?.semester ?? null;
        perClass.push({
          classId,
          className: info?.className ?? null,
          courseId: info?.courseId ?? null,
          courseName: info?.courseName ?? null,
          semester: classSemester,
          ccAverage: round2(calc.cc as number),
          tpAverage: round2(calc.tp as number),
          examAverage: round2(calc.exam as number),
          rattrapageAverage: round2(calc.rattrapage as number),
          finalAverage: round2(calc.final as number),
          formula: weights.formula,
          grades: gs.length,
        });
      }

      const finals = perClass.map((e) => e.finalAverage).filter((x): x is number => x !== null);
      const semesterFinals = semester ? perClass.filter((e) => e.semester === semester).map((e) => e.finalAverage).filter((x): x is number => x !== null) : [];

      // Student name (best-effort over the bus).
      const sres = await ctx.request('students', 'getBasics', 1, { ids: [studentId] });
      let studentName: string | null = null;
      if (sres.ok) {
        const s = ((sres.payload as { students?: Array<{ id: string; name: string }> }).students ?? []).find((x) => String(x.id) === String(studentId));
        studentName = s?.name ?? null;
      }

      const result: StudentAveragesResponse = {
        studentId,
        studentName,
        academicYearId: academicYearId ?? null,
        perClass,
        semesterAverage: semester && semesterFinals.length ? round2(semesterFinals.reduce((s, x) => s + x, 0) / semesterFinals.length) : null,
        overallAverage: finals.length ? round2(finals.reduce((s, x) => s + x, 0) / finals.length) : null,
      };
      return { averages: result };
    });

    /**
     * Per-student final averages for one class (via the formula) + the class
     * average (mean of non-null student finals). The roster comes from classes;
     * ungraded students appear with null averages.
     */
    reg.onRequest('calculateClassAverage', 1, async (payload, ctx) => {
      const parsed = CalculateClassAverageSchema.safeParse(payload);
      if (!parsed.success) throw new Error('classId is required');
      const { classId, academicYearId } = parsed.data;

      const rosterRes = await ctx.request('classes', 'getStudents', 1, { id: classId });
      const roster = rosterRes.ok
        ? (((rosterRes.payload as { students?: Array<{ id: string; name?: string }> }).students) ?? [])
        : [];
      const gradeRows = await ctx.db.query<GradeRow & { category: string }>(
        `SELECT ${COLUMNS} FROM grades__grade
          WHERE class_id = $1 AND deleted_at IS NULL
            ${academicYearId ? 'AND academic_year_id = $2' : ''}`,
        academicYearId ? [classId, academicYearId] : [classId],
      );

      const clsRes = await ctx.request('classes', 'getById', 1, { id: classId });
      const cls = clsRes.ok
        ? (clsRes.payload as { class?: { name?: string; course_name?: string | null } }).class
        : null;

      const formulas = await formulaByClassMap(ctx, [classId]);
      const weights = await weightsForClass(ctx, classId, formulas);

      const byStudent = new Map<string, GradeRow[]>();
      for (const g of gradeRows) {
        const arr = byStudent.get(String(g.student_id)) ?? [];
        arr.push(g);
        byStudent.set(String(g.student_id), arr);
      }

      const students = roster.map((s) => {
        const gs = byStudent.get(String(s.id)) ?? [];
        const calc = computeFinal(
          gs.map((g) => ({ value: g.value, coefficient: g.coefficient, category: g.category })),
          weights,
        );
        return {
          studentId: String(s.id),
          studentName: s.name ?? null,
          finalAverage: calc.final === null ? null : round2(calc.final),
        };
      });

      const finals = students.map((s) => s.finalAverage).filter((x): x is number => x !== null);
      const result: ClassAverageResponse = {
        classId,
        className: cls?.name ?? null,
        courseName: cls?.course_name ?? null,
        formula: weights.formula,
        students,
        classAverage: finals.length ? round2(finals.reduce((s, x) => s + x, 0) / finals.length) : null,
      };
      return { classAverage: result };
    });

    /**
     * The complete grade sheet of one class for one subject (feedback #511): per student the six
     * columns — Note CC (the average of the teacher's CC marks), Note DS, Note examens, Moyenne
     * principale (the filière formula before any retake), Note de rattrapage and Moyenne finale
     * (the formula once the retake replaced the exam when better). Without a subject it covers
     * every mark of the class. Computed on request, never stored.
     */
    reg.onRequest('getSubjectSheet', 1, async (payload, ctx) => {
      const parsed = GetSubjectSheetSchema.safeParse(payload);
      if (!parsed.success) throw new Error('classId is required');
      const { classId, courseId, academicYearId } = parsed.data;

      const rosterRes = await ctx.request('classes', 'getStudents', 1, { id: classId });
      const roster = rosterRes.ok
        ? (((rosterRes.payload as { students?: Array<{ id: string; name?: string }> }).students) ?? [])
        : [];
      const params: unknown[] = [classId];
      let filters = '';
      if (courseId) { params.push(courseId); filters += ` AND course_id = $${params.length}`; }
      if (academicYearId) { params.push(academicYearId); filters += ` AND academic_year_id = $${params.length}`; }
      const gradeRows = await ctx.db.query<GradeRow & { category: string }>(
        `SELECT ${COLUMNS} FROM grades__grade WHERE class_id = $1 AND deleted_at IS NULL${filters}`,
        params,
      );

      const clsRes = await ctx.request('classes', 'getById', 1, { id: classId });
      const cls = clsRes.ok ? (clsRes.payload as { class?: { name?: string } }).class : null;
      let courseName: string | null = null;
      if (courseId) {
        const cr = await ctx.request('courses', 'getById', 1, { id: courseId });
        courseName = cr.ok ? ((cr.payload as { course?: { name?: string } }).course?.name ?? null) : null;
      }

      const classWeights = await weightsForClass(ctx, classId, await formulaByClassMap(ctx, [classId]));
      const weights: SubjectWeights = courseId ? await weightsForSubject(ctx, courseId, classWeights) : { ...classWeights, regime: null };
      const byStudent = new Map<string, CalcGrade[]>();
      for (const g of gradeRows) {
        const key = String(g.student_id);
        byStudent.set(key, [...(byStudent.get(key) ?? []), { value: g.value, coefficient: g.coefficient, category: g.category }]);
      }
      const r2 = (n: number | null) => (n === null ? null : round2(n));
      const students = roster.map((s) => {
        const a = computeFinal(byStudent.get(String(s.id)) ?? [], weights);
        return {
          studentId: String(s.id),
          studentName: s.name ?? null,
          cc: r2(a.cc),
          ds: r2(a.ds),
          exam: r2(a.exam),
          principale: r2(a.principale),
          rattrapage: r2(a.rattrapage),
          final: r2(a.final),
        };
      });
      const finals = students.map((s) => s.final).filter((x): x is number => x !== null);
      const sheet: SubjectSheetResponse = {
        classId,
        className: cls?.name ?? null,
        courseId: courseId ?? null,
        courseName,
        formula: weights.formula,
        weights: { cc: weights.cc, tp: weights.tp, ds: weights.ds, exam: weights.exam },
        regime: weights.regime,
        students,
        classAverage: finals.length ? round2(finals.reduce((s, x) => s + x, 0) / finals.length) : null,
      };
      return { sheet };
    });

    /**
     * One student's marks subject by subject (feedback #700 — the printed relevé's grid). Each
     * subject is computed exactly like the student's row of its subject sheet (class weights,
     * then the subject's own régime / formula), so the document cannot disagree with Saisie des notes.
     */
    reg.onRequest('getStudentSubjectMarks', 1, async (payload, ctx) => {
      const parsed = GetStudentSubjectMarksSchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId is required');
      const { studentId, classIds } = parsed.data;
      const rows = await ctx.db.query<GradeRow & { category: string }>(
        `SELECT ${COLUMNS} FROM grades__grade
          WHERE student_id = $1 AND deleted_at IS NULL
            ${classIds?.length ? 'AND class_id = ANY($2::text[])' : ''}
          ORDER BY id`,
        classIds?.length ? [studentId, classIds] : [studentId],
      );
      if (!rows.length) return { subjects: [] as StudentSubjectMarks[] };

      const classes = [...new Set(rows.map((r) => String(r.class_id)))];
      // A mark entered before subjects existed has no course of its own: it is the class's.
      const classCourse = new Map<string, string | null>();
      for (const cid of classes) {
        const res = await ctx.request('classes', 'getById', 1, { id: cid });
        classCourse.set(cid, res.ok ? ((res.payload as { class?: { course_id?: string | null } }).class?.course_id ?? null) : null);
      }
      const formulas = await formulaByClassMap(ctx, classes);
      const classWeights = new Map<string, GradeFormulaWeights & { formula: string }>();
      for (const cid of classes) classWeights.set(cid, await weightsForClass(ctx, cid, formulas));

      const bySubject = new Map<string, { classId: string; courseId: string | null; rows: Array<GradeRow & { category: string }> }>();
      for (const r of rows) {
        const classId = String(r.class_id);
        const courseId = r.course_id ? String(r.course_id) : classCourse.get(classId) ?? null;
        const key = `${classId}|${courseId ?? ''}`;
        const hit = bySubject.get(key) ?? { classId, courseId, rows: [] };
        hit.rows.push(r);
        bySubject.set(key, hit);
      }

      const r2 = (n: number | null) => (n === null ? null : round2(n));
      const subjects: StudentSubjectMarks[] = [];
      for (const subject of bySubject.values()) {
        const weights = classWeights.get(subject.classId)!;
        type CourseInfo = { name?: string | null; coefficient?: number | string | null; semester?: string | null; module_id?: string | null };
        type ModuleInfo = { code?: string | null; unit?: string | null; coefficient?: number | null; semester?: number | null };
        const cr = subject.courseId ? await ctx.request('courses', 'getById', 1, { id: subject.courseId }) : null;
        const course: CourseInfo | null = cr?.ok ? ((cr.payload as { course?: CourseInfo | null }).course ?? null) : null;
        const mr = course?.module_id ? await ctx.request('modules', 'getById', 1, { id: course.module_id }) : null;
        const mod: ModuleInfo | null = mr?.ok ? ((mr.payload as { module?: ModuleInfo | null }).module ?? null) : null;
        const a = computeFinal(
          subject.rows.map((g) => ({ value: g.value, coefficient: g.coefficient, category: g.category })),
          subject.courseId ? await weightsForSubject(ctx, subject.courseId, weights) : weights,
        );
        const coefficient = mod?.coefficient ?? (course?.coefficient != null && course.coefficient !== '' ? Number(course.coefficient) : null);
        subjects.push({
          classId: subject.classId,
          courseId: subject.courseId,
          courseName: course?.name ?? null,
          coefficient: coefficient !== null && Number.isFinite(coefficient) ? coefficient : null,
          semester: mod?.semester ? `S${mod.semester}` : course?.semester ?? subject.rows.find((g) => g.semester)?.semester ?? null,
          unit: mod?.unit ?? null,
          moduleCode: mod?.code ?? null,
          cc: r2(a.cc),
          ds: r2(a.ds),
          exam: r2(a.exam),
          principale: r2(a.principale),
          rattrapage: r2(a.rattrapage),
          final: r2(a.final),
        });
      }
      return { subjects };
    });

    // ------------------------------------------------------------- publication --

    reg.onRequest('publishResults', 1, async (payload, ctx) => {
      const parsed = PublishResultsSchema.safeParse(payload);
      if (!parsed.success) throw new Error('classId and published are required');
      const { classId, published } = parsed.data;
      await ctx.tx(async (t) => {
        await t.query(
          `INSERT INTO grades__publication (class_id, published, published_at, updated_at)
           VALUES ($1, $2, CASE WHEN $2 THEN now() ELSE NULL END, now())
           ON CONFLICT (class_id) DO UPDATE
             SET published = EXCLUDED.published,
                 published_at = CASE WHEN EXCLUDED.published THEN now() ELSE NULL END,
                 updated_at = now()`,
          [classId, published],
        );
        t.emit('grades.results.published', 1, { classId, published });
      });
      ctx.logger.info('grade results publication updated', { classId, published });
      return { publication: await this_getPublication(ctx, classId) };
    });

    reg.onRequest('getPublication', 1, async (payload, ctx) => {
      const classId = String((payload as { classId?: unknown }).classId ?? '').trim();
      if (classId) return { publications: [await this_getPublication(ctx, classId)] };
      const rows = await ctx.db.query<{ class_id: string; published: boolean; published_at: string | null; updated_at: string }>(
        `SELECT class_id, published, published_at::text AS published_at, updated_at::text AS updated_at FROM grades__publication ORDER BY class_id`,
      );
      return { publications: rows.map(toPublication) };
    });

    async function this_getPublication(ctx: PluginExecutionContext, classId: string): Promise<PublicationResponse> {
      const rows = await ctx.db.query<{ class_id: string; published: boolean; published_at: string | null; updated_at: string }>(
        `SELECT class_id, published, published_at::text AS published_at, updated_at::text AS updated_at
           FROM grades__publication WHERE class_id = $1`,
        [classId],
      );
      return toPublication(rows[0]) ?? { classId, published: false, publishedAt: null, updatedAt: '' };
    }

    function toPublication(row?: { class_id: string; published: boolean; published_at: string | null; updated_at: string }): PublicationResponse | null {
      if (!row) return null;
      return {
        classId: row.class_id,
        published: row.published,
        publishedAt: row.published_at ?? null,
        updatedAt: row.updated_at,
      };
    }

    reg.onEvent('grades.grade.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: grade.created', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default grades;
