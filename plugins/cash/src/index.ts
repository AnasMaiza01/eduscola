import { PluginModule, PluginRegistration, PluginExecutionContext } from '@eduscola/contracts';
import {
  CreateExpenseSchema, UpdateExpenseSchema,
  CreateTransactionSchema, CreateInstallmentPlanSchema,
  ExpenseResponse, TransactionResponse, InstallmentPlanResponse, InstallmentResponse,
  GetExpenseReportSchema,
} from '@eduscola/contracts';

interface ExpenseRow { id: string; description: string; amount: number; category: string; status: string; paid_at: string | null; paid_by: string | null; notes: string | null; created_at: string; updated_at: string; }
interface TxRow { id: string; type: string; amount: number; description: string; category: string | null; reference_type: string | null; reference_id: string | null; balance_after: number; created_at: string; }
interface PlanRow { id: string; label: string; total_amount: number; installment_count: number; start_date: string; description: string | null; student_id: string | null; enrolment_fee_id: string | null; enrolment_amount: number | null; tuition_fee_id: string | null; tuition_amount: number | null; scholarship_percent: number | null; created_at: string; updated_at: string; }
interface InstRow { id: string; plan_id: string; amount: number; due_date: string; paid_at: string | null; notes: string | null; created_at: string; updated_at: string; }

const EXP_COLUMNS = `id, description, amount::float8 AS amount, category, status, paid_at::text AS paid_at, paid_by, notes, created_at, updated_at`;
const TX_COLUMNS = `id, type, amount::float8 AS amount, description, category, reference_type, reference_id, balance_after::float8 AS balance_after, created_at`;
const PLAN_COLUMNS = `id, label, total_amount::float8 AS total_amount, installment_count, start_date::text AS start_date, description, student_id, enrolment_fee_id, enrolment_amount::float8 AS enrolment_amount, tuition_fee_id, tuition_amount::float8 AS tuition_amount, scholarship_percent::float8 AS scholarship_percent, created_at, updated_at`;
const INST_COLUMNS = `id, plan_id, amount::float8 AS amount, due_date::text AS due_date, paid_at::text AS paid_at, notes, created_at, updated_at`;

function mapExpense(r: ExpenseRow): ExpenseResponse {
  return { id: r.id, description: r.description, amount: r.amount, category: r.category as any, status: r.status as any, paidAt: r.paid_at, paidBy: r.paid_by, notes: r.notes, createdAt: r.created_at, updatedAt: r.updated_at };
}
function mapTransaction(r: TxRow): TransactionResponse {
  return { id: r.id, type: r.type as any, amount: r.amount, description: r.description, category: r.category, referenceType: r.reference_type, referenceId: r.reference_id, balanceAfter: r.balance_after, createdAt: r.created_at };
}
const round2 = (n: number) => Math.round(n * 100) / 100;
const netTuition = (tuition: number, pct: number | null) => round2(tuition * (1 - (pct ?? 0) / 100));

function mapPlan(r: PlanRow): Omit<InstallmentPlanResponse, 'installments'> {
  return { id: r.id, label: r.label, totalAmount: r.total_amount, installmentCount: r.installment_count, startDate: r.start_date, description: r.description, studentId: r.student_id, enrolmentFeeId: r.enrolment_fee_id, enrolmentAmount: r.enrolment_amount, tuitionFeeId: r.tuition_fee_id, tuitionAmount: r.tuition_amount, scholarshipPercent: r.scholarship_percent, tuitionNetAmount: r.tuition_amount == null ? null : netTuition(r.tuition_amount, r.scholarship_percent), createdAt: r.created_at, updatedAt: r.updated_at };
}
function mapInstallment(r: InstRow): InstallmentResponse {
  return { id: r.id, planId: r.plan_id, amount: r.amount, dueDate: r.due_date, paidAt: r.paid_at, notes: r.notes, createdAt: r.created_at, updatedAt: r.updated_at };
}

async function getBalance(ctx: PluginExecutionContext): Promise<number> {
  const rows = await ctx.db.query<{ bal: number }>('SELECT COALESCE(SUM(CASE WHEN type=$1 THEN amount ELSE -amount END), 0)::float8 AS bal FROM cash__transaction', ['credit']);
  return rows[0]?.bal ?? 0;
}

async function recalcBalance(ctx: PluginExecutionContext, txType: string, amount: number) {
  const bal = await getBalance(ctx);
  return txType === 'credit' ? bal : bal - amount;
}

const cash: PluginModule = {
  manifest: {
    id: 'cash',
    name: 'Cash',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'cash' },
    publishes: [
      { type: 'cash.expense.created', version: 1 },
      { type: 'cash.expense.updated', version: 1 },
      { type: 'cash.transaction.created', version: 1 },
    ],
    subscribes: ['cash.expense.created.v1'],
    rpc: [
      { operation: 'listExpenses', version: 1 },
      { operation: 'getExpense', version: 1 },
      { operation: 'createExpense', version: 1 },
      { operation: 'updateExpense', version: 1 },
      { operation: 'approveExpense', version: 1 },
      { operation: 'payExpense', version: 1 },
      { operation: 'rejectExpense', version: 1 },
      { operation: 'deleteExpense', version: 1 },
      { operation: 'getExpenseSummary', version: 1 },
      { operation: 'getExpenseReport', version: 1 },
      { operation: 'listTransactions', version: 1 },
      { operation: 'createTransaction', version: 1 },
      { operation: 'getBalance', version: 1 },
      { operation: 'getPeriodSummary', version: 1 },
      { operation: 'listPlans', version: 1 },
      { operation: 'getPlan', version: 1 },
      { operation: 'createPlan', version: 1 },
      { operation: 'deletePlan', version: 1 },
      { operation: 'markInstallmentPaid', version: 1 },
    ],
    entitlement: 'cash',
    migrations: [
      {
        id: '0001_cash',
        up: `
          CREATE TABLE IF NOT EXISTS cash__expense (
            id           BIGSERIAL PRIMARY KEY,
            description  TEXT NOT NULL,
            amount       NUMERIC NOT NULL,
            category     TEXT NOT NULL DEFAULT 'other',
            status       TEXT NOT NULL DEFAULT 'pending',
            paid_at      TIMESTAMPTZ,
            paid_by      TEXT,
            notes        TEXT,
            created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE TABLE IF NOT EXISTS cash__transaction (
            id             BIGSERIAL PRIMARY KEY,
            type           TEXT NOT NULL,
            amount         NUMERIC NOT NULL,
            description    TEXT NOT NULL,
            category       TEXT,
            reference_type TEXT,
            reference_id   TEXT,
            balance_after  NUMERIC NOT NULL DEFAULT 0,
            created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE TABLE IF NOT EXISTS cash__installment_plan (
            id                BIGSERIAL PRIMARY KEY,
            label             TEXT NOT NULL,
            total_amount      NUMERIC NOT NULL,
            installment_count INTEGER NOT NULL,
            start_date        DATE NOT NULL,
            description       TEXT,
            created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE TABLE IF NOT EXISTS cash__installment (
            id        BIGSERIAL PRIMARY KEY,
            plan_id   BIGINT NOT NULL REFERENCES cash__installment_plan(id) ON DELETE CASCADE,
            amount    NUMERIC NOT NULL,
            due_date  DATE NOT NULL,
            paid_at   TIMESTAMPTZ,
            notes     TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
          );
        `,
      },
      {
        // Feedback #490 — the plan becomes a per-student "fiche de paiement".
        id: '0002_plan_student_sheet',
        up: `
          ALTER TABLE cash__installment_plan ADD COLUMN IF NOT EXISTS student_id TEXT;
          ALTER TABLE cash__installment_plan ADD COLUMN IF NOT EXISTS enrolment_fee_id TEXT;
          ALTER TABLE cash__installment_plan ADD COLUMN IF NOT EXISTS enrolment_amount NUMERIC;
          ALTER TABLE cash__installment_plan ADD COLUMN IF NOT EXISTS tuition_fee_id TEXT;
          ALTER TABLE cash__installment_plan ADD COLUMN IF NOT EXISTS tuition_amount NUMERIC;
          ALTER TABLE cash__installment_plan ADD COLUMN IF NOT EXISTS scholarship_percent NUMERIC;
        `,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    const fetchExpense = (ctx: PluginExecutionContext, id: string) =>
      ctx.db.query<ExpenseRow>(`SELECT ${EXP_COLUMNS} FROM cash__expense WHERE id = $1`, [id]).then((r) => r[0] ?? null);
    const fetchPlan = (ctx: PluginExecutionContext, id: string) =>
      ctx.db.query<PlanRow>(`SELECT ${PLAN_COLUMNS} FROM cash__installment_plan WHERE id = $1`, [id]).then((r) => r[0] ?? null);

    reg.onRequest('createExpense', 1, async (payload, ctx) => {
      const parsed = CreateExpenseSchema.safeParse(payload);
      if (!parsed.success) throw new Error('description and a positive amount are required');
      const p = parsed.data;
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO cash__expense (description, amount, category, notes) VALUES ($1,$2,$3,$4) RETURNING id`,
          [p.description, p.amount, p.category, p.notes?.trim() ?? null],
        );
        t.emit('cash.expense.created', 1, { id: rows[0].id, amount: p.amount, category: p.category });
        return rows[0].id;
      });
      ctx.logger.info('expense created', { id, amount: p.amount });
      return { expense: mapExpense(await fetchExpense(ctx, id)) };
    });

    reg.onRequest('listExpenses', 1, async (payload, ctx) => {
      const { category, status, dateFrom, dateTo } = (payload ?? {}) as Record<string, unknown>;
      const where: string[] = [];
      const params: unknown[] = [];
      if (typeof category === 'string' && category) { params.push(category); where.push(`category = $${params.length}`); }
      if (typeof status === 'string' && status) { params.push(status); where.push(`status = $${params.length}`); }
      if (typeof dateFrom === 'string' && dateFrom) { params.push(dateFrom); where.push(`created_at >= $${params.length}::date`); }
      if (typeof dateTo === 'string' && dateTo) { params.push(dateTo); where.push(`created_at <= $${params.length}::date + interval '1 day'`); }
      const sql = `SELECT ${EXP_COLUMNS} FROM cash__expense ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC, id DESC`;
      const rows = await ctx.db.query<ExpenseRow>(sql, params);
      return { expenses: rows.map(mapExpense) };
    });

    reg.onRequest('getExpense', 1, async (payload, ctx) => {
      const id = String((payload as Record<string, unknown>)?.id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchExpense(ctx, id);
      return { expense: row ? mapExpense(row) : null };
    });

    reg.onRequest('updateExpense', 1, async (payload, ctx) => {
      const id = String((payload as Record<string, unknown>)?.id ?? '').trim();
      if (!id) throw new Error('id is required');
      const parsed = UpdateExpenseSchema.safeParse(payload);
      if (!parsed.success) throw new Error('at least one field required');
      const p = parsed.data;
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE cash__expense SET description=COALESCE($2,description), amount=COALESCE($3,amount), category=COALESCE($4,category), notes=CASE WHEN $5::boolean THEN $6 ELSE notes END, updated_at=now() WHERE id=$1 RETURNING id`,
          [id, p.description ?? null, p.amount ?? null, p.category ?? null, p.notes !== undefined, p.notes ?? null],
        );
        if (!rows[0]) throw new Error('expense not found');
        t.emit('cash.expense.updated', 1, { id });
      });
      ctx.logger.info('expense updated', { id });
      return { expense: mapExpense(await fetchExpense(ctx, id)) };
    });

    reg.onRequest('approveExpense', 1, async (payload, ctx) => {
      const id = String((payload as Record<string, unknown>)?.id ?? '').trim();
      if (!id) throw new Error('id is required');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('UPDATE cash__expense SET status=$2, updated_at=now() WHERE id=$1 RETURNING id', [id, 'approved']);
        if (!rows[0]) throw new Error('expense not found');
      });
      ctx.logger.info('expense approved', { id });
      return { expense: mapExpense(await fetchExpense(ctx, id)) };
    });

    reg.onRequest('payExpense', 1, async (payload, ctx) => {
      const id = String((payload as Record<string, unknown>)?.id ?? '').trim();
      const paidBy = String((payload as Record<string, unknown>)?.paidBy ?? '').trim() || null;
      if (!id) throw new Error('id is required');
      const row = await fetchExpense(ctx, id);
      if (!row) throw new Error('expense not found');
      // Was unconditional (WHERE id=$1 alone), so a double-click or a retried
      // request re-ran the UPDATE *and* inserted a SECOND debit transaction —
      // the register silently double-counted the same expense. The added
      // `AND status != 'paid'` makes a second pay attempt refuse instead.
      if (row.status === 'paid') throw new Error('expense is already paid');
      await ctx.tx(async (t) => {
        const r = await t.query<{ id: string }>(
          "UPDATE cash__expense SET status=$2, paid_at=now(), paid_by=$3, updated_at=now() WHERE id=$1 AND status != 'paid' RETURNING id",
          [id, 'paid', paidBy],
        );
        if (!r[0]) throw new Error('expense is already paid');
        await t.query(
          `INSERT INTO cash__transaction (type, amount, description, category, reference_type, reference_id, balance_after) VALUES ($1,$2,$3,$4,$5,$6, (SELECT COALESCE(SUM(CASE WHEN type='credit' THEN amount ELSE -amount END), 0) - $2 FROM cash__transaction))`,
          ['debit', row.amount, `Payment: ${row.description}`, row.category, 'expense', id],
        );
      });
      ctx.logger.info('expense paid', { id, paidBy: paidBy ?? 'unknown' });
      return { expense: mapExpense(await fetchExpense(ctx, id)) };
    });

    reg.onRequest('rejectExpense', 1, async (payload, ctx) => {
      const id = String((payload as Record<string, unknown>)?.id ?? '').trim();
      if (!id) throw new Error('id is required');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('UPDATE cash__expense SET status=$2, updated_at=now() WHERE id=$1 RETURNING id', [id, 'rejected']);
        if (!rows[0]) throw new Error('expense not found');
      });
      ctx.logger.info('expense rejected', { id });
      return { expense: mapExpense(await fetchExpense(ctx, id)) };
    });

    reg.onRequest('deleteExpense', 1, async (payload, ctx) => {
      const id = String((payload as Record<string, unknown>)?.id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = await fetchExpense(ctx, id);
      if (!row) throw new Error('expense not found');
      // A paid expense already posted a debit to cash__transaction — deleting
      // it unconditionally left that transaction behind, referencing an
      // expense id that no longer exists, with no reversal and no endpoint to
      // remove a transaction either: the register permanently diverged from
      // the real expense set. There is no "unpay" step, so a posted (paid)
      // expense is now immutable — reject/pending/approved stay deletable
      // since nothing has hit the ledger yet.
      if (row.status === 'paid') throw new Error('a paid expense cannot be deleted (it is already posted to the register)');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM cash__expense WHERE id=$1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('expense not found');
      });
      ctx.logger.info('expense deleted', { id });
      return { id, deleted: true };
    });

    reg.onRequest('getExpenseSummary', 1, async (_payload, ctx) => {
      const rows = await ctx.db.query<{ status: string; total: number; count: number }>(
        `SELECT status, COUNT(*)::int AS count, COALESCE(SUM(amount), 0)::float8 AS total FROM cash__expense GROUP BY status`,
      );
      const summary = { pending: 0, approved: 0, paid: 0, rejected: 0, totalPending: 0, totalApproved: 0, totalPaid: 0 };
      for (const r of rows) {
        if (r.status === 'pending') { summary.pending = r.count; summary.totalPending = r.total; }
        else if (r.status === 'approved') { summary.approved = r.count; summary.totalApproved = r.total; }
        else if (r.status === 'paid') { summary.paid = r.count; summary.totalPaid = r.total; }
      }
      return { summary };
    });

    /**
     * Décaissements — paid expenses per day + per category over a range.
     * Only expenses whose status is 'paid' have left the register, so only they
     * count, on the day the money went out (paid_at, not created_at). Defaults
     * to the current calendar month like the payments side.
     */
    reg.onRequest('getExpenseReport', 1, async (payload, ctx) => {
      const parsed = GetExpenseReportSchema.safeParse(payload ?? {});
      let from = parsed.success && parsed.data.from ? parsed.data.from : null;
      let to = parsed.success && parsed.data.to ? parsed.data.to : null;
      if (!from && !to) {
        const now = new Date();
        const pad = (n: number) => String(n).padStart(2, '0');
        from = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
        to = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      }
      const params: unknown[] = [];
      const conds: string[] = ["status = 'paid'"];
      if (from) { params.push(from); conds.push(`paid_at >= $${params.length}::date`); }
      if (to) { params.push(to); conds.push(`paid_at <= $${params.length}::date`); }
      const where = 'WHERE ' + conds.join(' AND ');
      const byDate = await ctx.db.query<{ date: string; spent: number; count: number }>(
        `SELECT paid_at::date::text AS date,
                COALESCE(SUM(amount), 0)::float8 AS spent,
                COUNT(*)::int AS count
           FROM cash__expense ${where}
          GROUP BY paid_at::date
          ORDER BY paid_at::date ASC`,
        params,
      );
      const byCategory = await ctx.db.query<{ category: string; spent: number; count: number }>(
        `SELECT category,
                COALESCE(SUM(amount), 0)::float8 AS spent,
                COUNT(*)::int AS count
           FROM cash__expense ${where}
          GROUP BY category
          ORDER BY spent DESC, category ASC`,
        params,
      );
      const expenseTotal = byDate.reduce((sum, r) => sum + r.spent, 0);
      return { report: { from, to, expenseTotal, byDate, byCategory } };
    });

    reg.onRequest('listTransactions', 1, async (payload, ctx) => {
      const { dateFrom, dateTo, type, category } = (payload ?? {}) as Record<string, unknown>;
      const where: string[] = [];
      const params: unknown[] = [];
      if (typeof type === 'string' && type) { params.push(type); where.push(`type = $${params.length}`); }
      if (typeof category === 'string' && category) { params.push(category); where.push(`category = $${params.length}`); }
      if (typeof dateFrom === 'string' && dateFrom) { params.push(dateFrom); where.push(`created_at >= $${params.length}::date`); }
      if (typeof dateTo === 'string' && dateTo) { params.push(dateTo); where.push(`created_at <= $${params.length}::date + interval '1 day'`); }
      const sql = `SELECT ${TX_COLUMNS} FROM cash__transaction ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC, id DESC`;
      const rows = await ctx.db.query<TxRow>(sql, params);
      return { transactions: rows.map(mapTransaction) };
    });

    reg.onRequest('createTransaction', 1, async (payload, ctx) => {
      const parsed = CreateTransactionSchema.safeParse(payload);
      if (!parsed.success) throw new Error('type, amount and description are required');
      const p = parsed.data;
      const bal = await recalcBalance(ctx, p.type, p.amount);
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO cash__transaction (type, amount, description, category, reference_type, reference_id, balance_after) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
          [p.type, p.amount, p.description, p.category ?? null, p.referenceType ?? null, p.referenceId ?? null, bal < 0 ? 0 : bal],
        );
        t.emit('cash.transaction.created', 1, { id: rows[0].id, type: p.type, amount: p.amount });
        return rows[0].id;
      });
      ctx.logger.info('transaction created', { id, type: p.type, amount: p.amount });
      const txs = await ctx.db.query<TxRow>(`SELECT ${TX_COLUMNS} FROM cash__transaction WHERE id=$1`, [id]);
      return { transaction: mapTransaction(txs[0]) };
    });

    reg.onRequest('getBalance', 1, async (_payload, ctx) => {
      const bal = await getBalance(ctx);
      return { balance: bal, lastUpdated: new Date().toISOString() };
    });

    reg.onRequest('getPeriodSummary', 1, async (payload, ctx) => {
      const period = String((payload as Record<string, unknown>)?.period ?? 'month');
      let interval: string;
      if (period === 'day') interval = 'CURRENT_DATE';
      else if (period === 'week') interval = "date_trunc('week', CURRENT_DATE)";
      else interval = "date_trunc('month', CURRENT_DATE)";
      const sql = `SELECT
          COALESCE(SUM(amount) FILTER (WHERE type='credit'), 0)::float8 AS credits,
          COALESCE(SUM(amount) FILTER (WHERE type='debit'), 0)::float8 AS debits,
          COUNT(*)::int AS count
        FROM cash__transaction WHERE created_at >= ${interval}`;
      const rows = await ctx.db.query<{ credits: number; debits: number; count: number }>(sql);
      const r = rows[0] ?? { credits: 0, debits: 0, count: 0 };
      return { summary: { credits: r.credits, debits: r.debits, net: r.credits - r.debits, count: r.count } };
    });

    reg.onRequest('createPlan', 1, async (payload, ctx) => {
      const parsed = CreateInstallmentPlanSchema.safeParse(payload);
      if (!parsed.success) throw new Error('label, totalAmount and installmentCount are required');
      const p = parsed.data;
      const sheet = p.studentId != null;
      if (sheet && p.installmentCount > 20) throw new Error('installmentCount must be between 1 and 20');
      if (sheet && p.enrolmentAmount == null && p.tuitionAmount == null) throw new Error('an enrolment or tuition fee is required');
      // The total of a student sheet is derived here, never trusted from the client:
      // enrolment + tuition after the scholarship %.
      const total = sheet
        ? round2((p.enrolmentAmount ?? 0) + netTuition(p.tuitionAmount ?? 0, p.scholarshipPercent ?? null))
        : p.totalAmount;
      if (total == null || total <= 0) throw new Error('label, totalAmount and installmentCount are required');
      p.totalAmount = total;
      const installmentAmount = Math.round((total / p.installmentCount) * 100) / 100;
      const remainder = Math.round((total - installmentAmount * p.installmentCount) * 100) / 100;
      const planId = await ctx.tx(async (t) => {
        const plans = await t.query<{ id: string }>(
          `INSERT INTO cash__installment_plan (label, total_amount, installment_count, start_date, description, student_id, enrolment_fee_id, enrolment_amount, tuition_fee_id, tuition_amount, scholarship_percent) VALUES ($1,$2,$3,$4::date,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
          [p.label, total, p.installmentCount, p.startDate, p.description?.trim() ?? null,
            p.studentId ?? null, p.enrolmentFeeId ?? null, p.enrolmentAmount ?? null, p.tuitionFeeId ?? null, p.tuitionAmount ?? null, p.scholarshipPercent ?? null],
        );
        const pid = plans[0].id;
        for (let i = 0; i < p.installmentCount; i++) {
          const due = new Date(p.startDate);
          due.setMonth(due.getMonth() + i);
          const amt = i === p.installmentCount - 1 ? installmentAmount + remainder : installmentAmount;
          await t.query(
            'INSERT INTO cash__installment (plan_id, amount, due_date) VALUES ($1,$2,$3::date)',
            [pid, amt, due.toISOString().slice(0, 10)],
          );
        }
        return pid;
      });
      ctx.logger.info('installment plan created', { id: planId, installments: p.installmentCount });
      return { plan: await loadPlan(ctx, planId) };
    });

    async function loadPlan(ctx: PluginExecutionContext, id: string): Promise<InstallmentPlanResponse | null> {
      const plan = await fetchPlan(ctx, id);
      if (!plan) return null;
      const insts = await ctx.db.query<InstRow>(`SELECT ${INST_COLUMNS} FROM cash__installment WHERE plan_id=$1 ORDER BY due_date ASC, id ASC`, [id]);
      return { ...mapPlan(plan), installments: insts.map(mapInstallment) };
    }

    reg.onRequest('listPlans', 1, async (_payload, ctx) => {
      const plans = await ctx.db.query<PlanRow>(`SELECT ${PLAN_COLUMNS} FROM cash__installment_plan ORDER BY created_at DESC, id DESC`);
      const result: InstallmentPlanResponse[] = [];
      for (const p of plans) {
        const insts = await ctx.db.query<InstRow>(`SELECT ${INST_COLUMNS} FROM cash__installment WHERE plan_id=$1 ORDER BY due_date ASC, id ASC`, [p.id]);
        result.push({ ...mapPlan(p), installments: insts.map(mapInstallment) });
      }
      return { plans: result };
    });

    reg.onRequest('getPlan', 1, async (payload, ctx) => {
      const id = String((payload as Record<string, unknown>)?.id ?? '').trim();
      if (!id) throw new Error('id is required');
      const plan = await loadPlan(ctx, id);
      if (!plan) return { plan: null };
      return { plan };
    });

    reg.onRequest('deletePlan', 1, async (payload, ctx) => {
      const id = String((payload as Record<string, unknown>)?.id ?? '').trim();
      if (!id) throw new Error('id is required');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM cash__installment_plan WHERE id=$1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('plan not found');
      });
      ctx.logger.info('installment plan deleted', { id });
      return { id, deleted: true };
    });

    reg.onRequest('markInstallmentPaid', 1, async (payload, ctx) => {
      const id = String((payload as Record<string, unknown>)?.id ?? '').trim();
      const notes = String((payload as Record<string, unknown>)?.notes ?? '').trim() || null;
      if (!id) throw new Error('id is required');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('UPDATE cash__installment SET paid_at=now(), notes=$2, updated_at=now() WHERE id=$1 RETURNING id', [id, notes]);
        if (!rows[0]) throw new Error('installment not found');
      });
      ctx.logger.info('installment marked paid', { id });
      const inst = (await ctx.db.query<InstRow>(`SELECT ${INST_COLUMNS} FROM cash__installment WHERE id=$1`, [id]))[0];
      return { installment: mapInstallment(inst) };
    });

    reg.onEvent('cash.expense.created', 1, async (payload, ctx) => {
      ctx.logger.info('event received: expense.created', { id: (payload as Record<string, unknown>)?.id });
    });
  },
};

export default cash;
