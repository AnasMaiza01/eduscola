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
import schedulingPlugin from '@eduscola/plugin-scheduling';
import documentsPlugin from '@eduscola/plugin-documents';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Role-based DATA filtering, end to end — the cross-module companion to
 * scoping.e2e.ts (which covers the core academic modules in depth).
 *
 * Asserts the full matrix: Admin sees the tenant, a Teacher only their own
 * classes/students/courses/timetable, a Student only themselves, a Parent only
 * their children — across students, teachers, courses, classes, grades,
 * attendance, payments and timetable — plus the write rules (Teacher may manage
 * grades/attendance for their classes; Student/Parent are read-only) and tenant
 * isolation.
 *
 * Two tenants are provisioned so cross-tenant leakage is actually testable.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const A = 'rbacdata';
const B = 'rbacdatb';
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the rbac-data e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  const plugins = [studentsPlugin, teachersPlugin, coursesPlugin, classesPlugin, gradesPlugin, attendancePlugin, paymentsPlugin, parentsPlugin, schedulingPlugin, documentsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const tenant of [A, B]) {
    if (!(await repo.getTenant(tenant))) await provisioning.provisionTenant(tenant, `RBAC Data ${tenant}`);
    for (const p of plugins) {
      await repo.grantEntitlement(tenant, p.manifest.entitlement);
      await runtime.enableForTenant(tenant, p.manifest.id);
    }
    await repo.updateSubscription(tenant, 'enterprise');
    for (const table of ['grades__grade', 'attendance__record', 'attendance__session', 'payments__payment', 'parents__student_parent', 'parents__parent', 'classes__class_student', 'classes__class', 'students__student', 'teachers__teacher', 'courses__course']) {
      // A silent catch here once hid a typo'd table name for several runs, so
      // surface anything that is NOT "table does not exist" (plugin not enabled).
      await db.tenantQueryForTenant(tenant, `DELETE FROM ${table}`).catch((e: Error) => {
        if (!/does not exist/i.test(e.message)) throw e;
      });
    }
  }

  const PORT = Number(process.env.E2E_RBAC_DATA_PORT ?? 4123);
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

  const admin = mint(A, `admin@${A}.test`, 'Admin');
  const teacher1 = mint(A, 't1@rd.test', 'Teacher');
  const student1 = mint(A, 's1@rd.test', 'Student');
  const parent1 = mint(A, 'p1@rd.test', 'Parent');
  const bAdmin = mint(B, `admin@${B}.test`, 'Admin');

  // -- Seed ------------------------------------------------------------------
  banner('0. Seed two tenants');
  const mk = async (tenantTok: string, sfx = '') => {
    const course1 = (await send('POST', '/courses', tenantTok, { name: 'Algebra', code: 'ALG1', credits: 3 })).body.course?.id;
    const course2 = (await send('POST', '/courses', tenantTok, { name: 'Physics', code: 'PHY1', credits: 3 })).body.course?.id;
    const t1 = (await send('POST', '/teachers', tenantTok, { name: `T One${sfx}`, email: `t1${sfx}@rd.test`, subject: 'Math' })).body.teacher?.id;
    const t2 = (await send('POST', '/teachers', tenantTok, { name: `T Two${sfx}`, email: `t2${sfx}@rd.test`, subject: 'Phys' })).body.teacher?.id;
    const mkClass = (name: string, courseId: string, teacherId: string) =>
      send('POST', '/classes', tenantTok, { courseId, teacherId, name, startDate: '2026-01-01', endDate: '2026-12-31', room: 'R1', capacity: 30, hoursPerWeek: 3 });
    const k1 = (await mkClass('K1', course1, t1)).body.class?.id;
    const k2 = (await mkClass('K2', course2, t2)).body.class?.id;
    const s1 = (await send('POST', '/students', tenantTok, { gender: 'F', name: `S One${sfx}`, email: `s1${sfx}@rd.test` })).body.student?.id;
    const s2 = (await send('POST', '/students', tenantTok, { gender: 'F', name: `S Two${sfx}`, email: `s2${sfx}@rd.test` })).body.student?.id;
    await send('POST', `/classes/${k1}/students`, tenantTok, { studentId: s1 });
    await send('POST', `/classes/${k2}/students`, tenantTok, { studentId: s2 });
    await send('POST', '/grades/bulk', tenantTok, { classId: k1, type: 'cc', grades: [{ studentId: s1, value: 15 }] });
    await send('POST', '/grades/bulk', tenantTok, { classId: k2, type: 'cc', grades: [{ studentId: s2, value: 11 }] });
    await send('POST', '/payments', tenantTok, { studentId: s1, amount: 100, dueDate: '2026-03-01' });
    await send('POST', '/payments', tenantTok, { studentId: s2, amount: 200, dueDate: '2026-03-01' });
    return { course1, course2, t1, t2, k1, k2, s1, s2 };
  };
  const a = await mk(admin);
  await mk(bAdmin, '-b'); // tenant B gets distinct emails: ids COLLIDE across schemas
  // Parent p1 is linked to student s1 only.
  const p1 = (await send('POST', '/parents', admin, { name: 'P One', email: 'p1@rd.test', studentIds: [String(a.s1)] })).body.parent?.id;
  if (p1) await send('POST', `/parents/${p1}/students`, admin, { studentId: a.s1 });
  check('seed produced courses/teachers/classes/students in both tenants', !!a.k1 && !!a.k2 && !!a.s1 && !!a.s2 && !!a.t1);

  const list = async (path: string, tok: string, key: string): Promise<any[]> => {
    const r = await send('GET', path, tok);
    return Array.isArray(r.body?.[key]) ? r.body[key] : [];
  };

  // -- Admin -----------------------------------------------------------------
  banner('1. Admin sees the whole tenant');
  check('Admin /students → both', (await list('/students', admin, 'students')).length === 2);
  check('Admin /teachers → both', (await list('/teachers', admin, 'teachers')).length === 2);
  check('Admin /courses → both', (await list('/courses', admin, 'courses')).length === 2);
  check('Admin /classes → both', (await list('/classes', admin, 'classes')).length === 2);
  check('Admin /grades → both', (await list('/grades', admin, 'grades')).length === 2);
  check('Admin /payments → both', (await list('/payments', admin, 'payments')).length === 2);

  // -- Teacher ---------------------------------------------------------------
  banner('2. Teacher sees only what is assigned to them');
  const tStudents = await list('/students', teacher1, 'students');
  check('Teacher /students → only their roster (1)', tStudents.length === 1 && String(tStudents[0].id) === String(a.s1));
  const tClasses = await list('/classes', teacher1, 'classes');
  check('Teacher /classes → only their class (1)', tClasses.length === 1 && String(tClasses[0].id) === String(a.k1));
  const tCourses = await list('/courses', teacher1, 'courses');
  check('Teacher /courses → only courses they teach (1)', tCourses.length === 1 && String(tCourses[0].id) === String(a.course1));
  const tTeachers = await list('/teachers', teacher1, 'teachers');
  check('Teacher /teachers → only themselves (1)', tTeachers.length === 1 && String(tTeachers[0].id) === String(a.t1));
  check('Teacher cannot open another teacher → 404', (await send('GET', `/teachers/${a.t2}`, teacher1)).status === 404);
  const tGrades = await list('/grades', teacher1, 'grades');
  check('Teacher /grades → only their class grades (1)', tGrades.length === 1 && String(tGrades[0].class_id) === String(a.k1));
  check('Teacher /payments → 403 (money is not class authority)', (await send('GET', '/payments', teacher1)).status === 403);

  // -- Student ---------------------------------------------------------------
  banner('3. Student sees only their own data');
  const sGrades = await list('/grades', student1, 'grades');
  check('Student /grades → only their own', sGrades.length >= 1 && sGrades.every((g) => String(g.student_id) === String(a.s1)));
  check('Student cannot read a classmate\'s grades → 404', (await send('GET', `/grades/student/${a.s2}`, student1)).status === 404);
  const sPayments = await list('/payments', student1, 'payments');
  check('Student /payments → their own, and NOT empty (would pass vacuously)',
    sPayments.length >= 1 && sPayments.every((p) => String(p.studentId ?? p.student_id) === String(a.s1)));
  check('Student cannot read another student\'s payments → 404', (await send('GET', `/payments/student/${a.s2}`, student1)).status === 404);

  // -- Parent ----------------------------------------------------------------
  banner('4. Parent sees only their children');
  const pGrades = await list('/grades', parent1, 'grades');
  check('Parent /grades → only their child\'s', pGrades.length >= 1 && pGrades.every((g) => String(g.student_id) === String(a.s1)));
  check('Parent cannot read a non-child\'s grades → 404', (await send('GET', `/grades/student/${a.s2}`, parent1)).status === 404);
  const pPayments = await list('/payments', parent1, 'payments');
  check('Parent /payments → their child\'s, and NOT empty (would pass vacuously)',
    pPayments.length >= 1 && pPayments.every((p) => String(p.studentId ?? p.student_id) === String(a.s1)));

  // A scoped caller's UNFILTERED summary must cover only their own students —
  // the tenant-wide default would leak every family's balance.
  const adminSummary = (await send('GET', '/payments/summary', admin)).body?.summary ?? {};
  const studentSummary = (await send('GET', '/payments/summary', student1)).body?.summary ?? {};
  check('Student /payments/summary → 200 (page must not break)', (await send('GET', '/payments/summary', student1)).status === 200);
  check('Student summary totals only their own (< tenant total)',
    Number(studentSummary.totalDue ?? -1) === 100 && Number(adminSummary.totalDue ?? 0) === 300);

  // A parent with TWO children sees both children's payments and NOTHING else —
  // the single-child case can pass even if the filter accidentally keys on the
  // caller rather than on the child set.
  const p2 = (await send('POST', '/parents', admin, { name: 'P Two', email: 'p2@rd.test', studentIds: [String(a.s2)] })).body.parent?.id;
  if (p2) {
    await send('POST', `/parents/${p2}/students`, admin, { studentId: a.s1 });
    await send('POST', `/parents/${p2}/students`, admin, { studentId: a.s2 });
  }
  const twoKid = mint(A, 'p2@rd.test', 'Parent');
  const twoKidPayments = await list('/payments', twoKid, 'payments');
  const twoKidIds = new Set(twoKidPayments.map((x) => String(x.studentId ?? x.student_id)));
  check('Parent of TWO children sees both children\'s payments',
    twoKidIds.has(String(a.s1)) && twoKidIds.has(String(a.s2)) && twoKidIds.size === 2);
  const twoKidSummary = (await send('GET', '/payments/summary', twoKid)).body?.summary ?? {};
  check('Parent of two: summary sums BOTH children (100+200), not the tenant',
    Number(twoKidSummary.totalDue ?? -1) === 300);
  // An UNLINKED student's payments must reach no parent at all.
  const orphan = (await send('POST', '/students', admin, { gender: 'F', name: 'No Parent', email: 'orphan@rd.test' })).body.student?.id;
  if (orphan) await send('POST', '/payments', admin, { studentId: orphan, amount: 55, dueDate: '2026-04-01' });
  check('unlinked student\'s payment is invisible to every parent',
    !(await list('/payments', parent1, 'payments')).some((x) => String(x.studentId ?? x.student_id) === String(orphan))
    && !twoKidIds.has(String(orphan)));

  // -- Write rules -----------------------------------------------------------
  banner('5. Write rules (Teacher manages their own; Student/Parent read-only)');
  check('Teacher CAN enter grades for their class', (await send('POST', '/grades/bulk', teacher1, { classId: a.k1, type: 'cc', grades: [{ studentId: a.s1, value: 17 }] })).ok);
  check('Teacher CANNOT enter grades for another class → 404', (await send('POST', '/grades/bulk', teacher1, { classId: a.k2, type: 'cc', grades: [{ studentId: a.s2, value: 4 }] })).status === 404);
  // NOTE: /students has no DELETE route at all, so asserting on it would pass
  // vacuously (404 = route missing, not permission). Use courses, which does.
  check('Teacher CANNOT delete a course (Admin/Manager only) → 403', (await send('DELETE', `/courses/${a.course1}`, teacher1)).status === 403);
  check('Student CANNOT create a grade → 4xx', [403, 404].includes((await send('POST', '/grades', student1, { classId: a.k1, studentId: a.s1, value: 20, type: 'cc' })).status));
  check('Student CANNOT edit a student record → 4xx', [403, 404].includes((await send('PATCH', `/students/${a.s1}`, student1, { name: 'Hacked' })).status));
  check('Parent CANNOT create a grade → 4xx', [403, 404].includes((await send('POST', '/grades', parent1, { classId: a.k1, studentId: a.s1, value: 20, type: 'cc' })).status));
  check('Parent CANNOT edit their child\'s record → 4xx', [403, 404].includes((await send('PATCH', `/students/${a.s1}`, parent1, { name: 'Hacked' })).status));

  // -- Documents (PII: certificates, transcripts, receipts) ------------------
  banner('5b. Documents are scoped to the caller\'s own students');
  check('Student cannot list ANOTHER student\'s document requests → 404',
    (await send('GET', `/documents/requests/student/${a.s2}`, student1)).status === 404);
  check('Parent cannot list a non-child\'s document requests → 404',
    (await send('GET', `/documents/requests/student/${a.s2}`, parent1)).status === 404);
  check('Student CAN list their own document requests',
    (await send('GET', `/documents/requests/student/${a.s1}`, student1)).status === 200);
  const docList = await send('GET', '/documents/requests', student1);
  check('Student /documents/requests is filtered, never tenant-wide',
    docList.status === 200 && ((docList.body?.requests ?? []) as any[]).every((r) => String(r.studentId) === String(a.s1)));
  // The PDF renderer reaches transcripts and payment receipts — the worst leak.
  check('Student cannot render ANOTHER student\'s certificate PDF → 404',
    (await send('GET', `/documents/pdf/enrollment-certificate?studentId=${a.s2}`, student1)).status === 404);
  check('Parent cannot render a non-child\'s transcript PDF → 404',
    (await send('GET', `/documents/pdf/transcript?studentId=${a.s2}`, parent1)).status === 404);
  check('Teacher cannot render a non-roster student\'s certificate → 404',
    (await send('GET', `/documents/pdf/enrollment-certificate?studentId=${a.s2}`, teacher1)).status === 404);
  check('Admin CAN still render any certificate (control)',
    (await send('GET', `/documents/pdf/enrollment-certificate?studentId=${a.s2}`, admin)).status === 200);
  check('Student cannot create a document type → 403',
    (await send('POST', '/documents/types', student1, { name: 'X', code: 'X' })).status === 403);
  check('Student cannot advance a request status → 403',
    (await send('PATCH', '/documents/requests/1/status', student1, { status: 'ready' })).status === 403);

  // -- Tenant isolation ------------------------------------------------------
  banner('6. Tenant isolation');
  const bStudents = await list('/students', bAdmin, 'students');
  // NOTE: row ids are per-schema sequences and COLLIDE across tenants (both
  // tenants have a student id 3), so isolation must be asserted on CONTENT, not
  // on ids — an id-based check passes for the wrong reason.
  const bEmails = bStudents.map((s) => String(s.email));
  check('tenant B admin sees exactly B students', bStudents.length === 2 && bEmails.every((e) => e.includes('-b@')));
  check('tenant B admin sees NO tenant A student', !bEmails.some((e) => e === 's1@rd.test' || e === 's2@rd.test'));
  const aEmails = (await list('/students', admin, 'students')).map((s) => String(s.email));
  // Count-independent on purpose: earlier sections add students to tenant A.
  check('tenant A admin sees NO tenant B student', aEmails.length >= 2 && !aEmails.some((e) => e.includes('-b@')));
  const bTeacherClasses = await list('/classes', mint(B, 't1-b@rd.test', 'Teacher'), 'classes');
  check('tenant B teacher is scoped inside B only', bTeacherClasses.every((c) => String(c.teacher_name ?? '').includes('-b') || bTeacherClasses.length <= 1));

  // ==========================================================================
  banner('RBAC DATA — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ RBAC DATA E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
