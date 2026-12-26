import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  FeedbackResponse,
  FeedbackType,
  FeedbackStatus,
  FEEDBACK_STATUSES,
  CreateFeedbackSchema,
  UpdateFeedbackStatusSchema,
  canMoveFeedback,
} from '@eduscola/contracts';

/**
 * Feedback — in-app bug reports / feature requests / improvements submitted by
 * any authenticated user from the dashboard widget, with an optional screenshot
 * (data URI). Tenant-scoped by SCHEMA (t_<tenant>.feedback__feedback).
 *
 * The fix lifecycle (pending → analyzing → fixing → resolved | failed) is
 * driven by the ai-fixer plugin, which subscribes to feedback.item.created /
 * feedback.item.fix-requested and reports back via the updateStatus RPC. Only
 * THIS plugin publishes feedback.* events (manifest ownership invariant).
 */

interface FeedbackRow {
  id: string;
  user_id: string | null;
  tenant_id: string;
  type: FeedbackType;
  description: string;
  page_url: string | null;
  screenshot_url: string | null;
  status: FeedbackStatus;
  resolution_log: string | null;
  created_at: string;
  updated_at: string;
}
const COLUMNS = `id, user_id, tenant_id, type, description, page_url, screenshot_url, status, resolution_log, created_at, updated_at`;
const toFeedback = (r: FeedbackRow): FeedbackResponse => ({
  id: r.id,
  userId: r.user_id,
  tenantId: r.tenant_id,
  type: r.type,
  description: r.description,
  pageUrl: r.page_url,
  screenshotUrl: r.screenshot_url,
  status: r.status,
  resolutionLog: r.resolution_log,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** Status transitions the ai-fixer announces to the rest of the platform. */
const STATUS_EVENTS: Partial<Record<FeedbackStatus, string>> = {
  fixing: 'feedback.item.fixing',
  resolved: 'feedback.item.resolved',
  failed: 'feedback.item.failed',
};

const feedback: PluginModule = {
  manifest: {
    id: 'feedback',
    name: 'Feedback',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'feedback' },
    publishes: [
      { type: 'feedback.item.created', version: 1 },
      { type: 'feedback.item.fix-requested', version: 1 },
      { type: 'feedback.item.fixing', version: 1 },
      { type: 'feedback.item.resolved', version: 1 },
      { type: 'feedback.item.failed', version: 1 },
    ],
    subscribes: [],
    rpc: [
      { operation: 'create', version: 1 },
      { operation: 'list', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'updateStatus', version: 1 },
      { operation: 'queueForFix', version: 1 },
      { operation: 'nextPending', version: 1 },
      { operation: 'getResolutionLog', version: 1 },
    ],
    entitlement: 'feedback',
    migrations: [
      {
        id: '0001_feedback_feedback',
        up: `CREATE TABLE IF NOT EXISTS feedback__feedback (
               id             BIGSERIAL PRIMARY KEY,
               user_id        TEXT,
               tenant_id      TEXT NOT NULL,
               type           TEXT NOT NULL,
               description    TEXT NOT NULL,
               page_url       TEXT,
               screenshot_url TEXT,
               status         TEXT NOT NULL DEFAULT 'pending',
               resolution_log TEXT,
               created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
               updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
             );`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    const fetchById = (ctx: PluginExecutionContext, id: string) =>
      ctx.db.query<FeedbackRow>(`SELECT ${COLUMNS} FROM feedback__feedback WHERE id = $1`, [id]).then((r) => r[0] ?? null);

    // A single user may only have this many un-triaged (pending/analyzing) items
    // at once — throttles queue-flooding / abuse of the AI-Fixer pipeline.
    const MAX_OPEN_PER_USER = 20;

    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateFeedbackSchema.safeParse(payload);
      if (!parsed.success) throw new Error('type (bug|feature|improvement) and description are required');
      const f = parsed.data;
      const userId = typeof (payload as { userId?: unknown }).userId === 'string' ? String((payload as { userId?: unknown }).userId) : null;
      if (userId) {
        const open = await ctx.db.query<{ c: string }>(
          `SELECT count(*)::int AS c FROM feedback__feedback WHERE user_id = $1 AND status IN ('pending','analyzing')`,
          [userId],
        );
        if (Number(open[0]?.c ?? 0) >= MAX_OPEN_PER_USER) {
          throw new Error('too many open feedback items — please wait for existing ones to be reviewed');
        }
      }
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO feedback__feedback (user_id, tenant_id, type, description, page_url, screenshot_url)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
          [userId, ctx.tenantId, f.type, f.description.trim(), f.pageUrl?.trim() ?? null, f.screenshotUrl ?? null],
        );
        t.emit('feedback.item.created', 1, { id: rows[0].id, type: f.type });
        return rows[0].id;
      });
      ctx.logger.info('feedback created', { id, type: f.type });
      return { feedback: toFeedback((await fetchById(ctx, id))!) };
    });

    reg.onRequest('list', 1, async (payload, ctx) => {
      const p = payload as { userId?: unknown; status?: unknown };
      const params: unknown[] = [];
      const where: string[] = [];
      if (typeof p.userId === 'string' && p.userId) { params.push(p.userId); where.push(`user_id = $${params.length}`); }
      if (typeof p.status === 'string' && p.status) { params.push(p.status); where.push(`status = $${params.length}`); }
      const rows = await ctx.db.query<FeedbackRow>(
        `SELECT ${COLUMNS} FROM feedback__feedback ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, id DESC`,
        params,
      );
      return { feedbacks: rows.map(toFeedback) };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchById(ctx, id);
      return { feedback: row ? toFeedback(row) : null };
    });

    reg.onRequest('updateStatus', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateFeedbackStatusSchema.safeParse(payload);
      if (!parsed.success) throw new Error(`status must be one of: ${FEEDBACK_STATUSES.join(', ')}`);
      const p = parsed.data;
      await ctx.tx(async (t) => {
        const current = await t.query<{ status: FeedbackStatus }>(`SELECT status FROM feedback__feedback WHERE id = $1 FOR UPDATE`, [id]);
        if (!current[0]) throw new Error('feedback not found');
        if (!canMoveFeedback(current[0].status, p.status)) {
          throw new Error(`a ${current[0].status} report cannot be moved to ${p.status}`);
        }
        await t.query(
          `UPDATE feedback__feedback
              SET status = $2,
                  resolution_log = CASE WHEN $3::boolean THEN $4 ELSE resolution_log END,
                  updated_at = now()
            WHERE id = $1`,
          [id, p.status, p.resolutionLog !== undefined, p.resolutionLog ?? null],
        );
        const event = STATUS_EVENTS[p.status];
        if (event) t.emit(event, 1, { id, status: p.status });
      });
      ctx.logger.info('feedback status updated', { id, status: p.status });
      return { feedback: toFeedback((await fetchById(ctx, id))!) };
    });

    reg.onRequest('queueForFix', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchById(ctx, id);
      if (!row) throw new Error('feedback not found');
      if (row.status === 'analyzing' || row.status === 'fixing') {
        return { feedback: toFeedback(row), queued: false };
      }
      await ctx.db.query(`UPDATE feedback__feedback SET status = 'analyzing', updated_at = now() WHERE id = $1`, [id]);
      // Published directly (not via the outbox) so a manual "Fix Now" reaches the
      // ai-fixer immediately instead of waiting for the next outbox relay tick.
      await ctx.publish('feedback.item.fix-requested', 1, { id, type: row.type });
      ctx.logger.info('feedback queued for fix', { id });
      return { feedback: toFeedback((await fetchById(ctx, id))!), queued: true };
    });

    /**
     * The AI Fixer watcher's poll target (AutoFeed's /next-pending). Returns the
     * oldest item queued for a fix: 'analyzing' (manual "Fix Now" / retry), plus
     * 'pending' (fresh submissions) when includePending — the watcher's AUTO_FIX.
     */
    reg.onRequest('nextPending', 1, async (payload, ctx) => {
      const includePending = (payload as { includePending?: unknown }).includePending === true;
      const statuses = includePending ? ['analyzing', 'pending'] : ['analyzing'];
      const rows = await ctx.db.query<FeedbackRow>(
        `SELECT ${COLUMNS} FROM feedback__feedback WHERE status = ANY($1) ORDER BY created_at ASC, id ASC LIMIT 1`,
        [statuses],
      );
      return { feedback: rows[0] ? toFeedback(rows[0]) : null };
    });

    reg.onRequest('getResolutionLog', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchById(ctx, id);
      if (!row) throw new Error('feedback not found');
      return { id: row.id, status: row.status, resolutionLog: row.resolution_log };
    });
  },
};

export default feedback;
