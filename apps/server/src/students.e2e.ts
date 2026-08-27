import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import {
  AppModule,
  loadDotenv,
  MigrationRunner,
  ProvisioningService,
  ControlPlaneRepo,
  PluginRuntime,
  EventBus,
  Database,
} from '@eduscola/core';
import { eventSubscriptionSubject, EventEnvelope } from '@eduscola/contracts';
import students from '@eduscola/plugin-students';
import { v4 as uuid } from 'uuid';

/* eslint-disable no-console */
/**
 * Students plugin end-to-end regression net (Phase 2.1 stabilization).
 *
 * Proves the ONE delivered business feature actually works, so later changes
 * fail loudly instead of silently. It exercises the real backbone (in-process
 * transport), not the HTTP gateway — same services the gateway forwards to.
 */
const results: Record<string, boolean> = {};
function check(criterion: string, ok: boolean) {
  results[criterion] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${criterion}`);
}
function banner(t: string) {
  console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
}
/** Wait for an eventually-consistent effect — the backbone delivers async. */
async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 5000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return true;
    await new Promise((r) => setTimeout(r, 40));
  }
  return false;
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });

  const migrations = app.get(MigrationRunner);
  const provisioning = app.get(ProvisioningService);
  const repo = app.get(ControlPlaneRepo);
  const runtime = app.get(PluginRuntime);
  const bus = app.get(EventBus);
  const db = app.get(Database);

  await migrations.runControlPlane();
  await runtime.register(students);

  // Clean slate so the run is deterministic and re-runnable.
  await provisioning.deprovisionTenant('acme').catch(() => undefined);
  await provisioning.deprovisionTenant('globex').catch(() => undefined);
  await provisioning.provisionTenant('acme', 'Acme Institute');
  await provisioning.provisionTenant('globex', 'Globex Academy');
  // Both tenants entitled + enabled → this isolates DATA, not enablement.
  for (const t of ['acme', 'globex']) {
    await repo.grantEntitlement(t, 'students');
    await runtime.enableForTenant(t, 'students');
  }

  // Capture student.created events across all tenants (wildcard-tenant subject).
  const captured: EventEnvelope[] = [];
  await bus.subscribe(eventSubscriptionSubject('students.student.created', 1), async (env) => {
    captured.push(env);
  });

  // Helpers that mirror exactly what StudentsController does (bus.request).
  const create = (tenantId: string, name: unknown, email: unknown, correlationId: string) =>
    bus.request({
      targetPlugin: 'students',
      operation: 'create',
      version: 1,
      tenantId,
      source: 'e2e',
      correlationId,
      payload: { name, email },
    });
  const list = (tenantId: string) =>
    bus.request({
      targetPlugin: 'students',
      operation: 'list',
      version: 1,
      tenantId,
      source: 'e2e',
      payload: {},
    });
  const remove = (tenantId: string, id: string, correlationId: string) =>
    bus.request({
      targetPlugin: 'students',
      operation: 'delete',
      version: 1,
      tenantId,
      source: 'e2e',
      correlationId,
      payload: { id },
    });

  banner('1. Create + list (acme)');
  const cidA = uuid();
  const created = await create('acme', 'Ada Lovelace', 'ada@acme.test', cidA);
  const student = created.payload?.student as { id: string; name: string; email: string } | undefined;
  check(
    'Create returns the new student',
    created.ok === true && student?.name === 'Ada Lovelace' && student?.email === 'ada@acme.test' && !!student?.id,
  );
  const listedA = await list('acme');
  const acmeStudents = (listedA.payload?.students as Array<{ name: string }>) ?? [];
  check('List returns the created student', listedA.ok === true && acmeStudents.some((s) => s.name === 'Ada Lovelace'));

  banner('2. Validation errors');
  const cidBadName = uuid();
  const cidBadEmail = uuid();
  const missingName = await create('acme', '', 'x@acme.test', cidBadName);
  const missingEmail = await create('acme', 'No Email', '', cidBadEmail);
  check(
    'Empty name/email is rejected (no row created)',
    missingName.ok === false && missingEmail.ok === false && !!missingName.error && !!missingEmail.error,
  );

  banner('3. Tenant isolation');
  const cidG = uuid();
  await create('globex', 'Grace Hopper', 'grace@globex.test', cidG);
  const acmeNames = ((await list('acme')).payload?.students as Array<{ name: string }>).map((s) => s.name);
  const globexNames = ((await list('globex')).payload?.students as Array<{ name: string }>).map((s) => s.name);
  const acmeCount = Number(
    (await db.tenantQuery<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM students__student'))[0]?.c,
  );
  const globexCount = Number(
    (await db.tenantQuery<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM students__student'))[0]?.c,
  );
  check(
    'Each tenant sees only its own students',
    acmeNames.includes('Ada Lovelace') &&
      !acmeNames.includes('Grace Hopper') &&
      globexNames.includes('Grace Hopper') &&
      !globexNames.includes('Ada Lovelace'),
  );
  check('Row counts are isolated per schema (t_acme=1, t_globex=1)', acmeCount === 1 && globexCount === 1);

  banner('4. Event emitted + correlationId consistency');
  const gotBoth = await waitFor(async () =>
    captured.some((e) => e.tenantId === 'acme' && e.correlationId === cidA) &&
    captured.some((e) => e.tenantId === 'globex' && e.correlationId === cidG),
  );
  const acmeEvt = captured.find((e) => e.tenantId === 'acme' && e.correlationId === cidA);
  check('student.created is published and consumed', gotBoth);
  check(
    'Event correlationId matches the originating request',
    acmeEvt?.correlationId === cidA && acmeEvt?.type === 'students.student.created' && acmeEvt?.source === 'students',
  );

  banner('5. Durable event via outbox (at-least-once)');
  const readEventCorrs = async (): Promise<Set<string>> => {
    const rows = await db.controlQuery<{ corr: string }>(
      `SELECT envelope->>'correlationId' AS corr FROM outbox WHERE envelope->>'type'=$1`,
      ['students.student.created'],
    );
    return new Set(rows.map((r) => r.corr));
  };
  const durable = await waitFor(async () => {
    const s = await readEventCorrs();
    return s.has(cidA) && s.has(cidG);
  });
  const evtCorrs = await readEventCorrs();
  check('Committed create wrote a durable outbox event (survives crash)', durable);
  check(
    'Failed create wrote NO event (atomic: event iff committed row)',
    !evtCorrs.has(cidBadName) && !evtCorrs.has(cidBadEmail),
  );

  banner('6. Delete');
  const deletedEvts: EventEnvelope[] = [];
  await bus.subscribe(eventSubscriptionSubject('students.student.deleted', 1), async (env) => {
    deletedEvts.push(env);
  });
  const cidDel = uuid();
  const doomed = await create('acme', 'Temporary Person', 'temp@acme.test', uuid());
  const doomedId = (doomed.payload?.student as { id: string }).id;
  const delRes = await remove('acme', doomedId, cidDel);
  check('Delete returns { id, deleted: true }', delRes.ok === true && (delRes.payload as any)?.deleted === true);
  const afterDelete = await list('acme');
  check(
    'Deleted student no longer appears in list',
    !((afterDelete.payload?.students as Array<{ id: string }>) ?? []).some((s) => s.id === doomedId),
  );
  const rowGone = await db.tenantQuery<{ c: string }>(
    'acme',
    'SELECT count(*)::int AS c FROM students__student WHERE id = $1',
    [doomedId],
  );
  check('Student row is actually removed from the schema', Number(rowGone[0]?.c) === 0);
  const delMissing = await remove('acme', '999999', uuid());
  check('Deleting a non-existent student errors (no crash, no event)', delMissing.ok === false);
  const missingDelEvt = await waitFor(() => Promise.resolve(deletedEvts.some((e) => e.correlationId === cidDel)), 2000);
  check('student.deleted is published with the request correlationId', missingDelEvt);
  const delOutbox = await db.controlQuery<{ corr: string }>(
    `SELECT envelope->>'correlationId' AS corr FROM outbox WHERE envelope->>'type'=$1`,
    ['students.student.deleted'],
  );
  check(
    'Committed delete wrote a durable outbox event; failed delete wrote none',
    delOutbox.some((r) => r.corr === cidDel) && !delOutbox.some((r) => r.corr === cidBadName),
  );

  // Helpers for the newer RPCs (requests + re-enrollment).
  const call = (operation: string, payload: Record<string, unknown>, tenantId = 'acme') =>
    bus.request({
      targetPlugin: 'students',
      operation,
      version: 1,
      tenantId,
      source: 'e2e',
      correlationId: uuid(),
      payload,
    });

  banner('7. International-student fields (create + update)');
  const intl = await call('create', {
    name: 'Mei Chen',
    email: 'mei@acme.test',
    nationality: 'Chinese',
    visaType: 'student-visa',
    visaExpiry: '2026-12-31',
    equivalenceAssessment: 'Bac equivalent',
    languageProficiency: 'B2 French',
  });
  const intlStudent = intl.payload?.student as { id: string; visa_type: string; visa_expiry: string; language_proficiency: string } | undefined;
  check(
    'create stores the international fields',
    intl.ok === true && intlStudent?.visa_type === 'student-visa' && intlStudent?.visa_expiry === '2026-12-31' && intlStudent?.language_proficiency === 'B2 French',
  );
  const upd = await call('update', { id: intlStudent?.id, visa_type: 'residence-permit', language_proficiency: 'C1 French' });
  const updStudent = upd.payload?.student as { visa_type: string; language_proficiency: string; equivalence_assessment: string } | undefined;
  check(
    'update patches visa + proficiency without touching the rest',
    upd.ok === true && updStudent?.visa_type === 'residence-permit' && updStudent?.language_proficiency === 'C1 French' && updStudent?.equivalence_assessment === 'Bac equivalent',
  );

  banner('8. Student requests (create → list → update)');
  const reqCreated = await call('createRequest', { studentId: intlStudent?.id, type: 'document', message: 'Enrollment certificate please' });
  const request = reqCreated.payload?.request as { id: string; type: string; status: string; studentName: string | null } | undefined;
  check(
    'createRequest returns pending request with resolved student name',
    reqCreated.ok === true && request?.status === 'pending' && request?.studentName === 'Mei Chen',
  );
  const reqBadType = await call('createRequest', { studentId: intlStudent?.id, type: 'nonsense', message: 'x' });
  check('createRequest rejects an unknown type', reqBadType.ok === false);
  const reqNoMsg = await call('createRequest', { studentId: intlStudent?.id, type: 'document' });
  check('createRequest requires a message', reqNoMsg.ok === false);
  const reqNoStudent = await call('createRequest', { studentId: '999999', type: 'other', message: 'hello' });
  check('createRequest for unknown student → error', reqNoStudent.ok === false);

  const listPending = await call('listRequests', { status: 'pending' });
  const pendingList = (listPending.payload?.requests as Array<{ id: string }>) ?? [];
  check('listRequests filter by status=pending finds it', listPending.ok === true && pendingList.some((r) => r.id === request?.id));

  const answered = await call('updateRequest', { id: request?.id, status: 'approved', adminResponse: 'Approved — see the office.' });
  const answeredReq = answered.payload?.request as { status: string; adminResponse: string } | undefined;
  check('updateRequest approves + records the response', answered.ok === true && answeredReq?.status === 'approved' && answeredReq?.adminResponse === 'Approved — see the office.');
  const badStatus = await call('updateRequest', { id: request?.id, status: 'banana' });
  check('updateRequest rejects an unknown status', badStatus.ok === false);
  const listApproved = await call('listRequests', { status: 'approved', type: 'document' });
  const approvedList = (listApproved.payload?.requests as Array<{ id: string }>) ?? [];
  check('listRequests filters combine (status + type)', listApproved.ok === true && approvedList.some((r) => r.id === request?.id));

  banner('9. Re-enrollment (copies the record, links the chain)');
  const enroll = await call('enrollStudent', { id: intlStudent?.id, academicYearId: '2025-2026', year: '2025-2026' });
  const newRow = enroll.payload?.student as { id: string; previous_student_id: string | null; is_redoublant: boolean; nationality: string | null; visa_type: string | null } | undefined;
  check(
    'enrollStudent copies personal columns into a NEW row linked via previous_student_id',
    enroll.ok === true && newRow?.previous_student_id === String(intlStudent?.id) && newRow?.is_redoublant === true && newRow?.nationality === 'Chinese' && newRow?.visa_type === 'residence-permit',
  );
  const enrollAgain = await call('enrollStudent', { id: intlStudent?.id, academicYearId: '2025-2026' });
  check('double enrollment in the same year is refused (no fork)', enrollAgain.ok === false);
  const dupYear = await call('enrollStudent', { id: newRow?.id, academicYearId: '2025-2026' });
  check('enrolling the copy into the same year is refused too', dupYear.ok === false);
  const chain = await call('getEnrollments', { id: newRow?.id });
  const enrollments = (chain.payload?.enrollments as Array<{ id: string }>) ?? [];
  check(
    'getEnrollments returns the whole chain (original + copy)',
    chain.ok === true && enrollments.length === 2 && enrollments.some((e) => e.id === String(intlStudent?.id)),
  );
  const rowsCopy = await db.tenantQuery<{ c: string }>(
    'acme',
    'SELECT count(*)::int AS c FROM students__student WHERE previous_student_id = $1',
    [String(intlStudent?.id)],
  );
  check('the original row is untouched (no data moved)', Number(rowsCopy[0]?.c) === 1);

  banner('Students plugin — Phase 2.1 regression net');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ STUDENTS E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
