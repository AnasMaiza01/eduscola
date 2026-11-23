import { createHash, randomBytes } from 'node:crypto';
import {
  CreateHealthEvaluationLinkSchema,
  HealthEvaluation,
  HealthEvaluationCriterion,
  HealthEvaluationCriterionInputSchema,
  HealthEvaluationLinkPreview,
  HealthEvaluationScore,
  PluginExecutionContext,
  PluginRegistration,
  PluginTransaction,
  SaveHealthEvaluationSchema,
  UpdateHealthEvaluationCriterionSchema,
  decryptField,
} from '@eduscola/contracts';
import { actorOf, idOf, num, studentIdOf, studentNames } from '../shared';
import { activePlacement, PlacementRow } from '../stages-sante/placements';

/**
 * Carnet d'évaluation. The grid (criteria and their points) is each school's
 * configuration; an evaluation stores a COPY of every criterion it scored, so
 * editing the grid later never rewrites a carnet that was already filled in.
 *
 * The hospital supervisor has no account: staff mints a link for one placement,
 * and that link can read that placement's carnet and submit it exactly once.
 */

const LINK_TTL_MS = 14 * 24 * 60 * 60 * 1000;

type Db = Pick<PluginTransaction, 'query'>;

interface CriterionRow {
  id: string;
  label: string;
  description: string | null;
  max_points: string | number;
  position: number;
  is_active: boolean;
}

interface EvaluationRow {
  id: string;
  status: string;
  comment: string | null;
  evaluator_name: string | null;
  evaluator_role: string | null;
  submitted_at: Date | string | null;
}

interface ScoreRow {
  criterion_id: string;
  label: string;
  description: string | null;
  max_points: string | number;
  points: string | number;
}

const hashToken = (raw: string): string => createHash('sha256').update(raw).digest('hex');

function criterionResponse(row: CriterionRow): HealthEvaluationCriterion {
  return {
    id: String(row.id),
    label: row.label,
    description: row.description,
    maxPoints: num(row.max_points),
    position: Number(row.position),
    isActive: row.is_active,
  };
}

async function listCriteria(db: Db, activeOnly: boolean): Promise<CriterionRow[]> {
  return db.query<CriterionRow>(
    `SELECT id, label, description, max_points, position, is_active
       FROM health_internships__evaluation_criterion
      WHERE ($1::boolean IS FALSE OR is_active)
      ORDER BY position, id`,
    [activeOnly],
  );
}

/** The carnet as it stands: stored scores, plus (while it is a draft) the grid lines not scored yet. */
async function readEvaluation(db: Db, placementId: string): Promise<HealthEvaluation> {
  const evaluations = await db.query<EvaluationRow>(
    `SELECT id, status, comment, evaluator_name, evaluator_role, submitted_at
       FROM health_internships__evaluation WHERE placement_id = $1`,
    [placementId],
  );
  const evaluation = evaluations[0];
  const stored = evaluation
    ? await db.query<ScoreRow>(
        `SELECT criterion_id, label, description, max_points, points
           FROM health_internships__evaluation_score WHERE evaluation_id = $1 ORDER BY position, criterion_id`,
        [evaluation.id],
      )
    : [];
  const scores: HealthEvaluationScore[] = stored.map((row) => ({
    criterionId: String(row.criterion_id),
    label: row.label,
    description: row.description,
    maxPoints: num(row.max_points),
    points: num(row.points),
  }));
  const submitted = evaluation?.status === 'submitted';
  if (!submitted) {
    const scored = new Set(scores.map((score) => score.criterionId));
    for (const criterion of await listCriteria(db, true)) {
      if (scored.has(String(criterion.id))) continue;
      scores.push({
        criterionId: String(criterion.id),
        label: criterion.label,
        description: criterion.description,
        maxPoints: num(criterion.max_points),
        points: null,
      });
    }
  }
  return {
    placementId,
    status: submitted ? 'submitted' : 'draft',
    comment: evaluation?.comment ?? null,
    evaluatorName: evaluation?.evaluator_name ?? null,
    evaluatorRole: evaluation?.evaluator_role === 'supervisor' ? 'supervisor' : evaluation?.evaluator_role === 'staff' ? 'staff' : null,
    total: scores.reduce((sum, score) => sum + (score.points ?? 0), 0),
    maxTotal: scores.reduce((sum, score) => sum + score.maxPoints, 0),
    submittedAt: evaluation?.submitted_at ? new Date(evaluation.submitted_at).toISOString() : null,
    scores,
  };
}

interface SaveInput {
  scores: Array<{ criterionId: string; points: number }>;
  comment?: string | null;
  evaluatorName?: string | null;
  submit?: boolean;
}

/**
 * Writes the carnet of one placement. A score is accepted only for a line of the
 * school's current grid or one this carnet already holds, and never above that
 * line's maximum; submitting requires every current grid line to be scored.
 */
async function saveEvaluation(
  tx: PluginTransaction,
  placementId: string,
  input: SaveInput,
  role: 'supervisor' | 'staff',
  fallbackName: string | null,
): Promise<void> {
  // Two saves of the same carnet must not interleave their delete-and-insert of the score lines.
  await tx.query('SELECT 1 FROM health_internships__placement WHERE id = $1 FOR UPDATE', [placementId]);
  const current = await readEvaluation(tx, placementId);
  const active = await listCriteria(tx, true);
  const lines = new Map<string, { label: string; description: string | null; maxPoints: number; position: number }>();
  current.scores.forEach((score, index) => {
    if (score.points !== null) lines.set(score.criterionId, { label: score.label, description: score.description, maxPoints: score.maxPoints, position: 10_000 + index });
  });
  // The current grid wins over an older copy: a draft follows the grid until it is submitted.
  for (const criterion of active) {
    lines.set(String(criterion.id), {
      label: criterion.label, description: criterion.description, maxPoints: num(criterion.max_points), position: Number(criterion.position),
    });
  }
  const seen = new Set<string>();
  for (const score of input.scores) {
    const line = lines.get(score.criterionId);
    if (!line) throw new Error('evaluation is invalid: a score names a criterion that is not in the grid');
    if (seen.has(score.criterionId)) throw new Error('evaluation is invalid: a criterion is scored twice');
    if (score.points > line.maxPoints) throw new Error(`evaluation is invalid: "${line.label}" is scored above its maximum`);
    seen.add(score.criterionId);
  }
  if (input.submit) {
    if (!active.length) throw new Error('evaluation grid is required: the school has not configured any criterion');
    const unscored = active.filter((criterion) => !seen.has(String(criterion.id)));
    if (unscored.length) throw new Error(`evaluation is invalid: every criterion is required (${unscored.length} not scored)`);
  }
  const name = input.evaluatorName?.trim() || fallbackName;
  const rows = await tx.query<{ id: string }>(
    `INSERT INTO health_internships__evaluation (placement_id, status, comment, evaluator_name, evaluator_role, submitted_at)
     VALUES ($1, $2, $3, $4, $5, CASE WHEN $2 = 'submitted' THEN now() END)
     ON CONFLICT (placement_id) DO UPDATE SET
       status = EXCLUDED.status, comment = EXCLUDED.comment, evaluator_name = EXCLUDED.evaluator_name,
       evaluator_role = EXCLUDED.evaluator_role, submitted_at = EXCLUDED.submitted_at, updated_at = now()
     RETURNING id`,
    [placementId, input.submit ? 'submitted' : 'draft', input.comment?.trim() || null, name, role],
  );
  const evaluationId = rows[0].id;
  await tx.query('DELETE FROM health_internships__evaluation_score WHERE evaluation_id = $1', [evaluationId]);
  for (const score of input.scores) {
    const line = lines.get(score.criterionId)!;
    await tx.query(
      `INSERT INTO health_internships__evaluation_score
         (evaluation_id, criterion_id, label, description, max_points, position, points)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [evaluationId, score.criterionId, line.label, line.description, line.maxPoints, line.position, score.points],
    );
  }
}

interface TokenRow {
  id: string;
  placement_id: string;
}

/** The placement a link was minted for, or an error that says nothing about why it failed. */
async function placementOfToken(db: Db, token: unknown, forUpdate: boolean): Promise<TokenRow> {
  const raw = typeof token === 'string' ? token.trim() : '';
  const rows = /^[a-f0-9]{64}$/.test(raw)
    ? await db.query<TokenRow>(
        `SELECT id, placement_id FROM health_internships__evaluation_token
          WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() ${forUpdate ? 'FOR UPDATE' : ''}`,
        [hashToken(raw)],
      )
    : [];
  if (!rows[0]) throw new Error('link is invalid or has expired');
  return rows[0];
}

async function previewOf(ctx: PluginExecutionContext, placement: PlacementRow): Promise<HealthEvaluationLinkPreview> {
  const names = await studentNames(ctx, [placement.student_id]);
  return {
    studentName: names.get(placement.student_id) ?? null,
    hospitalName: placement.hospital_name,
    departmentName: placement.department_name,
    startDate: placement.start_date,
    endDate: placement.end_date,
    evaluation: await readEvaluation(ctx.db, String(placement.id)),
  };
}

export function registerEvaluations(reg: PluginRegistration): void {
  // --- the school's grid ---
  reg.onRequest('criteria.list', 1, async (_payload, ctx) => ({
    criteria: (await listCriteria(ctx.db, false)).map(criterionResponse),
  }));

  reg.onRequest('criteria.create', 1, async (payload, ctx) => {
    const parsed = HealthEvaluationCriterionInputSchema.safeParse(payload);
    if (!parsed.success) throw new Error('criterion label and maximum points are required');
    const rows = await ctx.db.query<CriterionRow>(
      `INSERT INTO health_internships__evaluation_criterion (label, description, max_points, position)
       VALUES ($1, $2, $3, COALESCE($4, (SELECT COALESCE(MAX(position), 0) + 1 FROM health_internships__evaluation_criterion)))
       RETURNING id, label, description, max_points, position, is_active`,
      [parsed.data.label, parsed.data.description || null, parsed.data.maxPoints, parsed.data.position ?? null],
    );
    return { criterion: criterionResponse(rows[0]) };
  });

  reg.onRequest('criteria.update', 1, async (payload, ctx) => {
    const input = (payload ?? {}) as Record<string, unknown>;
    const id = idOf(input.id, 'criterion');
    const parsed = UpdateHealthEvaluationCriterionSchema.safeParse(input);
    if (!parsed.success) throw new Error('criterion fields are invalid');
    const p = parsed.data;
    const rows = await ctx.db.query<CriterionRow>(
      `UPDATE health_internships__evaluation_criterion SET
         label = COALESCE($2, label),
         description = CASE WHEN $3 THEN $4 ELSE description END,
         max_points = COALESCE($5, max_points),
         position = COALESCE($6, position),
         is_active = COALESCE($7, is_active)
       WHERE id = $1
       RETURNING id, label, description, max_points, position, is_active`,
      [id, p.label ?? null, p.description !== undefined, p.description || null, p.maxPoints ?? null, p.position ?? null, p.isActive ?? null],
    );
    if (!rows[0]) throw new Error('criterion not found');
    return { criterion: criterionResponse(rows[0]) };
  });

  reg.onRequest('criteria.delete', 1, async (payload, ctx) => {
    const id = idOf((payload as { id?: unknown }).id, 'criterion');
    // Filled carnets keep their own copy of the line, so nothing already evaluated changes.
    const rows = await ctx.db.query('DELETE FROM health_internships__evaluation_criterion WHERE id = $1 RETURNING id', [id]);
    if (!rows.length) throw new Error('criterion not found');
    return { ok: true };
  });

  // --- one placement's carnet ---
  reg.onRequest('evaluations.get', 1, async (payload, ctx) => {
    const input = (payload ?? {}) as Record<string, unknown>;
    const placementId = idOf(input.placementId, 'placement');
    const placement = await activePlacement(ctx.db, placementId);
    if (input.studentId !== undefined) {
      // A student reads their own carnet, and only once the evaluator has submitted it.
      if (placement.student_id !== studentIdOf(input.studentId)) throw new Error('placement not found');
      const evaluation = await readEvaluation(ctx.db, placementId);
      return { evaluation: evaluation.status === 'submitted' ? evaluation : null };
    }
    return { evaluation: await readEvaluation(ctx.db, placementId) };
  });

  reg.onRequest('evaluations.save', 1, async (payload, ctx) => {
    const input = (payload ?? {}) as Record<string, unknown>;
    const placementId = idOf(input.placementId, 'placement');
    const parsed = SaveHealthEvaluationSchema.safeParse(input);
    if (!parsed.success) throw new Error(`evaluation is invalid: ${parsed.error.issues[0]?.message ?? 'check the scores'}`);
    await activePlacement(ctx.db, placementId);
    await ctx.tx((tx) => saveEvaluation(tx, placementId, parsed.data, 'staff', actorOf(payload).name));
    return { evaluation: await readEvaluation(ctx.db, placementId) };
  });

  // --- the hospital supervisor's link ---
  reg.onRequest('evaluations.createLink', 1, async (payload, ctx) => {
    const input = (payload ?? {}) as Record<string, unknown>;
    const placementId = idOf(input.placementId, 'placement');
    const parsed = CreateHealthEvaluationLinkSchema.safeParse(input);
    if (!parsed.success) throw new Error('supervisor email is invalid');
    const placement = await activePlacement(ctx.db, placementId);
    if (!(await listCriteria(ctx.db, true)).length) {
      throw new Error('evaluation grid is required: configure at least one criterion before sending a link');
    }
    const hospitals = await ctx.db.query<{ encadrant_email: string | null; encadrant_name: string | null }>(
      'SELECT encadrant_email, encadrant_name FROM health_internships__hospital WHERE id = $1',
      [placement.hospital_id],
    );
    const email = (parsed.data.email || decryptField(hospitals[0]?.encadrant_email) || '').trim().toLowerCase() || null;
    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + LINK_TTL_MS).toISOString();
    await ctx.db.query(
      `INSERT INTO health_internships__evaluation_token (placement_id, token_hash, email, expires_at)
       VALUES ($1, $2, $3, $4::timestamptz)`,
      [placementId, hashToken(token), email, expiresAt],
    );
    const preview = await previewOf(ctx, placement);
    ctx.logger.info('health evaluation link created', { placementId });
    return {
      token, expiresAt, email,
      supervisorName: decryptField(hospitals[0]?.encadrant_name) ?? null,
      studentName: preview.studentName, hospitalName: preview.hospitalName, departmentName: preview.departmentName,
    };
  });

  reg.onRequest('evaluations.linkPreview', 1, async (payload, ctx) => {
    const link = await placementOfToken(ctx.db, (payload as { token?: unknown }).token, false);
    return { preview: await previewOf(ctx, await activePlacement(ctx.db, String(link.placement_id))) };
  });

  reg.onRequest('evaluations.linkSubmit', 1, async (payload, ctx) => {
    const input = (payload ?? {}) as Record<string, unknown>;
    const parsed = SaveHealthEvaluationSchema.safeParse(input);
    if (!parsed.success) throw new Error(`evaluation is invalid: ${parsed.error.issues[0]?.message ?? 'check the scores'}`);
    if (!parsed.data.evaluatorName?.trim()) throw new Error('your name is required to sign the evaluation');
    await ctx.tx(async (tx) => {
      const link = await placementOfToken(tx, input.token, true);
      const placementId = String(link.placement_id);
      await activePlacement(tx, placementId);
      await saveEvaluation(tx, placementId, { ...parsed.data, submit: true }, 'supervisor', null);
      await tx.query('UPDATE health_internships__evaluation_token SET used_at = now() WHERE id = $1', [link.id]);
    });
    return { ok: true };
  });
}
