import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  ParentResponse,
  ParentChild,
  CreateParentSchema,
  UpdateParentSchema,
  LinkParentStudentSchema,
} from '@eduscola/contracts';

/**
 * Parents — parents/guardians linked to students (many-to-many).
 *
 * Owns two tables: parents__parent and the junction parents__student_parent (an
 * in-plugin FK junction → student_parent cascades on parent delete). student_id
 * is a cross-plugin reference stored as a plain string; child names are resolved
 * over the bus (students.list). A parent is matched to a login by email, so the
 * Parent Portal shows only that parent's children. No other plugin is imported,
 * no cross-plugin DB FK. Isolation is by SCHEMA: rows live in t_<tenant>.parents__*.
 */

interface ParentRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  student_count: number;
  created_at: string;
  updated_at: string;
}
const PARENT_COLUMNS = `p.id, p.name, p.email, p.phone,
  (SELECT count(*)::int FROM parents__student_parent sp WHERE sp.parent_id = p.id) AS student_count,
  p.created_at, p.updated_at`;
const toParent = (r: ParentRow): ParentResponse => ({
  id: r.id,
  name: r.name,
  email: r.email,
  phone: r.phone,
  studentCount: r.student_count,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const parents: PluginModule = {
  manifest: {
    id: 'parents',
    name: 'Parents',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'parents' },
    publishes: [
      { type: 'parents.parent.created', version: 1 },
      { type: 'parents.parent.updated', version: 1 },
      { type: 'parents.parent.deleted', version: 1 },
      { type: 'parents.link.created', version: 1 },
      { type: 'parents.link.deleted', version: 1 },
    ],
    subscribes: ['parents.parent.created.v1'],
    rpc: [
      { operation: 'create', version: 1 },
      { operation: 'list', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'getByEmail', version: 1 },
      { operation: 'update', version: 1 },
      { operation: 'delete', version: 1 },
      { operation: 'linkStudent', version: 1 },
      { operation: 'unlinkStudent', version: 1 },
      { operation: 'getStudentsForParent', version: 1 },
      { operation: 'getParentsForStudent', version: 1 },
    ],
    entitlement: 'parents',
    marketplace: {
      displayName: 'Parent Services',
      description: 'Manage parent records and connect them with student accounts.',
      category: 'academic',
      subscriptionFeature: 'parent-portal',
    },
    migrations: [
      {
        id: '0001_parents',
        up: `
          CREATE TABLE IF NOT EXISTS parents__parent (
            id         BIGSERIAL PRIMARY KEY,
            name       TEXT NOT NULL,
            email      TEXT NOT NULL,
            phone      TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (email)
          );
          CREATE TABLE IF NOT EXISTS parents__student_parent (
            parent_id  BIGINT NOT NULL REFERENCES parents__parent(id) ON DELETE CASCADE,
            student_id TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            PRIMARY KEY (parent_id, student_id)
          );`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    const fetchParent = (ctx: PluginExecutionContext, id: string) =>
      ctx.db.query<ParentRow>(`SELECT ${PARENT_COLUMNS} FROM parents__parent p WHERE p.id = $1`, [id]).then((r) => r[0] ?? null);

    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateParentSchema.safeParse(payload);
      if (!parsed.success) {
        // Surface the studentIds rule distinctly — "name and email are required"
        // would be actively misleading when those were both supplied.
        const issue = parsed.error.issues.find((i) => i.path[0] === 'studentIds');
        throw new Error(issue ? 'a parent must be linked to at least one student' : 'name and a valid email are required');
      }
      const p = parsed.data;
      // Parent row + first link in ONE transaction: a parent with no children
      // cannot see anything, so a create that commits without its link would
      // leave exactly the dead account this rule exists to prevent.
      const id = await ctx.tx(async (t) => {
        const dup = await t.query('SELECT 1 FROM parents__parent WHERE email = $1', [p.email.trim().toLowerCase()]);
        if (dup.length) throw new Error('a parent with that email already exists');
        const rows = await t.query<{ id: string }>(
          `INSERT INTO parents__parent (name, email, phone) VALUES ($1,$2,$3) RETURNING id`,
          [p.name.trim(), p.email.trim().toLowerCase(), p.phone?.trim() ?? null],
        );
        const parentId = rows[0].id;
        for (const studentId of [...new Set(p.studentIds.map((x) => String(x).trim()).filter(Boolean))]) {
          await t.query(
            `INSERT INTO parents__student_parent (parent_id, student_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
            [parentId, studentId],
          );
          t.emit('parents.link.created', 1, { parentId, studentId });
        }
        t.emit('parents.parent.created', 1, { id: parentId, email: p.email });
        return parentId;
      });
      ctx.logger.info('parent created', { id });
      return { parent: toParent((await fetchParent(ctx, id))!) };
    });

    reg.onRequest('list', 1, async (payload, ctx) => {
      const search = (payload as { search?: unknown }).search;
      const params: unknown[] = [];
      let where = '';
      if (typeof search === 'string' && search.trim()) {
        params.push(`%${search.trim()}%`);
        where = `WHERE (p.name ILIKE $1 OR p.email ILIKE $1)`;
      }
      const rows = await ctx.db.query<ParentRow>(`SELECT ${PARENT_COLUMNS} FROM parents__parent p ${where} ORDER BY lower(p.name), p.id DESC`, params);
      return { parents: rows.map(toParent) };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchParent(ctx, id);
      return { parent: row ? toParent(row) : null };
    });

    // Match a login email to a parent (Parent Portal identity resolution).
    reg.onRequest('getByEmail', 1, async (payload, ctx) => {
      const email = String((payload as { email?: unknown }).email ?? '').trim().toLowerCase();
      if (!email) throw new Error('email is required');
      const rows = await ctx.db.query<ParentRow>(`SELECT ${PARENT_COLUMNS} FROM parents__parent p WHERE lower(p.email) = $1`, [email]);
      return { parent: rows[0] ? toParent(rows[0]) : null };
    });

    reg.onRequest('update', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateParentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required');
      const p = parsed.data;
      await ctx.tx(async (t) => {
        if (p.email !== undefined) {
          const clash = await t.query('SELECT 1 FROM parents__parent WHERE email = $1 AND id <> $2', [p.email.trim().toLowerCase(), id]);
          if (clash.length) throw new Error('a parent with that email already exists');
        }
        const rows = await t.query<{ id: string }>(
          `UPDATE parents__parent
              SET name  = COALESCE($2, name),
                  email = COALESCE($3, email),
                  phone = CASE WHEN $4::boolean THEN $5 ELSE phone END,
                  updated_at = now()
            WHERE id = $1
          RETURNING id`,
          [id, p.name ?? null, p.email ? p.email.trim().toLowerCase() : null, p.phone !== undefined, p.phone ?? null],
        );
        if (!rows[0]) throw new Error('parent not found');
        t.emit('parents.parent.updated', 1, { id });
      });
      ctx.logger.info('parent updated', { id });
      return { parent: toParent((await fetchParent(ctx, id))!) };
    });

    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM parents__parent WHERE id = $1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('parent not found');
        t.emit('parents.parent.deleted', 1, { id: rows[0].id });
        return rows[0].id;
      });
      ctx.logger.info('parent deleted', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    reg.onRequest('linkStudent', 1, async (payload, ctx) => {
      const parentId = String((payload as { parentId?: unknown }).parentId ?? '').trim();
      if (!parentId) throw new Error('parentId is required');
      const parsed = LinkParentStudentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId is required');
      const { studentId } = parsed.data;
      await ctx.tx(async (t) => {
        const parent = await t.query('SELECT 1 FROM parents__parent WHERE id = $1', [parentId]);
        if (!parent.length) throw new Error('parent not found');
        await t.query(
          `INSERT INTO parents__student_parent (parent_id, student_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
          [parentId, studentId],
        );
        t.emit('parents.link.created', 1, { parentId, studentId });
      });
      ctx.logger.info('parent linked to student', { parentId, studentId });
      return { parentId, studentId, linked: true };
    });

    reg.onRequest('unlinkStudent', 1, async (payload, ctx) => {
      const parentId = String((payload as { parentId?: unknown }).parentId ?? '').trim();
      const studentId = String((payload as { studentId?: unknown }).studentId ?? '').trim();
      if (!parentId || !studentId) throw new Error('parentId and studentId are required');
      await ctx.tx(async (t) => {
        const rows = await t.query('DELETE FROM parents__student_parent WHERE parent_id = $1 AND student_id = $2 RETURNING student_id', [parentId, studentId]);
        if (!rows.length) throw new Error('link not found');
        t.emit('parents.link.deleted', 1, { parentId, studentId });
      });
      ctx.logger.info('parent unlinked from student', { parentId, studentId });
      return { parentId, studentId, unlinked: true };
    });

    // A parent's children (student ids + names resolved via students.list over the bus).
    reg.onRequest('getStudentsForParent', 1, async (payload, ctx) => {
      const parentId = String((payload as { parentId?: unknown }).parentId ?? '').trim();
      if (!parentId) throw new Error('parentId is required');
      const links = await ctx.db.query<{ student_id: string }>(
        'SELECT student_id FROM parents__student_parent WHERE parent_id = $1 ORDER BY created_at',
        [parentId],
      );
      const byId = new Map<string, { id: string; name: string; email: string }>();
      const sres = await ctx.request('students', 'getBasics', 1, { ids: links.map((l) => l.student_id) });
      if (sres.ok) for (const s of (sres.payload as { students?: Array<{ id: string; name: string; email: string }> }).students ?? []) byId.set(String(s.id), s);
      const children: ParentChild[] = links.map((l) => {
        const s = byId.get(String(l.student_id));
        return { id: l.student_id, name: s?.name ?? null, email: s?.email ?? null };
      });
      return { children };
    });

    reg.onRequest('getParentsForStudent', 1, async (payload, ctx) => {
      const studentId = String((payload as { studentId?: unknown }).studentId ?? '').trim();
      if (!studentId) throw new Error('studentId is required');
      const rows = await ctx.db.query<ParentRow>(
        `SELECT ${PARENT_COLUMNS} FROM parents__parent p
          WHERE p.id IN (SELECT parent_id FROM parents__student_parent WHERE student_id = $1) ORDER BY p.id DESC`,
        [studentId],
      );
      return { parents: rows.map(toParent) };
    });

    reg.onEvent('parents.parent.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: parent.created', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default parents;
