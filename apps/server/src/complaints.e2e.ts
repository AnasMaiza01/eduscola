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
import teachersPlugin from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import complaintsPlugin from '@eduscola/plugin-complaints';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Complaints (Réclamations, Pédagogiques) end-to-end suite.
 *
 * CRUD + validation, ScopeService identity-scoped access (a Student may only
 * file/see their own; a Teacher may only file/see/respond to their own
 * roster's — filing or responding on a student outside it is refused as
 * MISSING, not forbidden, per ScopeService.assertStudent), the Admin/Manager/
 * Teacher role gate on respond/resolve, tenant isolation, auth and events.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const TENANT = 'cplaint';
const TENANT2 = 'cplaint2';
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

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the complaints e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const bus = app.get(EventBus);
  const db = app.get(Database);

  await migrations.runControlPlane();
  for (const [id, name] of [
    [TENANT, 'Complaint Test Academy'],
    [TENANT2, 'Complaint Test Academy 2'],
  ] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }
  const plugins = [studentsPlugin, teachersPlugin, coursesPlugin, classesPlugin, complaintsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of [TENANT, TENANT2]) {
    await repo.updateSubscription(t, 'enterprise'); // unlock the 'complaints' feature key
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['complaints__complaint', 'classes__class_student', 'classes__class', 'courses__course', 'teachers__teacher', 'students__student']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of ['complaints.complaint.created', 'complaints.complaint.updated']) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const mint = (email: string, role: string, tenantId = TENANT) =>
    jwt.sign({ userId: `u-${email}`, email, tenantId, role }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const admin = mint('admin@cplaint.test', 'Admin');

  const PORT = Number(process.env.E2E_COMPLAINTS_PORT ?? 4130);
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

  // -- Seed: a teacher with a class of 2 students, plus a 3rd student outside it --
  banner('0. Seed teacher / course / class / roster');
  const teacher = (await send('POST', '/teachers', admin, { name: 'Nadia One', email: 't1@cplaint.test', subject: 'Math' })).body.teacher;
  const course = (await send('POST', '/courses', admin, { name: 'Algebra', code: 'ALG101', credits: 3 })).body.course;
  const klass = (await send('POST', '/classes', admin, {
    courseId: course.id, teacherId: teacher.id, name: 'ALG101 Fall',
    startDate: '2026-09-01', endDate: '2026-12-15', room: 'A-1', capacity: 30,
  })).body.class;
  const s1 = (await send('POST', '/students', admin, { gender: 'F', name: 'Sami One', email: 's1@cplaint.test' })).body.student;
  const s2 = (await send('POST', '/students', admin, { gender: 'F', name: 'Lina Two', email: 's2@cplaint.test' })).body.student;
  const s3 = (await send('POST', '/students', admin, { gender: 'F', name: 'Omar Three', email: 's3@cplaint.test' })).body.student; // NOT enrolled
  await send('POST', `/classes/${klass.id}/students`, admin, { studentId: s1.id });
  await send('POST', `/classes/${klass.id}/students`, admin, { studentId: s2.id });

  const t1 = mint('t1@cplaint.test', 'Teacher'); // owns klass → roster {s1, s2}
  const st1 = mint('s1@cplaint.test', 'Student');

  // ==========================================================================
  banner('1. create (validation)');
  const missing = await send('POST', '/complaints', admin, { studentId: s1.id });
  check('create missing type/subject/message → 400', missing.status === 400);
  const badType = await send('POST', '/complaints', admin, { studentId: s1.id, type: 'nonsense', subject: 'x', message: 'y' });
  check('create with an invalid type → 400', badType.status === 400);

  // ==========================================================================
  banner('2. create — identity scoping');
  const byStudent = await send('POST', '/complaints', st1, { type: 'course', subject: 'Grading', message: 'The grading criteria were unclear.', courseId: course.id });
  check('a Student may file without naming studentId (defaults to themselves)', byStudent.ok && byStudent.body.complaint.studentId === String(s1.id));
  const c1 = byStudent.body.complaint.id;

  const spoofed = await send('POST', '/complaints', st1, { studentId: s2.id, type: 'other', subject: 'x', message: 'y' });
  check('a Student cannot file AS another student (body studentId is ignored)', spoofed.ok && spoofed.body.complaint.studentId === String(s1.id));
  const cSpoof = spoofed.body.complaint.id; // still a real row, just correctly attributed to s1

  const byTeacherForRoster = await send('POST', '/complaints', t1, { studentId: s2.id, type: 'facility', subject: 'Noisy room', message: 'A-1 is next to construction.' });
  check('a Teacher may file for a student in their OWN roster', byTeacherForRoster.ok && byTeacherForRoster.body.complaint.studentId === String(s2.id));
  const c2 = byTeacherForRoster.body.complaint.id;

  const byTeacherOutsideRoster = await send('POST', '/complaints', t1, { studentId: s3.id, type: 'other', subject: 'x', message: 'y' });
  check('a Teacher filing for a student OUTSIDE their roster → 404 (reported as missing, not forbidden)', byTeacherOutsideRoster.status === 404);

  const teacherNoStudentId = await send('POST', '/complaints', t1, { type: 'other', subject: 'x', message: 'y' });
  check('a Teacher filing with no studentId at all → 400', teacherNoStudentId.status === 400);

  const byAdminForOutsider = await send('POST', '/complaints', admin, { studentId: s3.id, type: 'teacher', subject: 'Unrelated', message: 'Filed by staff on the outsider.', teacherId: teacher.id, recipient: 'administration' });
  check('Admin (unscoped) may file for any student', byAdminForOutsider.ok && byAdminForOutsider.body.complaint.studentId === String(s3.id));
  const c3 = byAdminForOutsider.body.complaint.id;

  // ==========================================================================
  banner('3. list — identity scoping');
  // 4 rows exist at this point: c1 + cSpoof (both s1), c2 (s2), c3 (s3, outsider).
  const listAdmin = (await send('GET', '/complaints', admin)).body.complaints as any[];
  check('Admin sees all 4 complaints', listAdmin.length === 4);
  check('resolved studentName is present on listed rows', listAdmin.every((c) => typeof c.studentName === 'string' && c.studentName.length > 0));

  const listStudent = (await send('GET', '/complaints', st1)).body.complaints as any[];
  check(
    'a Student sees ONLY their own complaints, never a classmate\'s or the outsider\'s',
    listStudent.length === 2 && listStudent.some((c) => c.id === c1) && listStudent.some((c) => c.id === cSpoof) && !listStudent.some((c) => c.id === c3),
  );

  const listTeacher = (await send('GET', '/complaints', t1)).body.complaints as any[];
  check(
    'a Teacher sees their roster\'s complaints (own-filed + student-filed), never the outsider\'s',
    listTeacher.length === 3 && listTeacher.some((c) => c.id === c1) && listTeacher.some((c) => c.id === cSpoof) &&
      listTeacher.some((c) => c.id === c2) && !listTeacher.some((c) => c.id === c3),
  );

  const listByType = (await send('GET', '/complaints?type=facility', admin)).body.complaints as any[];
  check('list filters by type', listByType.length === 1 && listByType[0].id === c2);
  const listByStatus = (await send('GET', '/complaints?status=open', admin)).body.complaints as any[];
  check('list filters by status', listByStatus.length === 4);

  // Feedback #474: a complaint carries its recipient.
  check('a complaint filed without a recipient defaults to the service pédagogique', byStudent.body.complaint.recipient === 'pedagogique');
  const toAdmin = byAdminForOutsider; // filed above with recipient 'administration'
  check('a complaint can be addressed to the administration / scolarité', toAdmin.ok && toAdmin.body.complaint.recipient === 'administration');
  check('an unknown recipient is rejected → 400', (await send('POST', '/complaints', st1, { type: 'other', subject: 'x', message: 'y', recipient: 'rector' })).status === 400);
  const byRecipient = (await send('GET', '/complaints?recipient=administration', admin)).body.complaints as any[];
  check('list filters by recipient', byRecipient.length === 1 && byRecipient[0].id === toAdmin.body.complaint.id);
  const rerouted = await send('PATCH', `/complaints/${toAdmin.body.complaint.id}`, admin, { recipient: 'pedagogique' });
  check('staff can re-route a complaint to the other office', rerouted.ok && rerouted.body.complaint.recipient === 'pedagogique');
  await send('PATCH', `/complaints/${toAdmin.body.complaint.id}`, admin, { recipient: 'administration' });

  // ==========================================================================
  banner('4. update (respond/resolve) — role gate + scoping backstop');
  const studentPatch = await send('PATCH', `/complaints/${c1}`, st1, { status: 'in_progress' });
  check('a Student may not PATCH (role-gated to Admin/Manager/Teacher) → 403', studentPatch.status === 403);

  const noFields = await send('PATCH', `/complaints/${c1}`, admin, {});
  check('update with no fields → 400', noFields.status === 400);

  const adminUpdate = await send('PATCH', `/complaints/${c1}`, admin, { status: 'in_progress', response: 'Looking into it.' });
  check(
    'Admin responds: status + response + respondedBy (from the JWT email) all set',
    adminUpdate.ok && adminUpdate.body.complaint.status === 'in_progress' &&
      adminUpdate.body.complaint.response === 'Looking into it.' && adminUpdate.body.complaint.respondedBy === 'admin@cplaint.test',
  );

  const teacherUpdateOwn = await send('PATCH', `/complaints/${c2}`, t1, { status: 'resolved', response: 'Moved to A-3.' });
  check('a Teacher may PATCH a complaint from their OWN roster', teacherUpdateOwn.ok && teacherUpdateOwn.body.complaint.status === 'resolved');

  const teacherUpdateOutsider = await send('PATCH', `/complaints/${c3}`, t1, { status: 'resolved' });
  check('a Teacher PATCHing a complaint OUTSIDE their roster → 404 (scoping backstop)', teacherUpdateOutsider.status === 404);

  // ==========================================================================
  banner('5. Tenant isolation');
  const admin2 = mint('admin@cplaint2.test', 'Admin', TENANT2);
  const s2t = (await send('POST', '/students', admin2, { gender: 'F', name: 'Other Tenant Student', email: 'x@cplaint2.test' })).body.student;
  await send('POST', '/complaints', admin2, { studentId: s2t.id, type: 'other', subject: 'x', message: 'y' });
  const list1 = (await send('GET', '/complaints', admin)).body.complaints as any[];
  const list2 = (await send('GET', '/complaints', admin2)).body.complaints as any[];
  check('each tenant sees only its own complaints', list1.length === 4 && list2.length === 1);
  const db1 = Number((await db.tenantQueryForTenant<{ c: string }>(TENANT, 'SELECT count(*)::int AS c FROM complaints__complaint'))[0]?.c);
  const db2 = Number((await db.tenantQueryForTenant<{ c: string }>(TENANT2, 'SELECT count(*)::int AS c FROM complaints__complaint'))[0]?.c);
  check(`row counts isolated per schema (t_${TENANT}=4, t_${TENANT2}=1)`, db1 === 4 && db2 === 1);

  // ==========================================================================
  banner('6. Authentication (AuthGuard on every /complaints route)');
  check('GET /complaints without token → 401', (await send('GET', '/complaints')).status === 401);
  check('POST /complaints without token → 401', (await send('POST', '/complaints', undefined, { type: 'other', subject: 'x', message: 'y' })).status === 401);
  check('PATCH /complaints/:id with forged token → 401', (await send('PATCH', `/complaints/${c1}`, `${admin}TAMPER`, { status: 'open' })).status === 401);

  // ==========================================================================
  banner('7. Events emitted on the backbone');
  const gotCreated = await waitFor(() => events.some((e) => e.type === 'complaints.complaint.created' && e.tenantId === TENANT));
  const gotUpdated = await waitFor(() => events.some((e) => e.type === 'complaints.complaint.updated' && e.tenantId === TENANT));
  check('complaint.created + complaint.updated both published', gotCreated && gotUpdated);

  // ==========================================================================
  banner('Complaints plugin E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ COMPLAINTS E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
