import {
  PluginModule,
  PluginRegistration,
  CreateTeacherSchema,
  UpdateTeacherSchema,
} from '@eduscola/contracts';

/**
 * Teachers — a full-CRUD business plugin, built on the exact Students pattern.
 *
 *   RPC  create  : insert a teacher into THIS tenant's schema, emit created, return it
 *   RPC  list    : return this tenant's teachers (newest first)
 *   RPC  getById : return one teacher (or null)
 *   RPC  update  : patch a teacher, emit updated, return it
 *   RPC  delete  : remove a teacher, emit deleted
 *
 * Tenant isolation is by SCHEMA, exactly like Students: ctx.db / ctx.tx run
 * inside the caller's tenant schema, so a teacher row physically lives in
 * t_<tenant>.teachers__teacher and no tenant_id column is needed. The plugin
 * owns only its namespaced table and depends only on @eduscola/contracts.
 */
const teachers: PluginModule = {
  manifest: {
    id: 'teachers',
    name: 'Teachers',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'teachers' },
    publishes: [
      { type: 'teachers.teacher.created', version: 1 },
      { type: 'teachers.teacher.updated', version: 1 },
      { type: 'teachers.teacher.deleted', version: 1 },
    ],
    subscribes: ['teachers.teacher.created.v1'],
    rpc: [
      { operation: 'list', version: 1 },
      { operation: 'create', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'update', version: 1 },
      { operation: 'delete', version: 1 },
    ],
    entitlement: 'teachers',
    migrations: [
      {
        id: '0001_teacher',
        up: `CREATE TABLE IF NOT EXISTS teachers__teacher (
               id         BIGSERIAL PRIMARY KEY,
               name       TEXT NOT NULL,
               email      TEXT NOT NULL,
               subject    TEXT,
               created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
               updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
             );`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    // Create a teacher in the current tenant's schema, then announce it.
    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateTeacherSchema.safeParse(payload);
      if (!parsed.success) throw new Error('name and email are required');
      const { name, email, subject } = parsed.data;

      // Insert + event emit in ONE tenant transaction (atomic, durable outbox).
      const teacher = await ctx.tx(async (t) => {
        const rows = await t.query<{
          id: string;
          name: string;
          email: string;
          subject: string | null;
          created_at: string;
          updated_at: string;
        }>(
          `INSERT INTO teachers__teacher (name, email, subject) VALUES ($1, $2, $3)
           RETURNING id, name, email, subject, created_at, updated_at`,
          [name.trim(), email.trim(), subject?.trim() ?? null],
        );
        const created = rows[0];
        t.emit('teachers.teacher.created', 1, { id: created.id, name: created.name, email: created.email });
        return created;
      });
      ctx.logger.info('teacher created', { id: teacher.id });
      return { teacher };
    });

    // List this tenant's teachers (newest first).
    reg.onRequest('list', 1, async (_payload, ctx) => {
      const teachers = await ctx.db.query(
        'SELECT id, name, email, subject, created_at, updated_at FROM teachers__teacher ORDER BY id DESC',
      );
      return { teachers };
    });

    // Fetch one teacher by id (or null if it isn't in this tenant).
    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query(
        'SELECT id, name, email, subject, created_at, updated_at FROM teachers__teacher WHERE id = $1',
        [id],
      );
      return { teacher: rows[0] ?? null };
    });

    // Patch a teacher (only the provided fields), then announce it.
    reg.onRequest('update', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateTeacherSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field (name, email, subject) is required');
      const patch = parsed.data;

      const teacher = await ctx.tx(async (t) => {
        // Build a COALESCE-style partial update: unset fields keep their value.
        const rows = await t.query<{
          id: string;
          name: string;
          email: string;
          subject: string | null;
          created_at: string;
          updated_at: string;
        }>(
          `UPDATE teachers__teacher
              SET name       = COALESCE($2, name),
                  email      = COALESCE($3, email),
                  subject    = CASE WHEN $4::boolean THEN $5 ELSE subject END,
                  updated_at = now()
            WHERE id = $1
          RETURNING id, name, email, subject, created_at, updated_at`,
          [
            id,
            patch.name ?? null,
            patch.email ?? null,
            patch.subject !== undefined, // whether to touch subject at all
            patch.subject ?? null,
          ],
        );
        const updated = rows[0];
        if (!updated) throw new Error('teacher not found');
        t.emit('teachers.teacher.updated', 1, { id: updated.id, name: updated.name, email: updated.email });
        return updated;
      });
      ctx.logger.info('teacher updated', { id: teacher.id });
      return { teacher };
    });

    // Delete a teacher, then announce it.
    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');

      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          'DELETE FROM teachers__teacher WHERE id = $1 RETURNING id',
          [id],
        );
        const row = rows[0];
        if (!row) throw new Error('teacher not found');
        t.emit('teachers.teacher.deleted', 1, { id: row.id });
        return row.id;
      });
      ctx.logger.info('teacher deleted', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    // Consume our own created event — proof the backbone delivers it (like Students).
    reg.onEvent('teachers.teacher.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: teacher.created', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default teachers;
