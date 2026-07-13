import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  ContactInquiryResponse,
  ContactStatus,
  CreateContactInquirySchema,
  UpdateContactInquirySchema,
} from '@eduscola/contracts';

/**
 * Contact / inquiries — public submissions from the marketing site + an Admin
 * inbox. Tenant-scoped by SCHEMA (t_<tenant>.contact__inquiry). Imports no other
 * plugin. (Email notification on new inquiry is a future SMTP integration —
 * the event contact.inquiry.created is already emitted for it to hook onto.)
 */

interface InquiryRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  subject: string | null;
  message: string;
  status: ContactStatus;
  reply: string | null;
  created_at: string;
  updated_at: string;
}
const COLUMNS = `id, name, email, phone, subject, message, status, reply, created_at, updated_at`;
const toInquiry = (r: InquiryRow): ContactInquiryResponse => ({
  id: r.id,
  name: r.name,
  email: r.email,
  phone: r.phone,
  subject: r.subject,
  message: r.message,
  status: r.status,
  reply: r.reply,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const contact: PluginModule = {
  manifest: {
    id: 'contact',
    name: 'Contact',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'contact' },
    publishes: [
      { type: 'contact.inquiry.created', version: 1 },
      { type: 'contact.inquiry.updated', version: 1 },
    ],
    subscribes: ['contact.inquiry.created.v1'],
    rpc: [
      { operation: 'create', version: 1 },
      { operation: 'list', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'update', version: 1 },
      { operation: 'delete', version: 1 },
    ],
    entitlement: 'contact',
    migrations: [
      {
        id: '0001_contact_inquiry',
        up: `CREATE TABLE IF NOT EXISTS contact__inquiry (
               id         BIGSERIAL PRIMARY KEY,
               name       TEXT NOT NULL,
               email      TEXT NOT NULL,
               phone      TEXT,
               subject    TEXT,
               message    TEXT NOT NULL,
               status     TEXT NOT NULL DEFAULT 'new',
               reply      TEXT,
               created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
               updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
             );`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    const fetchById = (ctx: PluginExecutionContext, id: string) =>
      ctx.db.query<InquiryRow>(`SELECT ${COLUMNS} FROM contact__inquiry WHERE id = $1`, [id]).then((r) => r[0] ?? null);

    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateContactInquirySchema.safeParse(payload);
      if (!parsed.success) throw new Error('name, a valid email and message are required');
      const i = parsed.data;
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO contact__inquiry (name, email, phone, subject, message) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [i.name.trim(), i.email.trim().toLowerCase(), i.phone?.trim() ?? null, i.subject?.trim() ?? null, i.message.trim()],
        );
        t.emit('contact.inquiry.created', 1, { id: rows[0].id, email: i.email });
        return rows[0].id;
      });
      ctx.logger.info('contact inquiry created', { id });
      return { inquiry: toInquiry((await fetchById(ctx, id))!) };
    });

    reg.onRequest('list', 1, async (payload, ctx) => {
      const status = (payload as { status?: unknown }).status;
      const params: unknown[] = [];
      let where = '';
      if (typeof status === 'string' && status) { params.push(status); where = 'WHERE status = $1'; }
      const rows = await ctx.db.query<InquiryRow>(`SELECT ${COLUMNS} FROM contact__inquiry ${where} ORDER BY created_at DESC, id DESC`, params);
      return { inquiries: rows.map(toInquiry) };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchById(ctx, id);
      return { inquiry: row ? toInquiry(row) : null };
    });

    reg.onRequest('update', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateContactInquirySchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required');
      const p = parsed.data;
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE contact__inquiry
              SET status = COALESCE($2, status),
                  reply = CASE WHEN $3::boolean THEN $4 ELSE reply END,
                  updated_at = now()
            WHERE id = $1 RETURNING id`,
          [id, p.status ?? null, p.reply !== undefined, p.reply ?? null],
        );
        if (!rows[0]) throw new Error('inquiry not found');
        t.emit('contact.inquiry.updated', 1, { id });
      });
      return { inquiry: toInquiry((await fetchById(ctx, id))!) };
    });

    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM contact__inquiry WHERE id = $1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('inquiry not found');
        return rows[0].id;
      });
      return { id: deletedId, deleted: true };
    });

    reg.onEvent('contact.inquiry.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: contact.inquiry.created', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default contact;
