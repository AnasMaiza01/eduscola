import {
  PluginModule,
  PluginRegistration,
  AuditLogResponse,
  ErrorLogResponse,
  ErrorSeverity,
  RecordAuditSchema,
  ReportErrorSchema,
  TECHNICAL_ACTION_PATTERNS,
  TECHNICAL_ENTITY_PATTERNS,
} from '@eduscola/contracts';

/**
 * Audit — audit trail + error logs (iteam/Audexy parity).
 *
 * Two OWN tables. audit__log rows are written by the gateway's AuditInterceptor
 * after every successful mutating HTTP request (fire-and-forget — a failed
 * write never affects the user's request); audit__error_log collects
 * client/server error reports with severity, stats and age-based cleanup.
 * Reads are Admin-gated AT THE GATEWAY. No cross-plugin calls at all.
 * Isolation is by SCHEMA: rows live in t_<tenant>.audit__*.
 */

interface LogRow {
  id: string;
  user_email: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details: Record<string, unknown> | null;
  ip: string | null;
  created_at: string;
}
interface ErrorRow {
  id: string;
  message: string;
  stack: string | null;
  url: string | null;
  severity: ErrorSeverity;
  user_email: string | null;
  created_at: string;
}

const toLog = (r: LogRow): AuditLogResponse => ({
  id: r.id,
  userEmail: r.user_email,
  action: r.action,
  entityType: r.entity_type,
  entityId: r.entity_id,
  details: r.details,
  ip: r.ip,
  createdAt: r.created_at,
});
const toError = (r: ErrorRow): ErrorLogResponse => ({
  id: r.id,
  message: r.message,
  stack: r.stack,
  url: r.url,
  severity: r.severity,
  userEmail: r.user_email,
  createdAt: r.created_at,
});

/**
 * Append the "hide technical/system rows" predicate to a WHERE-clause builder.
 * Applied by listLogs/logStats unless the caller explicitly passed
 * `excludeTechnical: false` (the DEFAULT is true: technical rows stay stored
 * for forensics, they are only hidden from the audit UI). The patterns come
 * from contracts so every audit surface filters identically.
 */
function pushTechnicalExclusion(conds: string[], params: unknown[], excludeTechnical: unknown): void {
  if (excludeTechnical === false) return;
  const tech: string[] = [];
  for (const p of TECHNICAL_ACTION_PATTERNS) {
    params.push(p);
    tech.push(`action ILIKE $${params.length}`);
  }
  for (const p of TECHNICAL_ENTITY_PATTERNS) {
    params.push(p);
    tech.push(`entity_type ILIKE $${params.length}`);
  }
  conds.push(`NOT (${tech.join(' OR ')})`);
}

const audit: PluginModule = {
  manifest: {
    id: 'audit',
    name: 'Audit',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'audit' },
    publishes: [{ type: 'audit.error.reported', version: 1 }],
    subscribes: [],
    rpc: [
      { operation: 'record', version: 1 },
      { operation: 'listLogs', version: 1 },
      { operation: 'logStats', version: 1 },
      { operation: 'reportError', version: 1 },
      { operation: 'listErrors', version: 1 },
      { operation: 'errorStats', version: 1 },
      { operation: 'cleanupErrors', version: 1 },
    ],
    entitlement: 'audit',
    migrations: [
      {
        id: '0001_audit',
        up: `
          CREATE TABLE IF NOT EXISTS audit__log (
            id          BIGSERIAL PRIMARY KEY,
            user_email  TEXT,
            action      TEXT NOT NULL,
            entity_type TEXT NOT NULL,
            entity_id   TEXT,
            details     JSONB,
            ip          TEXT,
            created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS audit__log_entity_idx ON audit__log (entity_type);
          CREATE TABLE IF NOT EXISTS audit__error_log (
            id         BIGSERIAL PRIMARY KEY,
            message    TEXT NOT NULL,
            stack      TEXT,
            url        TEXT,
            severity   TEXT NOT NULL DEFAULT 'error',
            user_email TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
          );`,
        down: 'DROP TABLE IF EXISTS audit__error_log; DROP TABLE IF EXISTS audit__log;',
      },
    ],
  },

  register(reg: PluginRegistration): void {
    reg.onRequest('record', 1, async (payload, ctx) => {
      const parsed = RecordAuditSchema.safeParse(payload);
      if (!parsed.success) throw new Error('action and entityType are required');
      const p = parsed.data;
      const rows = await ctx.db.query<{ id: string }>(
        `INSERT INTO audit__log (user_email, action, entity_type, entity_id, details, ip)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6) RETURNING id`,
        [
          p.userEmail?.toLowerCase() ?? null,
          p.action,
          p.entityType,
          p.entityId ?? null,
          p.details ? JSON.stringify(p.details) : null,
          p.ip ?? null,
        ],
      );
      return { id: rows[0].id, recorded: true };
    });

    reg.onRequest('listLogs', 1, async (payload, ctx) => {
      const { userEmail, entityType, action, from, to, limit, offset, excludeTechnical } = payload as {
        userEmail?: string; entityType?: string; action?: string; from?: string; to?: string; limit?: number; offset?: number; excludeTechnical?: boolean;
      };
      const params: unknown[] = [];
      const conds: string[] = [];
      if (userEmail) { params.push(userEmail.toLowerCase()); conds.push(`user_email = $${params.length}`); }
      if (entityType) { params.push(entityType); conds.push(`entity_type = $${params.length}`); }
      if (action) { params.push(action); conds.push(`action = $${params.length}`); }
      if (from) { params.push(from); conds.push(`created_at >= $${params.length}::timestamptz`); }
      if (to) { params.push(to); conds.push(`created_at <= $${params.length}::timestamptz`); }
      pushTechnicalExclusion(conds, params, excludeTechnical);
      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const total = Number(
        (await ctx.db.query<{ c: string }>(`SELECT count(*)::int AS c FROM audit__log ${where}`, params))[0]?.c ?? 0,
      );
      params.push(Math.min(Math.max(Number(limit) || 100, 1), 500));
      const lim = `LIMIT $${params.length}`;
      params.push(Math.max(Number(offset) || 0, 0));
      const off = `OFFSET $${params.length}`;
      const rows = await ctx.db.query<LogRow>(
        `SELECT * FROM audit__log ${where} ORDER BY id DESC ${lim} ${off}`,
        params,
      );
      return { logs: rows.map(toLog), total };
    });

    reg.onRequest('logStats', 1, async (payload, ctx) => {
      const params: unknown[] = [];
      const conds: string[] = [];
      pushTechnicalExclusion(conds, params, (payload as { excludeTechnical?: unknown }).excludeTechnical);
      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const rows = await ctx.db.query<{ action: string; count: number }>(
        `SELECT action, count(*)::int AS count FROM audit__log ${where} GROUP BY action ORDER BY count DESC`,
        params,
      );
      const total = rows.reduce((s, r) => s + r.count, 0);
      return { stats: { total, byAction: Object.fromEntries(rows.map((r) => [r.action, r.count])) } };
    });

    reg.onRequest('reportError', 1, async (payload, ctx) => {
      const parsed = ReportErrorSchema.safeParse(payload);
      if (!parsed.success) throw new Error('message is required');
      const p = parsed.data;
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO audit__error_log (message, stack, url, severity, user_email)
           VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [p.message, p.stack ?? null, p.url ?? null, p.severity, p.userEmail?.toLowerCase() ?? null],
        );
        t.emit('audit.error.reported', 1, { id: rows[0].id, severity: p.severity });
        return rows[0].id;
      });
      return { id, reported: true };
    });

    reg.onRequest('listErrors', 1, async (payload, ctx) => {
      const { severity, limit, offset } = payload as { severity?: string; limit?: number; offset?: number };
      const params: unknown[] = [];
      let where = '';
      if (severity) { params.push(severity); where = 'WHERE severity = $1'; }
      const total = Number(
        (await ctx.db.query<{ c: string }>(`SELECT count(*)::int AS c FROM audit__error_log ${where}`, params))[0]?.c ?? 0,
      );
      params.push(Math.min(Math.max(Number(limit) || 100, 1), 500));
      const lim = `LIMIT $${params.length}`;
      params.push(Math.max(Number(offset) || 0, 0));
      const off = `OFFSET $${params.length}`;
      const rows = await ctx.db.query<ErrorRow>(`SELECT * FROM audit__error_log ${where} ORDER BY id DESC ${lim} ${off}`, params);
      return { errors: rows.map(toError), total };
    });

    reg.onRequest('errorStats', 1, async (_payload, ctx) => {
      const rows = await ctx.db.query<{ error: number; warning: number; info: number; last24h: number }>(
        `SELECT count(*) FILTER (WHERE severity = 'error')::int   AS error,
                count(*) FILTER (WHERE severity = 'warning')::int AS warning,
                count(*) FILTER (WHERE severity = 'info')::int    AS info,
                count(*) FILTER (WHERE created_at > now() - interval '24 hours')::int AS last24h
           FROM audit__error_log`,
      );
      const r = rows[0];
      return { stats: { error: r?.error ?? 0, warning: r?.warning ?? 0, info: r?.info ?? 0, last24h: r?.last24h ?? 0 } };
    });

    reg.onRequest('cleanupErrors', 1, async (payload, ctx) => {
      const days = Math.max(Number((payload as { olderThanDays?: unknown }).olderThanDays) || 30, 1);
      const rows = await ctx.db.query<{ id: string }>(
        `DELETE FROM audit__error_log WHERE created_at < now() - ($1 || ' days')::interval RETURNING id`,
        [String(days)],
      );
      return { deleted: rows.length };
    });
  },
};

export default audit;
