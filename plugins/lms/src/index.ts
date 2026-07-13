import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  LmsMappingResponse,
  LmsPendingUser,
  LmsSyncStatus,
  UpsertLmsMappingSchema,
} from '@eduscola/contracts';

/**
 * LMS (Moodle) — local↔Moodle user mappings + sync state (iteam/Audexy parity).
 *
 * The plugin is DATA ONLY: which local users map to which Moodle accounts and
 * whether they're synced. The network calls to the Moodle web services happen
 * in the GATEWAY (LmsController) when MOODLE_URL / MOODLE_WS_TOKEN are set —
 * so this plugin works identically with or without a live Moodle.
 * pendingUsers aggregates teachers + students over the bus and subtracts the
 * already-mapped emails. Isolation is by SCHEMA: t_<tenant>.lms__user_mapping.
 */

interface MappingRow {
  id: string;
  local_email: string;
  role: 'teacher' | 'student';
  moodle_user_id: string | null;
  moodle_username: string | null;
  sync_status: LmsSyncStatus;
  synced_at: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

const toMapping = (r: MappingRow): LmsMappingResponse => ({
  id: r.id,
  localEmail: r.local_email,
  role: r.role,
  moodleUserId: r.moodle_user_id,
  moodleUsername: r.moodle_username,
  syncStatus: r.sync_status,
  syncedAt: r.synced_at,
  error: r.error,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const lms: PluginModule = {
  manifest: {
    id: 'lms',
    name: 'LMS Integration',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'lms' },
    publishes: [
      { type: 'lms.mapping.created', version: 1 },
      { type: 'lms.mapping.synced', version: 1 },
    ],
    subscribes: [],
    rpc: [
      { operation: 'upsertMapping', version: 1 },
      { operation: 'listMappings', version: 1 },
      { operation: 'getByEmail', version: 1 },
      { operation: 'markSynced', version: 1 },
      { operation: 'markFailed', version: 1 },
      { operation: 'deleteMapping', version: 1 },
      { operation: 'pendingUsers', version: 1 },
    ],
    entitlement: 'lms',
    migrations: [
      {
        id: '0001_lms_mapping',
        up: `
          CREATE TABLE IF NOT EXISTS lms__user_mapping (
            id              BIGSERIAL PRIMARY KEY,
            local_email     TEXT NOT NULL,
            role            TEXT NOT NULL,
            moodle_user_id  TEXT,
            moodle_username TEXT,
            sync_status     TEXT NOT NULL DEFAULT 'pending',
            synced_at       TIMESTAMPTZ,
            error           TEXT,
            created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (local_email)
          );`,
        down: 'DROP TABLE IF EXISTS lms__user_mapping;',
      },
    ],
  },

  register(reg: PluginRegistration): void {
    const fetchRow = async (ctx: PluginExecutionContext, id: string): Promise<MappingRow | null> =>
      (await ctx.db.query<MappingRow>('SELECT * FROM lms__user_mapping WHERE id = $1', [id]))[0] ?? null;

    reg.onRequest('upsertMapping', 1, async (payload, ctx) => {
      const parsed = UpsertLmsMappingSchema.safeParse(payload);
      if (!parsed.success) throw new Error('localEmail and role (teacher|student) are required');
      const p = parsed.data;
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO lms__user_mapping (local_email, role, moodle_user_id, moodle_username, sync_status)
           VALUES ($1,$2,$3,$4, CASE WHEN $3::text IS NULL THEN 'pending' ELSE 'synced' END)
           ON CONFLICT (local_email) DO UPDATE
             SET role = EXCLUDED.role,
                 moodle_user_id = COALESCE(EXCLUDED.moodle_user_id, lms__user_mapping.moodle_user_id),
                 moodle_username = COALESCE(EXCLUDED.moodle_username, lms__user_mapping.moodle_username),
                 updated_at = now()
           RETURNING id`,
          [p.localEmail.toLowerCase(), p.role, p.moodleUserId ?? null, p.moodleUsername ?? null],
        );
        t.emit('lms.mapping.created', 1, { id: rows[0].id, localEmail: p.localEmail.toLowerCase() });
        return rows[0].id;
      });
      return { mapping: toMapping((await fetchRow(ctx, id))!) };
    });

    reg.onRequest('listMappings', 1, async (payload, ctx) => {
      const status = String((payload as { status?: unknown }).status ?? '').trim();
      const rows = status
        ? await ctx.db.query<MappingRow>('SELECT * FROM lms__user_mapping WHERE sync_status = $1 ORDER BY id DESC', [status])
        : await ctx.db.query<MappingRow>('SELECT * FROM lms__user_mapping ORDER BY id DESC');
      return { mappings: rows.map(toMapping) };
    });

    reg.onRequest('getByEmail', 1, async (payload, ctx) => {
      const email = String((payload as { email?: unknown }).email ?? '').trim().toLowerCase();
      if (!email) throw new Error('email is required');
      const rows = await ctx.db.query<MappingRow>('SELECT * FROM lms__user_mapping WHERE local_email = $1', [email]);
      return { mapping: rows[0] ? toMapping(rows[0]) : null };
    });

    reg.onRequest('markSynced', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      const moodleUserId = String((payload as { moodleUserId?: unknown }).moodleUserId ?? '').trim();
      const moodleUsername = String((payload as { moodleUsername?: unknown }).moodleUsername ?? '').trim() || null;
      if (!id || !moodleUserId) throw new Error('id and moodleUserId are required');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE lms__user_mapping
              SET moodle_user_id = $2, moodle_username = COALESCE($3, moodle_username),
                  sync_status = 'synced', synced_at = now(), error = NULL, updated_at = now()
            WHERE id = $1 RETURNING id`,
          [id, moodleUserId, moodleUsername],
        );
        if (!rows[0]) throw new Error('mapping not found');
        t.emit('lms.mapping.synced', 1, { id, moodleUserId });
      });
      return { mapping: toMapping((await fetchRow(ctx, id))!) };
    });

    reg.onRequest('markFailed', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      const error = String((payload as { error?: unknown }).error ?? 'sync failed');
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<{ id: string }>(
        `UPDATE lms__user_mapping SET sync_status = 'failed', error = $2, updated_at = now() WHERE id = $1 RETURNING id`,
        [id, error],
      );
      if (!rows[0]) throw new Error('mapping not found');
      return { mapping: toMapping((await fetchRow(ctx, id))!) };
    });

    reg.onRequest('deleteMapping', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<{ id: string }>('DELETE FROM lms__user_mapping WHERE id = $1 RETURNING id', [id]);
      if (!rows[0]) throw new Error('mapping not found');
      return { id, deleted: true };
    });

    // Teachers + students (over the bus) that have no mapping yet.
    reg.onRequest('pendingUsers', 1, async (_payload, ctx) => {
      const mapped = new Set(
        (await ctx.db.query<{ local_email: string }>('SELECT local_email FROM lms__user_mapping')).map((r) => r.local_email),
      );
      const pending: LmsPendingUser[] = [];
      const pull = async (plugin: string, key: string, kind: 'teacher' | 'student') => {
        const res = await ctx.request(plugin, 'list', 1, {});
        if (!res.ok) return;
        for (const row of ((res.payload as Record<string, Array<{ name?: string; email?: string }>>)[key] ?? [])) {
          const email = String(row.email ?? '').toLowerCase();
          if (email && !mapped.has(email)) pending.push({ email, name: row.name ?? email, kind });
        }
      };
      await pull('teachers', 'teachers', 'teacher');
      await pull('students', 'students', 'student');
      return { pending };
    });
  },
};

export default lms;
