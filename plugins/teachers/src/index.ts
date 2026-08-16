import {
  PluginModule,
  PluginRegistration,
  CreateTeacherSchema,
  TeacherListQuerySchema,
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

/**
 * Every column of a teacher record, for the detail page.
 *
 * `list` deliberately stays narrow (id/name/email/subject): it is the op scoped
 * roles reach, and it feeds pickers all over the app. Phone, professional email
 * and qualification belong on a single-record read that ScopeService has already
 * authorised — the same split the students plugin makes between `list` and the
 * full record.
 */
const FULL_COLUMNS = [
  'id', 'name', 'email', 'subject', 'created_at', 'updated_at',
  'first_name', 'last_name', 'phone', 'specialization', 'photo',
  'is_active', 'type', 'title', 'email_pro', 'qualification', 'program_id', 'deleted_at',
].join(', ');

/**
 * What an Admin may patch. `photo` is absent on purpose (it needs an uploader,
 * not a text box) and so are id/created_at/updated_at/deleted_at. Anything not
 * listed here is ignored rather than rejected, so a stale client cannot write a
 * column by guessing its name.
 */
const EDITABLE_COLUMNS = [
  'name', 'email', 'subject',
  'first_name', 'last_name', 'phone', 'specialization',
  'is_active', 'type', 'title', 'email_pro', 'qualification', 'program_id',
];

/** NOT NULL in the table — an empty value must leave them untouched, not null them. */
const REQUIRED_COLUMNS = new Set<string>(['name', 'email']);
const teachers: PluginModule = {
  manifest: {
    id: 'teachers',
    name: 'Teachers',
    version: '0.2.0',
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
      { operation: 'listFull', version: 1 },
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
      {
        /**
         * The full teacher record (iteam fidelity).
         *
         * These columns already exist in `prisma/tenant/schema.prisma` and in
         * the imported iTeam schema, but NOT in tenants created by the runtime
         * provisioner from `0001_teacher` — so `first_name`/`phone`/… were
         * unreachable there. Idempotent (`IF NOT EXISTS`) precisely because both
         * paths may have already created them.
         */
        id: '0002_teacher_full_record',
        up: `
          ALTER TABLE teachers__teacher
            ADD COLUMN IF NOT EXISTS first_name     TEXT,
            ADD COLUMN IF NOT EXISTS last_name      TEXT,
            ADD COLUMN IF NOT EXISTS phone          TEXT,
            ADD COLUMN IF NOT EXISTS specialization TEXT,
            ADD COLUMN IF NOT EXISTS photo          TEXT,
            ADD COLUMN IF NOT EXISTS is_active      BOOLEAN,
            ADD COLUMN IF NOT EXISTS type           TEXT,
            ADD COLUMN IF NOT EXISTS title          TEXT,
            ADD COLUMN IF NOT EXISTS email_pro      TEXT,
            ADD COLUMN IF NOT EXISTS qualification  TEXT,
            ADD COLUMN IF NOT EXISTS program_id     TEXT,
            ADD COLUMN IF NOT EXISTS deleted_at     TIMESTAMPTZ;`,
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

    // List this tenant's teachers (newest first), optionally narrowed by
    // server-side filters (name/type/specialization/is_active). The returned
    // columns stay narrow — filters belong in the WHERE clause, never widen what
    // scoped roles reach.
    reg.onRequest('list', 1, async (payload, ctx) => {
      const parsed = TeacherListQuerySchema.safeParse(payload ?? {});
      // Was `parsed.success ? parsed.data : {}` — an out-of-enum `type` (or
      // any other bad filter value) silently discarded EVERY filter (name,
      // type, specialization, isActive alike) and returned the full,
      // unfiltered list instead of refusing the bad input.
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'invalid filter');
      const f = parsed.data;
      const where: string[] = [];
      const params: unknown[] = [];
      if (typeof f.name === 'string' && f.name.trim()) {
        params.push(`%${f.name.trim()}%`);
        where.push(`name ILIKE $${params.length}`);
      }
      if (f.type) {
        // Case-insensitive: imported rows carry 'Permanent'/'Vacataire'
        // (capitalized) against this enum's lowercase values, so an exact
        // match returned zero rows for every valid filter.
        params.push(f.type);
        where.push(`LOWER(type) = LOWER($${params.length})`);
      }
      if (typeof f.specialization === 'string' && f.specialization.trim()) {
        params.push(`%${f.specialization.trim()}%`);
        where.push(`specialization ILIKE $${params.length}`);
      }
      if (f.isActive !== undefined) {
        params.push(f.isActive);
        where.push(`is_active = $${params.length}`);
      }
      const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
      const teachers = await ctx.db.query(
        `SELECT id, name, email, subject, created_at, updated_at FROM teachers__teacher ${whereSql} ORDER BY id DESC`,
        params,
      );
      return { teachers };
    });

    /**
     * Every column for EVERY teacher — the data source for the Admin export
     * (parity with students' `listFull`). Admin/Manager-gated at the gateway
     * because it is the whole PII surface at once; the narrow `list` above is
     * what scoped roles and pickers reach.
     */
    reg.onRequest('listFull', 1, async (_payload, ctx) => {
      const teachers = await ctx.db.query(
        `SELECT ${FULL_COLUMNS} FROM teachers__teacher ORDER BY id DESC`,
      );
      return { teachers };
    });

    // Fetch one teacher by id (or null if it isn't in this tenant).
    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      // Returns the FULL record: this is a single-row read the gateway has
      // already scope-checked (a teacher may read themselves; a student/parent
      // never reaches it). Widening is additive — callers reading name/email/
      // subject are unaffected.
      const rows = await ctx.db.query(
        `SELECT ${FULL_COLUMNS} FROM teachers__teacher WHERE id = $1`,
        [id],
      );
      return { teacher: rows[0] ?? null };
    });

    // Patch a teacher (only the provided fields), then announce it.
    reg.onRequest('update', 1, async (payload, ctx) => {
      const body = (payload ?? {}) as Record<string, unknown>;
      const id = String(body.id ?? '').trim();
      if (!id) throw new Error('id is required');

      /**
       * Column-driven partial update over EDITABLE_COLUMNS (the students-plugin
       * pattern), which replaces the old three-field COALESCE statement.
       *
       * Absent key = leave untouched (PATCH semantics). '' clears an optional
       * column, but is IGNORED for name/email, which are NOT NULL — blanking the
       * name field in a form must not violate the constraint.
       */
      const sets: string[] = [];
      const values: unknown[] = [id];
      for (const key of EDITABLE_COLUMNS) {
        if (!(key in body)) continue;
        const raw = body[key];
        const value = raw === '' || raw === undefined ? (REQUIRED_COLUMNS.has(key) ? undefined : null) : raw;
        if (value === undefined) continue;
        values.push(value);
        sets.push(`${key} = $${values.length}`);
      }
      // Message unchanged for the three original fields — existing clients that
      // send an empty patch still get the error they were written against.
      if (!sets.length) throw new Error('at least one field (name, email, subject) is required');

      // Keep `name` consistent with the parts an admin actually edits, so the
      // teachers LIST (which renders `name`) never drifts from the detail page.
      if ((body.first_name !== undefined || body.last_name !== undefined) && body.name === undefined) {
        const cur = await ctx.db.query<{ first_name: string | null; last_name: string | null }>(
          'SELECT first_name, last_name FROM teachers__teacher WHERE id = $1',
          [id],
        );
        const f = String((body.first_name !== undefined ? body.first_name : cur[0]?.first_name) ?? '').trim();
        const l = String((body.last_name !== undefined ? body.last_name : cur[0]?.last_name) ?? '').trim();
        const composed = [f, l].filter(Boolean).join(' ');
        if (composed) {
          values.push(composed);
          sets.push(`name = $${values.length}`);
        }
      }

      const teacher = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string; name: string; email: string }>(
          `UPDATE teachers__teacher SET ${sets.join(', ')}, updated_at = now()
            WHERE id = $1
          RETURNING ${FULL_COLUMNS}`,
          values,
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
