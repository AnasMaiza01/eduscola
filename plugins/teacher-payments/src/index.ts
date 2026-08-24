import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  TeacherRateResponse,
  TeacherPaymentResponse,
  TeacherPaymentStatus,
  TeacherFeeConfigurationResponse,
  FeeCalculationType,
  CreateTeacherRateSchema,
  GetCurrentRateSchema,
  CalculatePaymentSchema,
  CreateTeacherPaymentSchema,
  UpdateTeacherPaymentSchema,
  MarkTeacherPaymentSchema,
  GetTeacherPaymentsByPeriodSchema,
  GetTeacherPaymentSummarySchema,
  CreateTeacherFeeConfigurationSchema,
  UpdateTeacherFeeConfigurationSchema,
} from '@eduscola/contracts';

/**
 * Teacher Payments — teacher honoraria (offline recording).
 *
 * Owns two tables in each tenant schema:
 *  - teacher_payments__rate    : a teacher's hourly rate, effective from a date
 *                                (history kept; upsert on (teacher_id, date)).
 *  - teacher_payments__payment : a recorded honorarium for a period.
 *
 * The amount can be auto-computed: total teaching hours (summed by the Classes
 * plugin over the bus, via getTotalHoursByTeacher) × the teacher's current rate.
 * Each payslip keeps a rate_per_hour SNAPSHOT (so later rate changes never
 * rewrite history), a unique invoice number (auto-generated `TP-YYYY-######`
 * unless supplied), a payment method and a soft-delete timestamp.
 * teacherName is resolved at read time over the bus (teachers.getById, deduped).
 * NO other plugin is imported and there is NO cross-plugin DB FK.
 *
 * NB: the plugin id is kebab-case ('teacher-payments') and event-type segments
 * are hyphen-only per the manifest contract — hence 'teacher-payments.rate.set'
 * and 'teacher-payments.payment.marked-paid' (not underscores). The data
 * namespace is snake_case ('teacher_payments'), so tables are teacher_payments__*.
 */

interface RateRow {
  id: string;
  teacher_id: string;
  rate_per_hour: number;
  effective_date: string;
  created_at: string;
  updated_at: string;
}
interface FeeConfigurationRow {
  id: string;
  name: string;
  description: string | null;
  calculation_type: FeeCalculationType;
  qualification: string | null;
  teacher_type: string | null;
  hourly_rate: number | null;
  monthly_salary: number | null;
  fixed_amount: number | null;
  academic_year_id: string | null;
  is_active: boolean;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}
interface PaymentRow {
  id: string;
  teacher_id: string;
  amount: number;
  period_start: string;
  period_end: string;
  total_hours: number;
  description: string | null;
  status: TeacherPaymentStatus;
  payment_method: string;
  invoice_number: string | null;
  rate_per_hour: number | null;
  deductions: number | null;
  payment_date: string | null;
  deleted_at: string | null;
  academic_year_id: string | null;
  created_at: string;
  updated_at: string;
}

const RATE_COLUMNS = `id, teacher_id, rate_per_hour::float8 AS rate_per_hour,
  effective_date::text AS effective_date, created_at, updated_at`;
const FEE_CONFIG_COLUMNS = `id, name, description, calculation_type, qualification, teacher_type,
  hourly_rate::float8 AS hourly_rate, monthly_salary::float8 AS monthly_salary, fixed_amount::float8 AS fixed_amount,
  academic_year_id, is_active, deleted_at::text AS deleted_at, created_at, updated_at`;
const PAYMENT_COLUMNS = `id, teacher_id, amount::float8 AS amount,
  period_start::text AS period_start, period_end::text AS period_end,
  total_hours::float8 AS total_hours, description, status, payment_method,
  invoice_number, rate_per_hour::float8 AS rate_per_hour, deductions::float8 AS deductions,
  payment_date::text AS payment_date, deleted_at::text AS deleted_at,
  academic_year_id, created_at, updated_at`;

/** Soft-deleted rows are gone as far as every read path is concerned. */
const LIVE = `deleted_at IS NULL`;

/** Resolve teacher names for a set of ids over the bus (teachers.getById, deduped). */
async function teacherNameMap(ctx: PluginExecutionContext, ids: string[]): Promise<Map<string, string | null>> {
  const names = new Map<string, string | null>();
  for (const id of new Set(ids.filter((x) => !!x))) {
    const res = await ctx.request('teachers', 'getById', 1, { id });
    names.set(id, res.ok ? ((res.payload as { teacher?: { name?: string } }).teacher?.name ?? null) : null);
  }
  return names;
}

async function resolveRates(ctx: PluginExecutionContext, rows: RateRow[]): Promise<TeacherRateResponse[]> {
  const names = await teacherNameMap(ctx, rows.map((r) => r.teacher_id));
  return rows.map((r) => ({
    id: r.id,
    teacherId: r.teacher_id,
    teacherName: names.get(r.teacher_id) ?? null,
    ratePerHour: r.rate_per_hour,
    effectiveDate: r.effective_date,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

function resolveFeeConfig(r: FeeConfigurationRow): TeacherFeeConfigurationResponse {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    calculationType: r.calculation_type,
    qualification: r.qualification,
    teacherType: r.teacher_type,
    hourlyRate: r.hourly_rate,
    monthlySalary: r.monthly_salary,
    fixedAmount: r.fixed_amount,
    academicYearId: r.academic_year_id,
    isActive: r.is_active,
    deletedAt: r.deleted_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

async function resolvePayments(ctx: PluginExecutionContext, rows: PaymentRow[]): Promise<TeacherPaymentResponse[]> {
  const names = await teacherNameMap(ctx, rows.map((r) => r.teacher_id));
  return rows.map((r) => ({
    id: r.id,
    teacherId: r.teacher_id,
    teacherName: names.get(r.teacher_id) ?? null,
    amount: r.amount,
    periodStart: r.period_start,
    periodEnd: r.period_end,
    totalHours: r.total_hours,
    description: r.description,
    status: r.status,
    paymentMethod: r.payment_method as TeacherPaymentResponse['paymentMethod'],
    ratePerHour: r.rate_per_hour,
    deductions: r.deductions ?? 0,
    // Derived on read so gross and net can never disagree in storage.
    netAmount: Math.round(((r.amount ?? 0) - (r.deductions ?? 0)) * 100) / 100,
    invoiceNumber: r.invoice_number,
    paymentDate: r.payment_date,
    deletedAt: r.deleted_at,
    academicYearId: r.academic_year_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

/** Guard a unique-invoice-number violation into a clean, actionable error. */
function guardUniqueInvoice(err: unknown): never {
  const msg = String((err as Error)?.message ?? err);
  if (msg.includes('invoice_number')) throw new Error('invoiceNumber is already in use');
  throw err;
}

const teacherPayments: PluginModule = {
  manifest: {
    id: 'teacher-payments',
    name: 'Teacher Payments',
    version: '0.2.0',
    dependencies: [],
    data: { namespace: 'teacher_payments' },
    publishes: [
      { type: 'teacher-payments.rate.set', version: 1 },
      { type: 'teacher-payments.payment.created', version: 1 },
      { type: 'teacher-payments.payment.updated', version: 1 },
      { type: 'teacher-payments.payment.marked-paid', version: 1 },
      { type: 'teacher-payments.fee-configuration.created', version: 1 },
      { type: 'teacher-payments.fee-configuration.updated', version: 1 },
      { type: 'teacher-payments.fee-configuration.deleted', version: 1 },
    ],
    subscribes: ['teacher-payments.payment.created.v1'],
    rpc: [
      { operation: 'setRate', version: 1 },
      { operation: 'getCurrentRate', version: 1 },
      { operation: 'getRatesHistory', version: 1 },
      { operation: 'calculateForPeriod', version: 1 },
      { operation: 'calculateFromSessions', version: 1 },
      { operation: 'list', version: 1 },
      { operation: 'create', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'update', version: 1 },
      { operation: 'delete', version: 1 },
      { operation: 'markPaid', version: 1 },
      { operation: 'getPending', version: 1 },
      { operation: 'getByPeriod', version: 1 },
      { operation: 'getSummary', version: 1 },
      { operation: 'listFeeConfigurations', version: 1 },
      { operation: 'createFeeConfiguration', version: 1 },
      { operation: 'updateFeeConfiguration', version: 1 },
      { operation: 'deleteFeeConfiguration', version: 1 },
    ],
    entitlement: 'teacher-payments',
    migrations: [
      {
        id: '0001_teacher_payments',
        up: `
          CREATE TABLE IF NOT EXISTS teacher_payments__rate (
            id            BIGSERIAL PRIMARY KEY,
            teacher_id    TEXT NOT NULL,
            rate_per_hour NUMERIC NOT NULL,
            effective_date DATE NOT NULL,
            created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (teacher_id, effective_date)
          );
          CREATE TABLE IF NOT EXISTS teacher_payments__payment (
            id           BIGSERIAL PRIMARY KEY,
            teacher_id   TEXT NOT NULL,
            amount       NUMERIC NOT NULL,
            period_start DATE NOT NULL,
            period_end   DATE NOT NULL,
            total_hours  NUMERIC NOT NULL DEFAULT 0,
            description  TEXT,
            status       TEXT NOT NULL DEFAULT 'unpaid',
            payment_date DATE,
            created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
          );`,
      },
      {
        id: '0002_teacher_payment_academic_year',
        up: `
          ALTER TABLE teacher_payments__payment ADD COLUMN IF NOT EXISTS academic_year_id BIGINT;
          CREATE INDEX IF NOT EXISTS idx_teacher_payments__payment_academic_year
            ON teacher_payments__payment (academic_year_id);`,
      },
      {
        // Phase 6 gap-fill: payment method, unique payslip number, hourly-rate
        // snapshot and a soft-delete timestamp. The unique index is PARTIAL so
        // legacy rows without a number (and the NULL during backfill) never collide.
        id: '0003_teacher_payment_fields',
        up: `
          ALTER TABLE teacher_payments__payment ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'cash';
          ALTER TABLE teacher_payments__payment ADD COLUMN IF NOT EXISTS invoice_number TEXT;
          ALTER TABLE teacher_payments__payment ADD COLUMN IF NOT EXISTS rate_per_hour NUMERIC;
          ALTER TABLE teacher_payments__payment ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
          CREATE UNIQUE INDEX IF NOT EXISTS uniq_teacher_payments__payment_invoice_number
            ON teacher_payments__payment (invoice_number) WHERE invoice_number IS NOT NULL;`,
        down: `
          ALTER TABLE teacher_payments__payment DROP COLUMN IF EXISTS payment_method;
          ALTER TABLE teacher_payments__payment DROP COLUMN IF EXISTS invoice_number;
          ALTER TABLE teacher_payments__payment DROP COLUMN IF EXISTS rate_per_hour;
          ALTER TABLE teacher_payments__payment DROP COLUMN IF EXISTS deleted_at;`,
      },
      {
        // Repair: on any tenant provisioned via Prisma, `uniq_teacher_payments__
        // payment_invoice_number` was created as a PLAIN (non-unique, non-partial)
        // index — Prisma's schema DSL cannot express a partial UNIQUE index, so
        // prisma/tenant/schema.prisma necessarily declares it as `@@index`. Once
        // an index exists under that name, migration 0003's `CREATE UNIQUE INDEX
        // IF NOT EXISTS` silently no-ops (the guard is name-based, not
        // definition-based) — silently allowing duplicate payslip numbers. Same
        // bug, same fix as the payments plugin's 0009_payment_unique_index_repair.
        id: '0004_payment_unique_index_repair',
        up: `
          WITH dupes AS (
            SELECT id, ROW_NUMBER() OVER (PARTITION BY invoice_number ORDER BY id) AS rn
            FROM teacher_payments__payment WHERE invoice_number IS NOT NULL
          )
          UPDATE teacher_payments__payment p SET invoice_number = NULL
            FROM dupes d WHERE p.id = d.id AND d.rn > 1;
          DROP INDEX IF EXISTS uniq_teacher_payments__payment_invoice_number;
          CREATE UNIQUE INDEX IF NOT EXISTS uniq_teacher_payments__payment_invoice_number
            ON teacher_payments__payment (invoice_number) WHERE invoice_number IS NOT NULL;`,
        down: `DROP INDEX IF EXISTS uniq_teacher_payments__payment_invoice_number;`,
      },
      {
        // iteam parity (database-parity-report.md §D): salary | hourly | bonus | fixed
        id: '0005_payment_type',
        up: `ALTER TABLE teacher_payments__payment ADD COLUMN IF NOT EXISTS type TEXT NOT NULL DEFAULT 'salary';`,
        down: `ALTER TABLE teacher_payments__payment DROP COLUMN IF EXISTS type;`,
      },
      {
        // iteam parity (database-parity-report.md §C.3): reusable named fee
        // templates, richer than teacher_payments__rate's plain rate history.
        id: '0007_payment_deductions',
        up: `ALTER TABLE teacher_payments__payment ADD COLUMN IF NOT EXISTS deductions NUMERIC NOT NULL DEFAULT 0;`,
        down: `ALTER TABLE teacher_payments__payment DROP COLUMN IF EXISTS deductions;`,
      },
      {
        id: '0006_fee_configuration',
        up: `
          CREATE TABLE IF NOT EXISTS teacher_payments__fee_configuration (
            id                BIGSERIAL PRIMARY KEY,
            name              TEXT NOT NULL,
            description       TEXT,
            calculation_type  TEXT NOT NULL DEFAULT 'hourly',
            qualification     TEXT,
            teacher_type      TEXT,
            hourly_rate       NUMERIC(10, 2),
            monthly_salary    NUMERIC(10, 2),
            fixed_amount      NUMERIC(10, 2),
            academic_year_id  TEXT,
            is_active         BOOLEAN NOT NULL DEFAULT true,
            deleted_at        TIMESTAMPTZ,
            created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
          );`,
        down: `DROP TABLE IF EXISTS teacher_payments__fee_configuration;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    const fetchPayment = (ctx: PluginExecutionContext, id: string) =>
      ctx.db
        .query<PaymentRow>(`SELECT ${PAYMENT_COLUMNS} FROM teacher_payments__payment WHERE id = $1 AND ${LIVE}`, [id])
        .then((r) => r[0] ?? null);

    // The rate currently in effect for a teacher (latest effective_date <= today).
    const currentRateRow = (ctx: PluginExecutionContext, teacherId: string) =>
      ctx.db
        .query<RateRow>(
          `SELECT ${RATE_COLUMNS} FROM teacher_payments__rate
            WHERE teacher_id = $1 AND effective_date <= CURRENT_DATE
            ORDER BY effective_date DESC, id DESC LIMIT 1`,
          [teacherId],
        )
        .then((r) => r[0] ?? null);

    // --- rates ---------------------------------------------------------------

    // Upsert a rate: a new effective_date adds a history row; the same date updates it.
    reg.onRequest('setRate', 1, async (payload, ctx) => {
      const parsed = CreateTeacherRateSchema.safeParse(payload);
      if (!parsed.success) throw new Error('teacherId, a positive ratePerHour and effectiveDate are required');
      const r = parsed.data;
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO teacher_payments__rate (teacher_id, rate_per_hour, effective_date)
           VALUES ($1,$2,$3::date)
           ON CONFLICT (teacher_id, effective_date)
           DO UPDATE SET rate_per_hour = EXCLUDED.rate_per_hour, updated_at = now()
           RETURNING id`,
          [r.teacherId, r.ratePerHour, r.effectiveDate],
        );
        t.emit('teacher-payments.rate.set', 1, { id: rows[0].id, teacherId: r.teacherId, ratePerHour: r.ratePerHour });
        return rows[0].id;
      });
      const row = (await ctx.db.query<RateRow>(`SELECT ${RATE_COLUMNS} FROM teacher_payments__rate WHERE id = $1`, [id]))[0];
      ctx.logger.info('teacher rate set', { id, teacherId: r.teacherId });
      return { rate: (await resolveRates(ctx, [row]))[0] };
    });

    reg.onRequest('getCurrentRate', 1, async (payload, ctx) => {
      const parsed = GetCurrentRateSchema.safeParse(payload);
      if (!parsed.success) throw new Error('teacherId is required');
      const row = await currentRateRow(ctx, parsed.data.teacherId);
      if (!row) return { rate: null };
      return { rate: (await resolveRates(ctx, [row]))[0] };
    });

    reg.onRequest('getRatesHistory', 1, async (payload, ctx) => {
      const teacherId = String((payload as { teacherId?: unknown }).teacherId ?? '').trim();
      if (!teacherId) throw new Error('teacherId is required');
      const rows = await ctx.db.query<RateRow>(
        `SELECT ${RATE_COLUMNS} FROM teacher_payments__rate WHERE teacher_id = $1 ORDER BY effective_date DESC, id DESC`,
        [teacherId],
      );
      return { rates: await resolveRates(ctx, rows) };
    });

    // --- calculation ---------------------------------------------------------

    // total hours (from Classes over the bus) × the teacher's current rate.
    reg.onRequest('calculateForPeriod', 1, async (payload, ctx) => {
      const parsed = CalculatePaymentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('teacherId, periodStart and periodEnd are required (periodStart before periodEnd)');
      const { teacherId, periodStart, periodEnd } = parsed.data;
      const rate = await currentRateRow(ctx, teacherId);
      const ratePerHour = rate?.rate_per_hour ?? 0;
      const hoursRes = await ctx.request('classes', 'getTotalHoursByTeacher', 1, { teacherId, from: periodStart, to: periodEnd });
      const totalHours = hoursRes.ok ? Number((hoursRes.payload as { totalHours?: number }).totalHours ?? 0) : 0;
      const amount = Math.round(ratePerHour * totalHours * 100) / 100;
      return { calculation: { teacherId, periodStart, periodEnd, totalHours, ratePerHour, amount } };
    });

    // Like calculateForPeriod, but from ACTUAL clocked hours (completed sessions
    // in the teacher-sessions plugin) instead of the weekly plan on classes.
    reg.onRequest('calculateFromSessions', 1, async (payload, ctx) => {
      const parsed = CalculatePaymentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('teacherId, periodStart and periodEnd are required (periodStart before periodEnd)');
      const { teacherId, periodStart, periodEnd } = parsed.data;
      const rate = await currentRateRow(ctx, teacherId);
      const ratePerHour = rate?.rate_per_hour ?? 0;
      const hoursRes = await ctx.request('teacher-sessions', 'getHoursSummary', 1, { teacherId, from: periodStart, to: periodEnd });
      const totalHours = hoursRes.ok ? Number((hoursRes.payload as { totalHours?: number }).totalHours ?? 0) : 0;
      const sessionCount = hoursRes.ok ? Number((hoursRes.payload as { sessionCount?: number }).sessionCount ?? 0) : 0;
      const amount = Math.round(ratePerHour * totalHours * 100) / 100;
      return { calculation: { teacherId, periodStart, periodEnd, totalHours, sessionCount, ratePerHour, amount } };
    });

    // --- payments ------------------------------------------------------------

    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateTeacherPaymentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('teacherId, a positive amount, period (start before end) and totalHours are required');
      const p = parsed.data;
      let academicYearId = p.academicYearId ?? null;
      if (!academicYearId) {
        const res = await ctx.request('scheduling', 'getActiveYear', 1, {});
        academicYearId = res.ok ? String((res.payload as { year?: { id?: unknown } }).year?.id ?? '') || null : null;
      }
      // Snapshot the rate the payslip is built on: the client's, else the
      // current rate (which the auto-calc endpoints also use).
      let ratePerHour = p.ratePerHour ?? null;
      if (ratePerHour == null) {
        const rate = await currentRateRow(ctx, p.teacherId);
        ratePerHour = rate?.rate_per_hour ?? null;
      }
      let id: string;
      try {
        id = await ctx.tx(async (t) => {
          const rows = await t.query<{ id: string }>(
            `INSERT INTO teacher_payments__payment
               (teacher_id, amount, period_start, period_end, total_hours, description, status, payment_method, rate_per_hour, invoice_number, academic_year_id, deductions)
             VALUES ($1,$2,$3::date,$4::date,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
            [
              p.teacherId,
              p.amount,
              p.periodStart,
              p.periodEnd,
              p.totalHours,
              p.description?.trim() ?? null,
              p.status,
              p.paymentMethod,
              ratePerHour,
              p.invoiceNumber?.trim() ?? null,
              academicYearId,
              p.deductions ?? 0,
            ],
          );
          // Backfill a generated payslip number when none was supplied. Same
          // transaction: the number is unique by construction (id-derived).
          await t.query(
            `UPDATE teacher_payments__payment
                SET invoice_number = COALESCE(invoice_number, 'TP-' || to_char(now(), 'YYYY') || '-' || LPAD(id::text, 6, '0'))
              WHERE id = $1`,
            [rows[0].id],
          );
          t.emit('teacher-payments.payment.created', 1, { id: rows[0].id, teacherId: p.teacherId, amount: p.amount });
          return rows[0].id;
        });
      } catch (err) {
        guardUniqueInvoice(err);
        throw err;
      }
      const row = await fetchPayment(ctx, id);
      ctx.logger.info('teacher payment created', { id, teacherId: p.teacherId });
      return { payment: (await resolvePayments(ctx, [row!]))[0] };
    });

    // list (optionally filtered by status / teacherId), soonest period-end first.
    reg.onRequest('list', 1, async (payload, ctx) => {
      const status = (payload as { status?: unknown }).status;
      const teacherId = (payload as { teacherId?: unknown }).teacherId;
      const academicYearId = (payload as { academicYearId?: unknown }).academicYearId;
      const where: string[] = [LIVE];
      const params: unknown[] = [];
      if (typeof status === 'string' && status) { params.push(status); where.push(`status = $${params.length}`); }
      if (typeof teacherId === 'string' && teacherId) { params.push(teacherId); where.push(`teacher_id = $${params.length}`); }
      if (typeof academicYearId === 'string' && academicYearId) { params.push(academicYearId); where.push(`academic_year_id = $${params.length}::bigint`); }
      const sql = `SELECT ${PAYMENT_COLUMNS} FROM teacher_payments__payment WHERE ${where.join(' AND ')} ORDER BY period_end DESC, id DESC`;
      return { payments: await resolvePayments(ctx, await ctx.db.query<PaymentRow>(sql, params)) };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchPayment(ctx, id);
      if (!row) return { payment: null };
      return { payment: (await resolvePayments(ctx, [row]))[0] };
    });

    reg.onRequest('getByPeriod', 1, async (payload, ctx) => {
      const parsed = GetTeacherPaymentsByPeriodSchema.safeParse(payload);
      if (!parsed.success) throw new Error('teacherId, from and to are required');
      const { teacherId, from, to, academicYearId } = parsed.data;
      const where: string[] = [LIVE, `teacher_id = $1`, `period_start <= $3::date AND period_end >= $2::date`];
      const params: unknown[] = [teacherId, from, to];
      if (academicYearId) { params.push(academicYearId); where.push(`academic_year_id = $${params.length}::bigint`); }
      const rows = await ctx.db.query<PaymentRow>(
        `SELECT ${PAYMENT_COLUMNS} FROM teacher_payments__payment
          WHERE ${where.join(' AND ')}
          ORDER BY period_end DESC, id DESC`,
        params,
      );
      return { payments: await resolvePayments(ctx, rows) };
    });

    reg.onRequest('getPending', 1, async (_payload, ctx) => {
      const rows = await ctx.db.query<PaymentRow>(
        `SELECT ${PAYMENT_COLUMNS} FROM teacher_payments__payment WHERE ${LIVE} AND status = 'unpaid' ORDER BY period_end ASC, id DESC`,
      );
      return { payments: await resolvePayments(ctx, rows) };
    });

    reg.onRequest('getSummary', 1, async (payload, ctx) => {
      const parsed = GetTeacherPaymentSummarySchema.safeParse(payload ?? {});
      const teacherId = parsed.success ? parsed.data.teacherId : undefined;
      const academicYearId = parsed.success ? parsed.data.academicYearId : undefined;
      const params: unknown[] = [];
      const where: string[] = [LIVE];
      if (teacherId) { params.push(teacherId); where.push(`teacher_id = $${params.length}`); }
      if (academicYearId) { params.push(academicYearId); where.push(`academic_year_id = $${params.length}::bigint`); }
      const whereSql = 'WHERE ' + where.join(' AND ');
      const rows = await ctx.db.query<{ total_unpaid: number; total_paid: number; pending_count: number }>(
        `SELECT
           COALESCE(SUM(amount) FILTER (WHERE status = 'unpaid'), 0)::float8 AS total_unpaid,
           COALESCE(SUM(amount) FILTER (WHERE status = 'paid'), 0)::float8   AS total_paid,
           COUNT(*) FILTER (WHERE status = 'unpaid')::int AS pending_count
         FROM teacher_payments__payment ${whereSql}`,
        params,
      );
      const r = rows[0];
      return { summary: { totalUnpaid: r?.total_unpaid ?? 0, totalPaid: r?.total_paid ?? 0, pendingCount: r?.pending_count ?? 0 } };
    });

    reg.onRequest('update', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateTeacherPaymentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required (amount > 0, periodStart before periodEnd)');
      const p = parsed.data;
      try {
        await ctx.tx(async (t) => {
          const rows = await t.query<{ id: string }>(
            `UPDATE teacher_payments__payment
                SET teacher_id     = COALESCE($2, teacher_id),
                    amount         = COALESCE($3, amount),
                    period_start   = COALESCE($4::date, period_start),
                    period_end     = COALESCE($5::date, period_end),
                    total_hours    = COALESCE($6, total_hours),
                    description    = CASE WHEN $7::boolean THEN $8 ELSE description END,
                    status         = COALESCE($9, status),
                    payment_method = COALESCE($10, payment_method),
                    rate_per_hour  = COALESCE($11, rate_per_hour),
                    invoice_number = COALESCE($12, invoice_number),
                    payment_date   = CASE WHEN $13::boolean THEN $14::date ELSE payment_date END,
                    deductions     = COALESCE($15, deductions),
                    updated_at     = now()
              WHERE id = $1 AND ${LIVE}
              RETURNING id`,
            [
              id,
              p.teacherId ?? null,
              p.amount ?? null,
              p.periodStart ?? null,
              p.periodEnd ?? null,
              p.totalHours ?? null,
              p.description !== undefined,
              p.description ?? null,
              p.status ?? null,
              p.paymentMethod ?? null,
              p.ratePerHour ?? null,
              p.invoiceNumber ?? null,
              p.paymentDate !== undefined,
              p.paymentDate ?? null,
              p.deductions ?? null,
            ],
          );
          if (!rows[0]) throw new Error('payment not found');
          t.emit('teacher-payments.payment.updated', 1, { id });
        });
      } catch (err) {
        guardUniqueInvoice(err);
        throw err;
      }
      const row = await fetchPayment(ctx, id);
      ctx.logger.info('teacher payment updated', { id });
      return { payment: (await resolvePayments(ctx, [row!]))[0] };
    });

    reg.onRequest('markPaid', 1, async (payload, ctx) => {
      const parsed = MarkTeacherPaymentSchema.safeParse(payload);
      if (!parsed.success) throw new Error('paymentId is required');
      const { paymentId, paymentDate } = parsed.data;
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE teacher_payments__payment
              SET status = 'paid', payment_date = COALESCE($2::date, CURRENT_DATE), updated_at = now()
            WHERE id = $1 AND ${LIVE}
            RETURNING id`,
          [paymentId, paymentDate ?? null],
        );
        if (!rows[0]) throw new Error('payment not found');
        t.emit('teacher-payments.payment.marked-paid', 1, { id: paymentId });
      });
      const row = await fetchPayment(ctx, paymentId);
      ctx.logger.info('teacher payment marked paid', { id: paymentId });
      return { payment: (await resolvePayments(ctx, [row!]))[0] };
    });

    // Soft delete: hide the row from every read path but keep the audit trail.
    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE teacher_payments__payment SET deleted_at = now(), updated_at = now() WHERE id = $1 AND ${LIVE} RETURNING id`,
          [id],
        );
        if (!rows[0]) throw new Error('payment not found');
        return rows[0].id;
      });
      ctx.logger.info('teacher payment deleted', { id: deletedId });
      return { id: deletedId, deleted: true };
    });

    reg.onEvent('teacher-payments.payment.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: teacher-payment.created', { id: (payload as { id?: unknown }).id });
    });

    // --- fee configurations ----------------------------------------------

    reg.onRequest('listFeeConfigurations', 1, async (payload, ctx) => {
      const activeOnly = (payload as { activeOnly?: unknown }).activeOnly === true;
      const where = [LIVE, ...(activeOnly ? ['is_active = true'] : [])];
      const rows = await ctx.db.query<FeeConfigurationRow>(
        `SELECT ${FEE_CONFIG_COLUMNS} FROM teacher_payments__fee_configuration
          WHERE ${where.join(' AND ')} ORDER BY name ASC`,
      );
      return { feeConfigurations: rows.map(resolveFeeConfig) };
    });

    reg.onRequest('createFeeConfiguration', 1, async (payload, ctx) => {
      const parsed = CreateTeacherFeeConfigurationSchema.safeParse(payload);
      if (!parsed.success) throw new Error('name, calculationType and the matching rate field are required');
      const c = parsed.data;
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO teacher_payments__fee_configuration
             (name, description, calculation_type, qualification, teacher_type, hourly_rate, monthly_salary, fixed_amount, academic_year_id, is_active)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
          [
            c.name,
            c.description?.trim() ?? null,
            c.calculationType,
            c.qualification?.trim() ?? null,
            c.teacherType?.trim() ?? null,
            c.hourlyRate ?? null,
            c.monthlySalary ?? null,
            c.fixedAmount ?? null,
            c.academicYearId ?? null,
            c.isActive,
          ],
        );
        t.emit('teacher-payments.fee-configuration.created', 1, { id: rows[0].id, name: c.name });
        return rows[0].id;
      });
      const row = (await ctx.db.query<FeeConfigurationRow>(`SELECT ${FEE_CONFIG_COLUMNS} FROM teacher_payments__fee_configuration WHERE id = $1`, [id]))[0];
      ctx.logger.info('teacher fee configuration created', { id, name: c.name });
      return { feeConfiguration: resolveFeeConfig(row) };
    });

    reg.onRequest('updateFeeConfiguration', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateTeacherFeeConfigurationSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field is required');
      const c = parsed.data;
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE teacher_payments__fee_configuration
              SET name             = COALESCE($2, name),
                  description      = CASE WHEN $3::boolean THEN $4 ELSE description END,
                  calculation_type = COALESCE($5, calculation_type),
                  qualification    = CASE WHEN $6::boolean THEN $7 ELSE qualification END,
                  teacher_type     = CASE WHEN $8::boolean THEN $9 ELSE teacher_type END,
                  hourly_rate      = CASE WHEN $10::boolean THEN $11 ELSE hourly_rate END,
                  monthly_salary   = CASE WHEN $12::boolean THEN $13 ELSE monthly_salary END,
                  fixed_amount     = CASE WHEN $14::boolean THEN $15 ELSE fixed_amount END,
                  academic_year_id = CASE WHEN $16::boolean THEN $17 ELSE academic_year_id END,
                  is_active        = COALESCE($18, is_active),
                  updated_at       = now()
            WHERE id = $1 AND ${LIVE}
            RETURNING id`,
          [
            id,
            c.name ?? null,
            c.description !== undefined,
            c.description ?? null,
            c.calculationType ?? null,
            c.qualification !== undefined,
            c.qualification ?? null,
            c.teacherType !== undefined,
            c.teacherType ?? null,
            c.hourlyRate !== undefined,
            c.hourlyRate ?? null,
            c.monthlySalary !== undefined,
            c.monthlySalary ?? null,
            c.fixedAmount !== undefined,
            c.fixedAmount ?? null,
            c.academicYearId !== undefined,
            c.academicYearId ?? null,
            c.isActive ?? null,
          ],
        );
        if (!rows[0]) throw new Error('fee configuration not found');
        t.emit('teacher-payments.fee-configuration.updated', 1, { id });
      });
      const row = (await ctx.db.query<FeeConfigurationRow>(`SELECT ${FEE_CONFIG_COLUMNS} FROM teacher_payments__fee_configuration WHERE id = $1`, [id]))[0];
      ctx.logger.info('teacher fee configuration updated', { id });
      return { feeConfiguration: resolveFeeConfig(row) };
    });

    reg.onRequest('deleteFeeConfiguration', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const deletedId = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE teacher_payments__fee_configuration SET deleted_at = now(), updated_at = now() WHERE id = $1 AND ${LIVE} RETURNING id`,
          [id],
        );
        if (!rows[0]) throw new Error('fee configuration not found');
        t.emit('teacher-payments.fee-configuration.deleted', 1, { id: rows[0].id });
        return rows[0].id;
      });
      ctx.logger.info('teacher fee configuration deleted', { id: deletedId });
      return { id: deletedId, deleted: true };
    });
  },
};

export default teacherPayments;
