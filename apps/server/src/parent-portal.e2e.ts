import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PlatformModule, loadDotenv, MigrationRunner, ProvisioningService, ControlPlaneRepo, PluginRuntime, Database } from '@eduscola/core';
import teachersPlugin from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import studentsPlugin from '@eduscola/plugin-students';
import gradesPlugin from '@eduscola/plugin-grades';
import attendancePlugin from '@eduscola/plugin-attendance';
import paymentsPlugin from '@eduscola/plugin-payments';
import parentsPlugin from '@eduscola/plugin-parents';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/** Parent Portal e2e — a parent (matched by JWT email) sees only their linked children's
 *  grades/attendance/payments. Link/unlink, linkage 403, isolation, auth, feature gating. */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
const check = (c: string, ok: boolean) => { results[c] = ok; console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${c}`); };
const banner = (t: string) => console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
const today = () => new Date().toISOString().slice(0, 10);

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  for (const [id, name] of [['acme', 'Acme'], ['globex', 'Globex']] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }
  const plugins = [teachersPlugin, coursesPlugin, classesPlugin, studentsPlugin, gradesPlugin, attendancePlugin, paymentsPlugin, parentsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) { await repo.grantEntitlement(t, p.manifest.entitlement); await runtime.enableForTenant(t, p.manifest.id); }
    await repo.updateSubscription(t, 'enterprise');
    for (const tbl of ['parents__student_parent', 'parents__parent', 'payments__payment', 'attendance__record', 'attendance__session', 'grades__grade', 'classes__class_student', 'classes__class', 'courses__course', 'students__student', 'teachers__teacher']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const tokenFor = (tenantId: string, email: string, role = 'Manager') =>
    jwt.sign({ userId: `u-${email}`, email, tenantId, role }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const setup = tokenFor('acme', 'admin@acme.test', 'Admin');
  const pat = tokenFor('acme', 'pat@acme.test', 'Parent');
  const ada = tokenFor('acme', 'ada@acme.test', 'Teacher');
  const gsetup = tokenFor('globex', 'admin@globex.test', 'Admin');
  const gparent = tokenFor('globex', 'gparent@globex.test');

  const PORT = Number(process.env.E2E_PARENT_PORTAL_PORT ?? 4103);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, tok?: string, body?: unknown) => {
    const r = await fetch(`${B}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };

  // Fixtures (acme): a class, two students (Sam = Pat's child, Sue = not), grade/attendance/payment for Sam.
  const teacher = (await send('POST', '/teachers', setup, { name: 'Ada', email: 'ada@acme.test' })).body.teacher;
  const course = (await send('POST', '/courses', setup, { name: 'Algorithms', code: 'CS101', credits: 3 })).body.course;
  const classA = (await send('POST', '/classes', setup, { courseId: course.id, teacherId: teacher.id, name: 'CS101 A', startDate: '2026-09-01', endDate: '2026-12-15', room: 'R1', capacity: 30 })).body.class;
  const samS = (await send('POST', '/students', setup, { gender: 'F', name: 'Sam Student', email: 'sam@acme.test' })).body.student;
  const sueS = (await send('POST', '/students', setup, { gender: 'F', name: 'Sue Other', email: 'sue@acme.test' })).body.student;
  await send('POST', `/classes/${classA.id}/students`, setup, { studentId: samS.id });
  await send('POST', '/grades/bulk', setup, { classId: classA.id, type: 'quiz', grades: [{ studentId: samS.id, value: 18 }] });
  const session = (await send('POST', '/attendance/sessions', setup, { classId: classA.id, date: today(), teacherId: teacher.id })).body.session;
  await send('POST', `/attendance/sessions/${session.id}/mark`, setup, { presentStudentIds: [samS.id] });
  await send('POST', '/payments', setup, { studentId: samS.id, amount: 300, dueDate: '2026-10-01' });

  // ==========================================================================
  banner('1. Admin creates parent + links to child');
  const created = await send('POST', '/parents', setup, { name: 'Pat Parent', email: 'pat@acme.test', phone: '+216 20 000 000', studentIds: [String(samS.id)] });
  const patP = created.body.parent;
  check('create parent → 2xx', created.status === 201 && !!patP.id && patP.email === 'pat@acme.test');
  // A parent exists to see a child. Creating one with no link produced an
  // account that could sign in and reach nothing — now rejected at the contract.
  const childless = await send('POST', '/parents', setup, { name: 'No Kids', email: 'nokids@acme.test' });
  check('parent with NO studentIds → 400', childless.status === 400);
  check('  …and the message says why', String(childless.body?.message ?? '').includes('at least one student'));
  const emptyArr = await send('POST', '/parents', setup, { name: 'No Kids', email: 'nokids2@acme.test', studentIds: [] });
  check('parent with an EMPTY studentIds array → 400', emptyArr.status === 400);
  check('the rejected parents were not created', ((await send('GET', '/parents', setup)).body.parents as any[]).every((x) => !String(x.email).startsWith('nokids')));
  check('duplicate parent email → 409', (await send('POST', '/parents', setup, { name: 'Dup', email: 'pat@acme.test', studentIds: [String(samS.id)] })).status === 409);
  const linked = await send('POST', `/parents/${patP.id}/students`, setup, { studentId: samS.id });
  check('link parent → child → 2xx', linked.ok && linked.body.linked === true);
  const kids = (await send('GET', `/parents/${patP.id}/students`, setup)).body.children as any[];
  check('admin sees linked child with resolved name', kids.length === 1 && kids[0].name === 'Sam Student');

  // ==========================================================================
  banner('2. Parent portal (Pat) sees only their child\'s data');
  const me = await send('GET', '/portal/parent/me', pat);
  check('me resolves the parent by JWT email', me.ok && me.body.parent.email === 'pat@acme.test');
  const children = (await send('GET', '/portal/parent/children', pat)).body.children as any[];
  check('children → [Sam]', children.length === 1 && String(children[0].id) === String(samS.id));
  // Parents only see PUBLISHED results: Ada publishes the class she teaches.
  await send('POST', '/grades/publish', ada, { classId: String(classA.id), published: true });
  check('child grades → Sam\'s grades', ((await send('GET', `/portal/parent/child/${samS.id}/grades`, pat)).body.grades as any[]).length === 1);
  check('child attendance → Sam\'s sessions', ((await send('GET', `/portal/parent/child/${samS.id}/attendance`, pat)).body.sessions as any[]).length === 1);
  check('child payments → Sam\'s payments', ((await send('GET', `/portal/parent/child/${samS.id}/payments`, pat)).body.payments as any[]).length === 1);
  check('accessing a NON-linked child → 403', (await send('GET', `/portal/parent/child/${sueS.id}/grades`, pat)).status === 403);

  // ==========================================================================
  banner('3. Unlink');
  check('unlink → 2xx', (await send('DELETE', `/parents/${patP.id}/students/${samS.id}`, setup)).ok);
  check('after unlink, children is empty', ((await send('GET', '/portal/parent/children', pat)).body.children as any[]).length === 0);
  check('after unlink, child data → 403', (await send('GET', `/portal/parent/child/${samS.id}/grades`, pat)).status === 403);

  // ==========================================================================
  banner('4. No-match + isolation + auth + gating');
  check('email with no parent profile → 404', (await send('GET', '/portal/parent/me', tokenFor('acme', 'nobody@acme.test'))).status === 404);
  // The globex parent needs a globex child of their own; the assertion below
  // is that they see no ACME children, not that they see nothing at all.
  const gKid = (await send('POST', '/students', gsetup, { gender: 'F', name: 'GX Kid', email: 'gkid@globex.test' })).body.student;
  await send('POST', '/parents', gsetup, { name: 'GX Parent', email: 'gparent@globex.test', studentIds: [String(gKid.id)] });
  // Isolation: the globex parent sees their OWN globex child and none of acme's.
  // This used to assert an empty list, which only held because a parent could be
  // created with no children at all — a weaker check that would also have passed
  // if the endpoint were simply broken.
  const gChildren = (await send('GET', '/portal/parent/children', gparent)).body.children as any[];
  check('globex parent sees exactly their own globex child', gChildren.length === 1 && String(gChildren[0].id) === String(gKid.id));
  check('globex parent sees NO acme children (isolation)', !gChildren.some((c) => String(c.id) === String(samS.id)));
  check('no token → 401', (await send('GET', '/portal/parent/children')).status === 401);
  await repo.updateSubscription('acme', 'professional'); // no parent-portal feature
  check('non-enterprise tenant → 403 (feature gated)', (await send('GET', '/portal/parent/children', pat)).status === 403);
  await repo.updateSubscription('acme', 'enterprise');

  banner('Parent Portal — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ PARENT PORTAL E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
