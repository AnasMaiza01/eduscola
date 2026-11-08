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
import teachersPlugin from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import teacherPaymentsPlugin from '@eduscola/plugin-teacher-payments';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Teacher Payments end-to-end suite (Phase 6, Step 2).
 *
 * Rate management (set/upsert/current/history) + payment CRUD + AUTO-CALCULATION
 * (hours from the Classes plugin × current rate, over the bus) + markPaid +
 * getPending + getSummary + cross-module teacherName resolution + tenant
 * isolation + auth + events — all over real HTTP.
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
const today = () => new Date().toISOString().slice(0, 10);

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the teacher-payments e2e');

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
  const plugins = [teachersPlugin, coursesPlugin, classesPlugin, teacherPaymentsPlugin];
  for (const p of plugins) await runtime.register(p);
  // Subscription: these suites exercise Professional/Enterprise features — upgrade the tenants.
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['teacher_payments__payment', 'teacher_payments__rate', 'teacher_payments__fee_configuration', 'classes__class_student', 'classes__class', 'courses__course', 'teachers__teacher']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of ['teacher-payments.rate.set', 'teacher-payments.payment.created', 'teacher-payments.payment.updated', 'teacher-payments.payment.marked-paid']) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const token = (tenantId: string) =>
    jwt.sign({ userId: `e2e-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = token('acme');
  const globex = token('globex');

  const PORT = Number(process.env.E2E_TEACHER_PAYMENTS_PORT ?? 4096);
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

  const mkTeacher = async (tok: string, name: string, email: string) =>
    (await send('POST', '/teachers', tok, { name, email })).body.teacher;

  const ada = await mkTeacher(acme, 'Ada Lovelace', 'ada@acme.test');
  const alan = await mkTeacher(acme, 'Alan Turing', 'alan@acme.test');

  // ==========================================================================
  banner('1. Rate management (set, upsert same date, history, current)');
  const r1 = await send('PUT', '/teacher-payments/rates', acme, { teacherId: ada.id, ratePerHour: 50, effectiveDate: '2020-01-01' });
  check('setRate(ada) → rate 50, teacherName resolved', r1.ok && r1.body.rate.ratePerHour === 50 && r1.body.rate.teacherName === 'Ada Lovelace');
  check('reject ratePerHour <= 0 → 400', (await send('PUT', '/teacher-payments/rates', acme, { teacherId: ada.id, ratePerHour: 0, effectiveDate: '2020-01-01' })).status === 400);

  // Alan: same-date upsert keeps ONE row; a new date adds history.
  await send('PUT', '/teacher-payments/rates', acme, { teacherId: alan.id, ratePerHour: 30, effectiveDate: '2020-01-01' });
  await send('PUT', '/teacher-payments/rates', acme, { teacherId: alan.id, ratePerHour: 35, effectiveDate: '2020-01-01' }); // same date → update
  await send('PUT', '/teacher-payments/rates', acme, { teacherId: alan.id, ratePerHour: 40, effectiveDate: '2026-06-01' }); // new date → history
  const alanHistory = (await send('GET', `/teacher-payments/rates/${alan.id}/history`, acme)).body.rates as any[];
  check('rate history: same-date upsert + new date = 2 entries', alanHistory.length === 2);
  const alanCurrent = (await send('GET', `/teacher-payments/rates/${alan.id}/current`, acme)).body.rate;
  check('getCurrentRate(alan) = latest in-effect (40 @ 2026-06-01)', alanCurrent.ratePerHour === 40 && alanCurrent.effectiveDate === '2026-06-01');

  // ==========================================================================
  banner('2. Auto-calculation (hours from Classes × current rate, over the bus)');
  const course = (await send('POST', '/courses', acme, { name: 'Algorithms', code: 'CS101', credits: 3 })).body.course;
  // 10 h/week over exactly 4 weeks (28 days) → 40 total hours.
  const cls = (await send('POST', '/classes', acme, {
    courseId: course.id, teacherId: ada.id, name: 'CS101 Fall', startDate: '2026-01-01', endDate: '2026-01-29', room: 'R1', capacity: 30, hoursPerWeek: 10,
  })).body.class;
  check('class stores hours_per_week', cls.hours_per_week === 10);
  const calc = (await send('POST', '/teacher-payments/calculate', acme, { teacherId: ada.id, periodStart: '2026-01-01', periodEnd: '2026-01-29' })).body.calculation;
  check('calculate → totalHours=40 (10/wk × 4 wks)', calc.totalHours === 40);
  check('calculate → ratePerHour=50, amount=2000 (40 × 50)', calc.ratePerHour === 50 && calc.amount === 2000);
  check('reject periodStart >= periodEnd → 400', (await send('POST', '/teacher-payments/calculate', acme, { teacherId: ada.id, periodStart: '2026-01-29', periodEnd: '2026-01-01' })).status === 400);

  // ==========================================================================
  banner('3. Payment CRUD + cross-module resolution');
  const created = await send('POST', '/teacher-payments', acme, {
    teacherId: ada.id, amount: calc.amount, periodStart: '2026-01-01', periodEnd: '2026-01-29', totalHours: calc.totalHours, description: 'January honorarium',
    paymentMethod: 'bank_transfer', ratePerHour: calc.ratePerHour,
  });
  const payment = created.body.payment;
  const pid = payment?.id ?? '';
  check('create → 2xx + payment, amount/hours are numbers', created.ok && !!pid && payment.amount === 2000 && typeof payment.amount === 'number' && payment.totalHours === 40);
  check('create defaults status unpaid, resolves teacherName', payment.status === 'unpaid' && payment.paymentDate === null && payment.teacherName === 'Ada Lovelace');
  check('create stores paymentMethod + rate snapshot', payment.paymentMethod === 'bank_transfer' && payment.ratePerHour === 50);
  check('payslip number auto-generated when omitted (TP-YYYY-######)', !!payment.invoiceNumber && /^TP-\d{4}-\d{6}$/.test(payment.invoiceNumber));
  const listed = (await send('GET', '/teacher-payments', acme)).body.payments as any[];
  check('list includes the payment', listed.some((p) => p.id === pid));
  check('getById → 200', (await send('GET', `/teacher-payments/${pid}`, acme)).status === 200);
  const upd = await send('PATCH', `/teacher-payments/${pid}`, acme, { amount: 2500 });
  check('update patches amount', upd.ok && upd.body.payment.amount === 2500);
  check('reject periodStart >= periodEnd on create → 400', (await send('POST', '/teacher-payments', acme, { teacherId: ada.id, amount: 10, periodStart: '2026-02-10', periodEnd: '2026-02-01', totalHours: 1 })).status === 400);
  check('delete → 2xx', (await send('DELETE', `/teacher-payments/${pid}`, acme)).ok);
  check('getById after delete → 404', (await send('GET', `/teacher-payments/${pid}`, acme)).status === 404);

  // ==========================================================================
  banner('3b. New payslip fields: method defaults, invoice uniqueness, rate snapshot fallback, soft delete');
  const unpaid2 = (await send('POST', '/teacher-payments', acme, { teacherId: ada.id, amount: 600, periodStart: '2026-05-01', periodEnd: '2026-05-31', totalHours: 12 })).body.payment;
  check('create without method defaults to cash', unpaid2?.paymentMethod === 'cash');
  check('create without rate still returns a snapshot (current rate)', unpaid2?.ratePerHour === 50);
  const customInv = (await send('POST', '/teacher-payments', acme, { teacherId: alan.id, amount: 100, periodStart: '2026-06-01', periodEnd: '2026-06-30', totalHours: 3, invoiceNumber: 'TP-2026-CUSTOM' })).body.payment;
  check('client-supplied payslip number is kept verbatim', customInv?.invoiceNumber === 'TP-2026-CUSTOM');
  check('duplicate payslip number → 400 (unique index)', (await send('POST', '/teacher-payments', acme, { teacherId: alan.id, amount: 200, periodStart: '2026-07-01', periodEnd: '2026-07-31', totalHours: 4, invoiceNumber: 'TP-2026-CUSTOM' })).status === 400);
  const rateSnap = (await send('POST', '/teacher-payments', acme, { teacherId: alan.id, amount: 150, periodStart: '2026-08-01', periodEnd: '2026-08-31', totalHours: 5, ratePerHour: 42.5 })).body.payment;
  check('client-supplied rate snapshot is stored', rateSnap?.ratePerHour === 42.5);
  check('unknown paymentMethod → 400', (await send('POST', '/teacher-payments', acme, { teacherId: ada.id, amount: 10, periodStart: '2026-09-01', periodEnd: '2026-09-30', totalHours: 1, paymentMethod: 'monopoly-money' })).status === 400);
  await send('DELETE', `/teacher-payments/${unpaid2.id}`, acme);
  const listAfterDel = (await send('GET', '/teacher-payments', acme)).body.payments as any[];
  check('soft-deleted payslip is hidden from list', !listAfterDel.some((p) => p.id === unpaid2.id));
  check('getById on a soft-deleted payslip → 404', (await send('GET', `/teacher-payments/${unpaid2.id}`, acme)).status === 404);
  const deletedRow = (await db.tenantQueryForTenant<{ deleted_at: string | null }>('acme', `SELECT deleted_at FROM teacher_payments__payment WHERE id = ${unpaid2.id}`))[0];
  check('delete is a soft delete (deleted_at set, row retained)', !!deletedRow?.deleted_at);

  // ==========================================================================
  banner('4. markPaid (status + paymentDate)');
  const toPay = (await send('POST', '/teacher-payments', acme, { teacherId: ada.id, amount: 500, periodStart: '2026-04-01', periodEnd: '2026-04-30', totalHours: 10 })).body.payment;
  const marked = await send('POST', `/teacher-payments/${toPay.id}/mark-paid`, acme);
  check('mark-paid → status paid + paymentDate today', marked.ok && marked.body.payment.status === 'paid' && marked.body.payment.paymentDate === today());

  // ==========================================================================
  banner('5. getPending + getSummary (per teacher)');
  const grace = await mkTeacher(acme, 'Grace Hopper', 'grace@acme.test');
  const g1 = (await send('POST', '/teacher-payments', acme, { teacherId: grace.id, amount: 100, periodStart: '2026-02-01', periodEnd: '2026-02-28', totalHours: 2 })).body.payment;
  await send('POST', '/teacher-payments', acme, { teacherId: grace.id, amount: 200, periodStart: '2026-03-01', periodEnd: '2026-03-31', totalHours: 4 });
  const sum1 = (await send('GET', `/teacher-payments/summary?teacherId=${grace.id}`, acme)).body.summary;
  check('summary(grace): unpaid=300, paid=0, pending=2', sum1.totalUnpaid === 300 && sum1.totalPaid === 0 && sum1.pendingCount === 2);
  await send('POST', `/teacher-payments/${g1.id}/mark-paid`, acme);
  const sum2 = (await send('GET', `/teacher-payments/summary?teacherId=${grace.id}`, acme)).body.summary;
  check('summary(grace) after paying one: unpaid=200, paid=100, pending=1', sum2.totalUnpaid === 200 && sum2.totalPaid === 100 && sum2.pendingCount === 1);
  const pending = (await send('GET', '/teacher-payments/pending', acme)).body.payments as any[];
  check('getPending returns only unpaid', pending.length > 0 && pending.every((p) => p.status === 'unpaid'));

  // ==========================================================================
  banner('6. Tenant isolation (acme ↔ globex)');
  const gTeacher = await mkTeacher(globex, 'Globex Teacher', 'gt@globex.test');
  await send('PUT', '/teacher-payments/rates', globex, { teacherId: gTeacher.id, ratePerHour: 99, effectiveDate: '2020-01-01' });
  await send('POST', '/teacher-payments', globex, { teacherId: gTeacher.id, amount: 999, periodStart: '2026-01-01', periodEnd: '2026-01-31', totalHours: 5 });
  const acmeAll = (await send('GET', '/teacher-payments', acme)).body.payments as any[];
  const globexAll = (await send('GET', '/teacher-payments', globex)).body.payments as any[];
  check('each tenant sees only its own payments', globexAll.length === 1 && !acmeAll.some((p) => p.amount === 999));
  const globexDb = Number((await db.tenantQueryForTenant<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM teacher_payments__payment'))[0]?.c);
  check('row counts isolated per schema (t_globex=1)', globexDb === 1);
  // BIGSERIAL restarts per schema, so acme's Ada and globex's teacher share id "1":
  // querying the same id in each tenant returns THAT tenant's own rate — proving
  // the rate table is schema-isolated (acme Ada = 50, globex = 99).
  const acmeRate = (await send('GET', `/teacher-payments/rates/${ada.id}/current`, acme)).body.rate;
  const globexRate = (await send('GET', `/teacher-payments/rates/${gTeacher.id}/current`, globex)).body.rate;
  check('rate table isolated per schema (acme=50, globex=99 for same id)', acmeRate?.ratePerHour === 50 && globexRate?.ratePerHour === 99);
  const acmeUnknown = (await send('GET', `/teacher-payments/rates/99999/current`, acme)).body.rate;
  check('unknown teacher → current rate null', acmeUnknown === null);

  // ==========================================================================
  banner('6b. Payslip PDF (server-rendered, /documents/pdf/teacher-payslip)');
  const psRes = await fetch(`${B}/documents/pdf/teacher-payslip?paymentId=${rateSnap.id}`, { headers: { Authorization: `Bearer ${acme}` } });
  const psBytes = Buffer.from(await psRes.arrayBuffer());
  check('payslip PDF → 200 application/pdf', psRes.status === 200 && String(psRes.headers.get('content-type')).includes('application/pdf'));
  check('payslip PDF starts with %PDF + has content', psBytes.subarray(0, 4).toString() === '%PDF' && psBytes.length > 1024);
  check('payslip PDF without paymentId → 400', (await send('GET', '/documents/pdf/teacher-payslip', acme)).status === 400);

  // ==========================================================================
  banner('6b-bis. Gross / deductions / net');
  // `amount` is always the GROSS figure and `netAmount` is derived on read, so
  // the two can never drift apart in storage the way a stored net would.
  const gross = (await send('POST', '/teacher-payments', acme, {
    teacherId: ada.id, amount: 1000, periodStart: '2026-06-01', periodEnd: '2026-06-30', totalHours: 20, deductions: 150,
  })).body.payment;
  check('create accepts deductions', gross?.deductions === 150);
  check('netAmount is derived (1000 − 150)', gross?.netAmount === 850);
  check('amount stays the GROSS figure', gross?.amount === 1000);
  const noDed = (await send('POST', '/teacher-payments', acme, {
    teacherId: ada.id, amount: 500, periodStart: '2026-07-01', periodEnd: '2026-07-30', totalHours: 10,
  })).body.payment;
  check('deductions default to 0 and net equals gross', noDed?.deductions === 0 && noDed?.netAmount === 500);
  const reded = (await send('PATCH', `/teacher-payments/${gross.id}`, acme, { deductions: 250 })).body.payment;
  check('update recomputes net from the new deductions', reded?.deductions === 250 && reded?.netAmount === 750);
  check('negative deductions → 400', (await send('PATCH', `/teacher-payments/${gross.id}`, acme, { deductions: -5 })).status === 400);
  const dedPdf = await fetch(`${B}/documents/pdf/teacher-payslip?paymentId=${gross.id}`, { headers: { Authorization: `Bearer ${acme}` } });
  check('payslip with deductions still renders', dedPdf.status === 200);
  for (const row of [gross, noDed]) await send('DELETE', `/teacher-payments/${row.id}`, acme);

  // ==========================================================================
  banner('6c. Fee configurations (reusable named pay-rate templates)');
  const fc1 = await send('POST', '/teacher-payments/fee-configurations', acme, {
    name: 'Vacataire — Doctorat', calculationType: 'hourly', hourlyRate: 45, qualification: 'Docteur', teacherType: 'vacataire',
  });
  check('create fee config → 2xx + hourlyRate stored', fc1.ok && fc1.body.feeConfiguration.hourlyRate === 45 && fc1.body.feeConfiguration.calculationType === 'hourly');
  check('create fee config defaults isActive true', fc1.body.feeConfiguration.isActive === true);
  check('missing rate field for calculationType → 400', (await send('POST', '/teacher-payments/fee-configurations', acme, { name: 'Bad config', calculationType: 'monthly' })).status === 400);
  const fc2 = (await send('POST', '/teacher-payments/fee-configurations', acme, { name: 'Permanent — Fixe', calculationType: 'fixed', fixedAmount: 1200 })).body.feeConfiguration;
  const fcList = (await send('GET', '/teacher-payments/fee-configurations', acme)).body.feeConfigurations as any[];
  check('list returns both configs', fcList.length === 2 && fcList.some((c) => c.id === fc1.body.feeConfiguration.id) && fcList.some((c) => c.id === fc2.id));
  const fcUpd = await send('PATCH', `/teacher-payments/fee-configurations/${fc2.id}`, acme, { fixedAmount: 1500, isActive: false });
  check('update patches fixedAmount + isActive', fcUpd.ok && fcUpd.body.feeConfiguration.fixedAmount === 1500 && fcUpd.body.feeConfiguration.isActive === false);
  check('update unknown id → 404', (await send('PATCH', '/teacher-payments/fee-configurations/999999', acme, { fixedAmount: 1 })).status === 404);
  check('delete → 2xx', (await send('DELETE', `/teacher-payments/fee-configurations/${fc2.id}`, acme)).ok);
  const fcListAfterDel = (await send('GET', '/teacher-payments/fee-configurations', acme)).body.feeConfigurations as any[];
  check('deleted config hidden from list', !fcListAfterDel.some((c) => c.id === fc2.id));
  check('POST /teacher-payments/fee-configurations without token → 401', (await send('POST', '/teacher-payments/fee-configurations', undefined, { name: 'x', calculationType: 'hourly', hourlyRate: 1 })).status === 401);
  // BIGSERIAL ids restart per schema, so globex's fresh config can share an id
  // with an acme one despite proper isolation — assert by NAME, not id (same
  // caveat the rate-isolation check above already documents).
  const gFc = await send('POST', '/teacher-payments/fee-configurations', globex, { name: 'Globex config', calculationType: 'hourly', hourlyRate: 77 });
  const acmeFcAfterGlobex = (await send('GET', '/teacher-payments/fee-configurations', acme)).body.feeConfigurations as any[];
  check('fee configurations isolated per tenant', gFc.ok && !acmeFcAfterGlobex.some((c) => c.name === 'Globex config'));

  // ==========================================================================
  banner('7. Authentication (AuthGuard on every route)');
  check('GET /teacher-payments without token → 401', (await send('GET', '/teacher-payments')).status === 401);
  check('PUT /teacher-payments/rates without token → 401', (await send('PUT', '/teacher-payments/rates', undefined, { teacherId: ada.id, ratePerHour: 10, effectiveDate: '2020-01-01' })).status === 401);
  check('GET /teacher-payments/pending with forged token → 401', (await send('GET', '/teacher-payments/pending', `${acme}TAMPER`)).status === 401);

  // ==========================================================================
  banner('8. Events emitted on the backbone');
  const gotRate = await waitFor(() => events.some((e) => e.type === 'teacher-payments.rate.set' && e.tenantId === 'acme'));
  check(
    'rate.set + payment.created + updated + marked-paid all published',
    gotRate &&
      events.some((e) => e.type === 'teacher-payments.payment.created') &&
      events.some((e) => e.type === 'teacher-payments.payment.updated') &&
      events.some((e) => e.type === 'teacher-payments.payment.marked-paid'),
  );

  // ==========================================================================
  banner('Teacher Payments plugin — Phase 6 Step 2 E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ TEACHER PAYMENTS E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
