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
 * Finances end-to-end suite — the RECEIPT LEDGER and INVOICE entity.
 *
 * These cover the half of the money model that did not exist before: a charge
 * (`payments__payment`) could be flagged `partial` but recorded nowhere HOW MUCH
 * had been received, so `getSummary`/`getBalance` counted a 90 %-settled fee as
 * fully owed. `payments.e2e.ts` still owns plain charge CRUD/markPaid/overdue;
 * this suite owns receipts, invoices, proportional scholarships and the
 * corrected roll-ups, so neither file has to know about the other's fixtures.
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
/** Local date parts, not toISOString() — Postgres CURRENT_DATE is server-local. */
const today = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const near = (a: number, b: number) => Math.abs(Number(a) - Number(b)) < 0.005;

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the finances e2e');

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
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    // Order matters: receipts/invoice items reference charges.
    for (const tbl of [
      'payments__receipt',
      'payments__invoice_item',
      'payments__invoice',
      'payments__payment',
      'payments__scholarship',
      'students__student',
    ]) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of ['payments.receipt.recorded', 'payments.invoice.created', 'payments.invoice.updated']) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const token = (tenantId: string, role?: string) =>
    jwt.sign(
      { userId: `e2e-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId, ...(role ? { role } : {}) },
      secret,
      { algorithm: 'HS256', expiresIn: 3600 },
    );
  const acme = token('acme', 'Admin');
  const globex = token('globex', 'Admin');

  const PORT = Number(process.env.E2E_FINANCES_PORT ?? 4102);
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
  const mkCharge = async (tok: string, studentId: string, amount: number, dueDate: string, feeType = 'tuition') =>
    (await send('POST', '/payments', tok, { studentId, amount, dueDate, feeType })).body.payment;

  const ada = await mkStudent(acme, 'Ada Lovelace', 'ada@fin.test');
  const alan = await mkStudent(acme, 'Alan Turing', 'alan@fin.test');

  // ==========================================================================
  banner('1. Receipt ledger — partial settlement is actually tracked');
  const tuition = await mkCharge(acme, ada.id, 1000, '2026-12-01');
  const r1 = await send('POST', '/payments/receipts', acme, {
    paymentId: tuition.id,
    amount: 400,
    method: 'bank_transfer',
    reference: 'VIR-001',
  });
  check('createReceipt → 2xx + receipt', r1.ok && !!r1.body.receipt?.id);
  check('receipt amount is a number', r1.body.receipt?.amount === 400 && typeof r1.body.receipt.amount === 'number');
  check('receipt number is REC-YYYY-000001', /^REC-\d{4}-000001$/.test(r1.body.receipt?.receiptNumber ?? ''));
  check('receipt resolved studentName over the bus', r1.body.receipt?.studentName === 'Ada Lovelace');
  check('receipt defaults receivedOn to today', r1.body.receipt?.receivedOn === today());

  const afterFirst = (await send('GET', `/payments/${tuition.id}`, acme)).body.payment;
  check('charge status derived → partial', afterFirst.status === 'partial');
  check('charge stays unpaid-dated while partial', afterFirst.paymentDate === null);

  const s1 = (await send('GET', `/payments/${tuition.id}/settlement`, acme)).body.settlement;
  check('settlement reports amountPaid 400', near(s1.amountPaid, 400));
  check('settlement reports remaining 600', near(s1.remaining, 600));
  check('settlement lists the receipt', s1.receipts.length === 1);

  // ==========================================================================
  banner('2. Over-settlement is refused');
  const over = await send('POST', '/payments/receipts', acme, { paymentId: tuition.id, amount: 700 });
  check('receipt beyond the outstanding amount → 400', over.status === 400);
  check('refusal names the outstanding figure', String(over.body?.message ?? '').includes('600.00'));
  const stillPartial = (await send('GET', `/payments/${tuition.id}`, acme)).body.payment;
  check('refused receipt did not change the charge', stillPartial.status === 'partial');

  // ==========================================================================
  banner('3. Completing a charge, and reversing a receipt');
  const r2 = await send('POST', '/payments/receipts', acme, { paymentId: tuition.id, amount: 600, method: 'cash' });
  check('second receipt → 2xx', r2.ok);
  check('receipt numbers increment', /^REC-\d{4}-000002$/.test(r2.body.receipt?.receiptNumber ?? ''));
  const settled = (await send('GET', `/payments/${tuition.id}`, acme)).body.payment;
  check('charge status derived → paid', settled.status === 'paid');
  check('charge paymentDate set on full settlement', settled.paymentDate === today());

  const del = await send('DELETE', `/payments/receipts/${r2.body.receipt.id}`, acme);
  check('deleteReceipt → 2xx', del.ok);
  const reverted = (await send('GET', `/payments/${tuition.id}`, acme)).body.payment;
  check('deleting a receipt re-derives the charge → partial', reverted.status === 'partial');
  check('deleting a receipt clears paymentDate', reverted.paymentDate === null);

  // ==========================================================================
  banner('4. A cancelled fee accepts no money');
  const waived = await mkCharge(acme, alan.id, 500, '2026-12-01');
  await send('PATCH', `/payments/${waived.id}`, acme, { status: 'cancelled' });
  const onWaived = await send('POST', '/payments/receipts', acme, { paymentId: waived.id, amount: 10 });
  check('receipt against a cancelled fee → 400', onWaived.status === 400);
  check('receipt on a missing charge → 404', (await send('POST', '/payments/receipts', acme, { paymentId: '99999999', amount: 10 })).status === 404);
  // A charge settled by markPaid holds no receipts, so `remaining` would compute
  // as the full amount and the extra money would re-derive its status back down
  // to partial — indistinguishable from corruption.
  const alreadyPaid = await mkCharge(acme, alan.id, 300, '2026-12-01');
  await send('POST', `/payments/${alreadyPaid.id}/mark-paid`, acme, { status: 'paid' });
  const onPaid = await send('POST', '/payments/receipts', acme, { paymentId: alreadyPaid.id, amount: 10 });
  check('receipt against an already-settled fee → 400', onPaid.status === 400);
  check('the settled fee is untouched by the refusal', (await send('GET', `/payments/${alreadyPaid.id}`, acme)).body.payment.status === 'paid');
  await send('DELETE', `/payments/${alreadyPaid.id}`, acme);
  check('non-positive receipt amount → 400', (await send('POST', '/payments/receipts', acme, { paymentId: tuition.id, amount: 0 })).status === 400);

  // ==========================================================================
  banner('5. Roll-ups net out what was actually received');
  // Ada: one 1000 charge with 400 received. Nothing else live for her.
  const bal = (await send('GET', `/payments/balance/${ada.id}`, acme)).body.balance;
  check('balance.totalDue is the UNSETTLED part (600)', near(bal.totalDue, 600));
  check('balance.totalReceived reports 400', near(bal.totalReceived, 400));
  check('balance.balance nets to 600 with no scholarship', near(bal.balance, 600));

  const sum = (await send('GET', `/payments/summary?studentId=${ada.id}`, acme)).body.summary;
  check('summary.totalDue matches balance.totalDue', near(sum.totalDue, 600));
  check('summary.totalReceived matches', near(sum.totalReceived, 400));

  // ==========================================================================
  banner('6. Proportional scholarships');
  await send('PUT', '/payments/scholarship', acme, { studentId: ada.id, amount: 0, percentage: 25 });
  const pct = (await send('GET', `/payments/balance/${ada.id}`, acme)).body.balance;
  check('percentage award discounts 25% of the outstanding 600', near(pct.scholarship, 150));
  check('balance after percentage award → 450', near(pct.balance, 450));

  await send('PUT', '/payments/scholarship', acme, { studentId: ada.id, amount: 0, percentage: 25, status: 'inactive' });
  const inactive = (await send('GET', `/payments/balance/${ada.id}`, acme)).body.balance;
  check('an inactive award discounts nothing', near(inactive.scholarship, 0) && near(inactive.balance, 600));

  await send('PUT', '/payments/scholarship', acme, { studentId: ada.id, amount: 0, percentage: 100, status: 'active', type: 'full' });
  const full = (await send('GET', `/payments/balance/${ada.id}`, acme)).body.balance;
  check('a full award clears the balance but never goes negative', near(full.balance, 0) && near(full.scholarship, 600));
  await send('DELETE', `/payments/scholarship/${ada.id}`, acme);

  // ==========================================================================
  banner('7. Invoices with line items');
  const lab = await mkCharge(acme, alan.id, 200, '2027-01-15', 'lab');
  const inv = await send('POST', '/payments/invoices', acme, {
    studentId: alan.id,
    dueDate: '2027-02-01',
    items: [
      { description: 'Frais de laboratoire', amount: 200, paymentId: lab.id },
      { description: 'Carte étudiant', amount: 25 },
    ],
  });
  check('createInvoice → 2xx + invoice', inv.ok && !!inv.body.invoice?.id);
  check('invoice number is FAC-YYYY-000001', /^FAC-\d{4}-000001$/.test(inv.body.invoice?.invoiceNumber ?? ''));
  check('invoice total is computed server-side (225)', near(inv.body.invoice?.total, 225));
  check('invoice keeps its two lines in order', inv.body.invoice?.items?.length === 2 && inv.body.invoice.items[0].description === 'Frais de laboratoire');
  check('a line can reference the charge it bills', String(inv.body.invoice.items[0].paymentId) === String(lab.id));
  check('a free-text line has no charge', inv.body.invoice.items[1].paymentId === null);
  check('invoice resolved studentName', inv.body.invoice?.studentName === 'Alan Turing');
  check('invoice defaults to draft', inv.body.invoice?.status === 'draft');

  const invId = inv.body.invoice.id;
  const patched = await send('PATCH', `/payments/invoices/${invId}`, acme, {
    status: 'sent',
    items: [{ description: 'Frais de laboratoire', amount: 200, paymentId: lab.id }],
  });
  check('updateInvoice recomputes the total from the new lines (200)', patched.ok && near(patched.body.invoice.total, 200));
  check('updateInvoice replaces the lines', patched.body.invoice.items.length === 1);
  check('updateInvoice sets status', patched.body.invoice.status === 'sent');

  check('an invoice with no lines → 400', (await send('POST', '/payments/invoices', acme, { studentId: alan.id, items: [] })).status === 400);
  check('an invoice for an unknown student → 400/404', [400, 404].includes((await send('POST', '/payments/invoices', acme, { studentId: '99999999', items: [{ description: 'x', amount: 1 }] })).status));

  const listed = (await send('GET', '/payments/invoices', acme)).body.invoices as any[];
  check('listInvoices returns the invoice', listed.some((i) => String(i.id) === String(invId)));
  check('listInvoices filters by status', ((await send('GET', '/payments/invoices?status=draft', acme)).body.invoices as any[]).length === 0);
  check('getInvoiceById → 200', (await send('GET', `/payments/invoices/${invId}`, acme)).status === 200);
  check('deleteInvoice → 2xx', (await send('DELETE', `/payments/invoices/${invId}`, acme)).ok);
  check('a deleted invoice is gone from reads', (await send('GET', `/payments/invoices/${invId}`, acme)).status === 404);

  // ==========================================================================
  banner('8. Receipt listing + filters');
  const recs = (await send('GET', `/payments/receipts?studentId=${ada.id}`, acme)).body.receipts as any[];
  check('listReceipts by student', recs.length === 1 && String(recs[0].paymentId) === String(tuition.id));
  check('listReceipts filters by method', ((await send('GET', '/payments/receipts?method=cash', acme)).body.receipts as any[]).length === 0);
  check('listReceipts filters by date window', ((await send('GET', `/payments/receipts?from=1990-01-01&to=1990-12-31`, acme)).body.receipts as any[]).length === 0);

  // Charges are SOFT-deleted, so the receipt FK cascade never fires — without an
  // explicit join the money stayed visible in the till ledger while the fee it
  // settled was gone from every other screen. Found in live verification.
  const doomed = await mkCharge(acme, alan.id, 50, '2027-03-01');
  const doomedReceipt = (await send('POST', '/payments/receipts', acme, { paymentId: doomed.id, amount: 50 })).body.receipt;
  check('a receipt is visible while its charge is live', ((await send('GET', '/payments/receipts', acme)).body.receipts as any[]).some((r) => String(r.id) === String(doomedReceipt.id)));
  await send('DELETE', `/payments/${doomed.id}`, acme);
  check('soft-deleting a charge hides its receipts too', !((await send('GET', '/payments/receipts', acme)).body.receipts as any[]).some((r) => String(r.id) === String(doomedReceipt.id)));

  // ==========================================================================
  banner('9. Concurrent receipts get distinct numbers');
  // Two cashiers at once compute the same MAX()+1; the unique index rejects the
  // loser and withNumberRetry re-runs it. Without that, one of these 5xx's.
  const raceCharges = await Promise.all(
    [1, 2, 3, 4].map((i) => mkCharge(acme, alan.id, 100 + i, '2027-04-01')),
  );
  const raced = await Promise.all(
    raceCharges.map((c) => send('POST', '/payments/receipts', acme, { paymentId: c.id, amount: 10 })),
  );
  check('every concurrent receipt succeeded', raced.every((r) => r.ok));
  const racedNumbers = raced.map((r) => r.body.receipt?.receiptNumber);
  check('concurrent receipts got distinct numbers', new Set(racedNumbers).size === racedNumbers.length);
  for (const c of raceCharges) await send('DELETE', `/payments/${c.id}`, acme);

  // ==========================================================================
  banner('10. Tenant isolation');
  // Charge ids are per-tenant BIGSERIAL — acme can legitimately own a charge
  // with the same NUMERIC id as globex's `gCharge.id`, so comparing ids across
  // tenants proves nothing (and falsely failed whenever the two sequences
  // happened to align). Isolation is asserted by EFFECT instead: globex's write
  // must not appear in acme's ledger, and acme's write attempt must never touch
  // globex's row — landing on acme's own same-numbered charge IS isolation.
  const gAda = await mkStudent(globex, 'Grace Hopper', 'grace@fin.test');
  const gCharge = await mkCharge(globex, gAda.id, 300, '2026-12-01');
  const acmeLedgerBefore = ((await send('GET', '/payments/receipts', acme)).body.receipts as any[]).length;
  await send('POST', '/payments/receipts', globex, { paymentId: gCharge.id, amount: 100 });
  const acmeLedgerAfter = ((await send('GET', '/payments/receipts', acme)).body.receipts as any[]).length;
  check('each tenant sees only its own receipts', acmeLedgerAfter === acmeLedgerBefore);
  const crossWrite = await send('POST', '/payments/receipts', acme, { paymentId: gCharge.id, amount: 5 });
  const gReceipts = (await send('GET', `/payments/receipts?paymentId=${gCharge.id}`, globex)).body.receipts as any[];
  check(
    "cross-tenant receipt write never reaches the other tenant's charge",
    gReceipts.length === 1 && Number(gReceipts[0]?.amount) === 100,
  );
  // If acme happened to own a same-numbered charge, the attempt legitimately
  // landed on ACME's OWN row — undo it so later sections and reruns stay clean.
  if (crossWrite.ok && crossWrite.body.receipt?.id) await send('DELETE', `/payments/receipts/${crossWrite.body.receipt.id}`, acme);
  check('receipt numbering restarts per tenant', /000001$/.test(((await send('GET', '/payments/receipts', globex)).body.receipts as any[])[0]?.receiptNumber ?? ''));

  // ==========================================================================
  banner('11. Authentication & role');
  check('GET /payments/receipts without token → 401', (await send('GET', '/payments/receipts')).status === 401);
  check('POST /payments/invoices without token → 401', (await send('POST', '/payments/invoices', undefined, {})).status === 401);
  const teacher = token('acme', 'Teacher');
  check('a Teacher cannot record student money → 403', (await send('POST', '/payments/receipts', teacher, { paymentId: tuition.id, amount: 1 })).status === 403);
  check('a Teacher cannot read the till → 403', (await send('GET', '/payments/receipts', teacher)).status === 403);

  // ==========================================================================
  banner('12. Events on the backbone');
  check(
    'receipt.recorded + invoice.created + invoice.updated all published',
    ['payments.receipt.recorded', 'payments.invoice.created', 'payments.invoice.updated'].every((t) =>
      events.some((e) => e.type === t),
    ),
  );

  // ==========================================================================
  banner('Finances (receipt ledger + invoices) — E2E');
  const failed = Object.entries(results).filter(([, ok]) => !ok);
  if (failed.length) {
    console.log(`\n${failed.length} CHECK(S) FAILED ❌`);
    for (const [c] of failed) console.log(`  ✗ ${c}`);
  } else {
    console.log(`\nALL ${Object.keys(results).length} CHECKS PASSED ✅`);
  }
  await app.close();
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
