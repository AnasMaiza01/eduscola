import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  PluginTransaction,
  ALL_YEARS,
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
  ScholarshipStatus,
  CreateReceiptSchema,
  ListReceiptsSchema,
  DeleteReceiptSchema,
  ReceiptResponse,
  CreateInvoiceSchema,
  UpdateInvoiceSchema,
  ListInvoicesSchema,
  InvoiceResponse,
  InvoiceStatus,
  zodMessage,
  StatsScopeSchema,
  withStatsTimeout,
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
  direction: string;
  currency: string;
  original_amount: number | null;
  exchange_rate: number | null;
  invoice_number: string | null;
  reference: string | null;
  deleted_at: string | null;
  academic_year_id: string | null;
  template_fields: Record<string, string> | null;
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
  percentage: number | null;
  status: ScholarshipStatus;
  created_at: string;
  updated_at: string;
}

interface ReceiptRow {
  /** Only present on rows read through the charge join (the receipts ledger). */
  direction?: string;
  id: string;
  payment_id: string;
  student_id: string;
  amount: number;
  received_on: string;
  method: string;
  reference: string | null;
  note: string | null;
  receipt_number: string;
  created_at: string;
}

interface InvoiceRow {
  id: string;
  student_id: string;
  invoice_number: string;
  total: number;
  issued_on: string;
  due_date: string | null;
  status: InvoiceStatus;
  notes: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

interface InvoiceItemRow {
  id: string;
  invoice_id: string;
  description: string;
  amount: number;
  payment_id: string | null;
  position: number;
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
  payment_method, direction, currency, original_amount::float8 AS original_amount, exchange_rate::float8 AS exchange_rate, invoice_number, reference, deleted_at::text AS deleted_at,
  academic_year_id::text AS academic_year_id, template_fields, created_at, updated_at`;

const SCHOLARSHIP_COLUMNS = `id, student_id, amount::float8 AS amount,
  academic_year_id::text AS academic_year_id, description, type, provider,
  start_date::text AS start_date, end_date::text AS end_date,
  percentage::float8 AS percentage, status, created_at, updated_at`;

const RECEIPT_COLUMNS = `id, payment_id, student_id, amount::float8 AS amount,
  received_on::text AS received_on, method, reference, note, receipt_number, created_at`;

/** The same columns qualified for the `payments__receipt r` alias used by listReceipts' join. */
const RECEIPT_COLUMNS_R = `r.id, r.payment_id, r.student_id, r.amount::float8 AS amount,
  r.received_on::text AS received_on, r.method, r.reference, r.note, r.receipt_number, r.created_at`;

const INVOICE_COLUMNS = `id, student_id, invoice_number, total::float8 AS total,
  issued_on::text AS issued_on, due_date::text AS due_date, status, notes,
  deleted_at::text AS deleted_at, created_at, updated_at`;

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
    const sres = await ctx.request('students', 'getBasics', 1, { ids: rows.map((r) => r.student_id) });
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
    direction: (r.direction === 'out' ? 'out' : 'in') as PaymentResponse['direction'],
    currency: (r.currency === 'EUR' || r.currency === 'USD' ? r.currency : 'TND') as PaymentResponse['currency'],
    originalAmount: r.original_amount ?? null,
    exchangeRate: r.exchange_rate ?? null,
    invoiceNumber: r.invoice_number,
    reference: r.reference,
    deletedAt: r.deleted_at,
    academicYearId: r.academic_year_id ?? null,
    templateFields: r.template_fields ?? {},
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
    percentage: r.percentage,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapReceipt(r: ReceiptRow, studentName: string | null): ReceiptResponse {
  return {
    id: r.id,
    paymentId: r.payment_id,
    studentId: r.student_id,
    studentName,
    amount: r.amount,
    receivedOn: r.received_on,
    method: r.method as ReceiptResponse['method'],
    reference: r.reference,
    note: r.note,
    receiptNumber: r.receipt_number,
    direction: r.direction === 'out' ? 'out' : undefined,
    createdAt: r.created_at,
  };
}

/**
 * Re-derive a charge's settlement state from its receipts and write it back.
 * The ONLY place `status`/`payment_date` change once receipts exist — a manual
 * markPaid on a charge that has any receipt would put the two out of step, and
 * a badge that disagrees with the ledger is worse than no badge.
 *
 * `cancelled` is never overwritten: a waived fee stays waived even if a receipt
 * was recorded against it before the waiver (that money is a refund question,
 * not a status question, and silently un-cancelling would hide it).
 */
async function syncChargeStatus(t: { query<T>(sql: string, params?: unknown[]): Promise<T[]> }, paymentId: string): Promise<void> {
  await t.query(
    `UPDATE payments__payment p
        SET status = CASE
              WHEN p.status = 'cancelled' THEN 'cancelled'
              WHEN r.paid >= p.amount THEN 'paid'
              WHEN r.paid > 0 THEN 'partial'
              WHEN p.due_date < CURRENT_DATE THEN 'overdue'
              ELSE 'unpaid'
            END,
            payment_date = CASE WHEN r.paid >= p.amount THEN COALESCE(r.last_on, CURRENT_DATE) ELSE NULL END,
            updated_at = now()
       FROM (SELECT COALESCE(SUM(amount), 0)::numeric AS paid, MAX(received_on) AS last_on
               FROM payments__receipt WHERE payment_id = $1) r
      WHERE p.id = $1`,
    [paymentId],
  );
}

/**
 * What a student's ACTIVE awards actually discount, given the fees they carry.
 *
 * A `full` award clears the whole outstanding amount and a `percentage` one
 * takes its share of it — neither can be resolved to a number when the award is
 * granted, because the fees it applies to are not all known yet. A flat
 * `amount` is used as-is. The total is capped at what is owed: a discount
 * larger than the bill is a credit note, which this module does not model, and
 * letting it through would produce a negative balance that every roll-up above
 * silently inherits.
 */
async function scholarshipDiscount(
  ctx: PluginExecutionContext,
  studentId: string,
  academicYearId: string | null,
  outstanding: number,
): Promise<number> {
  const params: unknown[] = [studentId];
  let yearFilter = '';
  if (academicYearId) { params.push(academicYearId); yearFilter = ` AND academic_year_id = $${params.length}`; }
  const rows = await ctx.db.query<{ amount: number; percentage: number | null; type: ScholarshipType }>(
    `SELECT amount::float8 AS amount, percentage::float8 AS percentage, type
       FROM payments__scholarship
      WHERE student_id = $1${yearFilter} AND status = 'active'`,
    params,
  );
  let discount = 0;
  for (const s of rows) {
    if (s.type === 'full') discount += outstanding;
    else if (s.percentage != null) discount += (s.percentage / 100) * outstanding;
    else discount += Number(s.amount ?? 0);
  }
  return Math.round(Math.min(discount, outstanding) * 100) / 100;
}

/**
 * Retry a transaction that mints a document number when it loses the race for
 * one. `nextDocumentNumber` reads MAX()+1, so two cashiers recording receipts at
 * the same moment compute the SAME number and the unique index rejects the
 * loser — correct, but the loser sees a crash for something the system can just
 * redo. The retry re-reads MAX() inside a fresh transaction; anything that is
 * not a duplicate-number violation propagates untouched.
 *
 * A sequence would avoid the race, but numbering restarts per YEAR and per
 * tenant schema, which a single sequence cannot express.
 */
async function withNumberRetry<T>(run: () => Promise<T>, attempts = 4): Promise<T> {
  for (let i = 1; ; i += 1) {
    try {
      return await run();
    } catch (err) {
      const msg = String((err as Error)?.message ?? err);
      const isDuplicateNumber = /uniq_payments__(receipt|invoice)_number|duplicate key/i.test(msg);
      if (!isDuplicateNumber || i >= attempts) throw err;
    }
  }
}

/**
 * `PREFIX-YYYY-000001`, sequential per tenant per CALENDAR year. Races are handled by
 * withNumberRetry.
 *
 * The count runs over EVERY academic year (`inYear(ALL_YEARS)`): an academic year spans two
 * calendar years, so with a schema per academic year two schemas would otherwise both mint
 * REC-2026-000001, and each schema's unique index only sees its own rows. The advisory lock
 * serialises concurrent writers across those schemas, which the per-schema index cannot.
 */
async function nextDocumentNumber(
  t: PluginTransaction,
  table: 'payments__receipt' | 'payments__invoice',
  column: 'receipt_number' | 'invoice_number',
  prefix: string,
): Promise<string> {
  const year = new Date().getFullYear();
  const rows = await t.inYear(ALL_YEARS, async () => {
    await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`docnum:${table}:${prefix}:${year}:${(await t.query<{ s: string }>('SELECT (current_schemas(false))[1] AS s'))[0]?.s}`]);
    return t.query<{ n: number }>(
      `SELECT COALESCE(MAX(NULLIF(regexp_replace(${column}, '^.*-', ''), '')::int), 0) + 1 AS n
         FROM ${table} WHERE ${column} LIKE $1`,
      [`${prefix}-${year}-%`],
    );
  });
  return `${prefix}-${year}-${String(rows[0]?.n ?? 1).padStart(6, '0')}`;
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
      { type: 'payments.receipt.recorded', version: 1 },
      { type: 'payments.invoice.created', version: 1 },
      { type: 'payments.invoice.updated', version: 1 },
      { type: 'payments.payment.due-soon', version: 1 },
      { type: 'payments.payment.overdue', version: 1 },
      { type: 'payments.scholarship.set', version: 1 },
      { type: 'payments.scholarship.removed', version: 1 },
    ],
    subscribes: ['payments.payment.created.v1', 'platform.day.started.v1'],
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
      { operation: 'statsFinance', version: 1 },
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
      { operation: 'listReceipts', version: 1 },
      { operation: 'createReceipt', version: 1 },
      { operation: 'deleteReceipt', version: 1 },
      { operation: 'getSettlement', version: 1 },
      { operation: 'listInvoices', version: 1 },
      { operation: 'getInvoiceById', version: 1 },
      { operation: 'createInvoice', version: 1 },
      { operation: 'updateInvoice', version: 1 },
      { operation: 'deleteInvoice', version: 1 },
    ],
    entitlement: 'payments',
    marketplace: {
      displayName: 'Payments',
      description: 'Manage student payments, invoices, receipts and fee templates.',
      category: 'finance',
      subscriptionFeature: 'student-payments',
    },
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
      {
        // A proportional award ("50% of tuition") cannot be stored as a flat
        // amount at grant time — the fees it discounts are not all known yet,
        // and a figure derived once goes stale the moment a fee is added.
        // `status` lets an award be suspended without destroying the record.
        id: '0011_scholarship_percentage_status',
        up: `
          ALTER TABLE payments__scholarship
            ADD COLUMN IF NOT EXISTS percentage NUMERIC,
            ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';`,
        down: `
          ALTER TABLE payments__scholarship
            DROP COLUMN IF EXISTS percentage,
            DROP COLUMN IF EXISTS status;`,
      },
      {
        /**
         * The receipt ledger — money actually received against a charge.
         * Before this, `payments__payment.status = 'partial'` recorded THAT a
         * fee was part-settled but not how much, so nothing could report what
         * the school had actually collected.
         *
         * No FK to students (cross-plugin refs are never FKs here), but a real
         * FK to the charge: a receipt without its charge is meaningless, and
         * charges are soft-deleted, so nothing legitimately orphans a receipt.
         */
        id: '0012_receipt',
        up: `
          CREATE TABLE IF NOT EXISTS payments__receipt (
            id             BIGSERIAL PRIMARY KEY,
            payment_id     BIGINT NOT NULL REFERENCES payments__payment(id) ON DELETE CASCADE,
            student_id     TEXT NOT NULL,
            amount         NUMERIC NOT NULL CHECK (amount > 0),
            received_on    DATE NOT NULL DEFAULT CURRENT_DATE,
            method         TEXT NOT NULL DEFAULT 'cash',
            reference      TEXT,
            note           TEXT,
            receipt_number TEXT NOT NULL,
            created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS idx_payments__receipt_payment ON payments__receipt (payment_id);
          CREATE INDEX IF NOT EXISTS idx_payments__receipt_student ON payments__receipt (student_id);
          CREATE INDEX IF NOT EXISTS idx_payments__receipt_date ON payments__receipt (received_on);
          CREATE UNIQUE INDEX IF NOT EXISTS uniq_payments__receipt_number ON payments__receipt (receipt_number);`,
        down: `DROP TABLE IF EXISTS payments__receipt;`,
      },
      {
        /**
         * Multi-line invoices. `payments__payment.invoice_number` numbers ONE
         * charge and can never render more than one line, so a bill listing
         * "tuition + lab + library" needs its own entity.
         *
         * Items live in their own table rather than a JSONB blob because a line
         * REFERENCES the charge it bills (`payment_id`), which is what lets
         * marking an invoice paid settle the real charges; a blob would make
         * that reference unqueryable.
         */
        id: '0013_invoice',
        up: `
          CREATE TABLE IF NOT EXISTS payments__invoice (
            id             BIGSERIAL PRIMARY KEY,
            student_id     TEXT NOT NULL,
            invoice_number TEXT NOT NULL,
            total          NUMERIC NOT NULL DEFAULT 0,
            issued_on      DATE NOT NULL DEFAULT CURRENT_DATE,
            due_date       DATE,
            status         TEXT NOT NULL DEFAULT 'draft',
            notes          TEXT,
            deleted_at     TIMESTAMPTZ,
            created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE UNIQUE INDEX IF NOT EXISTS uniq_payments__invoice_number ON payments__invoice (invoice_number);
          CREATE INDEX IF NOT EXISTS idx_payments__invoice_student ON payments__invoice (student_id);
          CREATE TABLE IF NOT EXISTS payments__invoice_item (
            id          BIGSERIAL PRIMARY KEY,
            invoice_id  BIGINT NOT NULL REFERENCES payments__invoice(id) ON DELETE CASCADE,
            description TEXT NOT NULL,
            amount      NUMERIC NOT NULL,
            payment_id  BIGINT REFERENCES payments__payment(id) ON DELETE SET NULL,
            position    INT NOT NULL DEFAULT 0
          );
          CREATE INDEX IF NOT EXISTS idx_payments__invoice_item_invoice ON payments__invoice_item (invoice_id);`,
        down: `
          DROP TABLE IF EXISTS payments__invoice_item;
          DROP TABLE IF EXISTS payments__invoice;`,
      },
      {
        // Values for the CUSTOM placeholders of the school's own receipt /
        // invoice template ({{cashierName}} and the like — tokens the platform
        // has no data for). The Finances "Record payment" modal generates one
        // input per such token from the selected template; stored here and
        // merged into the document at render time with the lowest precedence.
        id: '0014_template_fields',
        up: `ALTER TABLE payments__payment ADD COLUMN IF NOT EXISTS template_fields JSONB NOT NULL DEFAULT '{}'::jsonb;`,
        down: `ALTER TABLE payments__payment DROP COLUMN IF EXISTS template_fields;`,
      },
      {
        // Feedback #501 — Règlement: Encaissement ('in', every existing row) or
        // Décaissement ('out', a refund paid back to the student).
        id: '0015_direction',
        up: `ALTER TABLE payments__payment ADD COLUMN IF NOT EXISTS direction TEXT NOT NULL DEFAULT 'in';`,
        down: `ALTER TABLE payments__payment DROP COLUMN IF EXISTS direction;`,
      },
      {
        // Feedback #498 — DT / Euro / Dollar. `amount` stays the DT value so no roll-up changes;
        // the foreign amount and the rate it was converted at are kept for the receipt.
        id: '0016_currency',
        up: `
          ALTER TABLE payments__payment ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'TND';
          ALTER TABLE payments__payment ADD COLUMN IF NOT EXISTS original_amount NUMERIC;
          ALTER TABLE payments__payment ADD COLUMN IF NOT EXISTS exchange_rate NUMERIC;`,
        down: `ALTER TABLE payments__payment DROP COLUMN IF EXISTS currency, DROP COLUMN IF EXISTS original_amount, DROP COLUMN IF EXISTS exchange_rate;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    /**
     * Statistics: the payments ledger of one academic year. Same definitions as
     * getSummary / getBalance, so the figures never disagree with a student's
     * balance or the finance dashboard:
     *   billed      = Σ amount of incoming, non-cancelled charges
     *   collected   = a 'paid' charge in full, otherwise its receipts (capped at the charge)
     *   outstanding = Σ max(amount − receipts, 0) over unsettled charges   (= getSummary.totalDue)
     * so billed = collected + outstanding. Refunds (direction 'out', paid) are
     * reported beside collected, never folded into "billed". A 'partial' charge
     * with no receipt has an unknown paid share: it stays fully outstanding and
     * is counted in `partialWithoutReceipts` so the gap is visible.
     * Charges of demo students (`exclude.studentIds`) are left out. This is the
     * payments ledger only — the legacy imported students__student.total_due /
     * total_paid figures are a different source and are not mixed in.
     */
    reg.onRequest('statsFinance', 1, async (payload, ctx) => withStatsTimeout(ctx, async (db) => {
      const scope = StatsScopeSchema.parse(payload ?? {});
      const params = [scope.academicYearId, scope.exclude.studentIds];
      const charge = `WITH charge AS (
          SELECT p.amount::float8 AS amount, p.status, p.due_date, p.payment_date, p.fee_type,
                 COALESCE((SELECT SUM(r.amount) FROM payments__receipt r WHERE r.payment_id = p.id), 0)::float8 AS received
            FROM payments__payment p
           WHERE p.${LIVE} AND p.direction = 'in' AND p.status <> 'cancelled'
             AND p.academic_year_id = $1 AND NOT (p.student_id = ANY($2::text[]))
        ), c AS (
          SELECT *, CASE WHEN status = 'paid' THEN amount ELSE LEAST(received, amount) END AS collected,
                    CASE WHEN status = 'paid' THEN 0 ELSE GREATEST(amount - received, 0) END AS outstanding
            FROM charge
        )`;
      const totals = await db.query<{
        billed: number; collected: number; outstanding: number; charges: number;
        overdue_amount: number; overdue_count: number; partial_without_receipts: number;
      }>(
        `${charge} SELECT COALESCE(SUM(amount), 0)::float8 AS billed,
                          COALESCE(SUM(collected), 0)::float8 AS collected,
                          COALESCE(SUM(outstanding), 0)::float8 AS outstanding,
                          count(*)::int AS charges,
                          COALESCE(SUM(outstanding) FILTER (WHERE status <> 'paid' AND due_date < CURRENT_DATE), 0)::float8 AS overdue_amount,
                          count(*) FILTER (WHERE status <> 'paid' AND due_date < CURRENT_DATE AND outstanding > 0)::int AS overdue_count,
                          count(*) FILTER (WHERE status = 'partial' AND received = 0)::int AS partial_without_receipts
                     FROM c`,
        params,
      );
      const refunds = await db.query<{ refunded: number }>(
        `SELECT COALESCE(SUM(amount), 0)::float8 AS refunded FROM payments__payment
          WHERE ${LIVE} AND direction = 'out' AND status = 'paid' AND academic_year_id = $1 AND NOT (student_id = ANY($2::text[]))`,
        params,
      );
      const byFeeType = await db.query<{ feeType: string; billed: number; collected: number; outstanding: number }>(
        `${charge} SELECT COALESCE(fee_type, 'other') AS "feeType", SUM(amount)::float8 AS billed,
                          SUM(collected)::float8 AS collected, SUM(outstanding)::float8 AS outstanding
                     FROM c GROUP BY 1 ORDER BY billed DESC`,
        params,
      );
      // Billed by the month a charge falls due; collected by the month money
      // arrived — the payment date of a paid charge, the receipt date otherwise.
      const byMonth = await db.query<{ month: string; billed: number; collected: number }>(
        `WITH live AS (
            SELECT p.id, p.amount::float8 AS amount, p.status, p.due_date, p.payment_date
              FROM payments__payment p
             WHERE p.${LIVE} AND p.direction = 'in' AND p.status <> 'cancelled'
               AND p.academic_year_id = $1 AND NOT (p.student_id = ANY($2::text[]))
          ), moves AS (
            SELECT to_char(due_date, 'YYYY-MM') AS month, amount AS billed, 0::float8 AS collected FROM live WHERE due_date IS NOT NULL
            UNION ALL
            SELECT to_char(COALESCE(payment_date, due_date), 'YYYY-MM'), 0, amount FROM live WHERE status = 'paid'
            UNION ALL
            SELECT to_char(r.received_on, 'YYYY-MM'), 0, r.amount::float8
              FROM payments__receipt r JOIN live l ON l.id = r.payment_id WHERE l.status <> 'paid'
          )
          SELECT month, SUM(billed)::float8 AS billed, SUM(collected)::float8 AS collected
            FROM moves WHERE month IS NOT NULL GROUP BY month ORDER BY month`,
        params,
      );
      const t = totals[0];
      return {
        billed: t?.billed ?? 0,
        collected: t?.collected ?? 0,
        outstanding: t?.outstanding ?? 0,
        charges: t?.charges ?? 0,
        overdue: { amount: t?.overdue_amount ?? 0, count: t?.overdue_count ?? 0 },
        partialWithoutReceipts: t?.partial_without_receipts ?? 0,
        refunded: refunds[0]?.refunded ?? 0,
        byFeeType,
        byMonth,
      };
    }));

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
      // Recording a payment settles it in the same step: a receipt for the full
      // amount, so the status becomes 'paid' through the one path that derives it
      // (feedback #501). A refund (Décaissement) is always settled.
      const settle = p.settle === true || p.direction === 'out';
      // A foreign-currency payment is stored at its DT value; the original amount and the
      // rate stay on the row. Derived here, so the two can never disagree with `amount`.
      if (p.currency !== 'TND' && (!p.originalAmount || !p.exchangeRate)) {
        throw new Error('originalAmount and exchangeRate are required for a payment in ' + p.currency);
      }
      const foreign = p.currency !== 'TND';
      const amountDt = foreign ? Math.round((p.originalAmount as number) * (p.exchangeRate as number) * 100) / 100 : p.amount;
      if (!(amountDt > 0)) throw new Error('amount must be greater than 0');
      let id: string;
      try {
        id = await withNumberRetry(() => ctx.tx(async (t) => {
          const rows = await t.query<{ id: string }>(
            `INSERT INTO payments__payment (student_id, amount, due_date, status, description, fee_type, payment_method, direction, reference, invoice_number, academic_year_id, template_fields, currency, original_amount, exchange_rate)
             VALUES ($1,$2,$3::date,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15) RETURNING id`,
            [
              p.studentId,
              amountDt,
              p.dueDate,
              p.status,
              p.description?.trim() ?? null,
              p.feeType,
              p.paymentMethod,
              p.direction,
              p.reference?.trim() ?? null,
              p.invoiceNumber?.trim() ?? null,
              academicYearId,
              JSON.stringify(p.templateFields ?? {}),
              p.currency,
              foreign ? p.originalAmount : null,
              foreign ? p.exchangeRate : null,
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
          if (settle) {
            const receiptNumber = await nextDocumentNumber(t, 'payments__receipt', 'receipt_number', 'REC');
            await t.query(
              `INSERT INTO payments__receipt (payment_id, student_id, amount, received_on, method, reference, receipt_number)
               VALUES ($1,$2,$3,CURRENT_DATE,$4,$5,$6)`,
              [rows[0].id, p.studentId, amountDt, p.paymentMethod, p.reference?.trim() ?? null, receiptNumber],
            );
            await syncChargeStatus(t, rows[0].id);
          }
          t.emit('payments.payment.created', 1, { id: rows[0].id, studentId: p.studentId, amount: amountDt, direction: p.direction });
          return rows[0].id;
        }));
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

    /**
     * Once a day (core publishes `platform.day.started`): announce the fees due within 3 days and
     * those whose date has just passed. The past window is a week, so a server that was down catches
     * up, and turning this on does not bring up years of old debts. Announcing the same fee again is
     * harmless: the notifications plugin tells a student once per fee and date.
     */
    reg.onEvent('platform.day.started', 1, async (_payload, ctx) => {
      const rows = await ctx.db.query<{ id: string; student_id: string; due_date: string; late: boolean; owed: number }>(
        `SELECT * FROM (
           SELECT p.id, p.student_id, p.due_date::text AS due_date, p.due_date < CURRENT_DATE AS late,
                  (p.amount - COALESCE((SELECT SUM(r.amount) FROM payments__receipt r WHERE r.payment_id = p.id), 0))::float8 AS owed
             FROM payments__payment p
            WHERE p.${LIVE} AND p.direction = 'in' AND p.status NOT IN ('paid', 'cancelled')
              AND p.due_date BETWEEN CURRENT_DATE - 7 AND CURRENT_DATE + 3
         ) due WHERE owed > 0 ORDER BY due_date, id`,
      );
      if (!rows.length) return;
      // A scholarship lowers the total owed, not one fee: a student who owes nothing is never reminded.
      const balances = new Map<string, number>();
      for (const studentId of new Set(rows.map((r) => r.student_id))) {
        const res = await ctx.request('payments', 'getBalance', 1, { studentId });
        if (res.ok) balances.set(studentId, Number((res.payload as { balance?: { balance?: number } }).balance?.balance ?? 0));
      }
      const due = rows.filter((r) => (balances.get(r.student_id) ?? 0) > 0);
      if (!due.length) return;
      await ctx.tx(async (t) => {
        for (const r of due) {
          t.emit(r.late ? 'payments.payment.overdue' : 'payments.payment.due-soon', 1, {
            id: String(r.id), studentId: r.student_id, dueDate: r.due_date,
            amount: Math.min(Math.round(r.owed * 100) / 100, balances.get(r.student_id)!),
          });
        }
      });
      ctx.logger.info('fee reminders announced', { count: due.length });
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
      // A refund (Décaissement) is money going back out, never a fee the student owes.
      where.push("direction = 'in'");
      const whereSql = 'WHERE ' + where.join(' AND ');
      // Same definition of "due" as getBalance: the UNSETTLED part of each
      // charge, net of receipts. The two are read side by side (a student's
      // balance next to the tenant roll-up) and must never disagree.
      const rows = await ctx.db.query<{ total_due: number; total_paid: number; total_received: number; overdue_count: number }>(
        `WITH charge AS (
           SELECT p.id, p.amount, p.status, p.due_date,
                  COALESCE((SELECT SUM(r.amount) FROM payments__receipt r WHERE r.payment_id = p.id), 0) AS received
             FROM payments__payment p ${whereSql}
         )
         SELECT
           COALESCE(SUM(CASE WHEN status = 'paid' THEN 0 ELSE GREATEST(amount - received, 0) END)
                    FILTER (WHERE status <> 'cancelled'), 0)::float8 AS total_due,
           COALESCE(SUM(amount) FILTER (WHERE status = 'paid'), 0)::float8 AS total_paid,
           COALESCE(SUM(received) FILTER (WHERE status <> 'cancelled'), 0)::float8 AS total_received,
           COUNT(*) FILTER (WHERE status NOT IN ('paid', 'cancelled') AND due_date < CURRENT_DATE)::int AS overdue_count
           FROM charge`,
        params,
      );
      const r = rows[0];
      return {
        summary: {
          totalDue: r?.total_due ?? 0,
          totalPaid: r?.total_paid ?? 0,
          totalReceived: r?.total_received ?? 0,
          overdueCount: r?.overdue_count ?? 0,
        },
      };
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
                COALESCE(SUM(CASE WHEN direction = 'out' THEN -amount ELSE amount END) FILTER (WHERE status IN ('paid','partial')), 0)::float8 AS collected,
                COUNT(*) FILTER (WHERE status IN ('paid','partial'))::int AS count
           FROM payments__payment ${where}
          GROUP BY payment_date
          ORDER BY payment_date ASC`,
        params,
      );
      const byFeeType = await ctx.db.query<{ fee_type: PaymentFeeType; collected: number; count: number }>(
        `SELECT fee_type,
                COALESCE(SUM(CASE WHEN direction = 'out' THEN -amount ELSE amount END) FILTER (WHERE status IN ('paid','partial')), 0)::float8 AS collected,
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
      /**
       * `total_due` nets out what has actually been RECEIVED against each
       * charge, not just the ones whose status reached 'paid'. Before the
       * receipt ledger existed there was nowhere to read that from, so a fee
       * settled 90% still counted as fully owed and every balance on the screen
       * overstated what the family owed.
       *
       * A charge already marked 'paid' contributes 0 REGARDLESS of its
       * receipts, and that short-circuit is load-bearing rather than an
       * optimisation: `markPaid` settles a charge without writing any receipt,
       * and every row settled before this ledger existed (the whole imported
       * iTeam history) has none. Netting those purely from receipts would
       * resurrect thousands of long-settled fees as outstanding debt.
       */
      const rows = await ctx.db.query<{ total_due: number; total_paid: number; total_received: number; overdue_count: number }>(
        `WITH charge AS (
           SELECT p.id, p.amount, p.status, p.due_date,
                  COALESCE((SELECT SUM(r.amount) FROM payments__receipt r WHERE r.payment_id = p.id), 0) AS received
             FROM payments__payment p
            WHERE p.${LIVE} AND p.direction = 'in' AND p.student_id = $1${yearFilter}
         )
         SELECT
           COALESCE(SUM(CASE WHEN status = 'paid' THEN 0 ELSE GREATEST(amount - received, 0) END)
                    FILTER (WHERE status <> 'cancelled'), 0)::float8 AS total_due,
           COALESCE(SUM(amount) FILTER (WHERE status = 'paid'), 0)::float8 AS total_paid,
           COALESCE(SUM(received) FILTER (WHERE status <> 'cancelled'), 0)::float8 AS total_received,
           COUNT(*) FILTER (WHERE status NOT IN ('paid', 'cancelled') AND due_date < CURRENT_DATE)::int AS overdue_count
           FROM charge`,
        params,
      );
      const r = rows[0] ?? { total_due: 0, total_paid: 0, total_received: 0, overdue_count: 0 };
      const scholarship = await scholarshipDiscount(ctx, studentId, academicYearId ?? null, r.total_due);
      const balance = Math.max(0, Math.round((r.total_due - scholarship) * 100) / 100);
      return {
        balance: {
          studentId,
          academicYearId: academicYearId ?? null,
          totalDue: r.total_due,
          totalPaid: r.total_paid,
          totalReceived: r.total_received,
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
        // amount 0 = clear the discount, whatever year it applied to — UNLESS a
        // percentage was supplied: a "50% of tuition" award legitimately carries
        // no flat amount, and treating it as a clear would silently discard it.
        if (p.amount <= 0 && !p.percentage) {
          const gone = await t.query('DELETE FROM payments__scholarship WHERE student_id = $1 RETURNING id', [p.studentId]);
          if (gone.length) t.emit('payments.scholarship.removed', 1, { studentId: p.studentId });
          return null;
        }
        const had = await t.query('SELECT 1 FROM payments__scholarship WHERE student_id = $1 LIMIT 1', [p.studentId]);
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
            ? `INSERT INTO payments__scholarship (student_id, amount, academic_year_id, description, type, provider, start_date, end_date, percentage, status)
               VALUES ($1,$2,$3,$4, COALESCE($5,'other'), $6, $7::date, $8::date, $13::numeric, COALESCE($15,'active'))
               ON CONFLICT (student_id) WHERE academic_year_id IS NULL
               DO UPDATE SET amount = EXCLUDED.amount,
                             description = CASE WHEN EXCLUDED.description IS NULL THEN payments__scholarship.description ELSE EXCLUDED.description END,
                             type = CASE WHEN $9::boolean THEN COALESCE($5,'other') ELSE payments__scholarship.type END,
                             provider = CASE WHEN $10::boolean THEN $6 ELSE payments__scholarship.provider END,
                             start_date = CASE WHEN $11::boolean THEN $7::date ELSE payments__scholarship.start_date END,
                             end_date = CASE WHEN $12::boolean THEN $8::date ELSE payments__scholarship.end_date END,
                             percentage = CASE WHEN $14::boolean THEN $13::numeric ELSE payments__scholarship.percentage END,
                             status = CASE WHEN $16::boolean THEN COALESCE($15,'active') ELSE payments__scholarship.status END,
                             updated_at = now()
               RETURNING id`
            : `INSERT INTO payments__scholarship (student_id, amount, academic_year_id, description, type, provider, start_date, end_date, percentage, status)
               VALUES ($1,$2,$3,$4, COALESCE($5,'other'), $6, $7::date, $8::date, $13::numeric, COALESCE($15,'active'))
               ON CONFLICT (student_id, academic_year_id)
               DO UPDATE SET amount = EXCLUDED.amount,
                             description = CASE WHEN EXCLUDED.description IS NULL THEN payments__scholarship.description ELSE EXCLUDED.description END,
                             type = CASE WHEN $9::boolean THEN COALESCE($5,'other') ELSE payments__scholarship.type END,
                             provider = CASE WHEN $10::boolean THEN $6 ELSE payments__scholarship.provider END,
                             start_date = CASE WHEN $11::boolean THEN $7::date ELSE payments__scholarship.start_date END,
                             end_date = CASE WHEN $12::boolean THEN $8::date ELSE payments__scholarship.end_date END,
                             percentage = CASE WHEN $14::boolean THEN $13::numeric ELSE payments__scholarship.percentage END,
                             status = CASE WHEN $16::boolean THEN COALESCE($15,'active') ELSE payments__scholarship.status END,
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
          p.percentage ?? null,
          p.percentage !== undefined,
          p.status ?? null,
          p.status !== undefined,
        ]);
        t.emit('payments.scholarship.set', 1, { studentId: p.studentId, isNew: !had.length });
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
        const gone = academicYearId
          ? await t.query('DELETE FROM payments__scholarship WHERE student_id = $1 AND academic_year_id = $2 RETURNING id', [studentId, academicYearId])
          : await t.query('DELETE FROM payments__scholarship WHERE student_id = $1 RETURNING id', [studentId]);
        if (gone.length) t.emit('payments.scholarship.removed', 1, { studentId });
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
                    amount         = COALESCE($3::numeric, amount),
                    -- Re-typing the DT amount of a foreign-currency charge makes it a plain DT charge:
                    -- the stored original amount and rate would no longer explain it.
                    currency        = CASE WHEN $3::numeric IS NOT NULL AND $3::numeric <> amount THEN 'TND' ELSE currency END,
                    original_amount = CASE WHEN $3::numeric IS NOT NULL AND $3::numeric <> amount THEN NULL ELSE original_amount END,
                    exchange_rate   = CASE WHEN $3::numeric IS NOT NULL AND $3::numeric <> amount THEN NULL ELSE exchange_rate END,
                    due_date       = COALESCE($4::date, due_date),
                    status         = COALESCE($5, status),
                    fee_type       = COALESCE($6, fee_type),
                    payment_method = COALESCE($7, payment_method),
                    invoice_number = COALESCE($8, invoice_number),
                    reference      = CASE WHEN $9::boolean THEN $10 ELSE reference END,
                    description    = CASE WHEN $11::boolean THEN $12 ELSE description END,
                    payment_date   = CASE WHEN $13::boolean THEN $14::date ELSE payment_date END,
                    academic_year_id = COALESCE($15, academic_year_id),
                    template_fields  = COALESCE($16::jsonb, template_fields),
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
              p.academicYearId ?? null,
              p.templateFields ? JSON.stringify(p.templateFields) : null,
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
        const before = (await t.query<{ status: string }>(`SELECT status FROM payments__payment WHERE id = $1 AND ${LIVE} FOR UPDATE`, [paymentId]))[0];
        const rows = await t.query<{ id: string; student_id: string; amount: number; direction: string }>(
          `UPDATE payments__payment
              SET status = $2, payment_date = COALESCE($3::date, CURRENT_DATE), updated_at = now()
            WHERE id = $1 AND ${LIVE}
            RETURNING id, student_id, amount::float8 AS amount, direction`,
          [paymentId, status, paymentDate ?? null],
        );
        if (!rows[0]) throw new Error('payment not found');
        t.emit('payments.payment.marked-paid', 1, {
          id: paymentId, status, studentId: rows[0].student_id, amount: rows[0].amount, direction: rows[0].direction,
          settled: status === 'paid' && before?.status !== 'paid',
        });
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

    // ---------------------------------------------------------- receipts ---

    /** One students.list call for a batch of receipts, deduped — same shape as resolvePayments. */
    const resolveReceipts = async (ctx: PluginExecutionContext, rows: ReceiptRow[]): Promise<ReceiptResponse[]> => {
      const names = new Map<string, string>();
      if (rows.length) {
        const sres = await ctx.request('students', 'getBasics', 1, { ids: rows.map((r) => r.student_id) });
        if (sres.ok) {
          for (const s of (sres.payload as { students?: Array<{ id: string; name: string }> }).students ?? []) {
            names.set(String(s.id), s.name);
          }
        }
      }
      return rows.map((r) => mapReceipt(r, names.get(String(r.student_id)) ?? null));
    };

    reg.onRequest('listReceipts', 1, async (payload, ctx) => {
      const parsed = ListReceiptsSchema.safeParse(payload ?? {});
      if (!parsed.success) throw new Error(zodMessage(parsed.error, 'invalid receipt filters'));
      const f = parsed.data;
      const where: string[] = [];
      const params: unknown[] = [];
      if (f.paymentId) { params.push(f.paymentId); where.push(`r.payment_id = $${params.length}`); }
      if (f.studentId) { params.push(f.studentId); where.push(`r.student_id = $${params.length}`); }
      if (f.method) { params.push(f.method); where.push(`r.method = $${params.length}`); }
      if (f.from) { params.push(f.from); where.push(`r.received_on >= $${params.length}::date`); }
      if (f.to) { params.push(f.to); where.push(`r.received_on <= $${params.length}::date`); }
      // Receipts of a SOFT-DELETED charge are hidden, like every other read
      // path in this plugin. The FK cascade only fires on a hard delete, so
      // without this join a deleted fee's money stayed visible in the till
      // ledger while the fee itself was gone from every other screen.
      const rows = await ctx.db.query<ReceiptRow>(
        `SELECT ${RECEIPT_COLUMNS_R}, p.direction AS direction
           FROM payments__receipt r
           JOIN payments__payment p ON p.id = r.payment_id AND p.${LIVE}
          ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
          ORDER BY r.received_on DESC, r.id DESC`,
        params,
      );
      return { receipts: await resolveReceipts(ctx, rows) };
    });

    /**
     * Record money received against a charge. Refuses to over-settle: the sum of
     * a charge's receipts may not exceed its amount. Without that guard a typo
     * turns into a negative balance that every downstream total silently
     * inherits, and a refund (which this module does not model) is the only way
     * back out.
     */
    reg.onRequest('createReceipt', 1, async (payload, ctx) => {
      const parsed = CreateReceiptSchema.safeParse(payload);
      if (!parsed.success) throw new Error(zodMessage(parsed.error, 'paymentId and a positive amount are required'));
      const p = parsed.data;
      const id = await withNumberRetry(() => ctx.tx(async (t) => {
        const charge = (
          await t.query<{ id: string; student_id: string; amount: number; status: PaymentStatus; direction: string }>(
            `SELECT id, student_id, amount::float8 AS amount, status, direction FROM payments__payment
              WHERE id = $1 AND ${LIVE} FOR UPDATE`,
            [p.paymentId],
          )
        )[0];
        if (!charge) throw new Error('payment not found');
        if (charge.status === 'cancelled') throw new Error('this fee was cancelled — no payment can be recorded against it');
        // A charge settled by `markPaid` carries no receipts, so `remaining`
        // below would compute as the FULL amount and let money be recorded
        // against an already-settled fee — which then re-derives the status
        // from paid back down to partial, looking exactly like corruption.
        // Refusing is explicit; correcting a wrongly-settled fee means changing
        // its status first, deliberately.
        if (charge.status === 'paid') throw new Error('this fee is already settled — reopen it before recording another payment');
        const paid = Number(
          (await t.query<{ s: number }>(
            `SELECT COALESCE(SUM(amount), 0)::float8 AS s FROM payments__receipt WHERE payment_id = $1`,
            [p.paymentId],
          ))[0]?.s ?? 0,
        );
        const remaining = Math.round((charge.amount - paid) * 100) / 100;
        if (p.amount > remaining) {
          throw new Error(`amount exceeds the ${remaining.toFixed(2)} still outstanding on this fee`);
        }
        const receiptNumber = await nextDocumentNumber(t, 'payments__receipt', 'receipt_number', 'REC');
        const rows = await t.query<{ id: string }>(
          `INSERT INTO payments__receipt (payment_id, student_id, amount, received_on, method, reference, note, receipt_number)
           VALUES ($1,$2,$3,COALESCE($4::date, CURRENT_DATE),$5,$6,$7,$8) RETURNING id`,
          [p.paymentId, charge.student_id, p.amount, p.receivedOn ?? null, p.method, p.reference ?? null, p.note ?? null, receiptNumber],
        );
        await syncChargeStatus(t, p.paymentId);
        t.emit('payments.receipt.recorded', 1, { id: rows[0].id, paymentId: p.paymentId, amount: p.amount, studentId: charge.student_id, direction: charge.direction, receiptNumber });
        return rows[0].id;
      }));
      const row = (await ctx.db.query<ReceiptRow>(`SELECT ${RECEIPT_COLUMNS} FROM payments__receipt WHERE id = $1`, [id]))[0];
      ctx.logger.info('receipt recorded', { id, paymentId: p.paymentId, amount: p.amount });
      return { receipt: (await resolveReceipts(ctx, [row]))[0] };
    });

    /**
     * Hard delete — a receipt is a correction target, not an audit record (the
     * audit plugin already records who did it). Deleting one re-derives the
     * charge's status, so reversing a mistyped receipt cannot leave a fee
     * stuck on 'paid'.
     */
    reg.onRequest('deleteReceipt', 1, async (payload, ctx) => {
      const parsed = DeleteReceiptSchema.safeParse(payload);
      if (!parsed.success) throw new Error('id is required');
      const deleted = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string; payment_id: string }>(
          `DELETE FROM payments__receipt WHERE id = $1 RETURNING id, payment_id`,
          [parsed.data.id],
        );
        if (!rows[0]) throw new Error('receipt not found');
        await syncChargeStatus(t, rows[0].payment_id);
        return rows[0];
      });
      ctx.logger.info('receipt deleted', { id: deleted.id });
      return { id: deleted.id, deleted: true };
    });

    /** A charge plus every receipt against it — what the Paiements tab expands into. */
    reg.onRequest('getSettlement', 1, async (payload, ctx) => {
      const paymentId = String((payload as { paymentId?: unknown }).paymentId ?? '').trim();
      if (!paymentId) throw new Error('paymentId is required');
      const charge = (
        await ctx.db.query<{ amount: number; status: PaymentStatus }>(
          `SELECT amount::float8 AS amount, status FROM payments__payment WHERE id = $1 AND ${LIVE}`,
          [paymentId],
        )
      )[0];
      if (!charge) throw new Error('payment not found');
      const rows = await ctx.db.query<ReceiptRow>(
        `SELECT ${RECEIPT_COLUMNS} FROM payments__receipt WHERE payment_id = $1 ORDER BY received_on, id`,
        [paymentId],
      );
      const amountPaid = Math.round(rows.reduce((s, r) => s + Number(r.amount), 0) * 100) / 100;
      return {
        settlement: {
          paymentId,
          amount: charge.amount,
          amountPaid,
          remaining: Math.max(0, Math.round((charge.amount - amountPaid) * 100) / 100),
          status: charge.status,
          receipts: await resolveReceipts(ctx, rows),
        },
      };
    });

    // ---------------------------------------------------------- invoices ---

    const loadInvoices = async (ctx: PluginExecutionContext, rows: InvoiceRow[]): Promise<InvoiceResponse[]> => {
      if (!rows.length) return [];
      const items = await ctx.db.query<InvoiceItemRow>(
        `SELECT id, invoice_id, description, amount::float8 AS amount, payment_id, position
           FROM payments__invoice_item WHERE invoice_id = ANY($1::bigint[]) ORDER BY invoice_id, position, id`,
        [rows.map((r) => r.id)],
      );
      const names = new Map<string, string>();
      const sres = await ctx.request('students', 'getBasics', 1, { ids: rows.map((r) => r.student_id) });
      if (sres.ok) {
        for (const s of (sres.payload as { students?: Array<{ id: string; name: string }> }).students ?? []) {
          names.set(String(s.id), s.name);
        }
      }
      return rows.map((r) => ({
        id: r.id,
        studentId: r.student_id,
        studentName: names.get(String(r.student_id)) ?? null,
        invoiceNumber: r.invoice_number,
        items: items
          .filter((i) => String(i.invoice_id) === String(r.id))
          .map((i) => ({ id: i.id, description: i.description, amount: i.amount, paymentId: i.payment_id })),
        total: r.total,
        issuedOn: r.issued_on,
        dueDate: r.due_date,
        status: r.status,
        notes: r.notes,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
    };

    /** Replace an invoice's lines and recompute its total, inside the caller's tx. */
    const writeItems = async (
      t: { query<T>(sql: string, params?: unknown[]): Promise<T[]> },
      invoiceId: string,
      items: Array<{ description: string; amount: number; paymentId?: string | null }>,
    ): Promise<number> => {
      await t.query(`DELETE FROM payments__invoice_item WHERE invoice_id = $1`, [invoiceId]);
      let position = 0;
      for (const item of items) {
        await t.query(
          `INSERT INTO payments__invoice_item (invoice_id, description, amount, payment_id, position)
           VALUES ($1,$2,$3,$4,$5)`,
          [invoiceId, item.description.trim(), item.amount, item.paymentId ?? null, position++],
        );
      }
      const total = Math.round(items.reduce((s, i) => s + Number(i.amount), 0) * 100) / 100;
      await t.query(`UPDATE payments__invoice SET total = $2, updated_at = now() WHERE id = $1`, [invoiceId, total]);
      return total;
    };

    reg.onRequest('listInvoices', 1, async (payload, ctx) => {
      const parsed = ListInvoicesSchema.safeParse(payload ?? {});
      if (!parsed.success) throw new Error(zodMessage(parsed.error, 'invalid invoice filters'));
      const where = [LIVE];
      const params: unknown[] = [];
      if (parsed.data.studentId) { params.push(parsed.data.studentId); where.push(`student_id = $${params.length}`); }
      if (parsed.data.status) { params.push(parsed.data.status); where.push(`status = $${params.length}`); }
      const rows = await ctx.db.query<InvoiceRow>(
        `SELECT ${INVOICE_COLUMNS} FROM payments__invoice WHERE ${where.join(' AND ')} ORDER BY issued_on DESC, id DESC`,
        params,
      );
      return { invoices: await loadInvoices(ctx, rows) };
    });

    reg.onRequest('getInvoiceById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<InvoiceRow>(
        `SELECT ${INVOICE_COLUMNS} FROM payments__invoice WHERE id = $1 AND ${LIVE}`,
        [id],
      );
      if (!rows[0]) throw new Error('invoice not found');
      return { invoice: (await loadInvoices(ctx, rows))[0] };
    });

    reg.onRequest('createInvoice', 1, async (payload, ctx) => {
      const parsed = CreateInvoiceSchema.safeParse(payload);
      if (!parsed.success) throw new Error(zodMessage(parsed.error, 'studentId and at least one line item are required'));
      const p = parsed.data;
      // Same best-effort existence check the charge path already does: a typo'd
      // studentId would otherwise bill a student who does not exist.
      const sres = await ctx.request('students', 'get', 1, { id: p.studentId });
      if (!sres.ok) throw new Error('student not found');
      const id = await withNumberRetry(() => ctx.tx(async (t) => {
        const invoiceNumber = await nextDocumentNumber(t, 'payments__invoice', 'invoice_number', 'FAC');
        const rows = await t.query<{ id: string }>(
          `INSERT INTO payments__invoice (student_id, invoice_number, issued_on, due_date, status, notes)
           VALUES ($1,$2,COALESCE($3::date, CURRENT_DATE),$4::date,$5,$6) RETURNING id`,
          [p.studentId, invoiceNumber, p.issuedOn ?? null, p.dueDate ?? null, p.status, p.notes ?? null],
        );
        await writeItems(t, rows[0].id, p.items);
        t.emit('payments.invoice.created', 1, { id: rows[0].id, studentId: p.studentId, invoiceNumber, issued: p.status === 'sent' || p.status === 'paid' });
        return rows[0].id;
      }));
      ctx.logger.info('invoice created', { id, studentId: p.studentId, lines: p.items.length });
      const rows = await ctx.db.query<InvoiceRow>(`SELECT ${INVOICE_COLUMNS} FROM payments__invoice WHERE id = $1`, [id]);
      return { invoice: (await loadInvoices(ctx, rows))[0] };
    });

    reg.onRequest('updateInvoice', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateInvoiceSchema.safeParse(payload);
      if (!parsed.success) throw new Error(zodMessage(parsed.error, 'at least one field is required'));
      const p = parsed.data;
      await ctx.tx(async (t) => {
        const before = (await t.query<{ status: string }>(`SELECT status FROM payments__invoice WHERE id = $1 AND ${LIVE} FOR UPDATE`, [id]))[0];
        const rows = await t.query<{ id: string; student_id: string; invoice_number: string; status: string }>(
          `UPDATE payments__invoice
              SET due_date = CASE WHEN $2::boolean THEN $3::date ELSE due_date END,
                  status   = COALESCE($4, status),
                  notes    = CASE WHEN $5::boolean THEN $6 ELSE notes END,
                  updated_at = now()
            WHERE id = $1 AND ${LIVE}
          RETURNING id, student_id, invoice_number, status`,
          [id, p.dueDate !== undefined, p.dueDate ?? null, p.status ?? null, p.notes !== undefined, p.notes ?? null],
        );
        if (!rows[0]) throw new Error('invoice not found');
        if (p.items) await writeItems(t, id, p.items);
        // A draft is the office's own: the student hears of the invoice when it leaves that state.
        const issued = before?.status === 'draft' && (rows[0].status === 'sent' || rows[0].status === 'paid');
        t.emit('payments.invoice.updated', 1, { id, studentId: rows[0].student_id, invoiceNumber: rows[0].invoice_number, issued });
      });
      ctx.logger.info('invoice updated', { id });
      const rows = await ctx.db.query<InvoiceRow>(`SELECT ${INVOICE_COLUMNS} FROM payments__invoice WHERE id = $1`, [id]);
      return { invoice: (await loadInvoices(ctx, rows))[0] };
    });

    reg.onRequest('deleteInvoice', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<{ id: string }>(
        `UPDATE payments__invoice SET deleted_at = now(), updated_at = now() WHERE id = $1 AND ${LIVE} RETURNING id`,
        [id],
      );
      if (!rows[0]) throw new Error('invoice not found');
      ctx.logger.info('invoice deleted', { id });
      return { id, deleted: true };
    });

    reg.onEvent('payments.payment.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: payment.created', { id: (payload as { id?: unknown }).id });
    });
  },
};

export default payments;
