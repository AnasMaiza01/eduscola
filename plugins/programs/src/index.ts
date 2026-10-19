import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  PluginTransaction,
  ProgramResponse,
  CreateProgramSchema,
  UpdateProgramSchema,
  GetProgramsSchema,
  DEMO_MARKERS,
  StatsMetaSchema,
} from '@eduscola/contracts';

/**
 * Programs (Filières) — academic tracks that group students + courses.
 *
 * studentCount / courseCount are NOT stored: they are resolved at read time over
 * the bus by asking the Students and Courses plugins for their per-program counts
 * (students.getCountByProgram, courses.getCountByProgram). Programs imports no
 * other plugin and holds no cross-plugin DB FK. `code` is unique per tenant.
 * Isolation is by SCHEMA: rows live in t_<tenant>.programs__program.
 */

interface ProgramRow {
  id: string;
  name: string;
  code: string;
  description: string | null;
  duration_years: number;
  grade_formula: string;
  level: string | null;
  tuition: number | null;
  regime: string | null;
  cc_grade_formula: string | null;
  price_eur: number | null;
  registration_fee: number | null;
  hours_per_week: number | null;
  academic_year_id: string | null;
  created_at: string;
  updated_at: string;
}

const COLUMNS =
  'id, name, code, description, duration_years::int AS duration_years, grade_formula, level, tuition::float8 AS tuition, ' +
  'regime, cc_grade_formula, price_eur::float8 AS price_eur, registration_fee::float8 AS registration_fee, ' +
  'hours_per_week::float8 AS hours_per_week, ' +
  'academic_year_id::text AS academic_year_id, created_at, updated_at';

/** The tenant's active academic year, best-effort over the bus (see students). */
async function resolveActiveYearId(ctx: PluginExecutionContext): Promise<string | null> {
  const res = await ctx.request('scheduling', 'getActiveYear', 1, {});
  const year = res.ok ? (res.payload as { year?: { id?: unknown } }).year : null;
  return year?.id != null ? String(year.id) : null;
}

async function countFrom(ctx: PluginExecutionContext, plugin: string, programId: string): Promise<number> {
  const res = await ctx.request(plugin, 'getCountByProgram', 1, { programId });
  if (!res.ok) return 0;
  const count = (res.payload as { count?: unknown }).count;
  return typeof count === 'number' ? count : 0;
}

async function toResponse(ctx: PluginExecutionContext, row: ProgramRow): Promise<ProgramResponse> {
  const [studentCount, courseCount] = await Promise.all([
    countFrom(ctx, 'students', row.id),
    countFrom(ctx, 'courses', row.id),
  ]);
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    description: row.description,
    durationYears: row.duration_years,
    gradeFormula: row.grade_formula,
    level: row.level,
    tuition: row.tuition,
    regime: row.regime,
    ccGradeFormula: row.cc_grade_formula,
    priceEur: row.price_eur,
    registrationFee: row.registration_fee,
    hoursPerWeek: row.hours_per_week,
    academicYearId: row.academic_year_id ?? null,
    studentCount,
    courseCount,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const programs: PluginModule = {
  manifest: {
    id: 'programs',
    name: 'Programs',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'programs' },
    publishes: [
      { type: 'programs.program.created', version: 1 },
      { type: 'programs.program.updated', version: 1 },
      { type: 'programs.program.deleted', version: 1 },
    ],
    subscribes: ['programs.program.created.v1'],
    rpc: [
      { operation: 'list', version: 1 },
      { operation: 'create', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'getByCode', version: 1 },
      { operation: 'update', version: 1 },
      { operation: 'delete', version: 1 },
      { operation: 'statsMeta', version: 1 },
    ],
    entitlement: 'programs',
    migrations: [
      {
        id: '0001_program',
        up: `CREATE TABLE IF NOT EXISTS programs__program (
               id             BIGSERIAL PRIMARY KEY,
               name           TEXT NOT NULL,
               code           TEXT NOT NULL UNIQUE,
               description    TEXT,
               duration_years INTEGER NOT NULL DEFAULT 3,
               created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
               updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
             );`,
      },
      {
        id: '0002_program_grade_formula',
        up: `ALTER TABLE programs__program ADD COLUMN IF NOT EXISTS grade_formula TEXT NOT NULL DEFAULT 'CC_40_EX_60';`,
        down: `ALTER TABLE programs__program DROP COLUMN IF EXISTS grade_formula;`,
      },
      {
        // The academic year a program belongs to (matches scheduling__academic_year
        // ids). Already present on Prisma-migrated tenants; declared here for
        // runtime-provisioned ones. Indexed because year-scoped lists scan it.
        id: '0003_program_academic_year',
        up: `
          ALTER TABLE programs__program ADD COLUMN IF NOT EXISTS academic_year_id TEXT;
          CREATE INDEX IF NOT EXISTS idx_programs__program_academic_year ON programs__program (academic_year_id);`,
        down: `ALTER TABLE programs__program DROP COLUMN IF EXISTS academic_year_id;`,
      },
      {
        // Academic hierarchy management (Phase 3): level, tuition + soft-delete.
        // deleted_at is the soft-delete tombstone — list/getById exclude rows
        // with a non-null value.
        id: '0004_program_management',
        up: `
          ALTER TABLE programs__program ADD COLUMN IF NOT EXISTS level TEXT;
          ALTER TABLE programs__program ADD COLUMN IF NOT EXISTS tuition NUMERIC;
          ALTER TABLE programs__program ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;`,
        down: `ALTER TABLE programs__program DROP COLUMN IF EXISTS level, DROP COLUMN IF EXISTS tuition, DROP COLUMN IF EXISTS deleted_at;`,
      },
      {
        /**
         * Exam REGIME is a second, orthogonal axis to the grade formula: a
         * programme runs some modules "mixte" (continuous control + a final
         * exam) and others "CC" (continuous control only, no final exam), and
         * each weights its marks differently — so one `grade_formula` column
         * cannot express both. `cc_grade_formula` holds the CC-regime rule and
         * is free-form TEXT, not the CC_x_EX_y shape: a real CC rule can be
         * "50% mark 1 + 50% mark 2", which names no exam at all.
         *
         * price_eur sits beside tuition (TND) because this school prices
         * international students in euros — a converted-at-read-time figure
         * would drift with the rate and misquote a signed contract.
         */
        id: '0005_program_regime_pricing',
        up: `
          ALTER TABLE programs__program ADD COLUMN IF NOT EXISTS regime TEXT;
          ALTER TABLE programs__program ADD COLUMN IF NOT EXISTS cc_grade_formula TEXT;
          ALTER TABLE programs__program ADD COLUMN IF NOT EXISTS price_eur NUMERIC;
          ALTER TABLE programs__program ADD COLUMN IF NOT EXISTS registration_fee NUMERIC;`,
        down: `ALTER TABLE programs__program
                 DROP COLUMN IF EXISTS regime,
                 DROP COLUMN IF EXISTS cc_grade_formula,
                 DROP COLUMN IF EXISTS price_eur,
                 DROP COLUMN IF EXISTS registration_fee;`,
      },
      {
        // A plain UNIQUE(code) (0001) blocks a soft-deleted program's code
        // forever, with no restore path — reusing it hits this constraint
        // even after codeTaken() itself is fixed to ignore deleted rows.
        // Mirrors modules' own 0005_code_active_unique_index exactly.
        id: '0006_code_active_unique_index',
        up: `
          ALTER TABLE programs__program DROP CONSTRAINT IF EXISTS programs__program_code_key;
          DROP INDEX IF EXISTS programs__program_code_key;
          CREATE UNIQUE INDEX IF NOT EXISTS programs__program_code_active_key
            ON programs__program (code) WHERE deleted_at IS NULL;`,
        down: `
          DROP INDEX IF EXISTS programs__program_code_active_key;
          ALTER TABLE programs__program ADD CONSTRAINT programs__program_code_key UNIQUE (code);`,
      },
      {
        // Feedback #388: the weekly teaching load of the filière, set in
        // Académique. A class of the filière INHERITS it (it is not typed on
        // the class, #384). Nullable: unset = derive from the subjects.
        id: '0007_program_hours_per_week',
        up: `ALTER TABLE programs__program ADD COLUMN IF NOT EXISTS hours_per_week NUMERIC;`,
        down: `ALTER TABLE programs__program DROP COLUMN IF EXISTS hours_per_week;`,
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
            'SELECT id::text AS id, name FROM programs__program WHERE id::text = ANY($1::text[])', [ids],
          )
        : [];
      const demo = await ctx.db.query<{ id: string }>(
        'SELECT id::text AS id FROM programs__program WHERE code LIKE $1 OR name LIKE $2',
        [`${DEMO_MARKERS.codePrefix}%`, `${DEMO_MARKERS.namePrefix}%`],
      );
      return { names: Object.fromEntries(named.map((r) => [r.id, r.name])), demoIds: demo.map((r) => r.id) };
    });

    const fetchRow = (ctx: PluginExecutionContext, id: string) =>
      ctx.db
        .query<ProgramRow>(`SELECT ${COLUMNS} FROM programs__program WHERE id = $1 AND deleted_at IS NULL`, [id])
        .then((r) => r[0] ?? null);

    const codeTaken = async (t: PluginTransaction, code: string, excludeId?: string): Promise<boolean> => {
      const rows = await t.query(
        `SELECT 1 FROM programs__program WHERE code = $1 AND deleted_at IS NULL ${excludeId ? 'AND id <> $2' : ''}`,
        excludeId ? [code, excludeId] : [code],
      );
      return rows.length > 0;
    };

    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateProgramSchema.safeParse(payload);
      if (!parsed.success) throw new Error('name and code are required');
      const p = parsed.data;
      const academicYearId = payload.academicYearId != null ? String(payload.academicYearId).trim() || null : await resolveActiveYearId(ctx);
      const id = await ctx.tx(async (t) => {
        if (await codeTaken(t, p.code.trim())) throw new Error(`a program with code "${p.code}" already exists`);
        const rows = await t.query<{ id: string }>(
          `INSERT INTO programs__program (name, code, description, duration_years, grade_formula, level, tuition, academic_year_id,
                                          regime, cc_grade_formula, price_eur, registration_fee, hours_per_week)
           VALUES ($1,$2,$3,$4,COALESCE($5,'CC_40_EX_60'),$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
          [p.name.trim(), p.code.trim(), p.description?.trim() ?? null, p.durationYears, p.gradeFormula ?? null, p.level ?? null, p.tuition ?? null, academicYearId,
           p.regime ?? null, p.ccGradeFormula ?? null, p.priceEur ?? null, p.registrationFee ?? null, p.hoursPerWeek ?? null],
        );
        t.emit('programs.program.created', 1, { id: rows[0].id, code: p.code });
        return rows[0].id;
      });
      ctx.logger.info('program created', { id, code: p.code });
      return { program: await toResponse(ctx, (await fetchRow(ctx, id))!) };
    });

    reg.onRequest('list', 1, async (payload, ctx) => {
      const parsed = GetProgramsSchema.safeParse(payload ?? {});
      const f = parsed.success ? parsed.data : {};
      const params: unknown[] = [];
      const where: string[] = [];
      if (f.search) {
        params.push(`%${f.search}%`);
        where.push(`(name ILIKE $${params.length} OR code ILIKE $${params.length})`);
      }
      if (f.level) {
        params.push(f.level);
        where.push(`level = $${params.length}`);
      }
      if (f.academicYearId) {
        params.push(f.academicYearId);
        where.push(`academic_year_id = $${params.length}`);
      }
      where.push('deleted_at IS NULL');
      let sql = `SELECT ${COLUMNS} FROM programs__program ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC`;
      if (f.limit !== undefined) { params.push(f.limit); sql += ` LIMIT $${params.length}`; }
      if (f.offset !== undefined) { params.push(f.offset); sql += ` OFFSET $${params.length}`; }
      const rows = await ctx.db.query<ProgramRow>(sql, params);
      const programs = await Promise.all(rows.map((r) => toResponse(ctx, r)));
      return { programs };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      // Bus-only opt-in (no HTTP route passes it): a record that still points
      // at a soft-deleted programme must be able to NAME it rather than show a
      // bare id. Every other caller keeps "deleted = not found".
      const includeDeleted = (payload as { includeDeleted?: unknown }).includeDeleted === true;
      const row = includeDeleted
        ? (await ctx.db.query<ProgramRow>(`SELECT ${COLUMNS} FROM programs__program WHERE id = $1`, [id]))[0] ?? null
        : await fetchRow(ctx, id);
      if (!row) return { program: null };
      return { program: await toResponse(ctx, row) };
    });

    reg.onRequest('getByCode', 1, async (payload, ctx) => {
      const code = String((payload as { code?: unknown }).code ?? '').trim();
      if (!code) throw new Error('code is required');
      const row = await ctx.db
        .query<ProgramRow>(`SELECT ${COLUMNS} FROM programs__program WHERE code = $1 AND deleted_at IS NULL`, [code])
        .then((r) => r[0] ?? null);
      if (!row) return { program: null };
      return { program: await toResponse(ctx, row) };
    });

    reg.onRequest('update', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateProgramSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required');
      const p = parsed.data;
      await ctx.tx(async (t) => {
        if (p.code !== undefined && (await codeTaken(t, p.code.trim(), id))) {
          throw new Error(`a program with code "${p.code}" already exists`);
        }
        const rows = await t.query<{ id: string }>(
          `UPDATE programs__program
              SET name           = COALESCE($2, name),
                  code           = COALESCE($3, code),
                  description    = CASE WHEN $4::boolean THEN $5 ELSE description END,
                  duration_years = COALESCE($6, duration_years),
                  grade_formula  = COALESCE($7, grade_formula),
                  level          = CASE WHEN $8::boolean THEN $9 ELSE level END,
                  tuition        = CASE WHEN $10::boolean THEN $11 ELSE tuition END,
                  regime           = CASE WHEN $12::boolean THEN $13 ELSE regime END,
                  cc_grade_formula = CASE WHEN $14::boolean THEN $15 ELSE cc_grade_formula END,
                  price_eur        = CASE WHEN $16::boolean THEN $17 ELSE price_eur END,
                  registration_fee = CASE WHEN $18::boolean THEN $19 ELSE registration_fee END,
                  academic_year_id = CASE WHEN $20::boolean THEN $21 ELSE academic_year_id END,
                  hours_per_week   = CASE WHEN $22::boolean THEN $23 ELSE hours_per_week END,
                  updated_at     = now()
            WHERE id = $1 AND deleted_at IS NULL
          RETURNING id`,
          [
            id,
            p.name ?? null,
            p.code?.trim() ?? null,
            p.description !== undefined,
            p.description ?? null,
            p.durationYears ?? null,
            p.gradeFormula ?? null,
            p.level !== undefined,
            p.level ?? null,
            p.tuition !== undefined,
            p.tuition ?? null,
            p.regime !== undefined,
            p.regime ?? null,
            p.ccGradeFormula !== undefined,
            p.ccGradeFormula ?? null,
            p.priceEur !== undefined,
            p.priceEur ?? null,
            p.registrationFee !== undefined,
            p.registrationFee ?? null,
            p.academicYearId !== undefined,
            p.academicYearId ?? null,
            p.hoursPerWeek !== undefined,
            p.hoursPerWeek ?? null,
          ],
        );
        if (!rows[0]) throw new Error('program not found');
        t.emit('programs.program.updated', 1, { id });
      });
      ctx.logger.info('program updated', { id });
      return { program: await toResponse(ctx, (await fetchRow(ctx, id))!) };
    });

    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          'UPDATE programs__program SET deleted_at = now(), updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id',
          [id],
        );
        if (!rows[0]) throw new Error('program not found');
        t.emit('programs.program.deleted', 1, { id: rows[0].id });
        return rows[0].id;
      });
      ctx.logger.info('program deleted (soft)', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    reg.onEvent('programs.program.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: program.created', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default programs;
