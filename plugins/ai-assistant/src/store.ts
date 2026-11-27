import {
  ASSISTANT_RISKS,
  AssistantAction,
  AssistantActionStatus,
  AssistantChange,
  AssistantConversation,
  AssistantMessage,
  AssistantRisk,
  AssistantToolTrace,
  PluginExecutionContext,
  PluginRegistration,
  decryptField,
  encryptField,
} from '@eduscola/contracts';

/**
 * The assistant's memory: conversations, their messages, and the actions it
 * PREPARED for a user to approve. This plugin stores and guards them; it never
 * executes an action (the gateway does, as the approving user, through the same
 * routes the interface uses).
 *
 * Every row belongs to one user of one school: the school is the tenant schema
 * the handler runs in, the user is `userId`, set by the gateway from the session
 * and part of every WHERE clause. Free text is encrypted at rest.
 */

export const STORE_MIGRATIONS = [
  {
    id: '0001_conversations_actions',
    up: `
      CREATE TABLE IF NOT EXISTS ai_assistant__conversation (
        id         BIGSERIAL PRIMARY KEY,
        user_id    TEXT NOT NULL,
        title      TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS ai_assistant__conversation_user_idx
        ON ai_assistant__conversation (user_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS ai_assistant__message (
        id              BIGSERIAL PRIMARY KEY,
        conversation_id BIGINT NOT NULL,
        role            TEXT NOT NULL,
        content         TEXT NOT NULL DEFAULT '',
        tools           JSONB NOT NULL DEFAULT '[]'::jsonb,
        action_ids      JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS ai_assistant__message_conversation_idx
        ON ai_assistant__message (conversation_id, id);

      CREATE TABLE IF NOT EXISTS ai_assistant__action (
        id                BIGSERIAL PRIMARY KEY,
        user_id           TEXT NOT NULL,
        conversation_id   BIGINT,
        tool              TEXT NOT NULL,
        risk              TEXT NOT NULL,
        title             TEXT NOT NULL DEFAULT '',
        title_fr          TEXT NOT NULL DEFAULT '',
        summary           TEXT NOT NULL DEFAULT '',
        args              TEXT NOT NULL,
        args_hash         TEXT NOT NULL,
        changes           TEXT NOT NULL DEFAULT '[]',
        data_version      TEXT NOT NULL DEFAULT '',
        confirmation_code TEXT,
        status            TEXT NOT NULL DEFAULT 'pending',
        error             TEXT,
        created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
        expires_at        TIMESTAMPTZ NOT NULL,
        decided_at        TIMESTAMPTZ
      );
      CREATE INDEX IF NOT EXISTS ai_assistant__action_user_idx
        ON ai_assistant__action (user_id, status, created_at DESC);
      CREATE INDEX IF NOT EXISTS ai_assistant__action_conversation_idx
        ON ai_assistant__action (conversation_id);`,
    down: `
      DROP TABLE IF EXISTS ai_assistant__action;
      DROP TABLE IF EXISTS ai_assistant__message;
      DROP TABLE IF EXISTS ai_assistant__conversation;`,
  },
  {
    // The French title of an action. Also in 0001 for new schools; this covers
    // a school that ran 0001 before the column existed.
    id: '0002_action_title_fr',
    up: `ALTER TABLE ai_assistant__action ADD COLUMN IF NOT EXISTS title_fr TEXT NOT NULL DEFAULT '';`,
    down: `ALTER TABLE ai_assistant__action DROP COLUMN IF EXISTS title_fr;`,
  },
];

export const STORE_RPC = [
  'conversations.list', 'conversations.get', 'conversations.create', 'conversations.delete', 'messages.append',
  'actions.create', 'actions.get', 'actions.claim', 'actions.finish', 'actions.reject',
].map((operation) => ({ operation, version: 1 }));

/** A user may not pile up prepared actions: the oldest must be decided first. */
const MAX_PENDING_PER_USER = 10;
const MAX_CONVERSATIONS_LISTED = 50;
const MAX_MESSAGES_RETURNED = 200;
const TTL_BOUNDS = { min: 60, max: 3600 };

const FINAL_STATUSES: readonly AssistantActionStatus[] = ['executed', 'failed', 'stale'];

interface ActionRow {
  id: string;
  user_id: string;
  conversation_id: string | null;
  tool: string;
  risk: string;
  title: string;
  title_fr: string;
  summary: string;
  args: string;
  args_hash: string;
  changes: string;
  data_version: string;
  confirmation_code: string | null;
  status: string;
  error: string | null;
  created_at: Date;
  expires_at: Date;
  decided_at: Date | null;
}

const ACTION_COLUMNS = `id::text, user_id, conversation_id::text, tool, risk, title, title_fr, summary, args, args_hash, changes,
  data_version, confirmation_code, status, error, created_at, expires_at, decided_at`;

function text(v: unknown, max: number): string {
  return typeof v === 'string' ? v.slice(0, max) : '';
}
function userOf(payload: Record<string, unknown>): string {
  const userId = text(payload.userId, 200);
  if (!userId) throw new Error('userId is required');
  return userId;
}
function idOf(v: unknown, what: string): string {
  const id = typeof v === 'string' || typeof v === 'number' ? String(v) : '';
  if (!/^\d{1,18}$/.test(id)) throw new Error(`${what} not found`);
  return id;
}
function plain(v: string | null): string {
  return decryptField(v) ?? '';
}
function sealed(v: string): string {
  return encryptField(v) ?? v;
}
function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function toAction(row: ActionRow): AssistantAction {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    tool: row.tool,
    title: plain(row.title),
    titleFr: plain(row.title_fr) || plain(row.title),
    summary: plain(row.summary),
    risk: (ASSISTANT_RISKS as readonly string[]).includes(row.risk) ? (row.risk as AssistantRisk) : 'critical',
    status: row.status as AssistantActionStatus,
    changes: parseJson<AssistantChange[]>(plain(row.changes), []),
    confirmationCode: row.status === 'pending' ? row.confirmation_code : null,
    error: row.error,
    createdAt: row.created_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
    decidedAt: row.decided_at?.toISOString() ?? null,
  };
}

/** What only the executor needs, on top of what the interface shows. */
function toSealedAction(row: ActionRow) {
  return {
    action: toAction(row),
    args: parseJson<Record<string, unknown>>(plain(row.args), {}),
    argsHash: row.args_hash,
    dataVersion: row.data_version,
    confirmationCode: row.confirmation_code,
  };
}

/** A pending action past its deadline is expired, whoever looks at it first. */
async function expireOverdue(ctx: PluginExecutionContext, userId: string): Promise<void> {
  await ctx.db.query(
    `UPDATE ai_assistant__action SET status = 'expired', decided_at = now()
      WHERE user_id = $1 AND status = 'pending' AND expires_at <= now()`,
    [userId],
  );
}

async function ownConversation(ctx: PluginExecutionContext, userId: string, id: string): Promise<{ id: string; title: string; updated_at: Date }> {
  const rows = await ctx.db.query<{ id: string; title: string; updated_at: Date }>(
    `SELECT id::text, title, updated_at FROM ai_assistant__conversation WHERE id = $1 AND user_id = $2`,
    [id, userId],
  );
  if (!rows[0]) throw new Error('Conversation not found');
  return rows[0];
}

export function registerStore(reg: PluginRegistration): void {
  reg.onRequest('conversations.list', 1, async (payload, ctx) => {
    const rows = await ctx.db.query<{ id: string; title: string; updated_at: Date }>(
      `SELECT id::text, title, updated_at FROM ai_assistant__conversation
        WHERE user_id = $1 ORDER BY updated_at DESC LIMIT $2`,
      [userOf(payload), MAX_CONVERSATIONS_LISTED],
    );
    const conversations: AssistantConversation[] = rows.map((r) => ({ id: r.id, title: plain(r.title), updatedAt: r.updated_at.toISOString() }));
    return { conversations };
  });

  reg.onRequest('conversations.create', 1, async (payload, ctx) => {
    const rows = await ctx.db.query<{ id: string; updated_at: Date }>(
      `INSERT INTO ai_assistant__conversation (user_id, title) VALUES ($1, $2) RETURNING id::text, updated_at`,
      [userOf(payload), sealed(text(payload.title, 120))],
    );
    return { conversation: { id: rows[0].id, title: text(payload.title, 120), updatedAt: rows[0].updated_at.toISOString() } };
  });

  reg.onRequest('conversations.get', 1, async (payload, ctx) => {
    const userId = userOf(payload);
    const conversation = await ownConversation(ctx, userId, idOf(payload.id, 'Conversation'));
    await expireOverdue(ctx, userId);
    const messageRows = await ctx.db.query<{ id: string; role: string; content: string; tools: AssistantToolTrace[]; action_ids: string[]; created_at: Date }>(
      `SELECT id::text, role, content, tools, action_ids, created_at FROM (
         SELECT * FROM ai_assistant__message WHERE conversation_id = $1 ORDER BY id DESC LIMIT $2
       ) recent ORDER BY id`,
      [conversation.id, MAX_MESSAGES_RETURNED],
    );
    const actionRows = await ctx.db.query<ActionRow>(
      `SELECT ${ACTION_COLUMNS} FROM ai_assistant__action WHERE conversation_id = $1 AND user_id = $2 ORDER BY id`,
      [conversation.id, userId],
    );
    const messages: AssistantMessage[] = messageRows.map((m) => ({
      id: m.id,
      role: m.role === 'assistant' ? 'assistant' : 'user',
      text: plain(m.content),
      tools: Array.isArray(m.tools) ? m.tools : [],
      actionIds: Array.isArray(m.action_ids) ? m.action_ids.map(String) : [],
      createdAt: m.created_at.toISOString(),
    }));
    return {
      conversation: { id: conversation.id, title: plain(conversation.title), updatedAt: conversation.updated_at.toISOString() },
      messages,
      actions: actionRows.map(toAction),
    };
  });

  reg.onRequest('conversations.delete', 1, async (payload, ctx) => {
    const userId = userOf(payload);
    const conversation = await ownConversation(ctx, userId, idOf(payload.id, 'Conversation'));
    await ctx.tx(async (t) => {
      // A prepared action must not outlive the conversation that explains it.
      await t.query(
        `UPDATE ai_assistant__action SET status = 'rejected', decided_at = now()
          WHERE conversation_id = $1 AND user_id = $2 AND status = 'pending'`,
        [conversation.id, userId],
      );
      await t.query(`UPDATE ai_assistant__action SET conversation_id = NULL WHERE conversation_id = $1 AND user_id = $2`, [conversation.id, userId]);
      await t.query(`DELETE FROM ai_assistant__message WHERE conversation_id = $1`, [conversation.id]);
      await t.query(`DELETE FROM ai_assistant__conversation WHERE id = $1 AND user_id = $2`, [conversation.id, userId]);
    });
    return { deleted: true };
  });

  reg.onRequest('messages.append', 1, async (payload, ctx) => {
    const userId = userOf(payload);
    const conversation = await ownConversation(ctx, userId, idOf(payload.conversationId, 'Conversation'));
    const role = payload.role === 'assistant' ? 'assistant' : 'user';
    const tools = Array.isArray(payload.tools) ? payload.tools.slice(0, 40) : [];
    const actionIds = Array.isArray(payload.actionIds) ? payload.actionIds.slice(0, 40).map(String) : [];
    const rows = await ctx.db.query<{ id: string; created_at: Date }>(
      `INSERT INTO ai_assistant__message (conversation_id, role, content, tools, action_ids)
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb) RETURNING id::text, created_at`,
      [conversation.id, role, sealed(text(payload.text, 20000)), JSON.stringify(tools), JSON.stringify(actionIds)],
    );
    await ctx.db.query(`UPDATE ai_assistant__conversation SET updated_at = now() WHERE id = $1`, [conversation.id]);
    return { message: { id: rows[0].id, createdAt: rows[0].created_at.toISOString() } };
  });

  reg.onRequest('actions.create', 1, async (payload, ctx) => {
    const userId = userOf(payload);
    const risk = text(payload.risk, 20);
    if (risk === 'low' || !(ASSISTANT_RISKS as readonly string[]).includes(risk)) throw new Error('risk is invalid');
    const tool = text(payload.tool, 80);
    const argsHash = text(payload.argsHash, 128);
    if (!tool || !argsHash || !payload.args || typeof payload.args !== 'object') throw new Error('tool, args and argsHash are required');
    const ttl = Math.min(TTL_BOUNDS.max, Math.max(TTL_BOUNDS.min, Math.floor(Number(payload.ttlSeconds) || 0)));
    const conversationId = payload.conversationId == null ? null : (await ownConversation(ctx, userId, idOf(payload.conversationId, 'Conversation'))).id;

    await expireOverdue(ctx, userId);
    const pending = await ctx.db.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM ai_assistant__action WHERE user_id = $1 AND status = 'pending'`,
      [userId],
    );
    if (Number(pending[0]?.n ?? 0) >= MAX_PENDING_PER_USER) {
      throw new Error('Too many actions are already waiting for approval. Approve or reject them first.');
    }
    const rows = await ctx.db.query<ActionRow>(
      `INSERT INTO ai_assistant__action
         (user_id, conversation_id, tool, risk, title, title_fr, summary, args, args_hash, changes, data_version, confirmation_code, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now() + make_interval(secs => $13))
       RETURNING ${ACTION_COLUMNS}`,
      [
        userId, conversationId, tool, risk,
        sealed(text(payload.title, 200)), sealed(text(payload.titleFr, 200)), sealed(text(payload.summary, 1000)),
        sealed(JSON.stringify(payload.args)), argsHash,
        sealed(JSON.stringify(Array.isArray(payload.changes) ? payload.changes.slice(0, 60) : [])),
        text(payload.dataVersion, 128),
        risk === 'critical' ? text(payload.confirmationCode, 40) || null : null,
        ttl,
      ],
    );
    ctx.logger.info('assistant action prepared', { actionId: rows[0].id, tool, risk });
    return { action: toAction(rows[0]) };
  });

  reg.onRequest('actions.get', 1, async (payload, ctx) => {
    const userId = userOf(payload);
    await expireOverdue(ctx, userId);
    const rows = await ctx.db.query<ActionRow>(
      `SELECT ${ACTION_COLUMNS} FROM ai_assistant__action WHERE id = $1 AND user_id = $2`,
      [idOf(payload.id, 'Action'), userId],
    );
    if (!rows[0]) throw new Error('Action not found');
    return payload.sealed === true ? toSealedAction(rows[0]) : { action: toAction(rows[0]) };
  });

  /**
   * The one door to execution. A single UPDATE moves pending → executing and
   * only for its owner and before the deadline: a second approval, a replayed
   * request, a rejected or an expired action all match zero rows.
   */
  reg.onRequest('actions.claim', 1, async (payload, ctx) => {
    const userId = userOf(payload);
    const id = idOf(payload.id, 'Action');
    await expireOverdue(ctx, userId);
    const claimed = await ctx.db.query<ActionRow>(
      `UPDATE ai_assistant__action SET status = 'executing', decided_at = now()
        WHERE id = $1 AND user_id = $2 AND status = 'pending' AND expires_at > now()
        RETURNING ${ACTION_COLUMNS}`,
      [id, userId],
    );
    if (claimed[0]) return { claimed: true, ...toSealedAction(claimed[0]) };
    const rows = await ctx.db.query<ActionRow>(`SELECT ${ACTION_COLUMNS} FROM ai_assistant__action WHERE id = $1 AND user_id = $2`, [id, userId]);
    if (!rows[0]) throw new Error('Action not found');
    return { claimed: false, action: toAction(rows[0]) };
  });

  reg.onRequest('actions.finish', 1, async (payload, ctx) => {
    const status = text(payload.status, 20) as AssistantActionStatus;
    if (!FINAL_STATUSES.includes(status)) throw new Error('status is invalid');
    const rows = await ctx.db.query<ActionRow>(
      `UPDATE ai_assistant__action SET status = $3, error = $4
        WHERE id = $1 AND user_id = $2 AND status = 'executing'
        RETURNING ${ACTION_COLUMNS}`,
      [idOf(payload.id, 'Action'), userOf(payload), status, status === 'executed' ? null : text(payload.error, 500) || null],
    );
    if (!rows[0]) throw new Error('Action not found');
    ctx.logger.info('assistant action finished', { actionId: rows[0].id, tool: rows[0].tool, status });
    return { action: toAction(rows[0]) };
  });

  reg.onRequest('actions.reject', 1, async (payload, ctx) => {
    const userId = userOf(payload);
    const id = idOf(payload.id, 'Action');
    await expireOverdue(ctx, userId);
    const rejected = await ctx.db.query<ActionRow>(
      `UPDATE ai_assistant__action SET status = 'rejected', decided_at = now()
        WHERE id = $1 AND user_id = $2 AND status = 'pending'
        RETURNING ${ACTION_COLUMNS}`,
      [id, userId],
    );
    if (rejected[0]) return { rejected: true, action: toAction(rejected[0]) };
    const rows = await ctx.db.query<ActionRow>(`SELECT ${ACTION_COLUMNS} FROM ai_assistant__action WHERE id = $1 AND user_id = $2`, [id, userId]);
    if (!rows[0]) throw new Error('Action not found');
    return { rejected: false, action: toAction(rows[0]) };
  });
}
