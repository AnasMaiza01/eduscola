import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  IsoRequirementResponse,
  IsoRequirementStatus,
  AuditResponse,
  AuditStatus,
  CompetencyResponse,
  CompetencyLevel,
  MappedCourse,
  StudentCompetencyResponse,
  StudentCompetencyLevel,
  CreateIsoRequirementSchema,
  UpdateIsoRequirementSchema,
  GetIsoRequirementsSchema,
  AddEvidenceSchema,
  CreateAuditSchema,
  UpdateAuditSchema,
  CompleteAuditSchema,
  CreateCompetencySchema,
  UpdateCompetencySchema,
  MapCompetencyToCourseSchema,
  AssessStudentCompetencySchema,
} from '@eduscola/contracts';

/**
 * ISO 21001 & Competency — four aggregates in one plugin, owning five tables:
 * iso_requirement, audit, competency, course_competency (junction), and
 * student_competency (assessment). course/student/teacher names are resolved at
 * read time over the bus (no cross-plugin FK, no imports). The two junction
 * tables carry an IN-PLUGIN FK to competency (cascade on delete).
 *
 * Isolation is by SCHEMA: rows live in t_<tenant>.iso_competency__*.
 */

// ---------------------------------------------------------- requirements -----
interface ReqRow { id: string; clause: string; title: string; description: string | null; status: IsoRequirementStatus; evidence: string[] | null; kpi: string | null; created_at: string; updated_at: string }
const REQ_COLS = `id, clause, title, description, status, evidence, kpi, created_at, updated_at`;
const toReq = (r: ReqRow): IsoRequirementResponse => ({ id: r.id, clause: r.clause, title: r.title, description: r.description, status: r.status, evidence: r.evidence ?? [], kpi: r.kpi, createdAt: r.created_at, updatedAt: r.updated_at });

// ----------------------------------------------------------------- audits ----
interface AuditRow { id: string; title: string; date: string; scope: string; findings: string | null; status: AuditStatus; corrective_actions: string[] | null; created_at: string; updated_at: string }
const AUDIT_COLS = `id, title, date::text AS date, scope, findings, status, corrective_actions, created_at, updated_at`;
const toAudit = (r: AuditRow): AuditResponse => ({ id: r.id, title: r.title, date: r.date, scope: r.scope, findings: r.findings, status: r.status, correctiveActions: r.corrective_actions ?? [], createdAt: r.created_at, updatedAt: r.updated_at });

// ----------------------------------------------------------- competencies ----
interface CompRow { id: string; code: string; name: string; description: string | null; level: CompetencyLevel | null; category: string | null; course_count: number; created_at: string; updated_at: string }
const COMP_COLS = `c.id, c.code, c.name, c.description, c.level, c.category,
  (SELECT count(*)::int FROM iso_competency__course_competency cc WHERE cc.competency_id = c.id) AS course_count,
  c.created_at, c.updated_at`;
const toComp = (r: CompRow): CompetencyResponse => ({ id: r.id, code: r.code, name: r.name, description: r.description, level: r.level, category: r.category, courseCount: r.course_count, createdAt: r.created_at, updatedAt: r.updated_at });

// ------------------------------------------------- student competency rows ---
interface ScRow { student_id: string; competency_id: string; level: StudentCompetencyLevel; assessed_by: string | null; notes: string | null; assessed_at: string; competency_name: string }
const SC_COLS = `sc.student_id, sc.competency_id, sc.level, sc.assessed_by, sc.notes, sc.assessed_at, c.name AS competency_name`;
const SC_FROM = `FROM iso_competency__student_competency sc JOIN iso_competency__competency c ON c.id = sc.competency_id`;

async function resolveStudentComps(ctx: PluginExecutionContext, rows: ScRow[]): Promise<StudentCompetencyResponse[]> {
  const studentNames = new Map<string, string>();
  if (rows.length) {
    const sres = await ctx.request('students', 'getBasics', 1, { ids: rows.map((r) => r.student_id) });
    if (sres.ok) for (const s of (sres.payload as { students?: Array<{ id: string; name: string }> }).students ?? []) studentNames.set(String(s.id), s.name);
  }
  const teacherNames = new Map<string, string | null>();
  for (const id of new Set(rows.map((r) => r.assessed_by).filter((x): x is string => !!x))) {
    const res = await ctx.request('teachers', 'getById', 1, { id });
    teacherNames.set(id, res.ok ? ((res.payload as { teacher?: { name?: string } }).teacher?.name ?? null) : null);
  }
  return rows.map((r) => ({
    studentId: r.student_id,
    studentName: studentNames.get(String(r.student_id)) ?? null,
    competencyId: r.competency_id,
    competencyName: r.competency_name,
    level: r.level,
    notes: r.notes,
    assessedBy: r.assessed_by ? teacherNames.get(r.assessed_by) ?? null : null,
    assessedAt: r.assessed_at,
  }));
}

const isoCompetency: PluginModule = {
  manifest: {
    id: 'iso-competency',
    name: 'ISO & Competency',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'iso_competency' },
    publishes: [
      { type: 'iso-competency.requirement.created', version: 1 },
      { type: 'iso-competency.requirement.updated', version: 1 },
      { type: 'iso-competency.requirement.deleted', version: 1 },
      { type: 'iso-competency.audit.created', version: 1 },
      { type: 'iso-competency.audit.updated', version: 1 },
      { type: 'iso-competency.audit.completed', version: 1 },
      { type: 'iso-competency.competency.created', version: 1 },
      { type: 'iso-competency.competency.updated', version: 1 },
      { type: 'iso-competency.competency.deleted', version: 1 },
      { type: 'iso-competency.student.assessed', version: 1 },
    ],
    subscribes: ['iso-competency.requirement.created.v1'],
    rpc: [
      { operation: 'reqCreate', version: 1 }, { operation: 'reqList', version: 1 }, { operation: 'reqGet', version: 1 }, { operation: 'reqUpdate', version: 1 }, { operation: 'reqDelete', version: 1 }, { operation: 'reqSummary', version: 1 }, { operation: 'reqAddEvidence', version: 1 },
      { operation: 'auditCreate', version: 1 }, { operation: 'auditList', version: 1 }, { operation: 'auditGet', version: 1 }, { operation: 'auditUpdate', version: 1 }, { operation: 'auditDelete', version: 1 }, { operation: 'auditComplete', version: 1 },
      { operation: 'compCreate', version: 1 }, { operation: 'compList', version: 1 }, { operation: 'compGet', version: 1 }, { operation: 'compUpdate', version: 1 }, { operation: 'compDelete', version: 1 }, { operation: 'compMapCourse', version: 1 }, { operation: 'compUnmapCourse', version: 1 }, { operation: 'compGetCourses', version: 1 }, { operation: 'compForCourse', version: 1 },
      { operation: 'assess', version: 1 }, { operation: 'getStudentCompetencies', version: 1 }, { operation: 'getCompetencyStudents', version: 1 },
    ],
    entitlement: 'iso-competency',
    marketplace: {
      displayName: 'ISO & Competencies',
      description: 'Manage quality requirements, audits and student competencies.',
      category: 'research',
      subscriptionFeature: 'iso',
    },
    migrations: [
      {
        id: '0001_iso_competency',
        up: `
          CREATE TABLE IF NOT EXISTS iso_competency__iso_requirement (
            id BIGSERIAL PRIMARY KEY, clause TEXT NOT NULL, title TEXT NOT NULL, description TEXT,
            status TEXT NOT NULL DEFAULT 'draft', evidence JSONB NOT NULL DEFAULT '[]'::jsonb, kpi TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE TABLE IF NOT EXISTS iso_competency__audit (
            id BIGSERIAL PRIMARY KEY, title TEXT NOT NULL, date DATE NOT NULL, scope TEXT NOT NULL, findings TEXT,
            status TEXT NOT NULL DEFAULT 'scheduled', corrective_actions JSONB NOT NULL DEFAULT '[]'::jsonb,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE TABLE IF NOT EXISTS iso_competency__competency (
            id BIGSERIAL PRIMARY KEY, code TEXT NOT NULL, name TEXT NOT NULL, description TEXT, level TEXT, category TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (code)
          );
          CREATE TABLE IF NOT EXISTS iso_competency__course_competency (
            competency_id BIGINT NOT NULL REFERENCES iso_competency__competency(id) ON DELETE CASCADE,
            course_id TEXT NOT NULL, weight NUMERIC,
            PRIMARY KEY (competency_id, course_id)
          );
          CREATE TABLE IF NOT EXISTS iso_competency__student_competency (
            student_id TEXT NOT NULL,
            competency_id BIGINT NOT NULL REFERENCES iso_competency__competency(id) ON DELETE CASCADE,
            level TEXT NOT NULL, assessed_by TEXT, notes TEXT, assessed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            PRIMARY KEY (student_id, competency_id)
          );`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    // ===================================================================
    // ISO requirements
    // ===================================================================
    const fetchReq = (ctx: PluginExecutionContext, id: string) => ctx.db.query<ReqRow>(`SELECT ${REQ_COLS} FROM iso_competency__iso_requirement WHERE id = $1`, [id]).then((r) => r[0] ?? null);

    reg.onRequest('reqCreate', 1, async (payload, ctx) => {
      const parsed = CreateIsoRequirementSchema.safeParse(payload);
      if (!parsed.success) throw new Error('clause (e.g. 4.1) and title are required');
      const r = parsed.data;
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO iso_competency__iso_requirement (clause, title, description, status, evidence, kpi)
           VALUES ($1,$2,$3,$4,$5::jsonb,$6) RETURNING id`,
          [r.clause, r.title.trim(), r.description?.trim() ?? null, r.status, JSON.stringify(r.evidence ?? []), r.kpi?.trim() ?? null],
        );
        t.emit('iso-competency.requirement.created', 1, { id: rows[0].id, clause: r.clause });
        return rows[0].id;
      });
      ctx.logger.info('iso requirement created', { id });
      return { requirement: toReq((await fetchReq(ctx, id))!) };
    });

    reg.onRequest('reqList', 1, async (payload, ctx) => {
      const parsed = GetIsoRequirementsSchema.safeParse(payload ?? {});
      const f = parsed.success ? parsed.data : {};
      const where: string[] = [];
      const params: unknown[] = [];
      if (f.clause) { params.push(`${f.clause}%`); where.push(`clause LIKE $${params.length}`); }
      if (f.status) { params.push(f.status); where.push(`status = $${params.length}`); }
      const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
      let tail = ' ORDER BY clause ASC, id ASC';
      if (f.limit) { params.push(f.limit); tail += ` LIMIT $${params.length}`; }
      if (f.offset) { params.push(f.offset); tail += ` OFFSET $${params.length}`; }
      const rows = await ctx.db.query<ReqRow>(`SELECT ${REQ_COLS} FROM iso_competency__iso_requirement ${whereSql}${tail}`, params);
      return { requirements: rows.map(toReq) };
    });

    reg.onRequest('reqGet', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchReq(ctx, id);
      return { requirement: row ? toReq(row) : null };
    });

    reg.onRequest('reqUpdate', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateIsoRequirementSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required (valid clause format)');
      const p = parsed.data;
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE iso_competency__iso_requirement
              SET clause      = COALESCE($2, clause),
                  title       = COALESCE($3, title),
                  description = CASE WHEN $4::boolean THEN $5 ELSE description END,
                  status      = COALESCE($6, status),
                  evidence    = COALESCE($7::jsonb, evidence),
                  kpi         = CASE WHEN $8::boolean THEN $9 ELSE kpi END,
                  updated_at  = now()
            WHERE id = $1 RETURNING id`,
          [id, p.clause ?? null, p.title ?? null, p.description !== undefined, p.description ?? null, p.status ?? null, p.evidence !== undefined ? JSON.stringify(p.evidence) : null, p.kpi !== undefined, p.kpi ?? null],
        );
        if (!rows[0]) throw new Error('requirement not found');
        t.emit('iso-competency.requirement.updated', 1, { id });
      });
      return { requirement: toReq((await fetchReq(ctx, id))!) };
    });

    reg.onRequest('reqDelete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM iso_competency__iso_requirement WHERE id = $1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('requirement not found');
        t.emit('iso-competency.requirement.deleted', 1, { id: rows[0].id });
        return rows[0].id;
      });
      return { id: deletedId, deleted: true };
    });

    reg.onRequest('reqAddEvidence', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = AddEvidenceSchema.safeParse(payload);
      if (!parsed.success) throw new Error('evidence is required');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE iso_competency__iso_requirement SET evidence = evidence || to_jsonb($2::text), updated_at = now() WHERE id = $1 RETURNING id`,
          [id, parsed.data.evidence.trim()],
        );
        if (!rows[0]) throw new Error('requirement not found');
        t.emit('iso-competency.requirement.updated', 1, { id });
      });
      return { requirement: toReq((await fetchReq(ctx, id))!) };
    });

    reg.onRequest('reqSummary', 1, async (_payload, ctx) => {
      const rows = await ctx.db.query<{ status: IsoRequirementStatus; c: number }>(`SELECT status, count(*)::int AS c FROM iso_competency__iso_requirement GROUP BY status`);
      let total = 0, compliant = 0, nonCompliant = 0;
      for (const r of rows) { total += r.c; if (r.status === 'compliant') compliant = r.c; else if (r.status === 'non-compliant') nonCompliant = r.c; }
      const inProgress = total - compliant - nonCompliant;
      const percentage = total ? Math.round((compliant / total) * 100) : 0;
      return { summary: { total, compliant, nonCompliant, inProgress, percentage } };
    });

    // ===================================================================
    // Audits
    // ===================================================================
    const fetchAudit = (ctx: PluginExecutionContext, id: string) => ctx.db.query<AuditRow>(`SELECT ${AUDIT_COLS} FROM iso_competency__audit WHERE id = $1`, [id]).then((r) => r[0] ?? null);

    reg.onRequest('auditCreate', 1, async (payload, ctx) => {
      const parsed = CreateAuditSchema.safeParse(payload);
      if (!parsed.success) throw new Error('title, date and scope are required');
      const a = parsed.data;
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO iso_competency__audit (title, date, scope, findings, status, corrective_actions)
           VALUES ($1,$2::date,$3,$4,$5,$6::jsonb) RETURNING id`,
          [a.title.trim(), a.date, a.scope.trim(), a.findings?.trim() ?? null, a.status, JSON.stringify(a.correctiveActions ?? [])],
        );
        t.emit('iso-competency.audit.created', 1, { id: rows[0].id });
        return rows[0].id;
      });
      return { audit: toAudit((await fetchAudit(ctx, id))!) };
    });

    reg.onRequest('auditList', 1, async (_payload, ctx) => {
      const rows = await ctx.db.query<AuditRow>(`SELECT ${AUDIT_COLS} FROM iso_competency__audit ORDER BY date DESC, id DESC`);
      return { audits: rows.map(toAudit) };
    });

    reg.onRequest('auditGet', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchAudit(ctx, id);
      return { audit: row ? toAudit(row) : null };
    });

    reg.onRequest('auditUpdate', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateAuditSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required');
      const p = parsed.data;
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE iso_competency__audit
              SET title = COALESCE($2, title), date = COALESCE($3::date, date), scope = COALESCE($4, scope),
                  findings = CASE WHEN $5::boolean THEN $6 ELSE findings END,
                  status = COALESCE($7, status),
                  corrective_actions = COALESCE($8::jsonb, corrective_actions),
                  updated_at = now()
            WHERE id = $1 RETURNING id`,
          [id, p.title ?? null, p.date ?? null, p.scope ?? null, p.findings !== undefined, p.findings ?? null, p.status ?? null, p.correctiveActions !== undefined ? JSON.stringify(p.correctiveActions) : null],
        );
        if (!rows[0]) throw new Error('audit not found');
        t.emit('iso-competency.audit.updated', 1, { id });
      });
      return { audit: toAudit((await fetchAudit(ctx, id))!) };
    });

    reg.onRequest('auditComplete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = CompleteAuditSchema.safeParse(payload ?? {});
      const p = parsed.success ? parsed.data : {};
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE iso_competency__audit
              SET status = 'completed',
                  findings = CASE WHEN $2::boolean THEN $3 ELSE findings END,
                  corrective_actions = COALESCE($4::jsonb, corrective_actions),
                  updated_at = now()
            WHERE id = $1 RETURNING id`,
          [id, p.findings !== undefined, p.findings ?? null, p.correctiveActions !== undefined ? JSON.stringify(p.correctiveActions) : null],
        );
        if (!rows[0]) throw new Error('audit not found');
        t.emit('iso-competency.audit.completed', 1, { id });
      });
      return { audit: toAudit((await fetchAudit(ctx, id))!) };
    });

    reg.onRequest('auditDelete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM iso_competency__audit WHERE id = $1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('audit not found');
        return rows[0].id;
      });
      return { id: deletedId, deleted: true };
    });

    // ===================================================================
    // Competencies
    // ===================================================================
    const fetchComp = (ctx: PluginExecutionContext, id: string) => ctx.db.query<CompRow>(`SELECT ${COMP_COLS} FROM iso_competency__competency c WHERE c.id = $1`, [id]).then((r) => r[0] ?? null);

    reg.onRequest('compCreate', 1, async (payload, ctx) => {
      const parsed = CreateCompetencySchema.safeParse(payload);
      if (!parsed.success) throw new Error('code and name are required');
      const c = parsed.data;
      const id = await ctx.tx(async (t) => {
        const dup = await t.query('SELECT 1 FROM iso_competency__competency WHERE code = $1', [c.code.trim()]);
        if (dup.length) throw new Error(`a competency with code "${c.code}" already exists`);
        const rows = await t.query<{ id: string }>(
          `INSERT INTO iso_competency__competency (code, name, description, level, category) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [c.code.trim(), c.name.trim(), c.description?.trim() ?? null, c.level ?? null, c.category?.trim() ?? null],
        );
        t.emit('iso-competency.competency.created', 1, { id: rows[0].id, code: c.code });
        return rows[0].id;
      });
      return { competency: toComp((await fetchComp(ctx, id))!) };
    });

    reg.onRequest('compList', 1, async (payload, ctx) => {
      const p = (payload ?? {}) as { category?: unknown; level?: unknown };
      const where: string[] = [];
      const params: unknown[] = [];
      if (typeof p.category === 'string' && p.category) { params.push(p.category); where.push(`c.category = $${params.length}`); }
      if (typeof p.level === 'string' && p.level) { params.push(p.level); where.push(`c.level = $${params.length}`); }
      const rows = await ctx.db.query<CompRow>(`SELECT ${COMP_COLS} FROM iso_competency__competency c ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.code ASC, c.id DESC`, params);
      return { competencies: rows.map(toComp) };
    });

    reg.onRequest('compGet', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchComp(ctx, id);
      return { competency: row ? toComp(row) : null };
    });

    reg.onRequest('compUpdate', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateCompetencySchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required');
      const p = parsed.data;
      await ctx.tx(async (t) => {
        if (p.code !== undefined) {
          const clash = await t.query('SELECT 1 FROM iso_competency__competency WHERE code = $1 AND id <> $2', [p.code.trim(), id]);
          if (clash.length) throw new Error(`a competency with code "${p.code}" already exists`);
        }
        const rows = await t.query<{ id: string }>(
          `UPDATE iso_competency__competency
              SET code = COALESCE($2, code), name = COALESCE($3, name),
                  description = CASE WHEN $4::boolean THEN $5 ELSE description END,
                  level = CASE WHEN $6::boolean THEN $7 ELSE level END,
                  category = CASE WHEN $8::boolean THEN $9 ELSE category END,
                  updated_at = now()
            WHERE id = $1 RETURNING id`,
          [id, p.code ?? null, p.name ?? null, p.description !== undefined, p.description ?? null, p.level !== undefined, p.level ?? null, p.category !== undefined, p.category ?? null],
        );
        if (!rows[0]) throw new Error('competency not found');
        t.emit('iso-competency.competency.updated', 1, { id });
      });
      return { competency: toComp((await fetchComp(ctx, id))!) };
    });

    reg.onRequest('compDelete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM iso_competency__competency WHERE id = $1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('competency not found');
        t.emit('iso-competency.competency.deleted', 1, { id: rows[0].id });
        return rows[0].id;
      });
      return { id: deletedId, deleted: true };
    });

    // Map a competency to a course — validates the course exists over the bus.
    reg.onRequest('compMapCourse', 1, async (payload, ctx) => {
      const competencyId = String((payload as { competencyId?: unknown }).competencyId ?? '').trim();
      if (!competencyId) throw new Error('competencyId is required');
      const parsed = MapCompetencyToCourseSchema.safeParse(payload);
      if (!parsed.success) throw new Error('courseId is required');
      const { courseId, weight } = parsed.data;
      if (!(await fetchComp(ctx, competencyId))) throw new Error('competency not found');
      const courseRes = await ctx.request('courses', 'getById', 1, { id: courseId });
      if (!(courseRes.ok && (courseRes.payload as { course?: unknown }).course)) throw new Error('course not found');
      await ctx.tx(async (t) => {
        await t.query(
          `INSERT INTO iso_competency__course_competency (competency_id, course_id, weight) VALUES ($1,$2,$3)
           ON CONFLICT (competency_id, course_id) DO UPDATE SET weight = EXCLUDED.weight`,
          [competencyId, courseId, weight ?? null],
        );
      });
      return { competencyId, courseId, mapped: true };
    });

    reg.onRequest('compUnmapCourse', 1, async (payload, ctx) => {
      const competencyId = String((payload as { competencyId?: unknown }).competencyId ?? '').trim();
      const courseId = String((payload as { courseId?: unknown }).courseId ?? '').trim();
      if (!competencyId || !courseId) throw new Error('competencyId and courseId are required');
      await ctx.tx(async (t) => {
        const rows = await t.query('DELETE FROM iso_competency__course_competency WHERE competency_id = $1 AND course_id = $2 RETURNING course_id', [competencyId, courseId]);
        if (!rows.length) throw new Error('mapping not found');
      });
      return { competencyId, courseId, unmapped: true };
    });

    reg.onRequest('compGetCourses', 1, async (payload, ctx) => {
      const competencyId = String((payload as { competencyId?: unknown }).competencyId ?? '').trim();
      if (!competencyId) throw new Error('competencyId is required');
      const rows = await ctx.db.query<{ course_id: string; weight: number | null }>(`SELECT course_id, weight::float8 AS weight FROM iso_competency__course_competency WHERE competency_id = $1`, [competencyId]);
      const courses: MappedCourse[] = [];
      for (const r of rows) {
        const res = await ctx.request('courses', 'getById', 1, { id: r.course_id });
        const name = res.ok ? ((res.payload as { course?: { name?: string } }).course?.name ?? null) : null;
        courses.push({ courseId: r.course_id, courseName: name, weight: r.weight });
      }
      return { courses };
    });

    reg.onRequest('compForCourse', 1, async (payload, ctx) => {
      const courseId = String((payload as { courseId?: unknown }).courseId ?? '').trim();
      if (!courseId) throw new Error('courseId is required');
      const rows = await ctx.db.query<CompRow>(
        `SELECT ${COMP_COLS} FROM iso_competency__competency c
          WHERE c.id IN (SELECT competency_id FROM iso_competency__course_competency WHERE course_id = $1) ORDER BY c.code ASC`,
        [courseId],
      );
      return { competencies: rows.map(toComp) };
    });

    // ===================================================================
    // Student competency assessment (UPSERT)
    // ===================================================================
    reg.onRequest('assess', 1, async (payload, ctx) => {
      const parsed = AssessStudentCompetencySchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId, competencyId and level are required');
      const a = parsed.data;
      if (!(await fetchComp(ctx, a.competencyId))) throw new Error('competency not found');
      await ctx.tx(async (t) => {
        await t.query(
          `INSERT INTO iso_competency__student_competency (student_id, competency_id, level, assessed_by, notes, assessed_at)
           VALUES ($1,$2,$3,$4,$5, now())
           ON CONFLICT (student_id, competency_id)
           DO UPDATE SET level = EXCLUDED.level, assessed_by = EXCLUDED.assessed_by, notes = EXCLUDED.notes, assessed_at = now()`,
          [a.studentId, a.competencyId, a.level, a.assessedBy ?? null, a.notes?.trim() ?? null],
        );
        t.emit('iso-competency.student.assessed', 1, { studentId: a.studentId, competencyId: a.competencyId, level: a.level });
      });
      const rows = await ctx.db.query<ScRow>(`SELECT ${SC_COLS} ${SC_FROM} WHERE sc.student_id = $1 AND sc.competency_id = $2`, [a.studentId, a.competencyId]);
      return { assessment: (await resolveStudentComps(ctx, rows))[0] };
    });

    reg.onRequest('getStudentCompetencies', 1, async (payload, ctx) => {
      const studentId = String((payload as { studentId?: unknown }).studentId ?? '').trim();
      if (!studentId) throw new Error('studentId is required');
      const rows = await ctx.db.query<ScRow>(`SELECT ${SC_COLS} ${SC_FROM} WHERE sc.student_id = $1 ORDER BY c.code ASC`, [studentId]);
      return { competencies: await resolveStudentComps(ctx, rows) };
    });

    reg.onRequest('getCompetencyStudents', 1, async (payload, ctx) => {
      const competencyId = String((payload as { competencyId?: unknown }).competencyId ?? '').trim();
      if (!competencyId) throw new Error('competencyId is required');
      const rows = await ctx.db.query<ScRow>(`SELECT ${SC_COLS} ${SC_FROM} WHERE sc.competency_id = $1 ORDER BY sc.assessed_at DESC`, [competencyId]);
      return { students: await resolveStudentComps(ctx, rows) };
    });

    reg.onEvent('iso-competency.requirement.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: requirement.created', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default isoCompetency;
