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
  Database,
} from '@eduscola/core';
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import gradesPlugin from '@eduscola/plugin-grades';
import examsPlugin from '@eduscola/plugin-exams';
import parentsPlugin from '@eduscola/plugin-parents';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Unified navigation end-to-end suite.
 *
 * The portals are gone from the UI: every role now uses the SAME module routes,
 * with the label and the data scope changing per role. This suite pins the half
 * of that which the server actually enforces:
 *
 *   1. each role reaches the modules the matrix gives it, and is refused the rest
 *   2. the data behind a shared route is correctly narrowed per role
 *   3. the PORTAL API ENDPOINTS STILL WORK — the refactor was UI-only, and
 *      deleting them was explicitly out of scope
 *   4. tenant isolation and auth still hold on the unified routes
 *
 * NOT covered here: the navigation LABELS ("My Courses" vs "My Children's
 * Courses"). Those live in apps/web/src/utils/moduleLabels.ts, which is outside
 * this tsconfig and the dependency-cruiser boundary, so asserting them from the
 * server would mean importing the web app. They belong in the Playwright suite.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const TENANT = 'navt';
const results: Record<string, boolean> = {};
function check(criterion: string, ok: boolean) {
  results[criterion] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${criterion}`);
}
function banner(t: string) {
  console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the navigation e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  if (!(await repo.getTenant(TENANT))) await provisioning.provisionTenant(TENANT, 'Navigation Test School');
  const plugins = [studentsPlugin, teachersPlugin, coursesPlugin, classesPlugin, gradesPlugin, examsPlugin, parentsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const p of plugins) {
    await repo.grantEntitlement(TENANT, p.manifest.entitlement);
    await runtime.enableForTenant(TENANT, p.manifest.id);
  }
  await repo.updateSubscription(TENANT, 'enterprise');
  /**
   * Reseed the default roles every run. Without this the suite silently depends
   * on whatever the tenant happened to hold from a previous run — and a MISSING
   * role row is not neutral: FeatureGuard resolves an absent role to
   * `permissions = null`, which means UNRESTRICTED, so every assertion about a
   * role being refused would pass vacuously (200 instead of 403).
   */
  await db.controlQuery(`DELETE FROM roles WHERE tenant_id = $1`, [TENANT]).catch(() => undefined);
  await repo.seedDefaultRoles(TENANT);
  for (const table of ['grades__grade', 'exams__exam', 'classes__class_student', 'classes__class', 'students__student', 'teachers__teacher', 'courses__course', 'parents__parent', 'parents__parent_student']) {
    await db.tenantQueryForTenant(TENANT, `DELETE FROM ${table}`).catch(() => undefined);
  }
  const OTHER_TENANT = 'navt2';
  await provisioning.provisionTenant(OTHER_TENANT, 'Navigation Test Other School').catch(() => undefined);

  const mint = (email: string, role: string) =>
    jwt.sign({ userId: `u-${email}`, email, tenantId: TENANT, role }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const admin = mint('admin@navt.test', 'Admin');
  const teacher = mint('t1@navt.test', 'Teacher');
  const student = mint('s1@navt.test', 'Student');
  const parent = mint('p1@navt.test', 'Parent');

  const PORT = Number(process.env.E2E_NAVIGATION_PORT ?? 4140);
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
  const status = (path: string, tok?: string) => send('GET', path, tok).then((r) => r.status);

  // -- Seed -------------------------------------------------------------------
  banner('0. Seed a school: 2 classes, 2 students, 1 parent linked to student 1');
  const courseId = String((await send('POST', '/courses', admin, { name: 'Algebra', code: 'ALG1', credits: 3 })).body.course?.id ?? '');
  const t1Id = String((await send('POST', '/teachers', admin, { name: 'Nadia', email: 't1@navt.test', subject: 'Math' })).body.teacher?.id ?? '');
  const t2Id = String((await send('POST', '/teachers', admin, { name: 'Omar', email: 't2@navt.test', subject: 'Physics' })).body.teacher?.id ?? '');
  const mkClass = (name: string, teacherId: string) =>
    send('POST', '/classes', admin, { courseId, teacherId, name, startDate: '2026-01-01', endDate: '2026-12-31', room: 'A1', capacity: 30, hoursPerWeek: 3 });
  const k1 = String((await mkClass('K1', t1Id)).body.class?.id ?? '');
  const k2 = String((await mkClass('K2', t2Id)).body.class?.id ?? '');
  const s1Id = String((await send('POST', '/students', admin, { gender: 'F', name: 'Sami', email: 's1@navt.test' })).body.student?.id ?? '');
  const s2Id = String((await send('POST', '/students', admin, { gender: 'F', name: 'Lina', email: 's2@navt.test' })).body.student?.id ?? '');
  await send('POST', `/classes/${k1}/students`, admin, { studentId: s1Id });
  await send('POST', `/classes/${k2}/students`, admin, { studentId: s2Id });
  const parentRes = await send('POST', '/parents', admin, { name: 'Parent One', email: 'p1@navt.test', studentIds: [s1Id] });
  const p1Id = String(parentRes.body.parent?.id ?? '');
  if (p1Id) await send('POST', `/parents/${p1Id}/students`, admin, { studentId: s1Id });
  await send('POST', '/exams', admin, { examType: 'exam', classId: k1, name: 'Midterm K1', date: '2026-06-01', startTime: '09:00', endTime: '11:00' });
  await send('POST', '/exams', admin, { examType: 'exam', classId: k2, name: 'Midterm K2', date: '2026-06-02', startTime: '09:00', endTime: '11:00' });
  check('seed produced 2 classes, 2 students and a linked parent', !!k1 && !!k2 && !!s1Id && !!s2Id && !!p1Id);

  // -- 1. One route, every role ----------------------------------------------
  banner('1. The SAME module route answers for every role that has it');
  check('Admin   GET /classes → 200', (await status('/classes', admin)) === 200);
  check('Teacher GET /classes → 200', (await status('/classes', teacher)) === 200);
  check('Student GET /classes → 200 (was 403 before unification)', (await status('/classes', student)) === 200);
  check('Parent  GET /classes → 200 (was 403 before unification)', (await status('/classes', parent)) === 200);
  check('Admin   GET /exams   → 200', (await status('/exams', admin)) === 200);
  check('Teacher GET /exams   → 200', (await status('/exams', teacher)) === 200);
  check('Student GET /exams   → 200', (await status('/exams', student)) === 200);
  check('Parent  GET /exams   → 200', (await status('/exams', parent)) === 200);

  // -- 2. Same route, different data -----------------------------------------
  banner('2. Same route, role-specific data (ScopeService)');
  const adminClasses = (await send('GET', '/classes', admin)).body.classes as any[];
  const teacherClasses = (await send('GET', '/classes', teacher)).body.classes as any[];
  const studentClasses = (await send('GET', '/classes', student)).body.classes as any[];
  const parentClasses = (await send('GET', '/classes', parent)).body.classes as any[];
  check('Admin sees both classes', adminClasses.length === 2);
  check('Teacher sees only the class they teach', teacherClasses.length === 1 && String(teacherClasses[0].id) === k1);
  check('Student sees only the class they are enrolled in', studentClasses.length === 1 && String(studentClasses[0].id) === k1);
  check("Parent sees only their child's class", parentClasses.length === 1 && String(parentClasses[0].id) === k1);

  const studentExams = (await send('GET', '/exams', student)).body.exams as any[];
  const parentExams = (await send('GET', '/exams', parent)).body.exams as any[];
  check('Student sees only their own class\'s exam', studentExams.length === 1 && String(studentExams[0].classId) === k1);
  check("Parent sees only their child's class's exam", parentExams.length === 1 && String(parentExams[0].classId) === k1);

  // -- 3. Membership grants no row authority ---------------------------------
  banner('3. Listing a class does NOT grant authority over it');
  check('Student GET /classes/:ownId  → 404 (no row authority)', (await status(`/classes/${k1}`, student)) === 404);
  check('Student GET /classes/:otherId → 404', (await status(`/classes/${k2}`, student)) === 404);
  check('Parent  GET /classes/:ownChildClass → 404', (await status(`/classes/${k1}`, parent)) === 404);
  check('Teacher GET /classes/:ownId  → 200 (teachers DO have authority)', (await status(`/classes/${k1}`, teacher)) === 200);
  check('Teacher GET /classes/:otherId → 404', (await status(`/classes/${k2}`, teacher)) === 404);

  // -- 4. Modules the matrix withholds ---------------------------------------
  banner('4. Roles are refused the modules they should not have');
  check('Student GET /students → 200 (self-service access is in the Student role preset)', (await status('/students', student)) === 200);
  check('Parent  GET /teachers → 403 (staff directory)', (await status('/teachers', parent)) === 403);
  // ISO administration vs Competencies: the two used to share @Feature('iso').
  // A non-staff role must be refused ISO admin by the FEATURE gate — a 403,
  // never a 500 (which would mean the request reached the bus).
  check('Student GET /iso/requirements → 403 (ISO admin stays staff-only)', (await status('/iso/requirements', student)) === 403);
  check('Parent  GET /iso/audits → 403', (await status('/iso/audits', parent)) === 403);

  // -- 5. Portal API endpoints survive the UI removal ------------------------
  banner('5. Portal API endpoints still work (the refactor was UI-only)');
  check('GET /portal/student/me → not 404 (endpoint still mounted)', (await status('/portal/student/me', student)) !== 404);
  check('GET /portal/teacher/me → not 404', (await status('/portal/teacher/me', teacher)) !== 404);
  check('GET /portal/parent/children → not 404', (await status('/portal/parent/children', parent)) !== 404);

  // -- 6. Auth + tenant isolation --------------------------------------------
  banner('6. Auth and tenant isolation on the unified routes');
  check('GET /classes without a token → 401', (await status('/classes')) === 401);
  check('GET /exams without a token → 401', (await status('/exams')) === 401);
  const forged = jwt.sign({ userId: 'x', email: 'x@navt.test', tenantId: TENANT, role: 'Admin' }, 'not-the-secret', { algorithm: 'HS256', expiresIn: 3600 });
  check('GET /classes with a forged token → 401', (await status('/classes', forged)) === 401);
  const otherTenant = jwt.sign({ userId: 'o', email: 'admin@other.test', tenantId: OTHER_TENANT, role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const leaked = (await send('GET', '/classes', otherTenant)).body.classes as any[] | undefined;
  check("another tenant's Admin never sees this tenant's classes",
    !leaked || !leaked.some((c) => String(c.id) === k1 || String(c.id) === k2));

  await app.close();

  banner('Unified navigation — summary');
  const failed = Object.entries(results).filter(([, ok]) => !ok);
  for (const [name, ok] of Object.entries(results)) console.log(`  ${ok ? '✓' : '✗'} ${name}`);
  if (failed.length) {
    console.log(`\n❌ ${failed.length} CHECK(S) FAILED`);
    process.exit(1);
  }
  console.log('\n✅ NAVIGATION E2E VERIFIED');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
