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
  ScholarshipType,
  CreateFeeTemplateSchema,
  UpdateFeeTemplateSchema,
  ListFeeTemplatesSchema,
  AssignFeeTemplateSchema,
  FeeTemplateResponse,
  zodMessage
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
  type: ScholarshipType;
  provider: string | null;
  start_date: string | null;
  end_date: string | null;
  created_at: string;
  updated_at: string;
}

interface FeeTemplateRow {
  id: string;
  name: string;
  fee_type: PaymentFeeType;
  amount: number;
  program_id: string | null;
  academic_year_id: string | null;
  is_required: boolean;
  level: string | null;
  amount_eur: number | null;
  created_at: string;
  updated_at: string;
}

const COLUMNS = `id, student_id, amount::float8 AS amount, due_date::text AS due_date,
  status, payment_date::text AS payment_date, description, fee_type,
  payment_method, invoice_number, reference, deleted_at::text AS deleted_at,
  academic_year_id::text AS academic_year_id, created_at, updated_at`;

const SCHOLARSHIP_COLUMNS = `id, student_id, amount::float8 AS amount,
  academic_year_id::text AS academic_year_id, description, type, provider,
  start_date::text AS start_date, end_date::text AS end_date, created_at, updated_at`;

const FEE_TEMPLATE_COLUMNS = `id, name, fee_type, amount::float8 AS amount, program_id,
  academic_year_id::text AS academic_year_id, is_required, level, amount_eur::float8 AS amount_eur,
  created_at, updated_at`;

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
    type: r.type,
    provider: r.provider,
    startDate: r.start_date,
    endDate: r.end_date,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** Resolve programName for a set of fee-template rows — one programs.list call, deduped. */
async function resolveFeeTemplates(ctx: PluginExecutionContext, rows: FeeTemplateRow[]): Promise<FeeTemplateResponse[]> {
  const programNames = new Map<string, string>();
  if (rows.some((r) => r.program_id)) {
    const pres = await ctx.request('programs', 'list', 1, {});
    if (pres.ok) {
      for (const p of (pres.payload as { programs?: Array<{ id: string; name: string }> }).programs ?? []) {
        programNames.set(String(p.id), p.name);
      }
    }
  }
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    feeType: r.fee_type,
    amount: r.amount,
    programId: r.program_id,
    programName: r.program_id ? programNames.get(String(r.program_id)) ?? null : null,
    academicYearId: r.academic_year_id,
    isRequired: r.is_required,
    level: r.level,
    amountEur: r.amount_eur,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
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
      { operation: 'listFeeTemplates', version: 1 },
      { operation: 'createFeeTemplate', version: 1 },
      { operation: 'updateFeeTemplate', version: 1 },
      { operation: 'deleteFeeTemplate', version: 1 },
      { operation: 'assignFeeTemplate', version: 1 },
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
      {
        // Fee templates: a reusable catalogue an Admin assigns to students,
        // which stamps out ordinary payments__payment rows (see contracts doc
        // comment) — no new "student fee" table needed.
        id: '0007_fee_template',
        up: `
          CREATE TABLE IF NOT EXISTS payments__fee_template (
            id                BIGSERIAL PRIMARY KEY,
            name              TEXT NOT NULL,
            fee_type          TEXT NOT NULL DEFAULT 'tuition',
            amount            NUMERIC NOT NULL,
            program_id        TEXT,
            academic_year_id  TEXT,
            is_required       BOOLEAN NOT NULL DEFAULT true,
            deleted_at        TIMESTAMPTZ,
            created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS idx_payments__fee_template_program ON payments__fee_template (program_id);`,
        down: `DROP TABLE IF EXISTS payments__fee_template;`,
      },
      {
        // Scholarship type/provider/date-range — the Bourses tab's requested
        // fields. Additive; the existing amount/description/upsert semantics
        // (one scholarship per student per year) are unchanged.
        id: '0008_scholarship_fields',
        up: `
          ALTER TABLE payments__scholarship ADD COLUMN IF NOT EXISTS type TEXT NOT NULL DEFAULT 'other';
          ALTER TABLE payments__scholarship ADD COLUMN IF NOT EXISTS provider TEXT;
          ALTER TABLE payments__scholarship ADD COLUMN IF NOT EXISTS start_date DATE;
          ALTER TABLE payments__scholarship ADD COLUMN IF NOT EXISTS end_date DATE;`,
        down: `
          ALTER TABLE payments__scholarship DROP COLUMN IF EXISTS type;
          ALTER TABLE payments__scholarship DROP COLUMN IF EXISTS provider;
          ALTER TABLE payments__scholarship DROP COLUMN IF EXISTS start_date;
          ALTER TABLE payments__scholarship DROP COLUMN IF EXISTS end_date;`,
      },
      {
        // Repair: on any tenant provisioned via Prisma, `uniq_payments__payment_invoice_number`
        // and `payments__scholarship_student_null_year_key` were created as PLAIN
        // (non-unique, non-partial) indexes — Prisma's schema DSL cannot express
        // a partial UNIQUE index, so prisma/tenant/schema.prisma necessarily
        // declares them as `@@index`. Once an index exists under that name,
        // migrations 0004/0006's `CREATE UNIQUE INDEX IF NOT EXISTS` silently
        // no-op (the guard is name-based, not definition-based) — silently
        // allowing duplicate invoice numbers and duplicate NULL-year
        // scholarships. Drop-then-recreate forces the correct definition
        // regardless of which one currently exists.
        id: '0009_payment_unique_index_repair',
        up: `
          -- The broken index let duplicate invoice numbers through for real
          -- (create is a plain INSERT, no ON CONFLICT) — clear the number on
          -- every row but the earliest of each duplicate group so the unique
          -- index below can be created without losing any payment row.
          WITH dupes AS (
            SELECT id, ROW_NUMBER() OVER (PARTITION BY invoice_number ORDER BY id) AS rn
            FROM payments__payment WHERE invoice_number IS NOT NULL
          )
          UPDATE payments__payment p SET invoice_number = NULL
            FROM dupes d WHERE p.id = d.id AND d.rn > 1;
          DROP INDEX IF EXISTS uniq_payments__payment_invoice_number;
          CREATE UNIQUE INDEX IF NOT EXISTS uniq_payments__payment_invoice_number
            ON payments__payment (invoice_number) WHERE invoice_number IS NOT NULL;
          -- Scholarships never accumulated real duplicates: Postgres validates
          -- an ON CONFLICT target against a real constraint before executing,
          -- so every null-year upsert against the broken index simply errored
          -- (never silently inserted) — this index just needs recreating.
          DROP INDEX IF EXISTS payments__scholarship_student_null_year_key;
          CREATE UNIQUE INDEX IF NOT EXISTS payments__scholarship_student_null_year_key
            ON payments__scholarship (student_id) WHERE academic_year_id IS NULL;`,
        down: `
          DROP INDEX IF EXISTS uniq_payments__payment_invoice_number;
          DROP INDEX IF EXISTS payments__scholarship_student_null_year_key;`,
      },
      {
        /**
         * A fee template was keyed by programme alone, but tuition genuinely
         * differs by YEAR WITHIN a programme (a 1st-year engineer and a 3rd-year
         * engineer on the same filière pay different amounts), so a
         * programme-only row cannot represent the real price list — `level`
         * completes the key. NULL level keeps meaning "every level of this
         * programme", so existing rows are unaffected.
         *
         * amount_eur mirrors programs__program.price_eur: the euro price is
         * quoted to international students directly, not derived from the TND
         * amount at today's rate.
         */
        id: '0010_fee_template_level_currency',
        up: `
          ALTER TABLE payments__fee_template ADD COLUMN IF NOT EXISTS level TEXT;
          ALTER TABLE payments__fee_template ADD COLUMN IF NOT EXISTS amount_eur NUMERIC;
          -- Makes the importer's upsert key real: one row per
          -- (programme, level, fee type, year). Partial, because a NULL in any
          -- key column would otherwise defeat a plain unique constraint.
          CREATE UNIQUE INDEX IF NOT EXISTS uniq_payments__fee_template_scope
            ON payments__fee_template (program_id, level, fee_type, academic_year_id)
            WHERE deleted_at IS NULL AND program_id IS NOT NULL
              AND level IS NOT NULL AND academic_year_id IS NOT NULL;`,
        down: `
          DROP INDEX IF EXISTS uniq_payments__fee_template_scope;
          ALTER TABLE payments__fee_template DROP COLUMN IF EXISTS level, DROP COLUMN IF EXISTS amount_eur;`,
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
      if (!parsed.success) throw new Error(zodMessage(parsed.error, 'studentId, a positive amount and dueDate are required'));
      const p = parsed.data;
      // Payments carried no existence check at all — a bad/typo'd studentId
      // created an untraceable orphan row (studentName never resolves).
      // Mirrors modules' own programId check: best-effort over the bus, but
      // here a lookup failure MUST refuse the write (money, not a display
      // label), so unlike modules' "ok: false → skip" reads, `!res.ok` here
      // is bubbled up as the same refusal as "not found".
      const studentCheck = await ctx.request('students', 'get', 1, { id: p.studentId });
      if (!studentCheck.ok) throw new Error(`student ${p.studentId} not found`);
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

    // Overdue = not fully paid (a cancelled fee was never owed) AND due date already passed.
    reg.onRequest('getOverdue', 1, async (_payload, ctx) => {
      const rows = await ctx.db.query<PaymentRow>(
        `SELECT ${COLUMNS} FROM payments__payment
          WHERE ${LIVE} AND status NOT IN ('paid', 'cancelled') AND due_date < CURRENT_DATE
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
           COALESCE(SUM(amount) FILTER (WHERE status NOT IN ('paid', 'cancelled')), 0)::float8 AS total_due,
           COALESCE(SUM(amount) FILTER (WHERE status = 'paid'), 0)::float8  AS total_paid,
           COUNT(*) FILTER (WHERE status NOT IN ('paid', 'cancelled') AND due_date < CURRENT_DATE)::int AS overdue_count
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
           COALESCE(SUM(amount) FILTER (WHERE status NOT IN ('paid', 'cancelled')), 0)::float8 AS total_due,
           COALESCE(SUM(amount) FILTER (WHERE status = 'paid'), 0)::float8  AS total_paid,
           COUNT(*) FILTER (WHERE status NOT IN ('paid', 'cancelled') AND due_date < CURRENT_DATE)::int AS overdue_count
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
        // partial index instead. Both are race-safe upserts. type/provider/
        // dates use the same "$N::boolean provided-flag" trick as `update`
        // below: `type` is NOT NULL, so an explicit NULL param would violate
        // the column on INSERT rather than falling back to its DEFAULT — the
        // flag lets a fresh row default to 'other' while an omitted field on
        // an UPDATE still preserves the existing value instead of blanking it.
        const sql =
          academicYearId == null
            ? `INSERT INTO payments__scholarship (student_id, amount, academic_year_id, description, type, provider, start_date, end_date)
               VALUES ($1,$2,$3,$4, COALESCE($5,'other'), $6, $7::date, $8::date)
               ON CONFLICT (student_id) WHERE academic_year_id IS NULL
               DO UPDATE SET amount = EXCLUDED.amount,
                             description = CASE WHEN EXCLUDED.description IS NULL THEN payments__scholarship.description ELSE EXCLUDED.description END,
                             type = CASE WHEN $9::boolean THEN COALESCE($5,'other') ELSE payments__scholarship.type END,
                             provider = CASE WHEN $10::boolean THEN $6 ELSE payments__scholarship.provider END,
                             start_date = CASE WHEN $11::boolean THEN $7::date ELSE payments__scholarship.start_date END,
                             end_date = CASE WHEN $12::boolean THEN $8::date ELSE payments__scholarship.end_date END,
                             updated_at = now()
               RETURNING id`
            : `INSERT INTO payments__scholarship (student_id, amount, academic_year_id, description, type, provider, start_date, end_date)
               VALUES ($1,$2,$3,$4, COALESCE($5,'other'), $6, $7::date, $8::date)
               ON CONFLICT (student_id, academic_year_id)
               DO UPDATE SET amount = EXCLUDED.amount,
                             description = CASE WHEN EXCLUDED.description IS NULL THEN payments__scholarship.description ELSE EXCLUDED.description END,
                             type = CASE WHEN $9::boolean THEN COALESCE($5,'other') ELSE payments__scholarship.type END,
                             provider = CASE WHEN $10::boolean THEN $6 ELSE payments__scholarship.provider END,
                             start_date = CASE WHEN $11::boolean THEN $7::date ELSE payments__scholarship.start_date END,
                             end_date = CASE WHEN $12::boolean THEN $8::date ELSE payments__scholarship.end_date END,
                             updated_at = now()
               RETURNING id`;
        const rows = await t.query<{ id: string }>(sql, [
          p.studentId,
          p.amount,
          academicYearId,
          p.description?.trim() ?? null,
          p.type ?? null,
          p.provider === undefined ? null : p.provider?.trim() || null,
          p.startDate === undefined ? null : p.startDate,
          p.endDate === undefined ? null : p.endDate,
          p.type !== undefined,
          p.provider !== undefined,
          p.startDate !== undefined,
          p.endDate !== undefined,
        ]);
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

    // --- fee templates -------------------------------------------------------

    reg.onRequest('listFeeTemplates', 1, async (payload, ctx) => {
      const parsed = ListFeeTemplatesSchema.safeParse(payload ?? {});
      const programId = parsed.success ? parsed.data.programId : undefined;
      const where = ['deleted_at IS NULL'];
      const params: unknown[] = [];
      if (programId) { params.push(programId); where.push(`program_id = $${params.length}`); }
      const rows = await ctx.db.query<FeeTemplateRow>(
        `SELECT ${FEE_TEMPLATE_COLUMNS} FROM payments__fee_template WHERE ${where.join(' AND ')} ORDER BY name ASC`,
        params,
      );
      return { templates: await resolveFeeTemplates(ctx, rows) };
    });

    reg.onRequest('createFeeTemplate', 1, async (payload, ctx) => {
      const parsed = CreateFeeTemplateSchema.safeParse(payload);
      if (!parsed.success) throw new Error(zodMessage(parsed.error, 'name and a positive amount are required'));
      const p = parsed.data;
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO payments__fee_template (name, fee_type, amount, program_id, academic_year_id, is_required, level, amount_eur)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [p.name.trim(), p.feeType, p.amount, p.programId ?? null, p.academicYearId ?? null, p.isRequired,
           p.level ?? null, p.amountEur ?? null],
        );
        return rows[0].id;
      });
      const row = (await ctx.db.query<FeeTemplateRow>(`SELECT ${FEE_TEMPLATE_COLUMNS} FROM payments__fee_template WHERE id = $1`, [id]))[0];
      ctx.logger.info('fee template created', { id });
      return { template: (await resolveFeeTemplates(ctx, [row]))[0] };
    });

    reg.onRequest('updateFeeTemplate', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateFeeTemplateSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required');
      const p = parsed.data;
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE payments__fee_template
              SET name             = COALESCE($2, name),
                  fee_type         = COALESCE($3, fee_type),
                  amount           = COALESCE($4, amount),
                  program_id       = CASE WHEN $5::boolean THEN $6 ELSE program_id END,
                  academic_year_id = CASE WHEN $7::boolean THEN $8 ELSE academic_year_id END,
                  is_required      = COALESCE($9, is_required),
                  level            = CASE WHEN $10::boolean THEN $11 ELSE level END,
                  amount_eur       = CASE WHEN $12::boolean THEN $13 ELSE amount_eur END,
                  updated_at       = now()
            WHERE id = $1 AND deleted_at IS NULL
            RETURNING id`,
          [
            id,
            p.name?.trim() ?? null,
            p.feeType ?? null,
            p.amount ?? null,
            p.programId !== undefined,
            p.programId ?? null,
            p.academicYearId !== undefined,
            p.academicYearId ?? null,
            p.isRequired ?? null,
            p.level !== undefined,
            p.level ?? null,
            p.amountEur !== undefined,
            p.amountEur ?? null,
          ],
        );
        if (!rows[0]) throw new Error('fee template not found');
      });
      const row = (await ctx.db.query<FeeTemplateRow>(`SELECT ${FEE_TEMPLATE_COLUMNS} FROM payments__fee_template WHERE id = $1`, [id]))[0];
      ctx.logger.info('fee template updated', { id });
      return { template: (await resolveFeeTemplates(ctx, [row]))[0] };
    });

    reg.onRequest('deleteFeeTemplate', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE payments__fee_template SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
          [id],
        );
        if (!rows[0]) throw new Error('fee template not found');
      });
      ctx.logger.info('fee template deleted', { id });
      return { id, deleted: true };
    });

    // Assign a template to one or more students: one payments__payment row per
    // student, unpaid, due on the given date. Mirrors `create`'s auto-generated
    // invoice-number backfill (same id-derived, collision-free scheme).
    reg.onRequest('assignFeeTemplate', 1, async (payload, ctx) => {
      const parsed = AssignFeeTemplateSchema.safeParse(payload);
      if (!parsed.success) throw new Error('templateId, at least one studentId and dueDate are required');
      const { templateId, studentIds, dueDate, academicYearId } = parsed.data;
      const tRows = await ctx.db.query<FeeTemplateRow>(
        `SELECT ${FEE_TEMPLATE_COLUMNS} FROM payments__fee_template WHERE id = $1 AND deleted_at IS NULL`,
        [templateId],
      );
      const tpl = tRows[0];
      if (!tpl) throw new Error('fee template not found');
      const yearId = academicYearId ?? tpl.academic_year_id ?? (await resolveActiveYearId(ctx));

      const paymentIds = await ctx.tx(async (t) => {
        const ids: string[] = [];
        for (const studentId of studentIds) {
          const rows = await t.query<{ id: string }>(
            `INSERT INTO payments__payment (student_id, amount, due_date, status, description, fee_type, payment_method, academic_year_id)
             VALUES ($1,$2,$3::date,'unpaid',$4,$5,'cash',$6) RETURNING id`,
            [studentId, tpl.amount, dueDate, tpl.name, tpl.fee_type, yearId],
          );
          const id = rows[0].id;
          await t.query(
            `UPDATE payments__payment
                SET invoice_number = COALESCE(invoice_number, 'INV-' || to_char(now(), 'YYYY') || '-' || LPAD(id::text, 6, '0'))
              WHERE id = $1`,
            [id],
          );
          t.emit('payments.payment.created', 1, { id, studentId, amount: tpl.amount });
          ids.push(id);
        }
        return ids;
      });
      ctx.logger.info('fee template assigned', { templateId, count: paymentIds.length });
      return { created: paymentIds.length, paymentIds };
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
