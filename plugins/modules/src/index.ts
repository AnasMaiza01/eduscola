import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  PluginTransaction,
  ModuleResponse,
  CreateModuleSchema,
  UpdateModuleSchema,
  GetModulesSchema,
  GetModulesByProgramSchema,
  GetCurriculumSchema,
  CurriculumModule,
  CurriculumUnit,
  CurriculumSemester,
  CurriculumResponse,
  isGradeFormula,
  normalizeModuleRegime,
} from '@eduscola/contracts';

/**
 * Modules (Unités d'Enseignement) — groups of courses within a program. They
 * structure the curriculum hierarchically: Program → Modules → Courses → Classes.
 *
 * A module REQUIRES a program: `program_id` is stored as a plain TEXT column (NO
 * DB FK) and its existence is validated over the bus at write time (modules →
 * programs.getById → 404 if missing). On every read, `programName` is resolved
 * from the Programs plugin and `courseCount` from the Courses plugin
 * (courses.getCountByModule) — all over the bus, no direct imports. `code` is
 * unique per tenant. Isolation is by SCHEMA: rows live in t_<tenant>.modules__module.
 */

interface ModuleRow {
  id: string;
  program_id: string;
  name: string;
  code: string;
  study_year: number | null;
  semester: number;
  credits: number;
  unit: string | null;
  description: string | null;
  coefficient: number | null;
  heures_cours: number | null;
  heures_td: number | null;
  heures_tp: number | null;
  regime: string | null;
  grade_formula: string | null;
  prerequisites: string | null; // comma-separated prerequisite module ids
  academic_year_id: string | null;
  academic_year_ids: string[] | null;
  created_at: string;
  updated_at: string;
}

const COLUMNS =
  'id, program_id, name, code, study_year::int AS study_year, semester::int AS semester, credits::float8 AS credits, unit, description, coefficient::float8 AS coefficient, heures_cours::float8 AS heures_cours, heures_td::float8 AS heures_td, heures_tp::float8 AS heures_tp, regime, grade_formula, prerequisites, academic_year_id::text AS academic_year_id, academic_year_ids, created_at, updated_at';

/** '1,2,3' → ['1','2','3']; empty/null → []. */
function parsePrerequisites(value: string | null): string[] {
  return (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** The tenant's active academic year, best-effort over the bus (see programs). */
async function resolveActiveYearId(ctx: PluginExecutionContext): Promise<string | null> {
  const res = await ctx.request('scheduling', 'getActiveYear', 1, {});
  const year = res.ok ? (res.payload as { year?: { id?: unknown } }).year : null;
  return year?.id != null ? String(year.id) : null;
}

/**
 * The years a module is listed under (feedback #417 — "Valide pour" became a
 * multi-select). `academic_year_ids` holds the full set; `academic_year_id`
 * is kept as a mirror of its FIRST entry so every reader written before the
 * set existed still sees a year. Both NULL = permanent (every year).
 */
function yearsOf(row: ModuleRow): string[] {
  if (row.academic_year_ids?.length) return row.academic_year_ids;
  return row.academic_year_id ? [row.academic_year_id] : [];
}

/**
 * Normalise the wire's two spellings into the stored set: `academicYearIds`
 * wins; `academicYearId` is a one-element set; an empty set or null = permanent.
 * undefined = "not sent" (keep on update).
 */
function requestedYears(p: { academicYearId?: string | null; academicYearIds?: string[] | null }): string[] | null | undefined {
  if (p.academicYearIds !== undefined) {
    const ids = [...new Set((p.academicYearIds ?? []).map((v) => String(v).trim()).filter(Boolean))];
    return ids.length ? ids : null;
  }
  if (p.academicYearId !== undefined) return p.academicYearId ? [String(p.academicYearId).trim()] : null;
  return undefined;
}

/** Resolve a program's name over the bus. Best-effort: null if unresolvable. */
async function resolveProgramName(ctx: PluginExecutionContext, programId: string): Promise<string | null> {
  const res = await ctx.request('programs', 'getById', 1, { id: programId });
  if (!res.ok) return null;
  const program = (res.payload as { program?: { name?: string } | null } | undefined)?.program;
  return program?.name ?? null;
}

/** Count the courses linked to a module over the bus. Best-effort: 0 if unresolvable. */
async function resolveCourseCount(ctx: PluginExecutionContext, moduleId: string): Promise<number> {
  const res = await ctx.request('courses', 'getCountByModule', 1, { moduleId });
  if (!res.ok) return 0;
  const count = (res.payload as { count?: unknown }).count;
  return typeof count === 'number' ? count : 0;
}

async function toResponse(ctx: PluginExecutionContext, row: ModuleRow): Promise<ModuleResponse> {
  const [programName, courseCount] = await Promise.all([
    resolveProgramName(ctx, row.program_id),
    resolveCourseCount(ctx, row.id),
  ]);
  return {
    id: row.id,
    programId: row.program_id,
    programName,
    name: row.name,
    code: row.code,
    studyYear: row.study_year ?? 1,
    semester: row.semester,
    credits: row.credits,
    unit: row.unit,
    description: row.description,
    coefficient: row.coefficient,
    heuresCours: row.heures_cours,
    heuresTd: row.heures_td,
    heuresTp: row.heures_tp,
    regime: row.regime,
    gradeFormula: row.grade_formula,
    prerequisites: parsePrerequisites(row.prerequisites),
    academicYearId: row.academic_year_id ?? null,
    academicYearIds: yearsOf(row),
    courseCount,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Course counts for a set of modules in ONE bus call. Falls back to the per-module call if the
 * batch is unavailable, so a degraded courses plugin still yields counts where it can.
 */
async function resolveCourseCounts(ctx: PluginExecutionContext, moduleIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!moduleIds.length) return out;
  const res = await ctx.request('courses', 'getCountsByModules', 1, { moduleIds });
  if (res.ok) {
    const counts = (res.payload as { counts?: Record<string, number> }).counts ?? {};
    for (const id of moduleIds) out.set(id, counts[id] ?? 0);
    return out;
  }
  await Promise.all(moduleIds.map(async (id) => { out.set(id, await resolveCourseCount(ctx, id)); }));
  return out;
}

/** List of rows → responses, resolving each unique program name once and every course count in one call. */
async function toResponses(ctx: PluginExecutionContext, rows: ModuleRow[]): Promise<ModuleResponse[]> {
  const names = new Map<string, string | null>();
  const programIds = [...new Set(rows.map((r) => r.program_id))];
  const [counts] = await Promise.all([
    resolveCourseCounts(ctx, rows.map((r) => r.id)),
    Promise.all(programIds.map(async (pid) => { names.set(pid, await resolveProgramName(ctx, pid)); })),
  ]);
  return Promise.all(
    rows.map(async (row) => ({
      id: row.id,
      programId: row.program_id,
      programName: names.get(row.program_id) ?? null,
      name: row.name,
      code: row.code,
      studyYear: row.study_year ?? 1,
      semester: row.semester,
      credits: row.credits,
      unit: row.unit,
      description: row.description,
      coefficient: row.coefficient,
      heuresCours: row.heures_cours,
      heuresTd: row.heures_td,
      heuresTp: row.heures_tp,
      regime: row.regime,
      gradeFormula: row.grade_formula,
      prerequisites: parsePrerequisites(row.prerequisites),
      academicYearId: row.academic_year_id ?? null,
      academicYearIds: yearsOf(row),
      courseCount: counts.get(row.id) ?? 0,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    })),
  );
}

/**
 * A Mixte subject's formula is what its subject sheet computes with, so it must be a CC_x_EX_y
 * split totalling 100; a Contrôle Continu subject's is a written rule, free text (feedback #543).
 * A Projet subject has none: its one mark counts 100 %.
 */
function assertFormulaFitsRegime(regime: string | null, formula: string | null): void {
  if (formula && normalizeModuleRegime(regime) === 'P') {
    throw new Error('a projet subject has no formula: its one mark counts 100 %');
  }
  if (formula && normalizeModuleRegime(regime) !== 'CC' && !isGradeFormula(formula)) {
    throw new Error('the formula of a mixte subject must be like CC_30_EX_70 (weights totalling 100)');
  }
}

/** Validate over the bus that a program exists; throws 'program not found' (→ 404). */
async function assertProgramExists(ctx: PluginExecutionContext, programId: string): Promise<void> {
  const res = await ctx.request('programs', 'getById', 1, { id: programId });
  const program = res.ok ? (res.payload as { program?: unknown }).program : null;
  if (!program) throw new Error('program not found');
}

const modules: PluginModule = {
  manifest: {
    id: 'modules',
    name: 'Modules',
    version: '0.1.0',
    dependencies: [], // programs/courses are resolved best-effort over the bus, not required
    data: { namespace: 'modules' },
    publishes: [
      { type: 'modules.module.created', version: 1 },
      { type: 'modules.module.updated', version: 1 },
      { type: 'modules.module.deleted', version: 1 },
    ],
    subscribes: ['modules.module.created.v1'],
    rpc: [
      { operation: 'list', version: 1 },
      { operation: 'create', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'update', version: 1 },
      { operation: 'delete', version: 1 },
      { operation: 'getByProgram', version: 1 },
      { operation: 'getCurriculum', version: 1 },
    ],
    entitlement: 'modules',
    migrations: [
      {
        id: '0001_module',
        up: `CREATE TABLE IF NOT EXISTS modules__module (
               id          BIGSERIAL PRIMARY KEY,
               program_id  TEXT NOT NULL,
               name        TEXT NOT NULL,
               code        TEXT NOT NULL UNIQUE,
               semester    INTEGER NOT NULL,
               credits     NUMERIC NOT NULL DEFAULT 0,
               description TEXT,
               created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
               updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
             );`,
      },
      {
        // The academic year a module belongs to (matches scheduling__academic_year
        // ids). Already present on Prisma-migrated tenants; declared here for
        // runtime-provisioned ones. Indexed because year-scoped lists scan it.
        id: '0002_module_academic_year',
        up: `
          ALTER TABLE modules__module ADD COLUMN IF NOT EXISTS academic_year_id TEXT;
          CREATE INDEX IF NOT EXISTS idx_modules__module_academic_year ON modules__module (academic_year_id);`,
        down: `ALTER TABLE modules__module DROP COLUMN IF EXISTS academic_year_id;`,
      },
      {
        // Academic hierarchy management (Phase 3): curriculum metadata +
        // soft-delete. heures_cours/heures_tp/coefficient/regime already exist on
        // Prisma-migrated tenants (iteam fidelity); heures_td + prerequisites are
        // new. deleted_at is the soft-delete tombstone — list/getById exclude rows
        // with a non-null value. prerequisites stores a comma-separated list of
        // prerequisite module ids.
        id: '0003_module_management',
        up: `
          ALTER TABLE modules__module ADD COLUMN IF NOT EXISTS coefficient NUMERIC;
          ALTER TABLE modules__module ADD COLUMN IF NOT EXISTS heures_cours NUMERIC;
          ALTER TABLE modules__module ADD COLUMN IF NOT EXISTS heures_td NUMERIC;
          ALTER TABLE modules__module ADD COLUMN IF NOT EXISTS heures_tp NUMERIC;
          ALTER TABLE modules__module ADD COLUMN IF NOT EXISTS regime TEXT;
          ALTER TABLE modules__module ADD COLUMN IF NOT EXISTS prerequisites TEXT;
          ALTER TABLE modules__module ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;`,
        down: `ALTER TABLE modules__module DROP COLUMN IF EXISTS coefficient, DROP COLUMN IF EXISTS heures_cours, DROP COLUMN IF EXISTS heures_td, DROP COLUMN IF EXISTS heures_tp, DROP COLUMN IF EXISTS regime, DROP COLUMN IF EXISTS prerequisites, DROP COLUMN IF EXISTS deleted_at;`,
      },
      {
        // Unit (UE) grouping for the semester-based study plan (Academics page).
        // unit is a free-text label; null = unassigned (shown in "Uncategorized").
        // Backfill: tenants migrated from iTeam link their modules to
        // modules__module_group (created by the iteam_full_fidelity migration) —
        // reuse that name so the study plan renders grouped from day one. The
        // group table does not exist on runtime-provisioned tenants, hence the
        // guarded UPDATE.
        id: '0004_module_unit',
        up: `
          ALTER TABLE modules__module ADD COLUMN IF NOT EXISTS unit TEXT;
          DO $$
          BEGIN
            IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'modules__module_group') THEN
              UPDATE modules__module m SET unit = g.name
                FROM modules__module_group g
               WHERE m.unit IS NULL AND g.id::text = m.module_group_id;
            END IF;
          END $$;`,
        down: `ALTER TABLE modules__module DROP COLUMN IF EXISTS unit;`,
      },
      {
        // iteam parity (database-parity-report.md §D/F): iTeam enforces code
        // uniqueness via a PARTIAL unique index (WHERE deleted_at IS NULL) so
        // a soft-deleted module's code can be reused — replaces the plain
        // column-level UNIQUE from 0001_module, which blocked that reuse.
        id: '0005_code_active_unique_index',
        up: `
          ALTER TABLE modules__module DROP CONSTRAINT IF EXISTS modules__module_code_key;
          DROP INDEX IF EXISTS modules__module_code_key;
          CREATE UNIQUE INDEX IF NOT EXISTS modules__module_code_active_key
            ON modules__module (code) WHERE deleted_at IS NULL;`,
        down: `
          DROP INDEX IF EXISTS modules__module_code_active_key;
          ALTER TABLE modules__module ADD CONSTRAINT modules__module_code_key UNIQUE (code);`,
      },
      {
        // Feedback #381: a module's position is (année d'études, semestre 1|2),
        // not a semester counted across the whole programme (S1…S6). The old
        // number folds into the pair losslessly (S5 → 3ème année, semestre 1)
        // — EXCEPT for rows the iteam parity import already stored per-year,
        // which carry level '1A'/'2A' + semester 1|2: for those the year comes
        // from `level`, or the "2A / semestre 2" rows would land in 1ère année.
        // Only rows still without a study_year are touched, so a second run
        // and a tenant provisioned after this are no-ops.
        id: '0006_module_study_year',
        up: `
          ALTER TABLE modules__module ADD COLUMN IF NOT EXISTS study_year INTEGER;
          DO $$
          BEGIN
            -- level ('1A'/'2A') exists only where the iteam parity columns were
            -- added; a tenant provisioned by this manifest alone has no such column.
            IF EXISTS (SELECT 1 FROM information_schema.columns
                        WHERE table_schema = current_schema() AND table_name = 'modules__module' AND column_name = 'level') THEN
              UPDATE modules__module
                 SET study_year = CASE WHEN level ~ '^[0-9]' THEN substring(level from '^([0-9]+)')::int
                                       ELSE ((semester - 1) / 2) + 1 END,
                     semester   = ((semester - 1) % 2) + 1
               WHERE study_year IS NULL AND semester >= 1;
            ELSE
              UPDATE modules__module
                 SET study_year = ((semester - 1) / 2) + 1,
                     semester   = ((semester - 1) % 2) + 1
               WHERE study_year IS NULL AND semester >= 1;
            END IF;
          END $$;`,
        down: `ALTER TABLE modules__module DROP COLUMN IF EXISTS study_year;`,
      },
      {
        // A module may be valid for SEVERAL academic years (feedback #417).
        // academic_year_id stays as the mirror of the set's first entry; the
        // backfill copies each existing pin into the set, so nothing moves.
        id: '0007_module_academic_years',
        up: `
          ALTER TABLE modules__module ADD COLUMN IF NOT EXISTS academic_year_ids TEXT[];
          UPDATE modules__module SET academic_year_ids = ARRAY[academic_year_id]
           WHERE academic_year_id IS NOT NULL AND academic_year_ids IS NULL;`,
        down: `ALTER TABLE modules__module DROP COLUMN IF EXISTS academic_year_ids;`,
      },
      {
        // The subject's own formula (feedback #543); NULL = its filière's.
        id: '0008_module_grade_formula',
        up: `ALTER TABLE modules__module ADD COLUMN IF NOT EXISTS grade_formula TEXT;`,
        down: `ALTER TABLE modules__module DROP COLUMN IF EXISTS grade_formula;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    const fetchRow = (ctx: PluginExecutionContext, id: string) =>
      ctx.db
        .query<ModuleRow>(`SELECT ${COLUMNS} FROM modules__module WHERE id = $1 AND deleted_at IS NULL`, [id])
        .then((r) => r[0] ?? null);

    const codeTaken = async (t: PluginTransaction, code: string, excludeId?: string): Promise<boolean> => {
      const rows = await t.query(
        `SELECT 1 FROM modules__module WHERE code = $1 AND deleted_at IS NULL ${excludeId ? 'AND id <> $2' : ''}`,
        excludeId ? [code, excludeId] : [code],
      );
      return rows.length > 0;
    };

    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateModuleSchema.safeParse(payload);
      if (!parsed.success) throw new Error('programId, name, code and semester (1 or 2) are required');
      const m = parsed.data;
      assertFormulaFitsRegime(m.regime ?? null, m.gradeFormula ?? null);
      // Validate the referenced program exists (over the bus) BEFORE opening the tx.
      await assertProgramExists(ctx, m.programId);
      // null = permanent (every year); omitted = the active year; string = that year.
      const requested = requestedYears(m);
      let yearIds: string[] | null;
      if (requested !== undefined) yearIds = requested;
      else {
        const active = await resolveActiveYearId(ctx);
        yearIds = active ? [active] : null;
      }
      const id = await ctx.tx(async (t) => {
        if (await codeTaken(t, m.code.trim())) throw new Error(`a module with code "${m.code}" already exists`);
        const rows = await t.query<{ id: string }>(
          `INSERT INTO modules__module (program_id, name, code, semester, credits, unit, description, coefficient, heures_cours, heures_td, heures_tp, regime, prerequisites, academic_year_id, study_year, academic_year_ids, grade_formula)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
          [
            m.programId,
            m.name.trim(),
            m.code.trim(),
            m.semester,
            m.credits,
            m.unit?.trim() || null,
            m.description?.trim() ?? null,
            m.coefficient ?? null,
            m.heuresCours ?? null,
            m.heuresTd ?? null,
            m.heuresTp ?? null,
            m.regime ?? null,
            m.prerequisites?.length ? m.prerequisites.join(',') : null,
            yearIds?.[0] ?? null,
            m.studyYear ?? 1,
            yearIds,
            m.gradeFormula ?? null,
          ],
        );
        t.emit('modules.module.created', 1, { id: rows[0].id, code: m.code, programId: m.programId });
        return rows[0].id;
      });
      ctx.logger.info('module created', { id, code: m.code });
      return { module: await toResponse(ctx, (await fetchRow(ctx, id))!) };
    });

    reg.onRequest('list', 1, async (payload, ctx) => {
      const parsed = GetModulesSchema.safeParse(payload ?? {});
      const f = parsed.success ? parsed.data : {};
      const params: unknown[] = [];
      const clauses: string[] = [];
      if (f.search) {
        params.push(`%${f.search}%`);
        clauses.push(`(name ILIKE $${params.length} OR code ILIKE $${params.length})`);
      }
      if (f.programId) {
        params.push(f.programId);
        clauses.push(`program_id = $${params.length}`);
      }
      if (f.studyYear !== undefined) {
        params.push(f.studyYear);
        clauses.push(`study_year = $${params.length}`);
      }
      if (f.semester !== undefined) {
        params.push(f.semester);
        clauses.push(`semester = $${params.length}`);
      }
      if (f.academicYearId) {
        // A NULL academic_year_id (every row imported before the study-plan
        // rows were year-tagged) matches EVERY year rather than none — same
        // rule as classes__class's list — so switching the header year never
        // makes an already-loaded filière's modules vanish.
        params.push(f.academicYearId);
        clauses.push(`(academic_year_id = $${params.length} OR $${params.length} = ANY(academic_year_ids) OR academic_year_id IS NULL)`);
      }
      clauses.push('deleted_at IS NULL');
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      let sql = `SELECT ${COLUMNS} FROM modules__module ${where} ORDER BY study_year ASC, semester ASC, id DESC`;
      if (f.limit !== undefined) { params.push(f.limit); sql += ` LIMIT $${params.length}`; }
      if (f.offset !== undefined) { params.push(f.offset); sql += ` OFFSET $${params.length}`; }
      const rows = await ctx.db.query<ModuleRow>(sql, params);
      return { modules: await toResponses(ctx, rows) };
    });

    reg.onRequest('getByProgram', 1, async (payload, ctx) => {
      const parsed = GetModulesByProgramSchema.safeParse(payload);
      if (!parsed.success) throw new Error('programId is required');
      const rows = await ctx.db.query<ModuleRow>(
        `SELECT ${COLUMNS} FROM modules__module WHERE program_id = $1 AND deleted_at IS NULL ORDER BY study_year ASC, semester ASC, id DESC`,
        [parsed.data.programId],
      );
      return { modules: await toResponses(ctx, rows) };
    });

    // One row → the curriculum read model (no bus resolution needed).
    const toCurriculumModule = (row: ModuleRow): CurriculumModule => {
      const hours = (row.heures_cours ?? 0) + (row.heures_td ?? 0) + (row.heures_tp ?? 0);
      return {
        id: row.id,
        code: row.code,
        name: row.name,
        hours,
        credits: row.credits,
        coefficient: row.coefficient,
        regime: row.regime,
        studyYear: row.study_year ?? 1,
        semester: row.semester,
        unit: row.unit,
        academicYearId: row.academic_year_id ?? null,
        academicYearIds: yearsOf(row),
      };
    };

    // Group rows into Semester → Unit → Module. Units sort alphabetically; a
    // unit-less module lands in the 'Uncategorized' unit, which is kept last.
    const groupCurriculum = (rows: ModuleRow[]): CurriculumSemester[] => {
      // Keyed by (study year, semester) — the position feedback #381 asked for.
      const bySemester = new Map<string, { studyYear: number; semester: number; rows: ModuleRow[] }>();
      for (const row of rows) {
        const studyYear = row.study_year ?? 1;
        const key = `${studyYear}|${row.semester}`;
        const entry = bySemester.get(key) ?? { studyYear, semester: row.semester, rows: [] };
        entry.rows.push(row);
        bySemester.set(key, entry);
      }
      const semesters: CurriculumSemester[] = [];
      for (const { studyYear, semester, rows: srows } of [...bySemester.values()].sort((a, b) => a.studyYear - b.studyYear || a.semester - b.semester)) {
        const byUnit = new Map<string, CurriculumUnit>();
        const uncategorized: CurriculumModule[] = [];
        for (const row of srows) {
          const mod = toCurriculumModule(row);
          if (!row.unit) {
            uncategorized.push(mod);
          } else {
            let unit = byUnit.get(row.unit);
            if (!unit) {
              unit = { name: row.unit, credits: 0, modules: [] };
              byUnit.set(row.unit, unit);
            }
            unit.credits += row.credits;
            unit.modules.push(mod);
          }
        }
        const units = [...byUnit.values()].sort((a, b) => a.name.localeCompare(b.name));
        if (uncategorized.length) {
          units.push({
            name: 'Uncategorized',
            credits: uncategorized.reduce((s, m) => s + m.credits, 0),
            modules: uncategorized,
          });
        }
        semesters.push({
          studyYear,
          semester,
          credits: srows.reduce((s, r) => s + r.credits, 0),
          units,
        });
      }
      return semesters;
    };

    // Grouped study plan for one program (Semester → Unit → Module), with the
    // program's own name/code resolved over the bus. Unknown program → 404.
    reg.onRequest('getCurriculum', 1, async (payload, ctx) => {
      const parsed = GetCurriculumSchema.safeParse(payload);
      if (!parsed.success) throw new Error('programId is required');
      await assertProgramExists(ctx, parsed.data.programId);
      const rows = await ctx.db.query<ModuleRow>(
        `SELECT ${COLUMNS} FROM modules__module WHERE program_id = $1 AND deleted_at IS NULL ORDER BY study_year ASC, semester ASC, name ASC`,
        [parsed.data.programId],
      );
      const programRes = await ctx.request('programs', 'getById', 1, { id: parsed.data.programId });
      const program = programRes.ok
        ? (programRes.payload as { program?: { name?: string | null; code?: string | null } | null }).program ?? null
        : null;
      return {
        program: { id: parsed.data.programId, name: program?.name ?? null, code: program?.code ?? null },
        semesters: groupCurriculum(rows),
      } satisfies CurriculumResponse;
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchRow(ctx, id);
      if (!row) return { module: null };
      return { module: await toResponse(ctx, row) };
    });

    reg.onRequest('update', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateModuleSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required');
      const m = parsed.data;
      // If the program is being reassigned, validate the new one exists (over the bus).
      if (m.programId !== undefined) await assertProgramExists(ctx, m.programId);
      if (m.regime !== undefined || m.gradeFormula !== undefined) {
        const current = m.regime === undefined || m.gradeFormula === undefined ? await fetchRow(ctx, id) : null;
        assertFormulaFitsRegime(
          m.regime !== undefined ? m.regime : current?.regime ?? null,
          m.gradeFormula !== undefined ? m.gradeFormula : current?.grade_formula ?? null,
        );
      }
      const yearIds = requestedYears(m);
      await ctx.tx(async (t) => {
        if (m.code !== undefined && (await codeTaken(t, m.code.trim(), id))) {
          throw new Error(`a module with code "${m.code}" already exists`);
        }
        const rows = await t.query<{ id: string }>(
          `UPDATE modules__module
              SET program_id  = COALESCE($2, program_id),
                  name        = COALESCE($3, name),
                  code        = COALESCE($4, code),
                  semester    = COALESCE($5, semester),
                  credits     = COALESCE($6, credits),
                  unit        = CASE WHEN $7::boolean THEN $8 ELSE unit END,
                  description = CASE WHEN $9::boolean THEN $10 ELSE description END,
                  coefficient = CASE WHEN $11::boolean THEN $12 ELSE coefficient END,
                  heures_cours = CASE WHEN $13::boolean THEN $14 ELSE heures_cours END,
                  heures_td   = CASE WHEN $15::boolean THEN $16 ELSE heures_td END,
                  heures_tp   = CASE WHEN $17::boolean THEN $18 ELSE heures_tp END,
                  regime      = CASE WHEN $19::boolean THEN $20 ELSE regime END,
                  prerequisites = CASE WHEN $21::boolean THEN $22 ELSE prerequisites END,
                  study_year  = COALESCE($23, study_year),
                  academic_year_id = CASE WHEN $24::boolean THEN $25 ELSE academic_year_id END,
                  academic_year_ids = CASE WHEN $24::boolean THEN $26::text[] ELSE academic_year_ids END,
                  grade_formula = CASE WHEN $27::boolean THEN $28 ELSE grade_formula END,
                  updated_at  = now()
            WHERE id = $1 AND deleted_at IS NULL
          RETURNING id`,
          [
            id,
            m.programId ?? null,
            m.name ?? null,
            m.code?.trim() ?? null,
            m.semester ?? null,
            m.credits ?? null,
            m.unit !== undefined,
            m.unit?.trim() || null,
            m.description !== undefined,
            m.description ?? null,
            m.coefficient !== undefined,
            m.coefficient ?? null,
            m.heuresCours !== undefined,
            m.heuresCours ?? null,
            m.heuresTd !== undefined,
            m.heuresTd ?? null,
            m.heuresTp !== undefined,
            m.heuresTp ?? null,
            m.regime !== undefined,
            m.regime ?? null,
            m.prerequisites !== undefined,
            m.prerequisites?.length ? m.prerequisites.join(',') : null,
            m.studyYear ?? null,
            yearIds !== undefined,
            yearIds?.[0] ?? null,
            yearIds ?? null,
            m.gradeFormula !== undefined,
            m.gradeFormula ?? null,
          ],
        );
        if (!rows[0]) throw new Error('module not found');
        t.emit('modules.module.updated', 1, { id });
      });
      ctx.logger.info('module updated', { id });
      return { module: await toResponse(ctx, (await fetchRow(ctx, id))!) };
    });

    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          'UPDATE modules__module SET deleted_at = now(), updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id',
          [id],
        );
        if (!rows[0]) throw new Error('module not found');
        t.emit('modules.module.deleted', 1, { id: rows[0].id });
        return rows[0].id;
      });
      ctx.logger.info('module deleted (soft)', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    reg.onEvent('modules.module.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: module.created', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default modules;
