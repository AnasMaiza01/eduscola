import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PlatformModule, loadDotenv, MigrationRunner, ProvisioningService, ControlPlaneRepo, PluginRuntime, EventBus, Database } from '@eduscola/core';
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import parentsPlugin from '@eduscola/plugin-parents';
import notificationsPlugin from '@eduscola/plugin-notifications';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * In-app notifications suite.
 *
 * Covers the notifications plugin end-to-end:
 *  1. RPC create/list/unreadCount/markRead/markAllRead + tenant isolation
 *  2. Admin/Manager broadcast (HTTP) → one row per tenant user
 *  3. Event hooks — exam.scheduled, results.published, payment.due,
 *     teacher-payment.due, attendance.warning — consumed off the bus
 *  4. Portal notification endpoints (list/unread/read/read-all) over HTTP
 *     for the student, teacher and parent identities
 *  Auth + gating everywhere.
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
async function waitFor(pred: () => Promise<boolean> | boolean, timeoutMs = 6000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await pred()) return true;
    await new Promise((r) => setTimeout(r, 40));
  }
  return false;
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the notifications e2e');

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
  const plugins = [studentsPlugin, teachersPlugin, coursesPlugin, classesPlugin, parentsPlugin, notificationsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) {
    await repo.updateSubscription(t, 'enterprise'); // portals are enterprise-gated
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['notifications__notification', 'parents__student_parent', 'parents__parent', 'classes__class_student', 'classes__class', 'courses__course', 'students__student', 'teachers__teacher']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const token = (tenantId: string, email: string, role?: string) =>
    jwt.sign({ userId: `u-${email}`, email, tenantId, ...(role ? { role } : {}) }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acmeAdmin = token('acme', 'admin@acme.test', 'Admin');
  const globexAdmin = token('globex', 'admin@globex.test', 'Admin');
  const samToken = token('acme', 'sam@acme.test', 'Student');
  const adaToken = token('acme', 'ada@acme.test', 'Teacher');
  const patToken = token('acme', 'pat@acme.test', 'Parent');

  const PORT = Number(process.env.E2E_NOTIFICATIONS_PORT ?? 4123);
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

  // Tenant users (control-plane) so broadcast has a recipient list per tenant.
  await repo.insertUser('00000000-0000-4000-8000-0000000000aa', 'announce@acme.test', 'not-a-real-hash', 'acme', 'Announce McAnnounce');
  await repo.insertUser('00000000-0000-4000-8000-0000000000ab', 'g@globex.test', 'not-a-real-hash', 'globex', 'Globex User');

  // Fixtures: a class taught by Ada with Sam enrolled; a parent (Pat) of Sam.
  const teacher = (await send('POST', '/teachers', acmeAdmin, { name: 'Ada', email: 'ada@acme.test' })).body.teacher;
  const course = (await send('POST', '/courses', acmeAdmin, { name: 'Algorithms', code: 'CS101', credits: 3 })).body.course;
  const cls = (await send('POST', '/classes', acmeAdmin, { courseId: course.id, teacherId: teacher.id, name: 'CS101 A', startDate: '2026-09-01', endDate: '2026-12-15', room: 'R1', capacity: 30 })).body.class;
  const sam = (await send('POST', '/students', acmeAdmin, { gender: 'F', name: 'Sam Student', email: 'sam@acme.test' })).body.student;
  await send('POST', `/classes/${cls.id}/students`, acmeAdmin, { studentId: sam.id });
  await send('POST', '/parents', acmeAdmin, { name: 'Pat Parent', email: 'pat@acme.test', phone: '+216 20 000 000', studentIds: [String(sam.id)] });

  const rpc = (targetPlugin: string, operation: string, payload: Record<string, unknown>, tenantId: string) =>
    bus.request({ targetPlugin, operation, version: 1, tenantId, source: 'notifications-e2e', payload });

  // ==========================================================================
  banner('1. RPC create/list/unread/markRead/markAllRead (acme)');
  const created = await rpc('notifications', 'create', {
    userEmail: 'sam@acme.test', kind: 'exam.scheduled', title: 'Midterm announced', message: 'On 2026-10-01.', link: '/dashboard/exams',
  }, 'acme');
  const n1 = (created as any).payload?.notification;
  check('create → notification row (id + kind + link)', (created as any).ok && !!n1?.id && n1.kind === 'exam.scheduled' && n1.link === '/dashboard/exams' && n1.read === false);
  const n2 = ((await rpc('notifications', 'create', { userEmail: 'sam@acme.test', kind: 'announcement', title: 'System notice' }, 'acme')) as any).payload?.notification;
  check('create defaults read=false', n2?.read === false);
  const list = ((await rpc('notifications', 'list', { userEmail: 'sam@acme.test' }, 'acme')) as any).payload;
  check('list → both rows, newest first', Array.isArray(list?.notifications) && list.notifications.length === 2 && String(list.notifications[0].id) === String(n2.id));
  check('list returns a total', list?.total === 2);
  check('list scoped to the email (ada sees none)', ((await rpc('notifications', 'list', { userEmail: 'ada@acme.test' }, 'acme')) as any).payload?.notifications?.length === 0);
  const unread = ((await rpc('notifications', 'unreadCount', { userEmail: 'sam@acme.test' }, 'acme')) as any).payload;
  check('unreadCount = 2 before reads', unread?.count === 2);
  const read = await rpc('notifications', 'markRead', { id: n1.id, userEmail: 'sam@acme.test' }, 'acme');
  check('markRead → { read: true }', (read as any).ok && (read as any).payload?.read === true);
  check('markRead an id the caller does not own → error', (await rpc('notifications', 'markRead', { id: n1.id, userEmail: 'ada@acme.test' }, 'acme')).ok === false);
  check('unreadCount = 1 after one read', ((await rpc('notifications', 'unreadCount', { userEmail: 'sam@acme.test' }, 'acme')) as any).payload?.count === 1);
  const allRead = await rpc('notifications', 'markAllRead', { userEmail: 'sam@acme.test' }, 'acme');
  check('markAllRead → count 1 cleared', (allRead as any).ok && (allRead as any).payload?.count === 1);
  check('unreadCount = 0 after markAllRead', ((await rpc('notifications', 'unreadCount', { userEmail: 'sam@acme.test' }, 'acme')) as any).payload?.count === 0);
  check('create rejects a bad email', (await rpc('notifications', 'create', { userEmail: 'nope', kind: 'announcement', title: 'x' }, 'acme')).ok === false);

  // ==========================================================================
  banner('2. Tenant isolation (acme ↔ globex)');
  const gCreate = await rpc('notifications', 'create', { userEmail: 'g@globex.test', kind: 'announcement', title: 'Globex only' }, 'globex');
  check('globex create succeeds in its own schema', (gCreate as any).ok);
  check('acme list sees no globex rows', ((await rpc('notifications', 'list', { userEmail: 'g@globex.test' }, 'acme')) as any).payload?.notifications?.length === 0);
  const acmeRows = Number((await db.tenantQueryForTenant<{ c: string }>('acme', "SELECT count(*)::int AS c FROM notifications__notification WHERE user_email='sam@acme.test'"))[0]?.c);
  check('acme schema holds exactly its own rows', acmeRows === 2);

  // ==========================================================================
  banner('3. Broadcast (HTTP, Admin/Manager only)');
  check('broadcast without token → 401', (await send('POST', '/notifications/broadcast', undefined, { title: 'x' })).status === 401);
  check('broadcast by a Student → 403', (await send('POST', '/notifications/broadcast', samToken, { title: 'x' })).status === 403);
  const bc = await send('POST', '/notifications/broadcast', acmeAdmin, { title: 'Welcome to Acme', message: 'Spring term starts soon.', link: '/dashboard' });
  check('broadcast → 2xx with a count of recipients', bc.ok && bc.body.count >= 1);
  const samRows = Number((await db.tenantQueryForTenant<{ c: string }>('acme', "SELECT count(*)::int AS c FROM notifications__notification WHERE user_email='announce@acme.test' AND kind='announcement' AND title='Welcome to Acme'"))[0]?.c);
  check('broadcast landed a row for the tenant user', samRows === 1);
  const bcGlobex = await send('POST', '/notifications/broadcast', globexAdmin, { title: 'Globex hello' });
  check('broadcast is per-tenant (globex gets its own recipients)', bcGlobex.ok);
  const acmeTitles = (await db.tenantQueryForTenant<{ title: string }>('acme', "SELECT title FROM notifications__notification WHERE title='Globex hello'"))[0];
  check('a globex broadcast never leaks into acme', acmeTitles === undefined);

  // ==========================================================================
  banner('4. Event hooks (consumed off the bus)');
  const count = (email: string, kind: string) =>
    db.tenantQueryForTenant<{ c: string }>('acme', `SELECT count(*)::int AS c FROM notifications__notification WHERE user_email=$1 AND kind=$2`, [email, kind])
      .then((r) => Number(r[0]?.c ?? 0));

  await bus.publish({ type: 'exams.exam.created', version: 1, tenantId: 'acme', source: 'notifications-e2e', payload: { id: 'x1', classId: cls.id, name: 'Midterm' } });
  check('exam.created → exam.scheduled for the roster', await waitFor(async () => (await count('sam@acme.test', 'exam.scheduled')) >= 2));

  await bus.publish({ type: 'grades.results.published', version: 1, tenantId: 'acme', source: 'notifications-e2e', payload: { classId: cls.id, published: true } });
  check('results.published=true → results.published for the roster', await waitFor(async () => (await count('sam@acme.test', 'results.published')) >= 1));
  const beforeUnpub = await count('sam@acme.test', 'results.published');
  await bus.publish({ type: 'grades.results.published', version: 1, tenantId: 'acme', source: 'notifications-e2e', payload: { classId: cls.id, published: false } });
  await new Promise((r) => setTimeout(r, 300));
  check('results.published=false → no notification', (await count('sam@acme.test', 'results.published')) === beforeUnpub);

  await bus.publish({ type: 'payments.payment.created', version: 1, tenantId: 'acme', source: 'notifications-e2e', payload: { id: 'p1', studentId: sam.id, amount: 250 } });
  check('payment.created → payment.due for the student', await waitFor(async () => (await count('sam@acme.test', 'payment.due')) >= 1));

  await bus.publish({ type: 'teacher-payments.payment.created', version: 1, tenantId: 'acme', source: 'notifications-e2e', payload: { id: 'tp1', teacherId: teacher.id, amount: 900 } });
  check('teacher-payment.created → teacher-payment.due for the teacher', await waitFor(async () => (await count('ada@acme.test', 'teacher-payment.due')) >= 1));

  await bus.publish({ type: 'attendance.record.updated', version: 1, tenantId: 'acme', source: 'notifications-e2e', payload: { sessionId: 's1', studentId: sam.id, status: 'absent' } });
  check('attendance absent → attendance.warning for the student', await waitFor(async () => (await count('sam@acme.test', 'attendance.warning')) >= 1));
  const beforeLate = await count('sam@acme.test', 'attendance.warning');
  await bus.publish({ type: 'attendance.record.updated', version: 1, tenantId: 'acme', source: 'notifications-e2e', payload: { sessionId: 's2', studentId: sam.id, status: 'present' } });
  await new Promise((r) => setTimeout(r, 300));
  check('attendance present → no warning', (await count('sam@acme.test', 'attendance.warning')) === beforeLate);

  // Document request outcomes (feedback #502): ready and rejected notify the student; delivered does not.
  const docEvt = (id: string, from: string, to: string) => bus.publish({ type: 'documents.request.status-changed', version: 1, tenantId: 'acme', source: 'notifications-e2e', payload: { id, from, to, studentId: sam.id, typeName: 'Enrollment certificate' } });
  await docEvt('d1', 'requested', 'ready');
  check('document request ready → document.status for the student', await waitFor(async () => (await count('sam@acme.test', 'document.status')) === 1));
  const readyRow = await db.tenantQueryForTenant<{ title: string; message: string; link: string }>('acme', `SELECT title, message, link FROM notifications__notification WHERE user_email=$1 AND kind='document.status' ORDER BY id DESC LIMIT 1`, ['sam@acme.test']);
  check('ready notification names the document and links to My documents', readyRow[0]?.title === 'Your document is ready' && readyRow[0].message.includes('"Enrollment certificate"') && readyRow[0].link === '/dashboard/documents');
  await docEvt('d1', 'ready', 'delivered');
  await docEvt('d2', 'requested', 'requested');
  await new Promise((r) => setTimeout(r, 300));
  check('delivered / unchanged status → no extra notification', (await count('sam@acme.test', 'document.status')) === 1);
  await docEvt('d3', 'requested', 'rejected');
  check('document request rejected → document.status for the student', await waitFor(async () => (await count('sam@acme.test', 'document.status')) === 2));

  // ==========================================================================
  banner('5. Portal endpoints (list / unread / read / read-all)');
  check('student notifications → 2xx + rows with read flags', (await send('GET', '/portal/student/notifications', samToken)).body.notifications?.length >= 1);
  const unreadPortal = await send('GET', '/portal/student/notifications/unread-count', samToken);
  check('unread-count reflects the unread set', unreadPortal.ok && unreadPortal.body.count > 0);
  const first = ((await send('GET', '/portal/student/notifications', samToken)).body.notifications as any[])[0];
  const readOne = await send('POST', `/portal/student/notifications/${first.id}/read`, samToken);
  check('mark one read → read:true', readOne.ok && readOne.body.read === true);
  const afterRead = await send('GET', '/portal/student/notifications/unread-count', samToken);
  const beforeAll = afterRead.body.count;
  const allReadRes = await send('POST', '/portal/student/notifications/read-all', samToken);
  check('mark all read → count cleared', allReadRes.ok && allReadRes.body.count === beforeAll);
  check('after mark-all, unread-count = 0', (await send('GET', '/portal/student/notifications/unread-count', samToken)).body.count === 0);
  check('teacher portal notifications resolve by teacher email', (await send('GET', '/portal/teacher/notifications', adaToken)).ok);
  check('parent portal notifications resolve by parent email', (await send('GET', '/portal/parent/notifications', patToken)).ok);
  check('portal notifications without token → 401', (await send('GET', '/portal/student/notifications')).status === 401);

  // ==========================================================================
  banner('Notifications plugin — in-app notifications E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ NOTIFICATIONS E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
