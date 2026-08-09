import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  PaymentResponse,
  PaymentStatus,
  PaymentFeeType,
  CreatePaymentSchema,
  UpdatePaymentSchema,
  MarkPaymentSchema,
  GetPaymentsByStudentSchema,
  GetPaymentSummarySchema,
  GetPaymentReportSchema,
  GetStudentBalanceSchema,
  SetScholarshipSchema,
  GetScholarshipSchema,
  ListScholarshipsSchema,
  DeleteScholarshipSchema,
  ScholarshipResponse,
} from '@eduscola/contracts';

/**
 * Student Payments — OFFLINE payment tracking (tuition, fees). No payment
 * gateway: a manager records payments manually and marks them settled.
 *
 * A CRUD module with financial helpers: markPaid (sets status + payment_date),
 * getOverdue (unsettled and past due), getSummary (totalDue / totalPaid /
 * overdueCount, tenant-wide or per student), getBalance (adds the scholarship
 * discount to the roll-up), scholarship management (a discount on what a student
 * owes for a year), and getReport (income cash report). studentName is resolved
 * at read time over the bus (students.list, deduped) — no other plugin is
 * imported and there is no cross-plugin DB FK.
 *
 * Each payment carries a unique invoice number (auto-generated `INV-YYYY-######`
 * unless the manager supplies one), a payment method, an optional reference
 * (bank-transfer id, cheque number, ...) and a soft-delete timestamp — rows are
 * hidden everywhere once deleted, never physically removed.
 *
 * Isolation is by SCHEMA: rows live in t_<tenant>.payments__payment (and
 * t_<tenant>.payments__scholarship).
 */

interface PaymentRow {
  id: string;
  student_id: string;
  amount: number;
  due_date: string;
  status: PaymentStatus;
  payment_date: string | null;
  description: string | null;
  fee_type: PaymentFeeType;
  payment_method: string;
  invoice_number: string | null;
  reference: string | null;
  deleted_at: string | null;
  academic_year_id: string | null;
  created_at: string;
  updated_at: string;
}

interface ScholarshipRow {
  id: string;
  student_id: string;
  amount: number;
  academic_year_id: string | null;
  description: string | null;
  created_at: string;
  updated_at: string;
}

const COLUMNS = `id, student_id, amount::float8 AS amount, due_date::text AS due_date,
  status, payment_date::text AS payment_date, description, fee_type,
  payment_method, invoice_number, reference, deleted_at::text AS deleted_at,
  academic_year_id::text AS academic_year_id, created_at, updated_at`;

const SCHOLARSHIP_COLUMNS = `id, student_id, amount::float8 AS amount,
  academic_year_id::text AS academic_year_id, description, created_at, updated_at`;

/** Soft-deleted rows are gone as far as every read path is concerned. */
const LIVE = `deleted_at IS NULL`;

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
    feeType: r.fee_type,
    paymentMethod: r.payment_method as PaymentResponse['paymentMethod'],
    invoiceNumber: r.invoice_number,
    reference: r.reference,
    deletedAt: r.deleted_at,
    academicYearId: r.academic_year_id ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

function mapScholarship(r: ScholarshipRow): ScholarshipResponse {
  return {
    id: r.id,
    studentId: r.student_id,
    amount: r.amount,
    academicYearId: r.academic_year_id,
    description: r.description,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/**
 * Guard a unique-invoice-number violation (Postgres raises on the index we
 * created) into a clean, actionable error. Only triggered when a manager
 * supplies a duplicate invoiceNumber — auto-generated ones never collide.
 */
function guardUniqueInvoice(err: unknown): never {
  const msg = String((err as Error)?.message ?? err);
  if (msg.includes('invoice_number')) throw new Error('invoiceNumber is already in use');
  throw err;
}

const payments: PluginModule = {
  manifest: {
    id: 'payments',
    name: 'Payments',
    version: '0.2.0',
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
      { operation: 'getReport', version: 1 },
      { operation: 'getBalance', version: 1 },
      { operation: 'setScholarship', version: 1 },
      { operation: 'getScholarship', version: 1 },
      { operation: 'listScholarships', version: 1 },
      { operation: 'deleteScholarship', version: 1 },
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
      {
        id: '0003_payment_fee_type',
        up: `ALTER TABLE payments__payment ADD COLUMN IF NOT EXISTS fee_type TEXT NOT NULL DEFAULT 'tuition';`,
        down: `ALTER TABLE payments__payment DROP COLUMN IF EXISTS fee_type;`,
      },
      {
        // Phase 6 gap-fill: payment method, unique invoice number, free-text
        // reference and a soft-delete timestamp. The unique index is PARTIAL
        // (WHERE invoice_number IS NOT NULL) so legacy rows without one — and the
        // NULL during the brief insert-then-backfill window — never collide.
        id: '0004_payment_fields',
        up: `
          ALTER TABLE payments__payment ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'cash';
          ALTER TABLE payments__payment ADD COLUMN IF NOT EXISTS invoice_number TEXT;
          ALTER TABLE payments__payment ADD COLUMN IF NOT EXISTS reference TEXT;
          ALTER TABLE payments__payment ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
          CREATE UNIQUE INDEX IF NOT EXISTS uniq_payments__payment_invoice_number
            ON payments__payment (invoice_number) WHERE invoice_number IS NOT NULL;`,
        down: `
          ALTER TABLE payments__payment DROP COLUMN IF EXISTS payment_method;
          ALTER TABLE payments__payment DROP COLUMN IF EXISTS invoice_number;
          ALTER TABLE payments__payment DROP COLUMN IF EXISTS reference;
          ALTER TABLE payments__payment DROP COLUMN IF EXISTS deleted_at;`,
      },
      {
        // A scholarship = a discount on what a student owes for an academic year.
        // Owned HERE (payments plugin), never a column on the students plugin's row.
        id: '0005_payment_scholarship',
        up: `
          CREATE TABLE IF NOT EXISTS payments__scholarship (
            id              BIGSERIAL PRIMARY KEY,
            student_id      TEXT NOT NULL,
            amount          NUMERIC NOT NULL,
            academic_year_id TEXT,
            description     TEXT,
            created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (student_id, academic_year_id)
          );`,
        down: `DROP TABLE IF EXISTS payments__scholarship;`,
      },
      {
        // A PARTIAL unique on (student_id) for NULL-year rows. Postgres treats
        // NULL as distinct in unique constraints, so ON CONFLICT on the composite
        // would never match a NULL academic_year_id and an upsert would silently
        // duplicate the catch-all scholarship. This index makes the NULL-year case
        // unique too (one catch-all per student). Additive so tenants that already
        // ran 0005 pick it up without a re-run.
        id: '0006_payment_scholarship_null_year_unique',
        up: `
          CREATE UNIQUE INDEX IF NOT EXISTS payments__scholarship_student_null_year_key
            ON payments__scholarship (student_id) WHERE academic_year_id IS NULL;`,
        down: `DROP INDEX IF EXISTS payments__scholarship_student_null_year_key;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    const fetchRow = (ctx: PluginExecutionContext, id: string) =>
      ctx.db
        .query<PaymentRow>(`SELECT ${COLUMNS} FROM payments__payment WHERE id = $1 AND ${LIVE}`, [id])
        .then((r) => r[0] ?? null);

    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreatePaymentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId, a positive amount and dueDate are required');
      const p = parsed.data;
      const academicYearId = payload.academicYearId != null ? String(payload.academicYearId).trim() || null : await resolveActiveYearId(ctx);
      let id: string;
      try {
        id = await ctx.tx(async (t) => {
          const rows = await t.query<{ id: string }>(
            `INSERT INTO payments__payment (student_id, amount, due_date, status, description, fee_type, payment_method, reference, invoice_number, academic_year_id)
             VALUES ($1,$2,$3::date,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
            [
              p.studentId,
              p.amount,
              p.dueDate,
              p.status,
              p.description?.trim() ?? null,
              p.feeType,
              p.paymentMethod,
              p.reference?.trim() ?? null,
              p.invoiceNumber?.trim() ?? null,
              academicYearId,
            ],
          );
          // Backfill a generated invoice number when none was supplied. Same
          // transaction: the number is unique by construction (id-derived).
          await t.query(
            `UPDATE payments__payment
                SET invoice_number = COALESCE(invoice_number, 'INV-' || to_char(now(), 'YYYY') || '-' || LPAD(id::text, 6, '0'))
              WHERE id = $1`,
            [rows[0].id],
          );
          t.emit('payments.payment.created', 1, { id: rows[0].id, studentId: p.studentId, amount: p.amount });
          return rows[0].id;
        });
      } catch (err) {
        guardUniqueInvoice(err);
        throw err;
      }
      const row = await fetchRow(ctx, id);
      ctx.logger.info('payment created', { id, studentId: p.studentId });
      return { payment: (await resolvePayments(ctx, [row!]))[0] };
    });

    // list (optionally filtered by status / studentId / fee type / academic
    // year / due-date range), soonest-due first. Soft-deleted rows never appear.
    reg.onRequest('list', 1, async (payload, ctx) => {
      const status = (payload as { status?: unknown }).status;
      const studentId = (payload as { studentId?: unknown }).studentId;
      const academicYearId = (payload as { academicYearId?: unknown }).academicYearId;
      const feeType = (payload as { feeType?: unknown }).feeType;
      const from = (payload as { from?: unknown }).from;
      const to = (payload as { to?: unknown }).to;
      const where: string[] = [LIVE];
      const params: unknown[] = [];
      if (typeof status === 'string' && status) { params.push(status); where.push(`status = $${params.length}`); }
      if (typeof studentId === 'string' && studentId) { params.push(studentId); where.push(`student_id = $${params.length}`); }
      if (academicYearId != null && String(academicYearId).trim()) { params.push(String(academicYearId)); where.push(`academic_year_id = $${params.length}`); }
      if (typeof feeType === 'string' && feeType) { params.push(feeType); where.push(`fee_type = $${params.length}`); }
      if (typeof from === 'string' && from) { params.push(from); where.push(`due_date >= $${params.length}::date`); }
      if (typeof to === 'string' && to) { params.push(to); where.push(`due_date <= $${params.length}::date`); }
      const sql = `SELECT ${COLUMNS} FROM payments__payment WHERE ${where.join(' AND ')} ORDER BY due_date ASC, id DESC`;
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
      let extra = ` AND ${LIVE}`;
      if (parsed.data.academicYearId) { params.push(parsed.data.academicYearId); extra += ` AND academic_year_id = $${params.length}`; }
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
          WHERE ${LIVE} AND status <> 'paid' AND due_date < CURRENT_DATE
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
      const where: string[] = [LIVE];
      if (studentId) { params.push(studentId); where.push(`student_id = $${params.length}`); }
      if (academicYearId) { params.push(academicYearId); where.push(`academic_year_id = $${params.length}`); }
      const whereSql = 'WHERE ' + where.join(' AND ');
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

    /**
     * Cash report — what the school actually collected. The payments plugin
     * tracks student fees only (there is no expense ledger), so this is an
     * INCOME report: cash per day over the range plus a per-fee-type breakdown.
     * Defaults to the current calendar month. `from`/`to` are inclusive
     * 'YYYY-MM-DD' bounds on the PAYMENT date (the day money arrived).
     */
    reg.onRequest('getReport', 1, async (payload, ctx) => {
      const parsed = GetPaymentReportSchema.safeParse(payload ?? {});
      let from = parsed.success && parsed.data.from ? parsed.data.from : null;
      let to = parsed.success && parsed.data.to ? parsed.data.to : null;
      const academicYearId = parsed.success ? parsed.data.academicYearId : undefined;
      if (!from && !to) {
        // Default to the current calendar month (inclusive through today).
        const now = new Date();
        const pad = (n: number) => String(n).padStart(2, '0');
        from = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
        to = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      }
      const params: unknown[] = [];
      const conds: string[] = [LIVE];
      if (from) { params.push(from); conds.push(`payment_date >= $${params.length}::date`); }
      if (to) { params.push(to); conds.push(`payment_date <= $${params.length}::date`); }
      if (academicYearId) { params.push(academicYearId); conds.push(`academic_year_id = $${params.length}`); }
      const where = 'WHERE ' + conds.join(' AND ');
      const byDate = await ctx.db.query<{ date: string; collected: number; count: number }>(
        `SELECT payment_date::text AS date,
                COALESCE(SUM(amount) FILTER (WHERE status IN ('paid','partial')), 0)::float8 AS collected,
                COUNT(*) FILTER (WHERE status IN ('paid','partial'))::int AS count
           FROM payments__payment ${where}
          GROUP BY payment_date
          ORDER BY payment_date ASC`,
        params,
      );
      const byFeeType = await ctx.db.query<{ fee_type: PaymentFeeType; collected: number; count: number }>(
        `SELECT fee_type,
                COALESCE(SUM(amount) FILTER (WHERE status IN ('paid','partial')), 0)::float8 AS collected,
                COUNT(*) FILTER (WHERE status IN ('paid','partial'))::int AS count
           FROM payments__payment ${where}
          GROUP BY fee_type
          ORDER BY collected DESC, fee_type ASC`,
        params,
      );
      const incomeTotal = byDate.reduce((sum, r) => sum + r.collected, 0);
      return {
        report: {
          from,
          to,
          incomeTotal,
          expenseTotal: 0, // no expense ledger in this plugin
          byDate,
          byFeeType,
        },
      };
    });

    /**
     * Student balance — the roll-up PLUS the scholarship discount. balance is
     * what the family actually still owes (never negative).
     */
    reg.onRequest('getBalance', 1, async (payload, ctx) => {
      const parsed = GetStudentBalanceSchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId is required');
      const { studentId, academicYearId } = parsed.data;
      const params: unknown[] = [studentId];
      let yearFilter = '';
      if (academicYearId) { params.push(academicYearId); yearFilter = ` AND academic_year_id = $${params.length}`; }
      const rows = await ctx.db.query<{ total_due: number; total_paid: number; overdue_count: number }>(
        `SELECT
           COALESCE(SUM(amount) FILTER (WHERE status <> 'paid'), 0)::float8 AS total_due,
           COALESCE(SUM(amount) FILTER (WHERE status = 'paid'), 0)::float8  AS total_paid,
           COUNT(*) FILTER (WHERE status <> 'paid' AND due_date < CURRENT_DATE)::int AS overdue_count
         FROM payments__payment
        WHERE ${LIVE} AND student_id = $1${yearFilter}`,
        params,
      );
      const srows = await ctx.db.query<{ total: number }>(
        `SELECT COALESCE(SUM(amount), 0)::float8 AS total
           FROM payments__scholarship
          WHERE student_id = $1${yearFilter}`,
        params,
      );
      const r = rows[0] ?? { total_due: 0, total_paid: 0, overdue_count: 0 };
      const scholarship = Number(srows[0]?.total ?? 0);
      const balance = Math.max(0, Math.round((r.total_due - scholarship) * 100) / 100);
      return {
        balance: {
          studentId,
          academicYearId: academicYearId ?? null,
          totalDue: r.total_due,
          totalPaid: r.total_paid,
          scholarship,
          balance,
          overdueCount: r.overdue_count,
        },
      };
    });

    // --- scholarships -------------------------------------------------------

    /**
     * Set (or clear) a student's scholarship for a year. Upsert on
     * (student_id, academic_year_id); amount 0 removes the row. When no year
     * can be resolved the row is stored with a NULL year and treated as a
     * catch-all for the student.
     */
    reg.onRequest('setScholarship', 1, async (payload, ctx) => {
      const parsed = SetScholarshipSchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId and a non-negative amount are required');
      const p = parsed.data;
      const academicYearId =
        p.academicYearId != null && String(p.academicYearId).trim()
          ? String(p.academicYearId).trim()
          : await resolveActiveYearId(ctx);
      const id = await ctx.tx(async (t) => {
        if (p.amount <= 0) {
          // amount 0 = clear the discount, whatever year it applied to.
          await t.query('DELETE FROM payments__scholarship WHERE student_id = $1', [p.studentId]);
          return null;
        }
        // Two conflict targets because of the NULL-year case: ON CONFLICT on the
        // composite (student_id, academic_year_id) never matches a NULL year
        // (NULLs are distinct in unique constraints), so a null year uses the
        // partial index instead. Both are race-safe upserts.
        const sql =
          academicYearId == null
            ? `INSERT INTO payments__scholarship (student_id, amount, academic_year_id, description)
               VALUES ($1,$2,$3,$4)
               ON CONFLICT (student_id) WHERE academic_year_id IS NULL
               DO UPDATE SET amount = EXCLUDED.amount,
                             description = CASE WHEN EXCLUDED.description IS NULL THEN payments__scholarship.description ELSE EXCLUDED.description END,
                             updated_at = now()
               RETURNING id`
            : `INSERT INTO payments__scholarship (student_id, amount, academic_year_id, description)
               VALUES ($1,$2,$3,$4)
               ON CONFLICT (student_id, academic_year_id)
               DO UPDATE SET amount = EXCLUDED.amount,
                             description = CASE WHEN EXCLUDED.description IS NULL THEN payments__scholarship.description ELSE EXCLUDED.description END,
                             updated_at = now()
               RETURNING id`;
        const rows = await t.query<{ id: string }>(sql, [p.studentId, p.amount, academicYearId, p.description?.trim() ?? null]);
        return rows[0].id;
      });
      ctx.logger.info('scholarship set', { studentId: p.studentId, amount: p.amount });
      if (id == null) return { scholarship: null };
      const row = (await ctx.db.query<ScholarshipRow>(`SELECT ${SCHOLARSHIP_COLUMNS} FROM payments__scholarship WHERE id = $1`, [id]))[0];
      return { scholarship: mapScholarship(row) };
    });

    reg.onRequest('getScholarship', 1, async (payload, ctx) => {
      const parsed = GetScholarshipSchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId is required');
      const { studentId, academicYearId } = parsed.data;
      let yearId: string | null | undefined = academicYearId;
      if (!yearId) yearId = await resolveActiveYearId(ctx);
      if (yearId) {
        const rows = await ctx.db.query<ScholarshipRow>(
          `SELECT ${SCHOLARSHIP_COLUMNS} FROM payments__scholarship WHERE student_id = $1 AND academic_year_id = $2`,
          [studentId, yearId],
        );
        return { scholarship: rows[0] ? mapScholarship(rows[0]) : null };
      }
      // No year resolvable: fall back to the student's most recent row.
      const rows = await ctx.db.query<ScholarshipRow>(
        `SELECT ${SCHOLARSHIP_COLUMNS} FROM payments__scholarship WHERE student_id = $1 ORDER BY updated_at DESC, id DESC LIMIT 1`,
        [studentId],
      );
      return { scholarship: rows[0] ? mapScholarship(rows[0]) : null };
    });

    reg.onRequest('listScholarships', 1, async (payload, ctx) => {
      const parsed = ListScholarshipsSchema.safeParse(payload ?? {});
      const studentId = parsed.success ? parsed.data.studentId : undefined;
      const academicYearId = parsed.success ? parsed.data.academicYearId : undefined;
      const where: string[] = [];
      const params: unknown[] = [];
      if (studentId) { params.push(studentId); where.push(`student_id = $${params.length}`); }
      if (academicYearId) { params.push(academicYearId); where.push(`academic_year_id = $${params.length}`); }
      const sql = `SELECT ${SCHOLARSHIP_COLUMNS} FROM payments__scholarship ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY updated_at DESC, id DESC`;
      const rows = await ctx.db.query<ScholarshipRow>(sql, params);
      return { scholarships: rows.map(mapScholarship) };
    });

    reg.onRequest('deleteScholarship', 1, async (payload, ctx) => {
      const parsed = DeleteScholarshipSchema.safeParse(payload);
      if (!parsed.success) throw new Error('studentId is required');
      const { studentId, academicYearId } = parsed.data;
      await ctx.tx(async (t) => {
        if (academicYearId) {
          await t.query('DELETE FROM payments__scholarship WHERE student_id = $1 AND academic_year_id = $2', [studentId, academicYearId]);
        } else {
          await t.query('DELETE FROM payments__scholarship WHERE student_id = $1', [studentId]);
        }
      });
      ctx.logger.info('scholarship deleted', { studentId });
      return { studentId, deleted: true };
    });

    reg.onRequest('update', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdatePaymentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required (amount must be > 0)');
      const p = parsed.data;
      try {
        await ctx.tx(async (t) => {
          const rows = await t.query<{ id: string }>(
            `UPDATE payments__payment
                SET student_id     = COALESCE($2, student_id),
                    amount         = COALESCE($3, amount),
                    due_date       = COALESCE($4::date, due_date),
                    status         = COALESCE($5, status),
                    fee_type       = COALESCE($6, fee_type),
                    payment_method = COALESCE($7, payment_method),
                    invoice_number = COALESCE($8, invoice_number),
                    reference      = CASE WHEN $9::boolean THEN $10 ELSE reference END,
                    description    = CASE WHEN $11::boolean THEN $12 ELSE description END,
                    payment_date   = CASE WHEN $13::boolean THEN $14::date ELSE payment_date END,
                    updated_at     = now()
              WHERE id = $1 AND ${LIVE}
              RETURNING id`,
            [
              id,
              p.studentId ?? null,
              p.amount ?? null,
              p.dueDate ?? null,
              p.status ?? null,
              p.feeType ?? null,
              p.paymentMethod ?? null,
              p.invoiceNumber ?? null,
              p.reference !== undefined,
              p.reference ?? null,
              p.description !== undefined,
              p.description ?? null,
              p.paymentDate !== undefined,
              p.paymentDate ?? null,
            ],
          );
          if (!rows[0]) throw new Error('payment not found');
          t.emit('payments.payment.updated', 1, { id });
        });
      } catch (err) {
        guardUniqueInvoice(err);
        throw err;
      }
      const row = await fetchRow(ctx, id);
      ctx.logger.info('payment updated', { id });
      return { payment: (await resolvePayments(ctx, [row!]))[0] };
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
            WHERE id = $1 AND ${LIVE}
            RETURNING id`,
          [paymentId, status, paymentDate ?? null],
        );
        if (!rows[0]) throw new Error('payment not found');
        t.emit('payments.payment.marked-paid', 1, { id: paymentId, status });
      });
      const row = await fetchRow(ctx, paymentId);
      ctx.logger.info('payment marked paid', { id: paymentId, status });
      return { payment: (await resolvePayments(ctx, [row!]))[0] };
    });

    // Soft delete: hide the row from every read path but keep the audit trail.
    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE payments__payment SET deleted_at = now(), updated_at = now() WHERE id = $1 AND ${LIVE} RETURNING id`,
          [id],
        );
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
