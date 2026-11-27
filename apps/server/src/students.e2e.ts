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
    (await db.tenantQueryForTenant<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM students__student'))[0]?.c,
  );
  const globexCount = Number(
    (await db.tenantQueryForTenant<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM students__student'))[0]?.c,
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
  const rowGone = await db.tenantQueryForTenant<{ c: string }>(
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
    'enrollStudent copies personal columns into a NEW row linked via previous_student_id, not flagged as repeating (feedback #677)',
    enroll.ok === true && newRow?.previous_student_id === String(intlStudent?.id) && newRow?.is_redoublant === false && newRow?.nationality === 'Chinese' && newRow?.visa_type === 'residence-permit',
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
  const rowsCopy = await db.tenantQueryForTenant<{ c: string }>(
    'acme',
    'SELECT count(*)::int AS c FROM students__student WHERE previous_student_id = $1',
    [String(intlStudent?.id)],
  );
  check('the original row is untouched (no data moved)', Number(rowsCopy[0]?.c) === 1);

  // A carried-forward row has its own identity and enrolment, and stays editable (a school edits each
  // year's record on its own — e.g. the program). It used to be inserted with no person_id, and the
  // next edit then collided with its enrolment row (students__enrollment_student_year_active_key).
  const personOf = async (studentId: string | undefined) => (await db.tenantQueryForTenant<{ sp: string | null; ep: string | null }>(
    'acme',
    `SELECT s.person_id::text AS sp, (SELECT e.person_id::text FROM students__enrollment e WHERE e.student_id = s.id AND e.deleted_at IS NULL) AS ep
       FROM students__student s WHERE s.id = $1`,
    [String(studentId)],
  ))[0];
  const carried = await personOf(newRow?.id);
  check('a carried-forward row gets its identity, mirrored on its enrolment', !!carried?.sp && carried?.sp === carried?.ep);
  const editCarried = await call('update', { id: newRow?.id, specialization: 'Informatique' });
  check('a carried-forward row can be edited', editCarried.ok === true);

  // A row carried forward BEFORE the fix: no identity on the student nor on its enrolment. Its next edit heals both.
  await db.tenantQueryForTenant('acme', 'UPDATE students__enrollment SET person_id = NULL WHERE student_id = $1', [String(newRow?.id)]);
  await db.tenantQueryForTenant('acme', 'UPDATE students__student SET person_id = NULL WHERE id = $1', [String(newRow?.id)]);
  const healed = await call('update', { id: newRow?.id, specialization: 'Réseaux' });
  const afterHeal = await personOf(newRow?.id);
  check('editing an identity-less carried-forward row works and gives it its identity back', healed.ok === true && !!afterHeal?.sp && afterHeal?.sp === afterHeal?.ep);

  // ==========================================================================
  /*
   * students__enrollment — the per-year enrolment record, held apart from the
   * student's identity. Empty in every tenant and written by nothing in the
   * ordinary student flows; these checks exist so a later backfill/dual-write
   * builds on a tested surface.
   *
   * NOTE the deliberate name split: `getEnrollments` (§9) returns the chain of
   * students__student ROWS produced by re-enrolment, while `listEnrollments`
   * here reads the new table. They answer different questions.
   */
  banner('10. Enrolment records (students__enrollment)');
  const encStudent = (await call('create', { name: 'Enrol Target', email: `enrol-${uuid()}@acme.test` })).payload?.student as { id: string } | undefined;
  const mkEnc = await call('createEnrollment', {
    studentId: encStudent?.id, academicYearId: '2026-2027', programId: 'p-1', cohortId: 'c-9',
    levelYear: '2', isScholarship: true, source: 'e2e',
  });
  const enc = mkEnc.payload?.enrollment as { id: string; student_id: string; status: string; level_year: string; source: string } | undefined;
  check(
    'createEnrollment stores the per-year state and defaults status to registered',
    mkEnc.ok === true && enc?.student_id === String(encStudent?.id) && enc?.status === 'registered' && enc?.level_year === '2' && enc?.source === 'e2e',
  );

  // The partial unique index is the idempotency guarantee a backfill relies on.
  const again = await call('createEnrollment', { studentId: encStudent?.id, academicYearId: '2026-2027', programId: 'p-1' });
  check('a second enrolment for the same student-year is idempotent, not a duplicate',
    again.ok === true && (again.payload?.enrollment as { id: string } | undefined)?.id === enc?.id);

  const otherYear = await call('createEnrollment', { studentId: encStudent?.id, academicYearId: '2027-2028', programId: 'p-1' });
  check('the SAME student can hold enrolments for different years', otherYear.ok === true);

  const listed = await call('listEnrollments', { studentId: encStudent?.id });
  check('listEnrollments returns both years for that student',
    listed.ok === true && ((listed.payload?.enrollments as unknown[]) ?? []).length === 2);
  const byYear = await call('listEnrollments', { academicYearId: '2026-2027' });
  check('listEnrollments filters by academic year',
    byYear.ok === true && ((byYear.payload?.enrollments as Array<{ id: string }>) ?? []).some((e) => e.id === enc?.id));

  const patched = await call('updateEnrollment', { id: enc?.id, status: 'graduated', cohortId: 'c-10' });
  check('updateEnrollment patches only what was sent',
    patched.ok === true && (patched.payload?.enrollment as { status: string; cohort_id: string } | undefined)?.status === 'graduated'
      && (patched.payload?.enrollment as { cohort_id: string } | undefined)?.cohort_id === 'c-10');

  check('deleteEnrollment is a SOFT delete', (await call('deleteEnrollment', { id: enc?.id })).ok === true);
  check('a soft-deleted enrolment leaves the list', ((
    (await call('listEnrollments', { studentId: encStudent?.id })).payload?.enrollments as unknown[]
  ) ?? []).length === 1);
  // Soft-deleted rows are excluded from the partial index, so the year frees up.
  check('the freed student-year can be enrolled again',
    (await call('createEnrollment', { studentId: encStudent?.id, academicYearId: '2026-2027', programId: 'p-2' })).ok === true);

  /*
   * Identity and enrolment are linked by a REAL foreign key (same plugin), with
   * ON DELETE CASCADE. `students.delete` is a HARD `DELETE FROM students__student`
   * — despite the table carrying `deleted_at` and every READ filtering it — so
   * removing a student takes their enrolments with them rather than orphaning
   * rows that no query could ever reach. That is what the FK is for, and it is
   * the behaviour asserted here.
   */
  await call('delete', { id: encStudent?.id });
  const orphans = await db.tenantQueryForTenant<{ c: string }>(
    'acme',
    'SELECT count(*)::int AS c FROM students__enrollment WHERE student_id::text = $1',
    [String(encStudent?.id)],
  );
  check('a hard student delete CASCADES to their enrolments (no orphans)', Number(orphans[0]?.c) === 0);

  // ==========================================================================
  /*
   * DUAL-WRITE. Creating or updating a student mirrors its per-year state into
   * students__enrollment inside the SAME transaction, so the two can never be
   * observed disagreeing and no reconciliation job is needed.
   */
  banner('11. Dual-write (student → enrolment)');
  const dwEmail = `dual-${uuid()}@acme.test`;
  const dw = (await call('create', {
    name: 'Dual Write', email: dwEmail, academicYearId: '2026-2027',
    programId: 'p-dw', classId: 'c-dw', year: '1',
  })).payload?.student as { id: string } | undefined;
  const dwEnc = ((await call('listEnrollments', { studentId: dw?.id })).payload?.enrollments
    ?? []) as Array<{ academic_year_id: string; program_id: string; cohort_id: string | null; level_year: string; source: string }>;
  check(
    'creating a student writes its enrolment in the same transaction',
    dwEnc.length === 1 && dwEnc[0].academic_year_id === '2026-2027'
      && dwEnc[0].program_id === 'p-dw' && dwEnc[0].level_year === '1' && dwEnc[0].source === 'sync',
  );
  /*
   * cohort_id is NULL here even though the payload carried classId, because
   * `students.create` never binds class_id — it is not in its bind() list, while
   * `update` does accept it (EDITABLE_COLUMNS). So a student cannot be created
   * already assigned to a class; it takes a create then an update. Pre-existing
   * behaviour, asserted here so the enrolment mirror is not blamed for it.
   */
  check('create drops classId (pre-existing), so the enrolment has no cohort yet', dwEnc[0]?.cohort_id === null);

  await call('update', { id: dw?.id, programId: 'p-dw2', classId: 'c-dw2', status: 'graduated' });
  const dwAfter = ((await call('listEnrollments', { studentId: dw?.id })).payload?.enrollments
    ?? []) as Array<{ program_id: string; cohort_id: string; status: string }>;
  check(
    'updating the student updates the SAME enrolment, not a second one',
    dwAfter.length === 1 && dwAfter[0].program_id === 'p-dw2'
      && dwAfter[0].cohort_id === 'c-dw2' && dwAfter[0].status === 'graduated',
  );

  // No year means no key to hang an enrolment on — skipped by SQL, not by a branch.
  const noYear = (await call('create', { name: 'No Year', email: `noyear-${uuid()}@acme.test` })).payload?.student as { id: string } | undefined;
  check(
    'a student with no academic year gets no enrolment (and create still succeeds)',
    !!noYear?.id && (((await call('listEnrollments', { studentId: noYear?.id })).payload?.enrollments as unknown[]) ?? []).length === 0,
  );

  // Moving a student to a new year opens a SECOND enrolment; the first is history.
  await call('update', { id: dw?.id, academicYearId: '2027-2028' });
  const dwYears = ((await call('listEnrollments', { studentId: dw?.id })).payload?.enrollments
    ?? []) as Array<{ academic_year_id: string }>;
  check(
    'moving a student to another year opens a second enrolment, keeping the first',
    dwYears.length === 2 && dwYears.some((e) => e.academic_year_id === '2026-2027') && dwYears.some((e) => e.academic_year_id === '2027-2028'),
  );

  // The dual-write and the 0011 backfill share one projection, so a row written
  // either way is identical — this asserts they cannot drift apart.
  const drift = await db.tenantQueryForTenant<{ c: string }>(
    'acme',
    `SELECT count(*)::int AS c
       FROM students__student s
       JOIN students__enrollment e
         ON e.student_id = s.id AND e.academic_year_id = s.academic_year_id AND e.deleted_at IS NULL
      WHERE s.deleted_at IS NULL
        AND (s.program_id IS DISTINCT FROM e.program_id
          OR s.class_id   IS DISTINCT FROM e.cohort_id
          OR s.status     IS DISTINCT FROM e.status)`,
  );
  check('no student/enrolment divergence for the current year', Number(drift[0]?.c) === 0);

  // ==========================================================================
  /*
   * IDENTITY. students__person is what makes a returning student the same
   * person rather than a new one — the link students__student cannot express,
   * since it holds one row per student per year.
   *
   * Matching is by CIN only, deliberately: names repeat, and this tenant issues
   * a fresh email every year, so either would merge unrelated people.
   */
  banner('12. Person identity (students__person)');
  const cin = `CIN-${uuid().slice(0, 8)}`;
  const y1 = (await call('create', { name: 'Amira Ben Ali', email: `amira-y1-${uuid()}@acme.test`, cin, academicYearId: '2025-2026', programId: 'p-x' })).payload?.student as { id: string; person_id: string | null } | undefined;
  check('creating a student mints an identity', !!y1?.person_id);

  // Same person, next year, new row, new email — exactly this tenant's shape.
  const y2 = (await call('create', { name: 'Amira Ben Ali', email: `amira-y2-${uuid()}@acme.test`, cin, academicYearId: '2026-2027', programId: 'p-x' })).payload?.student as { id: string; person_id: string | null } | undefined;
  check('the same CIN in a later year reuses the SAME person', !!y2?.person_id && y2?.person_id === y1?.person_id);
  check('…while remaining two distinct student rows', y1?.id !== y2?.id);

  const personRows = await db.tenantQueryForTenant<{ c: string }>(
    'acme', 'SELECT count(*)::int AS c FROM students__person WHERE cin = $1 AND deleted_at IS NULL', [cin]);
  check('one person row, not two', Number(personRows[0]?.c) === 1);

  // The point of the whole exercise: a per-person, multi-year history.
  const history = await db.tenantQueryForTenant<{ years: string; rows_: string }>(
    'acme',
    `SELECT count(*)::int AS rows_, string_agg(DISTINCT academic_year_id, ',' ORDER BY academic_year_id) AS years
       FROM students__enrollment WHERE person_id = $1 AND deleted_at IS NULL`,
    [String(y1?.person_id)],
  );
  check('the person has an enrolment in BOTH years',
    Number(history[0]?.rows_) === 2 && history[0]?.years === '2025-2026,2026-2027');

  // No CIN means nothing to match on — two such students are never fused.
  const a = (await call('create', { name: 'No Id One', email: `noid1-${uuid()}@acme.test`, academicYearId: '2026-2027' })).payload?.student as { person_id: string | null } | undefined;
  const b = (await call('create', { name: 'No Id Two', email: `noid2-${uuid()}@acme.test`, academicYearId: '2026-2027' })).payload?.student as { person_id: string | null } | undefined;
  check('students without a CIN each get their own identity', !!a?.person_id && !!b?.person_id && a?.person_id !== b?.person_id);

  // The enrolment mirror carries the identity through.
  const encPerson = ((await call('listEnrollments', { studentId: y2?.id })).payload?.enrollments
    ?? []) as Array<{ person_id: string | null }>;
  check('the enrolment mirror carries person_id', encPerson[0]?.person_id === y1?.person_id);

  // ==========================================================================
  /*
   * DUPLICATE RECORDS. The school sometimes has TWO student rows for one person
   * in one year (59 such people in iteam_university, identical names). Only one
   * enrolment may exist for a person-year, so the pair must converge on it.
   *
   * This is the regression the merge would otherwise cause: the dual-write
   * conflicts on (person_id, academic_year_id) — the same key as the uniqueness
   * rule — so editing EITHER row updates the one enrolment. Conflicting on
   * student_id instead would try to INSERT a second row for the person-year and
   * fail the index, making 118 student rows in iteam_university un-updatable.
   */
  banner('13. Duplicate student records for one person-year');
  const dupCin = `CIN-DUP-${uuid().slice(0, 8)}`;
  const dupAEmail = `dup-a-${uuid()}@acme.test`;
  const recA = (await call('create', { name: 'Double Entry', email: dupAEmail, cin: dupCin, academicYearId: '2026-2027', programId: 'p-a' })).payload?.student as { id: string; person_id: string } | undefined;
  const recB = (await call('create', { name: 'Double Entry', email: `dup-b-${uuid()}@acme.test`, cin: dupCin, academicYearId: '2026-2027', programId: 'p-b' })).payload?.student as { id: string; person_id: string } | undefined;
  check('two records for one person-year resolve to the SAME person', !!recA?.person_id && recA?.person_id === recB?.person_id);
  check('…and are two distinct student rows', recA?.id !== recB?.id);
  // Feedback #469: a clashing email must read as a sentence, not as an index name.
  const clash = await call('create', { name: 'Same Email', email: dupAEmail, academicYearId: '2026-2027' });
  const readable = (m: unknown) => /existe déjà/i.test(String(m)) && !/students__student|contrainte|constraint/i.test(String(m));
  check('creating a student with a taken email fails with a readable message (no index name)', clash.ok === false && readable(clash.error?.message));
  // The path that reaches the unique index itself (not the pre-check): changing an email onto a taken one.
  const clashUpdate = await call('update', { id: recB?.id, email: dupAEmail });
  check('changing a student email onto a taken one fails with a readable message (no index name)', clashUpdate.ok === false && readable(clashUpdate.error?.message));

  const oneEnc = ((await call('listEnrollments', { studentId: recB?.id })).payload?.enrollments ?? []) as Array<{ id: string; program_id: string }>;
  const personEnc = await db.tenantQueryForTenant<{ c: string }>(
    'acme',
    'SELECT count(*)::int AS c FROM students__enrollment WHERE person_id = $1 AND academic_year_id = $2 AND deleted_at IS NULL',
    [String(recA?.person_id), '2026-2027'],
  );
  check('exactly ONE live enrolment exists for that person-year', Number(personEnc[0]?.c) === 1);
  check('the second record took over the enrolment rather than duplicating it', oneEnc.length === 1 && oneEnc[0].program_id === 'p-b');

  // The regression check: BOTH rows must stay editable.
  const editA = await call('update', { id: recA?.id, programId: 'p-a2' });
  const editB = await call('update', { id: recB?.id, programId: 'p-b2' });
  check('BOTH duplicate student rows remain updatable (no unique violation)', editA.ok === true && editB.ok === true);
  const stillOne = await db.tenantQueryForTenant<{ c: string; prog: string }>(
    'acme',
    'SELECT count(*)::int AS c, max(program_id) AS prog FROM students__enrollment WHERE person_id = $1 AND academic_year_id = $2 AND deleted_at IS NULL',
    [String(recA?.person_id), '2026-2027'],
  );
  check('still one enrolment, holding the most recent edit',
    Number(stillOne[0]?.c) === 1 && stillOne[0]?.prog === 'p-b2');

  // ==========================================================================
  /*
   * READS THROUGH THE ENROLMENT (PROMPT 06). `list` now projects and filters the
   * per-year fields from students__enrollment, falling back to the legacy
   * students__student columns when there is no enrolment. Response field NAMES
   * are unchanged — this is a data-source swap, not a contract change.
   *
   * Three shapes must all work, and the third is not hypothetical: in the
   * `showcase` tenant ALL 120 students have no academic year and therefore no
   * enrolment, so the fallback is that tenant's only read path.
   */
  banner('14. Reads resolve through students__enrollment');

  // (a) ordinary student: one enrolment, values come from it.
  const rdA = (await call('create', { name: 'Read Normal', email: `rn-${uuid()}@acme.test`, cin: `CIN-RN-${uuid().slice(0,8)}`, academicYearId: '2026-2027', programId: 'p-read' })).payload?.student as { id: string; person_id: string } | undefined;
  await call('update', { id: rdA?.id, classId: 'c-read', year: '3' });
  // Write a value ONLY onto the enrolment; the legacy column keeps the old one.
  const rdEnc = ((await call('listEnrollments', { studentId: rdA?.id })).payload?.enrollments ?? []) as Array<{ id: string }>;
  await call('updateEnrollment', { id: rdEnc[0]?.id, programId: 'p-from-enrolment' });
  const listA = await call('list', { search: 'Read Normal' });
  const rdListedA = (listA.payload?.students ?? []) as Array<{ id: string; program_id: string; class_id: string; year: string }>;
  const rdRowA = rdListedA.find((x) => String(x.id) === String(rdA?.id));
  check('list reads program from the ENROLMENT, not the legacy column', rdRowA?.program_id === 'p-from-enrolment');
  check('list still returns the other fields unchanged', rdRowA?.class_id === 'c-read' && rdRowA?.year === '3');
  const byEnc = await call('list', { programId: 'p-from-enrolment' });
  check('filtering by the ENROLMENT value finds the student',
    ((byEnc.payload?.students ?? []) as Array<{ id: string }>).some((x) => String(x.id) === String(rdA?.id)));

  // (b) one of a duplicate pair: both rows must resolve to the ONE shared
  //     enrolment via person_id. Joining on student_id would blank one of them.
  const listDup = await call('list', { search: 'Double Entry' });
  const bothListed = (listDup.payload?.students ?? []) as Array<{ id: string; program_id: string }>;
  const seenA = bothListed.find((x) => String(x.id) === String(recA?.id));
  const seenB = bothListed.find((x) => String(x.id) === String(recB?.id));
  check('both duplicate student rows still appear in list', !!seenA && !!seenB);
  check('and BOTH report the shared enrolment\'s value (the merged truth)',
    seenA?.program_id === 'p-b2' && seenB?.program_id === 'p-b2');

  // (c) no academic year -> no enrolment -> the legacy columns must still answer.
  const rdC = (await call('create', { name: 'Read NoYear', email: `rny-${uuid()}@acme.test`, programId: 'p-legacy' })).payload?.student as { id: string } | undefined;
  const encC = await call('listEnrollments', { studentId: rdC?.id });
  check('a student with no enrolment has none', ((encC.payload?.enrollments ?? []) as unknown[]).length === 0);
  const listC = await call('list', { search: 'Read NoYear' });
  const listedC = (listC.payload?.students ?? []) as Array<{ id: string; program_id: string }>;
  check('…and still reads its legacy columns via the fallback (the showcase-tenant shape)',
    listedC.find((x) => String(x.id) === String(rdC?.id))?.program_id === 'p-legacy');
  const byLegacy = await call('list', { programId: 'p-legacy' });
  check('…and is still findable by filtering on that legacy value',
    ((byLegacy.payload?.students ?? []) as Array<{ id: string }>).some((x) => String(x.id) === String(rdC?.id)));

  /**
   * Profile photos (plugin migration 0016).
   *
   * Covers the invariants that are not visible from the type system: that the
   * unbounded reads carry a FLAG and not image bytes, that a legacy
   * /uploads/... path is reported as "no photo" rather than handed to an <img>,
   * that the batch read is bounded and, most importantly, that the photo
   * columns can no longer be written through the generic PATCH.
   */
  banner('15. Student profile photos');

  // A 1x1 PNG and a 1x1 JPEG, small enough to inline and real enough to parse.
  const PNG_1x1 =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const JPEG_1x1 =
    'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';

  const ph = (await call('create', { name: 'Photo Subject', email: `ph-${uuid()}@acme.test` })).payload?.student as { id: string } | undefined;
  const phId = String(ph?.id);

  const noneYet = await call('getPhoto', { id: phId });
  check('a new student has no photo', (noneYet.payload as any)?.photo?.photo === null);

  const set = await call('setPhoto', { id: phId, photo: PNG_1x1, thumbnail: JPEG_1x1 });
  check('setPhoto stores both sizes', (set.payload as any)?.photo?.photo === PNG_1x1);
  const got = await call('getPhoto', { id: phId });
  check('getPhoto reads them back', (got.payload as any)?.photo?.thumbnail === JPEG_1x1);

  const badFormat = await call('setPhoto', { id: phId, photo: 'https://example.com/a.jpg', thumbnail: JPEG_1x1 });
  check('setPhoto refuses a URL instead of image bytes', badFormat.ok === false);
  const badGif = await call('setPhoto', { id: phId, photo: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', thumbnail: JPEG_1x1 });
  check('setPhoto refuses a format the student card cannot embed (gif)', badGif.ok === false);
  const stillThere = await call('getPhoto', { id: phId });
  check('…and a refused write leaves the stored photo intact', (stillThere.payload as any)?.photo?.photo === PNG_1x1);

  // The load-bearing one: the bytes are rendered as an <img src>, so the only
  // way in is the validated op. A generic PATCH must silently drop them.
  // `firstName` is patched with no `lastName` sent (and none stored), so
  // `update`'s name-recompute (it keeps `name` in sync with first/last name
  // edits — see plugins/students/src/index.ts) renames the row to "Patched"
  // itself; the search below targets that new name, not the original.
  await call('update', { id: phId, photo: 'data:image/png;base64,AAAA', photoThumb: 'x', firstName: 'Patched' });
  const afterPatch = await call('getPhoto', { id: phId });
  check('update() cannot overwrite the photo (not an editable column)',
    (afterPatch.payload as any)?.photo?.photo === PNG_1x1);
  const patchedRow = (await call('get', { id: phId })).payload?.student as { first_name: string } | undefined;
  check('…while the rest of the same patch still applied', patchedRow?.first_name === 'Patched');

  // Unbounded reads carry the flag, never the bytes.
  const phList = ((await call('list', { search: 'Patched' })).payload?.students ?? []) as Array<Record<string, unknown>>;
  const phRow = phList.find((x) => String(x.id) === phId);
  check('list reports has_photo', phRow?.has_photo === true);
  check('…and carries no image bytes', !('photo' in (phRow ?? {})));
  const phExport = ((await call('listFull', {})).payload?.students ?? []) as Array<Record<string, unknown>>;
  const phExportRow = phExport.find((x) => String(x.id) === phId);
  check('the export reports has_photo instead of the bytes',
    phExportRow?.has_photo === true && !('photo' in (phExportRow ?? {})));

  // Batch read: bounded, and only students that actually have one come back.
  const noPhoto = (await call('create', { name: 'Photo Absent', email: `pa-${uuid()}@acme.test` })).payload?.student as { id: string } | undefined;
  const batch = ((await call('listPhotos', { ids: [phId, String(noPhoto?.id)] })).payload as any)?.photos as Array<{ studentId: string }>;
  check('listPhotos returns only the students that have a photo', batch.length === 1 && String(batch[0].studentId) === phId);
  const overCap = ((await call('listPhotos', { ids: Array.from({ length: 400 }, (_, i) => String(i + 1)) })).payload as any)?.photos as unknown[];
  check('listPhotos caps the batch rather than answering unboundedly', overCap.length <= 200);

  // A legacy /uploads path is a path, not an image: it must read as absent.
  const legacy = (await call('create', { name: 'Photo Legacy', email: `pl-${uuid()}@acme.test` })).payload?.student as { id: string } | undefined;
  await db.tenantQueryForTenant('acme', `UPDATE students__student SET photo = '/uploads/photos/student_1_2.jpg' WHERE id = $1`, [legacy?.id]);
  const legacyRead = await call('getPhoto', { id: String(legacy?.id) });
  check('a legacy /uploads path reads as "no photo"', (legacyRead.payload as any)?.photo?.photo === null);
  const legacyList = ((await call('list', { search: 'Photo Legacy' })).payload?.students ?? []) as Array<Record<string, unknown>>;
  check('…and has_photo is false for it, so no list renders a broken image',
    legacyList.find((x) => String(x.id) === String(legacy?.id))?.has_photo === false);

  await call('deletePhoto', { id: phId });
  const cleared = await call('getPhoto', { id: phId });
  check('deletePhoto clears both sizes',
    (cleared.payload as any)?.photo?.photo === null && (cleared.payload as any)?.photo?.thumbnail === null);

  banner("16. Lists follow the school's name order (feedback #573)");
  const orderIds: string[] = [];
  for (const [first, last] of [['Zoe', 'Adams'], ['Adam', 'Zimmer'], ['Mia', 'Baker']]) {
    const made = await call('create', { firstName: first, lastName: last, name: `${first} ${last}`, email: `nameorder-${first.toLowerCase()}@acme.test` });
    orderIds.push(String((made.payload as any)?.student?.id ?? ''));
  }
  const names = async (nameOrder?: string) =>
    (((await call('list', { search: 'nameorder', ...(nameOrder ? { nameOrder } : {}) })).payload?.students ?? []) as Array<Record<string, unknown>>)
      .map((x) => `${x.first_name} ${x.last_name}`);
  check('default order is surname, then first name', (await names()).join('|') === 'Zoe Adams|Mia Baker|Adam Zimmer');
  check("nameOrder 'last' is the same", (await names('last')).join('|') === 'Zoe Adams|Mia Baker|Adam Zimmer');
  check("nameOrder 'first' sorts by first name, then surname", (await names('first')).join('|') === 'Adam Zimmer|Mia Baker|Zoe Adams');
  check('an unknown value falls back to the default (never reaches SQL)', (await names("x'; DROP TABLE students__student;--")).join('|') === 'Zoe Adams|Mia Baker|Adam Zimmer');
  const exported = ((await call('listFull', { nameOrder: 'first' })).payload?.students ?? []) as Array<Record<string, unknown>>;
  const exportedMine = exported.filter((x) => orderIds.includes(String(x.id))).map((x) => String(x.first_name));
  check("the export honours 'first' too", exportedMine.join('|') === 'Adam|Mia|Zoe');
  for (const id of orderIds) if (id) await call('delete', { id });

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
