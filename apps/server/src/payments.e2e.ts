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
    for (const tbl of ['payments__payment', 'payments__scholarship', 'students__student']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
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
    (await send('POST', '/students', tok, { gender: 'F', name, email })).body.student;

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
  const acmeDb = Number((await db.tenantQueryForTenant<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM payments__payment'))[0]?.c);
  const globexDb = Number((await db.tenantQueryForTenant<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM payments__payment'))[0]?.c);
  check('row counts isolated per schema (t_globex=1)', globexDb === 1 && acmeDb >= 4);

  // ==========================================================================
  banner('10. Payment fields: method, reference, auto invoice number, soft delete');
  const mary = await mkStudent(acme, 'Mary Jackson', 'mary@acme.test');
  const withMethod = (await send('POST', '/payments', acme, { studentId: mary.id, amount: 320, dueDate: '2026-09-05', paymentMethod: 'bank_transfer', reference: 'VIR-88213' })).body.payment;
  check('create stores paymentMethod + reference', withMethod?.paymentMethod === 'bank_transfer' && withMethod?.reference === 'VIR-88213');
  check('create without method defaults to cash', (await send('POST', '/payments', acme, { studentId: mary.id, amount: 50, dueDate: '2026-09-06' })).body.payment?.paymentMethod === 'cash');
  check('invoice number auto-generated when omitted (INV-YYYY-######)', !!withMethod?.invoiceNumber && /^INV-\d{4}-\d{6}$/.test(withMethod.invoiceNumber));
  const customInv = (await send('POST', '/payments', acme, { studentId: mary.id, amount: 60, dueDate: '2026-09-07', invoiceNumber: 'INV-2026-CUSTOM-01' })).body.payment;
  check('client-supplied invoice number is kept verbatim', customInv?.invoiceNumber === 'INV-2026-CUSTOM-01');
  const dupInv = await send('POST', '/payments', acme, { studentId: mary.id, amount: 70, dueDate: '2026-09-08', invoiceNumber: 'INV-2026-CUSTOM-01' });
  check('duplicate invoiceNumber → 400 (unique index)', dupInv.status === 400);
  const badMethod = await send('POST', '/payments', acme, { studentId: mary.id, amount: 80, dueDate: '2026-09-09', paymentMethod: 'dogecoin' });
  check('unknown paymentMethod → 400', badMethod.status === 400);

  // list filters: feeType + due-date range
  await send('POST', '/payments', acme, { studentId: mary.id, amount: 200, dueDate: '2026-10-10', feeType: 'registration' });
  const filteredFee = (await send('GET', '/payments?feeType=registration', acme)).body.payments as any[];
  check('list?feeType=registration returns only that type', filteredFee.length >= 1 && filteredFee.every((p) => p.feeType === 'registration'));
  const ranged = (await send('GET', `/payments?from=2026-10-01&to=2026-10-31`, acme)).body.payments as any[];
  check('list?from&to keeps only payments due in range', ranged.length >= 1 && ranged.every((p) => p.dueDate >= '2026-10-01' && p.dueDate <= '2026-10-31'));

  // explicit `overdue` status: manager-settable, and still caught by getOverdue
  const flaggedOverdue = (await send('POST', '/payments', acme, { studentId: mary.id, amount: 150, dueDate: '2025-01-01', status: 'overdue' })).body.payment;
  check('create accepts explicit status overdue', flaggedOverdue?.status === 'overdue');
  const overdueAfterFlag = (await send('GET', '/payments/overdue', acme)).body.payments as any[];
  check('getOverdue still includes an explicitly overdue row', overdueAfterFlag.some((p) => p.id === flaggedOverdue.id));
  const statusFilter = (await send('GET', '/payments?status=overdue', acme)).body.payments as any[];
  check('list?status=overdue returns the flagged row', statusFilter.length === 1 && statusFilter[0].id === flaggedOverdue.id);

  // soft delete: hidden from reads, row still physically present
  await send('DELETE', `/payments/${customInv.id}`, acme);
  const listAfterDel = (await send('GET', '/payments', acme)).body.payments as any[];
  check('deleted payment is hidden from list', !listAfterDel.some((p) => p.id === customInv.id));
  check('getById on a deleted payment → 404', (await send('GET', `/payments/${customInv.id}`, acme)).status === 404);
  const deletedRow = (await db.tenantQueryForTenant<{ deleted_at: string | null }>('acme', `SELECT deleted_at FROM payments__payment WHERE id = ${customInv.id}`))[0];
  check('delete is a soft delete (deleted_at set, row retained)', !!deletedRow?.deleted_at);

  // ==========================================================================
  banner('11. Scholarships + student balance');
  // Fresh student with deterministic numbers: 700 paid, 300 due.
  const katherine = await mkStudent(acme, 'Katherine Johnson', 'katherine@acme.test');
  const k1 = (await send('POST', '/payments', acme, { studentId: katherine.id, amount: 700, dueDate: '2026-09-01' })).body.payment;
  await send('POST', '/payments', acme, { studentId: katherine.id, amount: 300, dueDate: '2026-12-01' });
  await send('POST', `/payments/${k1.id}/mark-paid`, acme, { status: 'paid' });
  const bal0 = (await send('GET', `/payments/balance/${katherine.id}`, acme)).body.balance;
  check('balance before scholarship: due=300, paid=700, scholarship=0, balance=300', bal0.totalDue === 300 && bal0.totalPaid === 700 && bal0.scholarship === 0 && bal0.balance === 300);

  const setSch = await send('PUT', '/payments/scholarship', acme, { studentId: katherine.id, amount: 250, description: 'Merit 2026' });
  check('setScholarship → 2xx + scholarship row', setSch.ok && setSch.body.scholarship?.amount === 250 && setSch.body.scholarship?.description === 'Merit 2026');
  const bal1 = (await send('GET', `/payments/balance/${katherine.id}`, acme)).body.balance;
  check('balance after scholarship: scholarship=250, balance=50', bal1.scholarship === 250 && bal1.balance === 50);
  const gotSch = await send('GET', `/payments/scholarship/${katherine.id}`, acme);
  check('getScholarship returns the row', gotSch.ok && gotSch.body.scholarship?.amount === 250);
  const listSch = (await send('GET', `/payments/scholarship?studentId=${katherine.id}`, acme)).body.scholarships as any[];
  check('listScholarships has exactly one row for the student', listSch.length === 1 && listSch[0].studentId === katherine.id);
  check('setScholarship accepts a scholarship above totalDue', (await send('PUT', '/payments/scholarship', acme, { studentId: katherine.id, amount: 9999 })).ok);
  const balClamp = (await send('GET', `/payments/balance/${katherine.id}`, acme)).body.balance;
  check('balance floors at 0', balClamp.balance === 0);
  check('upsert: re-setting replaces amount, does not duplicate', (await send('PUT', '/payments/scholarship', acme, { studentId: katherine.id, amount: 150 })).body.scholarship?.amount === 150);
  const afterUpsert = (await send('GET', `/payments/scholarship?studentId=${katherine.id}`, acme)).body.scholarships as any[];
  check('upsert kept a single row', afterUpsert.length === 1);
  check('amount 0 clears the scholarship', (await send('PUT', '/payments/scholarship', acme, { studentId: katherine.id, amount: 0 })).body.scholarship === null);
  const afterClear = (await send('GET', `/payments/scholarship?studentId=${katherine.id}`, acme)).body.scholarships as any[];
  check('list is empty after clearing', afterClear.length === 0);
  await send('PUT', '/payments/scholarship', acme, { studentId: katherine.id, amount: 200, description: 're-added' });
  const delSch = await send('DELETE', `/payments/scholarship/${katherine.id}`, acme);
  check('DELETE /payments/scholarship/:studentId clears it', delSch.ok && delSch.body.deleted === true);
  const afterDelSch = (await send('GET', `/payments/scholarship?studentId=${katherine.id}`, acme)).body.scholarships as any[];
  check('list is empty after delete', afterDelSch.length === 0);
  check('getScholarship on a cleared student returns null', (await send('GET', `/payments/scholarship/${katherine.id}`, acme)).body.scholarship === null);
  check('setScholarship with negative amount → 400', (await send('PUT', '/payments/scholarship', acme, { studentId: katherine.id, amount: -5 })).status === 400);
  const balFinal = (await send('GET', `/payments/balance/${katherine.id}`, acme)).body.balance;
  check('balance back to due after clearing the scholarship', balFinal.scholarship === 0 && balFinal.balance === 300);

  // scholarship tenant isolation
  await send('PUT', '/payments/scholarship', acme, { studentId: katherine.id, amount: 300 });
  const gSch = (await send('GET', `/payments/scholarship/${gStudent.id}`, globex)).body.scholarship;
  check('scholarships are tenant-isolated (globex sees none)', gSch === null);
  const acmeSchRows = Number((await db.tenantQueryForTenant<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM payments__scholarship'))[0]?.c);
  check('acme holds exactly its own scholarship rows', acmeSchRows === 1);

  // ==========================================================================
  banner('12. Invoice PDF (server-rendered, /documents/pdf/invoice)');
  const invRes = await fetch(`${B}/documents/pdf/invoice?paymentId=${withMethod.id}`, { headers: { Authorization: `Bearer ${acme}` } });
  const invBytes = Buffer.from(await invRes.arrayBuffer());
  check('invoice PDF → 200 application/pdf', invRes.status === 200 && String(invRes.headers.get('content-type')).includes('application/pdf'));
  check('invoice PDF starts with %PDF + has content', invBytes.subarray(0, 4).toString() === '%PDF' && invBytes.length > 1024);
  check('invoice PDF without paymentId → 400', (await send('GET', '/documents/pdf/invoice', acme)).status === 400);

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
