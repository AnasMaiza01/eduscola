import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  PlatformModule,
  loadDotenv,
  MigrationRunner,
  ProvisioningService,
  ControlPlaneRepo,
  PluginRuntime,
  EventBus,
  Database,
} from '@eduscola/core';
import { eventSubscriptionSubject, EventEnvelope } from '@eduscola/contracts';
import studentsPlugin from '@eduscola/plugin-students';
import paymentsPlugin from '@eduscola/plugin-payments';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Student Payments end-to-end suite (Phase 6, Step 1).
 *
 * CRUD + cross-module studentName resolution (over the bus) + markPaid (status +
 * paymentDate) + getByStudent + getOverdue + getSummary + tenant isolation +
 * auth + events — all over real HTTP.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
function check(criterion: string, ok: boolean) {
  results[criterion] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${criterion}`);
}
function banner(t: string) {
  console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
}
async function waitFor(pred: () => boolean, timeoutMs = 5000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, 40));
  }
  return false;
}
/**
 * "Today" in the DATABASE's timezone, not UTC.
 *
 * markPaid stores `COALESCE($3::date, CURRENT_DATE)`, and Postgres evaluates
 * CURRENT_DATE in the server's local zone (Europe/Berlin here, UTC+1/+2). The
 * old implementation used `toISOString()`, which is always UTC — so every night
 * between 00:00 and 02:00 local the database said "today" while the test still
 * said "yesterday", and `mark-paid sets paymentDate to today` failed. It passed
 * again by morning, which is what made it look flaky rather than wrong.
 *
 * Building the string from the LOCAL date parts matches what the database will
 * write, at every hour of the day.
 */
const today = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the payments e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const bus = app.get(EventBus);
  const db = app.get(Database);

  await migrations.runControlPlane();
  for (const [id, name] of [
    ['acme', 'Acme Institute'],
    ['globex', 'Globex Academy'],
  ] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }
  const plugins = [studentsPlugin, paymentsPlugin];
  for (const p of plugins) await runtime.register(p);
  // Subscription: these suites exercise Professional/Enterprise features — upgrade the tenants.
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['payments__payment', 'students__student']) {
      await db.tenantQuery(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of ['payments.payment.created', 'payments.payment.updated', 'payments.payment.marked-paid']) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const token = (tenantId: string, role?: string) =>
    jwt.sign({ userId: `e2e-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId, ...(role ? { role } : {}) }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = token('acme');
  const globex = token('globex');
  const acmeAdmin = token('acme', 'Admin');

  const PORT = Number(process.env.E2E_PAYMENTS_PORT ?? 4095);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, tok?: string, body?: unknown) => {
    const r = await fetch(`${B}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };

  const mkStudent = async (tok: string, name: string, email: string) =>
    (await send('POST', '/students', tok, { name, email })).body.student;

  const ada = await mkStudent(acme, 'Ada Lovelace', 'ada@acme.test');
  const alan = await mkStudent(acme, 'Alan Turing', 'alan@acme.test');

  // ==========================================================================
  banner('1. CRUD + cross-module studentName resolution (acme)');
  const created = await send('POST', '/payments', acme, {
    studentId: ada.id,
    amount: 250.5,
    dueDate: '2026-09-01',
    description: 'Term 1 tuition',
  });
  const payment = created.body.payment;
  const pid = payment?.id ?? '';
  check('create → 2xx + payment, amount is a number', created.ok && !!pid && payment.amount === 250.5 && typeof payment.amount === 'number');
  check('create defaults status to unpaid', payment.status === 'unpaid' && payment.paymentDate === null);
  check('create resolved studentName over the bus', payment.studentName === 'Ada Lovelace');

  const listed = (await send('GET', '/payments', acme)).body.payments as any[];
  check('list includes the payment (resolved)', listed.some((p) => p.id === pid && p.studentName === 'Ada Lovelace'));
  const got = await send('GET', `/payments/${pid}`, acme);
  check('getById → 200 + payment', got.status === 200 && got.body.payment.id === pid);
  const upd = await send('PATCH', `/payments/${pid}`, acme, { amount: 300, description: 'Term 1 (revised)' });
  check('update patches amount + description', upd.ok && upd.body.payment.amount === 300 && upd.body.payment.description === 'Term 1 (revised)');
  check('reject amount <= 0 → 400', (await send('POST', '/payments', acme, { studentId: ada.id, amount: 0, dueDate: '2026-09-01' })).status === 400);
  check('delete → 2xx', (await send('DELETE', `/payments/${pid}`, acme)).ok);
  check('getById after delete → 404', (await send('GET', `/payments/${pid}`, acme)).status === 404);

  // ==========================================================================
  banner('2. markPaid (status + paymentDate)');
  const toPay = (await send('POST', '/payments', acme, { studentId: ada.id, amount: 120, dueDate: '2026-10-01' })).body.payment;
  const marked = await send('POST', `/payments/${toPay.id}/mark-paid`, acme, { status: 'paid' });
  check('mark-paid → 2xx, status becomes paid', marked.ok && marked.body.payment.status === 'paid');
  check('mark-paid sets paymentDate to today', marked.body.payment.paymentDate === today());
  const withDate = (await send('POST', '/payments', acme, { studentId: ada.id, amount: 90, dueDate: '2026-10-05' })).body.payment;
  const markedPartial = await send('POST', `/payments/${withDate.id}/mark-paid`, acme, { status: 'partial', paymentDate: '2026-10-04' });
  check('mark-paid partial with explicit date', markedPartial.ok && markedPartial.body.payment.status === 'partial' && markedPartial.body.payment.paymentDate === '2026-10-04');

  // ==========================================================================
  banner('3. getByStudent');
  await send('POST', '/payments', acme, { studentId: alan.id, amount: 400, dueDate: '2026-11-01' });
  const adaPayments = (await send('GET', `/payments/student/${ada.id}`, acme)).body.payments as any[];
  const alanPayments = (await send('GET', `/payments/student/${alan.id}`, acme)).body.payments as any[];
  check('getByStudent(ada) → only ada payments', adaPayments.length === 2 && adaPayments.every((p) => String(p.studentId) === String(ada.id)));
  check('getByStudent(alan) → only alan payments', alanPayments.length === 1 && alanPayments[0].studentName === 'Alan Turing');

  // ==========================================================================
  banner('4. getOverdue (unsettled + past due only)');
  // A fresh student with deterministic payments for overdue + summary asserts.
  const grace = await mkStudent(acme, 'Grace Hopper', 'grace@acme.test');
  const pastDue = (await send('POST', '/payments', acme, { studentId: grace.id, amount: 100, dueDate: '2020-01-01' })).body.payment; // overdue
  await send('POST', '/payments', acme, { studentId: grace.id, amount: 200, dueDate: '2999-01-01' }); // future, not overdue
  const overdue = (await send('GET', '/payments/overdue', acme)).body.payments as any[];
  check('overdue includes the past-due unpaid payment', overdue.some((p) => p.id === pastDue.id));
  check('overdue excludes future-due payments', overdue.every((p) => p.dueDate < today()));

  // ==========================================================================
  banner('5. getSummary (per student, then after mark-paid)');
  const sum1 = (await send('GET', `/payments/summary?studentId=${grace.id}`, acme)).body.summary;
  check('summary(grace): totalDue=300, totalPaid=0, overdueCount=1', sum1.totalDue === 300 && sum1.totalPaid === 0 && sum1.overdueCount === 1);
  await send('POST', `/payments/${pastDue.id}/mark-paid`, acme, { status: 'paid' });
  const sum2 = (await send('GET', `/payments/summary?studentId=${grace.id}`, acme)).body.summary;
  check('summary(grace) after paying the overdue one: totalDue=200, totalPaid=100, overdueCount=0', sum2.totalDue === 200 && sum2.totalPaid === 100 && sum2.overdueCount === 0);

  // ==========================================================================
  banner('6. feeType + cash report (getReport)');
  const feePayment = (await send('POST', '/payments', acme, { studentId: ada.id, amount: 500, dueDate: '2026-09-15', feeType: 'registration' })).body.payment;
  check('create stores the feeType', feePayment?.feeType === 'registration');
  const defaultFee = (await send('POST', '/payments', acme, { studentId: alan.id, amount: 700, dueDate: '2026-09-16' })).body.payment;
  check('create without feeType defaults to tuition', defaultFee?.feeType === 'tuition');
  const badFee = await send('POST', '/payments', acme, { studentId: ada.id, amount: 100, dueDate: '2026-09-17', feeType: 'nonsense' });
  check('create with an unknown feeType → 400', badFee.status === 400);

  // Baseline BEFORE this section's payments: earlier sections already marked
  // payments paid today, so assert on the DELTA this section produces.
  const before = (await send('GET', `/payments/report?from=${today()}&to=${today()}`, acmeAdmin)).body.report;
  const beforeIncome = before?.incomeTotal ?? 0;
  const beforeFeeTuition = (before?.byFeeType ?? []).find((r: { fee_type: string }) => r.fee_type === 'tuition')?.collected ?? 0;
  const beforeFeeReg = (before?.byFeeType ?? []).find((r: { fee_type: string }) => r.fee_type === 'registration')?.collected ?? 0;

  // Three collections on the same date: two paid/tuition + one paid/registration,
  // plus one UNPAID which must never appear in the income totals.
  await send('POST', `/payments/${feePayment.id}/mark-paid`, acme, { status: 'paid' });
  await send('POST', `/payments/${defaultFee.id}/mark-paid`, acme, { status: 'paid' });
  const dupTuition = (await send('POST', '/payments', acme, { studentId: alan.id, amount: 300, dueDate: '2026-09-18' })).body.payment;
  await send('POST', `/payments/${dupTuition.id}/mark-paid`, acme, { status: 'paid' });
  await send('POST', '/payments', acme, { studentId: ada.id, amount: 9999, dueDate: '2026-09-19' }); // unpaid → excluded

  const report = (await send('GET', `/payments/report?from=${today()}&to=${today()}`, acmeAdmin)).body.report;
  check('report → 2xx with incomeTotal summing only paid/partial', report?.incomeTotal === beforeIncome + 1500);
  const byFeeType = (report?.byFeeType ?? []) as Array<{ fee_type: string; collected: number }>;
  const feeTypeMap = Object.fromEntries(byFeeType.map((r) => [r.fee_type, r.collected]));
  check(
    'report groups collected by fee type (tuition +1000, registration +500)',
    feeTypeMap.tuition === beforeFeeTuition + 1000 && feeTypeMap.registration === beforeFeeReg + 500,
  );
  const byDate = (report?.byDate ?? []) as Array<{ date: string; collected: number }>;
  check(
    'report groups by date and its rows sum to incomeTotal',
    byDate.length >= 1 && byDate.reduce((s, r) => s + r.collected, 0) === report.incomeTotal,
  );
  check('report is Admin/Manager only (bare token → 403)', (await send('GET', `/payments/report?from=${today()}&to=${today()}`, acme)).status === 403);

  // ==========================================================================
  banner('7. Tenant isolation (acme ↔ globex)');
  const gStudent = await mkStudent(globex, 'Globex Student', 'gs@globex.test');
  await send('POST', '/payments', globex, { studentId: gStudent.id, amount: 999, dueDate: '2026-09-01' });
  const acmeAll = (await send('GET', '/payments', acme)).body.payments as any[];
  const globexAll = (await send('GET', '/payments', globex)).body.payments as any[];
  check('each tenant sees only its own payments', globexAll.length === 1 && !acmeAll.some((p) => p.amount === 999));
  const acmeDb = Number((await db.tenantQuery<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM payments__payment'))[0]?.c);
  const globexDb = Number((await db.tenantQuery<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM payments__payment'))[0]?.c);
  check('row counts isolated per schema (t_globex=1)', globexDb === 1 && acmeDb >= 4);

  // ==========================================================================
  banner('8. Authentication (AuthGuard on every /payments route)');
  check('GET /payments without token → 401', (await send('GET', '/payments')).status === 401);
  check('POST /payments without token → 401', (await send('POST', '/payments', undefined, { studentId: ada.id, amount: 10, dueDate: '2026-09-01' })).status === 401);
  check('GET /payments/overdue with forged token → 401', (await send('GET', '/payments/overdue', `${acme}TAMPER`)).status === 401);

  // ==========================================================================
  banner('9. Events emitted on the backbone');
  const gotCreated = await waitFor(() => events.some((e) => e.type === 'payments.payment.created' && e.tenantId === 'acme'));
  check(
    'payment.created + updated + marked-paid all published',
    gotCreated && events.some((e) => e.type === 'payments.payment.updated') && events.some((e) => e.type === 'payments.payment.marked-paid'),
  );

  // ==========================================================================
  banner('Payments plugin — Phase 6 Step 1 E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ PAYMENTS E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
