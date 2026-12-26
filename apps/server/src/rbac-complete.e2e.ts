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
import attendancePlugin from '@eduscola/plugin-attendance';
import paymentsPlugin from '@eduscola/plugin-payments';
import parentsPlugin from '@eduscola/plugin-parents';
import admissionsPlugin from '@eduscola/plugin-admissions';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Complete RBAC matrix — all FIVE default roles across the modules.
 *
 * Companion to scoping.e2e (depth on the academic modules) and rbac-data.e2e
 * (cross-module data filtering). What THIS suite owns is the role matrix itself,
 * and in particular the Manager: an institutional admin who does everything an
 * Admin does EXCEPT the system-level surface (users, roles, subscription, tenant
 * branding, audit purge).
 *
 * The load-bearing asymmetry: Manager is UNSCOPED (sees the whole tenant) but is
 * blocked at the RolesGuard from system endpoints — two independent mechanisms,
 * so both are asserted.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const T = 'rbacall';
const T2 = 'rbacallb';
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the rbac-complete e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  const plugins = [studentsPlugin, teachersPlugin, coursesPlugin, classesPlugin, gradesPlugin, attendancePlugin, paymentsPlugin, parentsPlugin, admissionsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const tenant of [T, T2]) {
    if (!(await repo.getTenant(tenant))) await provisioning.provisionTenant(tenant, `RBAC All ${tenant}`);
    await repo.seedDefaultRoles(tenant); // idempotent — also re-seeds Manager on old tenants
    for (const p of plugins) {
      await repo.grantEntitlement(tenant, p.manifest.entitlement);
      await runtime.enableForTenant(tenant, p.manifest.id);
    }
    await repo.updateSubscription(tenant, 'enterprise');
    for (const table of ['grades__grade', 'payments__payment', 'parents__student_parent', 'parents__parent', 'classes__class_student', 'classes__class', 'students__student', 'teachers__teacher', 'courses__course']) {
      // A silent catch here once hid a typo'd table name for several runs, so
      // surface anything that is NOT "table does not exist" (plugin not enabled).
      await db.tenantQueryForTenant(tenant, `DELETE FROM ${table}`).catch((e: Error) => {
        if (!/does not exist/i.test(e.message)) throw e;
      });
    }
  }

  const PORT = Number(process.env.E2E_RBAC_COMPLETE_PORT ?? 4126);
  await app.listen(PORT);
  const BASE = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, tok?: string, body?: unknown) => {
    const r = await fetch(`${BASE}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };
  const mint = (tenantId: string, email: string, role: string) =>
    jwt.sign({ userId: `u-${tenantId}-${email}`, email, tenantId, role }, secret, { algorithm: 'HS256', expiresIn: 3600 });

  const admin = mint(T, `admin@${T}.test`, 'Admin');
  const manager = mint(T, `manager@${T}.test`, 'Manager');
  const teacher = mint(T, 't1@rc.test', 'Teacher');
  const student = mint(T, 's1@rc.test', 'Student');
  const parent = mint(T, 'p1@rc.test', 'Parent');
  const otherAdmin = mint(T2, `admin@${T2}.test`, 'Admin');

  // -- 0. Roles seeded -------------------------------------------------------
  banner('0. The 5 default roles are seeded for every tenant');
  for (const tenant of [T, T2]) {
    const rows = await db.controlQuery<{ name: string; is_default: boolean }>(
      'SELECT name, is_default FROM roles WHERE tenant_id = $1', [tenant],
    );
    const names = rows.map((r) => r.name).sort();
    check(`[${tenant}] all 5 default roles exist`, ['Admin', 'Manager', 'Parent', 'Student', 'Teacher'].every((n) => names.includes(n)));
    check(`[${tenant}] all 5 are flagged is_default`, ['Admin', 'Manager', 'Parent', 'Student', 'Teacher'].every((n) => rows.find((r) => r.name === n)?.is_default === true));
  }

  // -- Seed ------------------------------------------------------------------
  banner('1. Seed data');
  const courseId = (await send('POST', '/courses', admin, { name: 'Algebra', code: 'ALG', credits: 3 })).body.course?.id;
  const t1 = (await send('POST', '/teachers', admin, { name: 'T One', email: 't1@rc.test', subject: 'Math' })).body.teacher?.id;
  const t2 = (await send('POST', '/teachers', admin, { name: 'T Two', email: 't2@rc.test', subject: 'Phys' })).body.teacher?.id;
  const mkClass = (name: string, teacherId: string) =>
    send('POST', '/classes', admin, { courseId, teacherId, name, startDate: '2026-01-01', endDate: '2026-12-31', room: 'R', capacity: 30, hoursPerWeek: 3 });
  const k1 = (await mkClass('K1', t1)).body.class?.id;
  const k2 = (await mkClass('K2', t2)).body.class?.id;
  const s1 = (await send('POST', '/students', admin, { gender: 'F', name: 'S One', email: 's1@rc.test' })).body.student?.id;
  const s2 = (await send('POST', '/students', admin, { gender: 'F', name: 'S Two', email: 's2@rc.test' })).body.student?.id;
  await send('POST', `/classes/${k1}/students`, admin, { studentId: s1 });
  await send('POST', `/classes/${k2}/students`, admin, { studentId: s2 });
  await send('POST', '/grades/bulk', admin, { classId: k1, type: 'cc', grades: [{ studentId: s1, value: 15 }] });
  await send('POST', '/grades/bulk', admin, { classId: k2, type: 'cc', grades: [{ studentId: s2, value: 11 }] });
  const p1 = (await send('POST', '/parents', admin, { name: 'P One', email: 'p1@rc.test', studentIds: [String(s1)] })).body.parent?.id;
  if (p1) await send('POST', `/parents/${p1}/students`, admin, { studentId: s1 });
  check('seed ok', !!courseId && !!k1 && !!k2 && !!s1 && !!s2 && !!t1);

  const list = async (path: string, tok: string, key: string): Promise<any[]> => {
    const r = await send('GET', path, tok);
    return Array.isArray(r.body?.[key]) ? r.body[key] : [];
  };
  const status = async (method: string, path: string, tok: string, body?: unknown) =>
    (await send(method, path, tok, body)).status;

  // -- 2. Manager's unscoped reach — but only on its GRANTED modules ---------
  // Manager was an Admin-equivalent role; it is now a scoped operational role
  // (finance/HR/admissions/internships, full CRUD; curriculum, read-only; no
  // academics/system-admin at all). "Unscoped" (no row-level filtering, unlike
  // Teacher/Student/Parent) still holds for whatever it IS granted.
  banner("2. Manager's unscoped reach on granted modules — not everything, unlike Admin");
  check('Manager /students → all (unscoped)', (await list('/students', manager, 'students')).length === 2);
  check('Manager /teachers → all (unscoped)', (await list('/teachers', manager, 'teachers')).length === 2);
  check('Manager /classes → all (unscoped, read-only)', (await list('/classes', manager, 'classes')).length === 2);
  check('Manager /courses → all (unscoped, read-only)', (await list('/courses', manager, 'courses')).length === 1);
  check('Manager CANNOT reach /grades → 403', (await status('GET', '/grades', manager)) === 403);

  // -- 3. Manager CRUD on its operational modules; read-only on curriculum ---
  banner('3. Manager may manage its operational modules; curriculum stays read-only');
  const mStudent = await send('POST', '/students', manager, { gender: 'F', name: 'Mgr Made', email: 'mgr-made@rc.test' });
  check('Manager CAN create a student', mStudent.ok);
  // Courses/classes are READ-ONLY for Manager now (curriculum edits stay an
  // academic-admin decision) — probe write-denial against a course Admin made.
  const roCourse = await send('POST', '/courses', admin, { name: 'RO Course', code: 'ROC1', credits: 2 });
  check('Manager CANNOT create a course → 403', (await status('POST', '/courses', manager, { name: 'Mgr Course', code: 'MGR1', credits: 2 })) === 403);
  check('Manager CANNOT update a course → 403', (await status('PATCH', `/courses/${roCourse.body.course?.id}`, manager, { name: 'Mgr Course 2' })) === 403);
  check('Manager CANNOT delete a course → 403', (await status('DELETE', `/courses/${roCourse.body.course?.id}`, manager)) === 403);
  check('Manager CANNOT enter grades → 403', (await status('POST', '/grades/bulk', manager, { classId: k1, type: 'cc', grades: [{ studentId: s1, value: 19 }] })) === 403);
  check('Manager CAN reach admissions', (await status('GET', '/applicants', manager)) !== 403);
  check('Manager CAN reach the parents module', (await status('GET', '/parents', manager)) !== 403);
  check('Manager CANNOT read the audit trail → 403', (await status('GET', '/audit', manager)) === 403);
  check('Manager CANNOT triage feedback → 403', (await status('GET', '/feedback/admin', manager)) === 403);

  // -- 4. Manager is BLOCKED from system-level surface ------------------------
  banner('4. Manager is blocked from system-level endpoints (Admin only)');
  check('Manager CANNOT list roles → 403', (await status('GET', '/roles', manager)) === 403);
  check('Manager CANNOT create a role → 403', (await status('POST', '/roles', manager, { name: 'Nope' })) === 403);
  check('Manager CANNOT list users → 403', (await status('GET', '/users', manager)) === 403);
  check('Manager CANNOT change the subscription → 403', (await status('PUT', '/subscription', manager, { tier: 'starter' })) === 403);
  check('Manager CANNOT change tenant branding → 403', (await status('PUT', '/branding', manager, { logo: null })) === 403);
  check('Manager CANNOT reset another user\'s password → 403', (await status('POST', '/auth/admin/reset-password', manager, { email: 'x@y.z' })) === 403);
  check('Manager CANNOT purge the error log → 403', (await status('DELETE', '/errors/cleanup', manager)) === 403);
  // ...and the Admin still can, so the checks above prove a ROLE split, not a broken route.
  check('Admin CAN list roles (control)', (await status('GET', '/roles', admin)) === 200);
  check('Admin CAN list users (control)', (await status('GET', '/users', admin)) === 200);

  // -- 5. Teacher ------------------------------------------------------------
  banner('5. Teacher — own classes/students only, manages grades');
  check('Teacher /students → own roster only', (await list('/students', teacher, 'students')).length === 1);
  check('Teacher /classes → own class only', (await list('/classes', teacher, 'classes')).length === 1);
  check('Teacher /teachers → self only', (await list('/teachers', teacher, 'teachers')).length === 1);
  check('Teacher CAN grade their own class', (await send('POST', '/grades/bulk', teacher, { classId: k1, type: 'cc', grades: [{ studentId: s1, value: 16 }] })).ok);
  check('Teacher CANNOT grade another class → 404', (await status('POST', '/grades/bulk', teacher, { classId: k2, type: 'cc', grades: [{ studentId: s2, value: 3 }] })) === 404);
  check('Teacher CANNOT reach payments → 403', (await status('GET', '/payments', teacher)) === 403);
  check('Teacher CANNOT reach admissions → 403', (await status('GET', '/applicants', teacher)) === 403);
  check('Teacher CANNOT list roles → 403', (await status('GET', '/roles', teacher)) === 403);

  // -- 6. Student ------------------------------------------------------------
  banner('6. Student — self only, read-only');
  const sGrades = await list('/grades', student, 'grades');
  check('Student /grades → own only', sGrades.length >= 1 && sGrades.every((g) => String(g.student_id) === String(s1)));
  check('Student CANNOT see the teachers directory → 403', (await status('GET', '/teachers', student)) === 403);
  check('Student CANNOT create a grade', [403, 404].includes(await status('POST', '/grades', student, { classId: k1, studentId: s1, value: 20, type: 'cc' })));
  check('Student CANNOT create a student', [403, 404].includes(await status('POST', '/students', student, { gender: 'F', name: 'X', email: 'x@x.io' })));
  check('Student CANNOT reach admissions → 403', (await status('GET', '/applicants', student)) === 403);

  // -- 7. Parent -------------------------------------------------------------
  banner('7. Parent — children only, read-only');
  const pGrades = await list('/grades', parent, 'grades');
  check('Parent /grades → child only', pGrades.length >= 1 && pGrades.every((g) => String(g.student_id) === String(s1)));
  check('Parent CANNOT see a non-child\'s grades → 404', (await status('GET', `/grades/student/${s2}`, parent)) === 404);
  check('Parent CANNOT create a grade', [403, 404].includes(await status('POST', '/grades', parent, { classId: k1, studentId: s1, value: 20, type: 'cc' })));
  check('Parent CANNOT see the teachers directory → 403', (await status('GET', '/teachers', parent)) === 403);

  // -- 8. Tenant isolation ---------------------------------------------------
  banner('8. Tenant isolation (ids collide across schemas — assert on CONTENT)');
  const otherStudents = await list('/students', otherAdmin, 'students');
  check('other tenant sees none of this tenant\'s students',
    !otherStudents.some((s) => ['s1@rc.test', 's2@rc.test'].includes(String(s.email))));
  const otherManager = mint(T2, `manager@${T2}.test`, 'Manager');
  check('other tenant\'s Manager sees none of this tenant\'s students',
    !(await list('/students', otherManager, 'students')).some((s) => ['s1@rc.test', 's2@rc.test'].includes(String(s.email))));

  // ==========================================================================
  banner('RBAC COMPLETE — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ RBAC COMPLETE E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
