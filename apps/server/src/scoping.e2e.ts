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
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Identity-scoped access (row-level RBAC) end-to-end suite.
 *
 * Verifies ScopeService: a Teacher sees/acts on ONLY their own classes + the
 * students enrolled in them; a Student sees only themselves; Admin is unscoped;
 * a scoped role whose email matches no record is fail-closed (sees nothing).
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const TENANT = 'scopet';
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the scoping e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  if (!(await repo.getTenant(TENANT))) await provisioning.provisionTenant(TENANT, 'Scope Test Academy');
  const plugins = [studentsPlugin, teachersPlugin, coursesPlugin, classesPlugin, gradesPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const p of plugins) {
    await repo.grantEntitlement(TENANT, p.manifest.entitlement);
    await runtime.enableForTenant(TENANT, p.manifest.id);
  }
  await repo.updateSubscription(TENANT, 'enterprise'); // unlock grades/exams/etc.
  // Clean for a re-runnable suite.
  for (const table of ['grades__grade', 'classes__class_course_teacher', 'classes__class_student', 'classes__class', 'students__student', 'teachers__teacher', 'courses__course']) {
    await db.tenantQueryForTenant(TENANT, `DELETE FROM ${table}`);
  }

  const mint = (email: string, role: string) =>
    jwt.sign({ userId: `u-${email}`, email, tenantId: TENANT, role }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const admin = mint('admin@scopet.test', 'Admin');
  const t1 = mint('t1@scopet.test', 'Teacher'); // owns class K1, made 'vacataire' below
  const t2 = mint('t2@scopet.test', 'Teacher'); // owns class K2, left 'permanent' (default/untyped)
  const s1 = mint('s1@scopet.test', 'Student'); // enrolled in K1
  const ghost = mint('nobody@scopet.test', 'Teacher'); // no matching teacher record

  const PORT = Number(process.env.E2E_SCOPING_PORT ?? 4120);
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

  // -- Seed data (as Admin — unscoped) ---------------------------------------
  banner('0. Seed courses / teachers / classes / students / enrollments');
  const course = await send('POST', '/courses', admin, { name: 'Algebra', code: 'ALG101', credits: 3 });
  const courseId = String(course.body.course?.id ?? '');
  const teacher1 = await send('POST', '/teachers', admin, { name: 'Nadia One', email: 't1@scopet.test', subject: 'Math' });
  const teacher2 = await send('POST', '/teachers', admin, { name: 'Omar Two', email: 't2@scopet.test', subject: 'Physics' });
  const t1Id = String(teacher1.body.teacher?.id ?? '');
  const t2Id = String(teacher2.body.teacher?.id ?? '');
  // t1 is made 'vacataire' (historically required for grade entry; kept so both
  // teacher types are exercised below).
  await send('PATCH', `/teachers/${t1Id}`, admin, { type: 'vacataire' });
  const mkClass = (name: string, teacherId: string) =>
    send('POST', '/classes', admin, { courseId, teacherId, name, startDate: '2026-01-01', endDate: '2026-12-31', room: 'A1', capacity: 30, hoursPerWeek: 3 });
  const k1 = String((await mkClass('K1 (t1)', t1Id)).body.class?.id ?? '');
  const k2 = String((await mkClass('K2 (t2)', t2Id)).body.class?.id ?? '');
  const student1 = await send('POST', '/students', admin, { gender: 'F', name: 'Sami One', email: 's1@scopet.test' });
  const student2 = await send('POST', '/students', admin, { gender: 'F', name: 'Lina Two', email: 's2@scopet.test' });
  const s1Id = String(student1.body.student?.id ?? '');
  const s2Id = String(student2.body.student?.id ?? '');
  await send('POST', `/classes/${k1}/students`, admin, { studentId: s1Id });
  await send('POST', `/classes/${k2}/students`, admin, { studentId: s2Id });
  await send('POST', '/grades/bulk', admin, { classId: k1, type: 'cc', grades: [{ studentId: s1Id, value: 15 }] });
  await send('POST', '/grades/bulk', admin, { classId: k2, type: 'cc', grades: [{ studentId: s2Id, value: 12 }] });
  check('seed produced 2 courses/teachers/classes/students', !!courseId && !!t1Id && !!t2Id && !!k1 && !!k2 && !!s1Id && !!s2Id);

  // -- Admin is unscoped ------------------------------------------------------
  banner('1. Admin sees the whole tenant (unscoped)');
  const adminClasses = (await send('GET', '/classes', admin)).body.classes as any[];
  const adminStudents = (await send('GET', '/students', admin)).body.students as any[];
  check('Admin GET /classes → both classes', adminClasses.length === 2);
  check('Admin GET /students → both students', adminStudents.length === 2);
  check('Admin GET /grades → both grades', ((await send('GET', '/grades', admin)).body.grades as any[]).length === 2);

  // -- Teacher scoped to own class -------------------------------------------
  banner('2. Teacher sees only their own class + its students');
  const tClasses = (await send('GET', '/classes', t1)).body.classes as any[];
  check('Teacher GET /classes → exactly their 1 class', tClasses.length === 1 && String(tClasses[0].id) === k1);
  const tStudents = (await send('GET', '/students', t1)).body.students as any[];
  check('Teacher GET /students → only enrolled student (S1)', tStudents.length === 1 && String(tStudents[0].id) === s1Id);
  check('Teacher GET /classes/:ownId → 200', (await send('GET', `/classes/${k1}`, t1)).status === 200);
  check("Teacher GET /classes/:otherId → 404 (row-scope denials report as missing)", (await send('GET', `/classes/${k2}`, t1)).status === 404);
  check('Teacher GET /grades/class/:ownId → 200', (await send('GET', `/grades/class/${k1}`, t1)).status === 200);
  check("Teacher GET /grades/class/:otherId → 404", (await send('GET', `/grades/class/${k2}`, t1)).status === 404);
  const tGrades = (await send('GET', '/grades', t1)).body.grades as any[];
  check('Teacher GET /grades → only their class grades (1)', tGrades.length === 1 && String(tGrades[0].class_id) === k1);

  // -- Teacher cross-scope WRITE blocked -------------------------------------
  banner('3. Teacher may write only within their scope');
  check('Teacher POST /grades/bulk for OWN class → 2xx', (await send('POST', '/grades/bulk', t1, { classId: k1, type: 'cc', grades: [{ studentId: s1Id, value: 18 }] })).ok);
  check("Teacher POST /grades/bulk for OTHER class → 404", (await send('POST', '/grades/bulk', t1, { classId: k2, type: 'cc', grades: [{ studentId: s2Id, value: 5 }] })).status === 404);
  // Exam marks (the exam and its retake) are the pedagogical service's, not the teacher's (feedback #517).
  check('Teacher POST /grades/bulk category exam for OWN class → 403', (await send('POST', '/grades/bulk', t1, { classId: k1, type: 'exam', category: 'exam', grades: [{ studentId: s1Id, value: 14 }] })).status === 403);
  check('Teacher POST /grades/bulk type "exam" (no category) → 403', (await send('POST', '/grades/bulk', t1, { classId: k1, type: 'exam', grades: [{ studentId: s1Id, value: 14 }] })).status === 403);
  check('Teacher POST /grades/bulk category rattrapage → 403', (await send('POST', '/grades/bulk', t1, { classId: k1, type: 'rattrapage', category: 'rattrapage', grades: [{ studentId: s1Id, value: 14 }] })).status === 403);
  check('Teacher POST /grades/bulk category ds for OWN class → 2xx (DS stays theirs)', (await send('POST', '/grades/bulk', t1, { classId: k1, type: 'ds', category: 'ds', grades: [{ studentId: s1Id, value: 11 }] })).ok);
  const adminExam = await send('POST', '/grades/bulk', admin, { classId: k1, type: 'exam', category: 'exam', grades: [{ studentId: s1Id, value: 13 }] });
  check('Admin POST /grades/bulk category exam → 2xx', adminExam.ok);
  const examId = adminExam.body?.grades?.[0]?.id;
  check('Teacher PATCH an existing exam mark → 403', (await send('PATCH', `/grades/${examId}`, t1, { value: 20 })).status === 403);
  check('Teacher DELETE an existing exam mark → 403', (await send('DELETE', `/grades/${examId}`, t1)).status === 403);
  // Every teacher may enter grades in their OWN classes (feedback #438 lifted
  // the old vacataire-only rule): t2 is left untyped/permanent and owns k2.
  check(
    'Permanent teacher POST /grades/bulk for OWN class → 2xx (any teacher may enter grades)',
    (await send('POST', '/grades/bulk', t2, { classId: k2, type: 'cc', grades: [{ studentId: s2Id, value: 9 }] })).ok,
  );

  // -- A subject's CC formula is its teacher's to set (feedback #468) ---------
  banner('3b. PATCH cc-formula: the subject\'s own teacher only');
  const course2 = String((await send('POST', '/courses', admin, { name: 'Analysis', code: 'ANA101', credits: 3 })).body.course?.id ?? '');
  await send('POST', `/classes/${k1}/course-teachers`, admin, { courseId, teacherId: t1Id, semester: 'S1' });
  await send('POST', `/classes/${k1}/course-teachers`, admin, { courseId: course2, teacherId: t2Id });
  const fPath = (cls: string, crs: string) => `/classes/${cls}/course-teachers/${crs}/cc-formula`;
  const own = await send('PATCH', fPath(k1, courseId), t1, { ccFormula: '=50 %Note1 + 50 %Note2' });
  check('Teacher PATCH cc-formula on THEIR subject → 2xx, formula stored', own.ok && own.body.assignment?.ccFormula === '=50 %Note1 + 50 %Note2');
  check('...and the teacher + semester are untouched', String(own.body.assignment?.teacherId) === t1Id && own.body.assignment?.semester === 'S1');
  check("Teacher PATCH cc-formula on a colleague's subject in the SAME class → 404", (await send('PATCH', fPath(k1, course2), t1, { ccFormula: 'x' })).status === 404);
  check("Teacher PATCH cc-formula in ANOTHER teacher's class → 404", (await send('PATCH', fPath(k2, courseId), t1, { ccFormula: 'x' })).status === 404);
  check('Student PATCH cc-formula → refused', (await send('PATCH', fPath(k1, courseId), s1, { ccFormula: 'x' })).status >= 400);
  check('PATCH cc-formula without a token → 401', (await send('PATCH', fPath(k1, courseId), undefined, { ccFormula: 'x' })).status === 401);
  check('PATCH cc-formula with a non-string → 400', (await send('PATCH', fPath(k1, courseId), t1, { ccFormula: 5 })).status === 400);
  // An Admin edits the filière the class follows, not the per-class override.
  check('Admin PATCH cc-formula → 403 (the filière is the Admin\'s lever)', (await send('PATCH', fPath(k1, course2), admin, { ccFormula: 'Best 2 of 3' })).status === 403);
  const cleared = await send('PATCH', fPath(k1, courseId), t1, { ccFormula: null });
  check('PATCH cc-formula null clears it', cleared.ok && cleared.body.assignment?.ccFormula === null);

  // -- Student scoped to self -------------------------------------------------
  banner('4. Student sees only their own records');
  // The Student role preset now grants VIEW on `students` too (0040) — solely
  // so GET/POST /students/:id/requests (self-service requests) can pass
  // FeatureGuard before ScopeService's own ownership check runs; every other
  // route on this controller stays Admin/Manager-gated regardless. GET
  // /students itself is scope-filtered (filterByStudent), so a Student now
  // gets 200 with EXACTLY their own row — never a classmate's — not a 403.
  {
    const studentsRes = await send('GET', '/students', s1);
    check('Student GET /students → 200 (feature granted; scope-filtered)', studentsRes.status === 200);
    const rows = (studentsRes.body?.students ?? []) as Array<{ id: unknown }>;
    check('Student GET /students → exactly their own row, never a classmate', rows.length === 1 && String(rows[0]?.id) === s1Id);
  }

  /**
   * Classes and exams are MEMBERSHIP-scoped for a student (migration 0027 grants
   * the keys; ScopeService.filterByEnrolledClass narrows the rows). Before that
   * this asserted a 403, because `ownsClass` required class AUTHORITY and the
   * feature was withheld to avoid handing back an empty list.
   *
   * The security property that matters is unchanged and asserted below: a
   * student may LIST the class they are in, but may not open any class by id —
   * so nothing that hangs off a class row (roster, grades, attendance) becomes
   * reachable by walking ids.
   */
  const sClasses = (await send('GET', '/classes', s1)).body.classes as any[];
  check('Student GET /classes → exactly their 1 enrolled class', sClasses.length === 1 && String(sClasses[0].id) === k1);
  check("Student GET /classes → never a class they are not in", sClasses.every((c) => String(c.id) !== k2));
  check("Student GET /classes/:ownId → 404 (list membership grants no row authority)", (await send('GET', `/classes/${k1}`, s1)).status === 404);
  check("Student GET /classes/:otherId → 404", (await send('GET', `/classes/${k2}`, s1)).status === 404);
  const sGrades = (await send('GET', '/grades', s1)).body.grades as any[];
  check('Student GET /grades → only their OWN grades (never a classmate)', sGrades.length >= 1 && sGrades.every((g) => String(g.student_id) === s1Id));
  check('Student GET /grades/student/:self → 200', (await send('GET', `/grades/student/${s1Id}`, s1)).status === 200);
  check("Student GET /grades/student/:other → 404", (await send('GET', `/grades/student/${s2Id}`, s1)).status === 404);
  check("Student GET /grades/class/:ownClass → 404 (no class-level access)", (await send('GET', `/grades/class/${k1}`, s1)).status === 404);

  // -- Fail-closed for unmatched scoped identity -----------------------------
  banner('5. Scoped role with no matching record sees nothing');
  const ghostStudents = await send('GET', '/students', ghost);
  check('Ghost teacher GET /students → empty list', ghostStudents.status === 200 && (ghostStudents.body.students as any[]).length === 0);
  check('Ghost teacher GET /classes → empty list', ((await send('GET', '/classes', ghost)).body.classes as any[]).length === 0);
  check('Ghost teacher GET /grades → empty list', ((await send('GET', '/grades', ghost)).body.grades as any[]).length === 0);

  // ==========================================================================
  banner('SCOPING — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ SCOPING E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
