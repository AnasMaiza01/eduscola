import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  PaymentResponse,
  PaymentStatus,
  CreatePaymentSchema,
  UpdatePaymentSchema,
  MarkPaymentSchema,
  GetPaymentsByStudentSchema,
  GetPaymentSummarySchema,
} from '@eduscola/contracts';

/**
 * Student Payments — OFFLINE payment tracking (tuition, fees). No payment
 * gateway: a manager records payments manually and marks them settled.
 *
 * A CRUD module with financial helpers: markPaid (sets status + payment_date),
 * getOverdue (unsettled and past due), and getSummary (totalDue / totalPaid /
 * overdueCount, tenant-wide or per student). studentName is resolved at read
 * time over the bus (students.list, deduped) — no other plugin is imported and
 * there is no cross-plugin DB FK.
 *
 * Isolation is by SCHEMA: rows live in t_<tenant>.payments__payment.
 */

interface PaymentRow {
  id: string;
  student_id: string;
  amount: number;
  due_date: string;
  status: PaymentStatus;
  payment_date: string | null;
  description: string | null;
  academic_year_id: string | null;
  created_at: string;
  updated_at: string;
}

const COLUMNS = `id, student_id, amount::float8 AS amount, due_date::text AS due_date,
  status, payment_date::text AS payment_date, description, academic_year_id::text AS academic_year_id, created_at, updated_at`;

/** The tenant's active academic year, best-effort over the bus (see programs). */
async function resolveActiveYearId(ctx: PluginExecutionContext): Promise<string | null> {
  const res = await ctx.request('scheduling', 'getActiveYear', 1, {});
  const year = res.ok ? (res.payload as { year?: { id?: unknown } }).year : null;
  return year?.id != null ? String(year.id) : null;
}

/** Resolve studentName for a set of payment rows — one students.list call, deduped. */
async function resolvePayments(ctx: PluginExecutionContext, rows: PaymentRow[]): Promise<PaymentResponse[]> {
  const studentNames = new Map<string, string>();
  if (rows.length) {
    const sres = await ctx.request('students', 'list', 1, {});
    if (sres.ok) {
      for (const s of (sres.payload as { students?: Array<{ id: string; name: string }> }).students ?? []) {
        studentNames.set(String(s.id), s.name);
      }
    }
  }
  return rows.map((r) => ({
    id: r.id,
    studentId: r.student_id,
    studentName: studentNames.get(String(r.student_id)) ?? null,
    amount: r.amount,
    dueDate: r.due_date,
    status: r.status,
    paymentDate: r.payment_date,
    description: r.description,
    academicYearId: r.academic_year_id ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

const payments: PluginModule = {
  manifest: {
    id: 'payments',
    name: 'Payments',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'payments' },
    publishes: [
      { type: 'payments.payment.created', version: 1 },
      { type: 'payments.payment.updated', version: 1 },
      // NB: event-type segments are hyphen-only (no underscores) per the manifest contract.
      { type: 'payments.payment.marked-paid', version: 1 },
    ],
    subscribes: ['payments.payment.created.v1'],
    rpc: [
      { operation: 'list', version: 1 },
      { operation: 'create', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'update', version: 1 },
      { operation: 'delete', version: 1 },
      { operation: 'markPaid', version: 1 },
      { operation: 'getByStudent', version: 1 },
      { operation: 'getOverdue', version: 1 },
      { operation: 'getSummary', version: 1 },
    ],
    entitlement: 'payments',
    migrations: [
      {
        id: '0001_payment',
        up: `CREATE TABLE IF NOT EXISTS payments__payment (
               id           BIGSERIAL PRIMARY KEY,
               student_id   TEXT NOT NULL,
               amount       NUMERIC NOT NULL,
               due_date     DATE NOT NULL,
               status       TEXT NOT NULL DEFAULT 'unpaid',
               payment_date DATE,
               description  TEXT,
               created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
               updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
             );`,
      },
      {
        // The academic year a payment belongs to (matches scheduling__academic_year
        // ids). Already present on Prisma-migrated tenants; declared here for
        // runtime-provisioned ones. Indexed because year-scoped lists scan it.
        id: '0002_payment_academic_year',
        up: `
          ALTER TABLE payments__payment ADD COLUMN IF NOT EXISTS academic_year_id TEXT;
          CREATE INDEX IF NOT EXISTS idx_payments__payment_academic_year ON payments__payment (academic_year_id);`,
        down: `ALTER TABLE payments__payment DROP COLUMN IF EXISTS academic_year_id;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    const fetchRow = (ctx: PluginExecutionContext, id: string) =>
      ctx.db.query<PaymentRow>(`SELECT ${COLUMNS} FROM payments__payment WHERE id = $1`, [id]).then((r) => r[0] ?? null);

    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreatePaymentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId, a positive amount and dueDate are required');
      const p = parsed.data;
      const academicYearId = payload.academicYearId != null ? String(payload.academicYearId).trim() || null : await resolveActiveYearId(ctx);
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO payments__payment (student_id, amount, due_date, status, description, academic_year_id)
           VALUES ($1,$2,$3::date,$4,$5,$6) RETURNING id`,
          [p.studentId, p.amount, p.dueDate, p.status, p.description?.trim() ?? null, academicYearId],
        );
        t.emit('payments.payment.created', 1, { id: rows[0].id, studentId: p.studentId, amount: p.amount });
        return rows[0].id;
      });
      const row = await fetchRow(ctx, id);
      ctx.logger.info('payment created', { id, studentId: p.studentId });
      return { payment: (await resolvePayments(ctx, [row]))[0] };
    });

    // list (optionally filtered by status / studentId / academic year), soonest-due first.
    reg.onRequest('list', 1, async (payload, ctx) => {
      const status = (payload as { status?: unknown }).status;
      const studentId = (payload as { studentId?: unknown }).studentId;
      const academicYearId = (payload as { academicYearId?: unknown }).academicYearId;
      const where: string[] = [];
      const params: unknown[] = [];
      if (typeof status === 'string' && status) { params.push(status); where.push(`status = $${params.length}`); }
      if (typeof studentId === 'string' && studentId) { params.push(studentId); where.push(`student_id = $${params.length}`); }
      if (academicYearId != null && String(academicYearId).trim()) { params.push(String(academicYearId)); where.push(`academic_year_id = $${params.length}`); }
      const sql = `SELECT ${COLUMNS} FROM payments__payment ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY due_date ASC, id DESC`;
      return { payments: await resolvePayments(ctx, await ctx.db.query<PaymentRow>(sql, params)) };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchRow(ctx, id);
      if (!row) return { payment: null };
      return { payment: (await resolvePayments(ctx, [row]))[0] };
    });

    reg.onRequest('getByStudent', 1, async (payload, ctx) => {
      const parsed = GetPaymentsByStudentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId is required');
      const params: unknown[] = [parsed.data.studentId];
      let extra = '';
      if (parsed.data.academicYearId) { params.push(parsed.data.academicYearId); extra = ` AND academic_year_id = $${params.length}`; }
      const rows = await ctx.db.query<PaymentRow>(
        `SELECT ${COLUMNS} FROM payments__payment WHERE student_id = $1${extra} ORDER BY due_date ASC, id DESC`,
        params,
      );
      return { payments: await resolvePayments(ctx, rows) };
    });

    // Overdue = not fully paid AND due date already passed.
    reg.onRequest('getOverdue', 1, async (_payload, ctx) => {
      const rows = await ctx.db.query<PaymentRow>(
        `SELECT ${COLUMNS} FROM payments__payment
          WHERE status <> 'paid' AND due_date < CURRENT_DATE
          ORDER BY due_date ASC, id DESC`,
      );
      return { payments: await resolvePayments(ctx, rows) };
    });

    // Financial roll-up, tenant-wide or scoped to one student (+ optional year).
    reg.onRequest('getSummary', 1, async (payload, ctx) => {
      const parsed = GetPaymentSummarySchema.safeParse(payload ?? {});
      const studentId = parsed.success ? parsed.data.studentId : undefined;
      const academicYearId = parsed.success ? parsed.data.academicYearId : undefined;
      const params: unknown[] = [];
      const where: string[] = [];
      if (studentId) { params.push(studentId); where.push(`student_id = $${params.length}`); }
      if (academicYearId) { params.push(academicYearId); where.push(`academic_year_id = $${params.length}`); }
      const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
      const rows = await ctx.db.query<{ total_due: number; total_paid: number; overdue_count: number }>(
        `SELECT
           COALESCE(SUM(amount) FILTER (WHERE status <> 'paid'), 0)::float8 AS total_due,
           COALESCE(SUM(amount) FILTER (WHERE status = 'paid'), 0)::float8  AS total_paid,
           COUNT(*) FILTER (WHERE status <> 'paid' AND due_date < CURRENT_DATE)::int AS overdue_count
         FROM payments__payment ${whereSql}`,
        params,
      );
      const r = rows[0];
      return { summary: { totalDue: r?.total_due ?? 0, totalPaid: r?.total_paid ?? 0, overdueCount: r?.overdue_count ?? 0 } };
    });

    reg.onRequest('update', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdatePaymentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required (amount must be > 0)');
      const p = parsed.data;
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE payments__payment
              SET student_id   = COALESCE($2, student_id),
                  amount       = COALESCE($3, amount),
                  due_date     = COALESCE($4::date, due_date),
                  status       = COALESCE($5, status),
                  description  = CASE WHEN $6::boolean THEN $7 ELSE description END,
                  payment_date = CASE WHEN $8::boolean THEN $9::date ELSE payment_date END,
                  updated_at   = now()
            WHERE id = $1
          RETURNING id`,
          [
            id,
            p.studentId ?? null,
            p.amount ?? null,
            p.dueDate ?? null,
            p.status ?? null,
            p.description !== undefined,
            p.description ?? null,
            p.paymentDate !== undefined,
            p.paymentDate ?? null,
          ],
        );
        if (!rows[0]) throw new Error('payment not found');
        t.emit('payments.payment.updated', 1, { id });
      });
      const row = await fetchRow(ctx, id);
      ctx.logger.info('payment updated', { id });
      return { payment: (await resolvePayments(ctx, [row]))[0] };
    });

    // Mark settled: set status ('paid'|'partial') + payment_date (defaults to today).
    reg.onRequest('markPaid', 1, async (payload, ctx) => {
      const parsed = MarkPaymentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('paymentId is required (status must be paid or partial)');
      const { paymentId, status, paymentDate } = parsed.data;
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE payments__payment
              SET status = $2, payment_date = COALESCE($3::date, CURRENT_DATE), updated_at = now()
            WHERE id = $1
          RETURNING id`,
          [paymentId, status, paymentDate ?? null],
        );
        if (!rows[0]) throw new Error('payment not found');
        t.emit('payments.payment.marked-paid', 1, { id: paymentId, status });
      });
      const row = await fetchRow(ctx, paymentId);
      ctx.logger.info('payment marked paid', { id: paymentId, status });
      return { payment: (await resolvePayments(ctx, [row]))[0] };
    });

    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM payments__payment WHERE id = $1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('payment not found');
        return rows[0].id;
      });
      ctx.logger.info('payment deleted', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    reg.onEvent('payments.payment.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: payment.created', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default payments;
