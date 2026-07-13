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
import students from '@eduscola/plugin-students';
import teachers from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import gradesPlugin from '@eduscola/plugin-grades';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Grades end-to-end suite (Phase 5).
 *
 * The deepest cross-module resolution: each grade resolves its class name AND
 * course name (via Classes → Courses), its student name, and its teacher name —
 * all over the bus. Also exercises bulk entry, by-class / by-student lookups,
 * tenant isolation, and auth, over the real HTTP path.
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the grades e2e');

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
  const plugins = [students, teachers, coursesPlugin, classesPlugin, gradesPlugin];
  for (const p of plugins) await runtime.register(p);
  // Subscription: these suites exercise Professional/Enterprise features — upgrade the tenants.
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['grades__grade', 'classes__class_student', 'classes__class', 'courses__course', 'teachers__teacher', 'students__student']) {
      await db.tenantQuery(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of ['grades.grade.created', 'grades.grade.updated', 'grades.grade.deleted']) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const token = (tenantId: string) =>
    jwt.sign({ userId: `e2e-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId }, secret, {
      algorithm: 'HS256',
      expiresIn: 3600,
    });
  const acme = token('acme');
  const globex = token('globex');

  const PORT = Number(process.env.E2E_GRADES_PORT ?? 4093);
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

  // --- prerequisites in acme -------------------------------------------------
  const teacher = (await send('POST', '/teachers', acme, { name: 'Ada Lovelace', email: 'ada@acme.test' })).body.teacher;
  const course = (await send('POST', '/courses', acme, { name: 'Algorithms', code: 'CS101', credits: 3 })).body.course;
  const klass = (await send('POST', '/classes', acme, {
    courseId: course.id,
    teacherId: teacher.id,
    name: 'CS101 Fall',
    startDate: '2026-09-01',
    endDate: '2026-12-15',
    room: 'A-101',
    capacity: 40,
  })).body.class;
  const stu: any[] = [];
  for (let i = 1; i <= 5; i++) {
    stu.push((await send('POST', '/students', acme, { name: `Stu ${i}`, email: `s${i}@acme.test` })).body.student);
  }

  // ==========================================================================
  banner('1. CRUD + deep cross-module resolution (acme)');
  const created = await send('POST', '/grades', acme, {
    classId: klass.id,
    studentId: stu[0].id,
    value: 15.5,
    type: 'exam',
    coefficient: 2,
    teacherId: teacher.id,
  });
  const grade = created.body.grade;
  const gid = grade?.id ?? '';
  check('create → 2xx, value+coefficient are numbers', created.ok && grade.value === 15.5 && typeof grade.value === 'number' && grade.coefficient === 2);
  check(
    'create resolved class_name, course_name, student_name, teacher_name over the bus',
    grade.class_name === 'CS101 Fall' && grade.course_name === 'Algorithms' && grade.student_name === 'Stu 1' && grade.teacher_name === 'Ada Lovelace',
  );

  const listed = (await send('GET', '/grades', acme)).body.grades as any[];
  check('list includes the grade (fully resolved)', listed.some((g) => g.id === gid && g.student_name === 'Stu 1'));

  const got = await send('GET', `/grades/${gid}`, acme);
  check('getById → 200 + resolved grade', got.status === 200 && got.body.grade.course_name === 'Algorithms');

  const upd = await send('PATCH', `/grades/${gid}`, acme, { value: 18 });
  check('update value → reflected, names still resolved', upd.ok && upd.body.grade.value === 18 && upd.body.grade.student_name === 'Stu 1');

  check('delete → 2xx', (await send('DELETE', `/grades/${gid}`, acme)).ok);
  check('getById after delete → 404', (await send('GET', `/grades/${gid}`, acme)).status === 404);

  // ==========================================================================
  banner('2. Bulk create (5 grades for a class at once)');
  const bulk = await send('POST', '/grades/bulk', acme, {
    classId: klass.id,
    type: 'CC',
    teacherId: teacher.id,
    grades: stu.map((s, i) => ({ studentId: s.id, value: 10 + i, coefficient: 1 })),
  });
  check('bulk → count 5 + resolved grades returned', bulk.ok && bulk.body.count === 5 && (bulk.body.grades as any[]).length === 5 && bulk.body.grades[0].class_name === 'CS101 Fall');

  // ==========================================================================
  banner('3. getByClass / getByStudent');
  const byClass = (await send('GET', `/grades/class/${klass.id}`, acme)).body.grades as any[];
  check('getByClass returns all 5 class grades, fully resolved', byClass.length === 5 && byClass.every((g) => g.course_name === 'Algorithms'));
  const byStudent = (await send('GET', `/grades/student/${stu[0].id}`, acme)).body.grades as any[];
  check('getByStudent returns that student\'s grade(s)', byStudent.length === 1 && byStudent[0].student_name === 'Stu 1');

  // ==========================================================================
  banner('4. Tenant isolation (acme ↔ globex)');
  const gTeacher = (await send('POST', '/teachers', globex, { name: 'Grace', email: 'grace@globex.test' })).body.teacher;
  const gCourse = (await send('POST', '/courses', globex, { name: 'GX', code: 'G1', credits: 1 })).body.course;
  const gClass = (await send('POST', '/classes', globex, {
    courseId: gCourse.id,
    teacherId: gTeacher.id,
    name: 'GX Class',
    startDate: '2026-09-01',
    endDate: '2026-12-15',
    room: 'G-1',
    capacity: 10,
  })).body.class;
  const gStudent = (await send('POST', '/students', globex, { name: 'Globex Stu', email: 'gs@globex.test' })).body.student;
  await send('POST', '/grades', globex, { classId: gClass.id, studentId: gStudent.id, value: 99 });
  const acmeGradeCount = ((await send('GET', '/grades', acme)).body.grades as any[]).length;
  const globexGrades = (await send('GET', '/grades', globex)).body.grades as any[];
  check(
    'each tenant sees only its own grades',
    acmeGradeCount === 5 && globexGrades.length === 1 && globexGrades[0].value === 99 && !globexGrades.some((g) => g.student_name === 'Stu 1'),
  );
  const acmeDb = Number((await db.tenantQuery<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM grades__grade'))[0]?.c);
  const globexDb = Number((await db.tenantQuery<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM grades__grade'))[0]?.c);
  check('row counts isolated per schema (t_acme=5, t_globex=1)', acmeDb === 5 && globexDb === 1);

  // ==========================================================================
  banner('5. Authentication (AuthGuard on every /grades route)');
  check('GET /grades without token → 401', (await send('GET', '/grades')).status === 401);
  check('POST /grades/bulk without token → 401', (await send('POST', '/grades/bulk', undefined, { classId: klass.id, grades: [] })).status === 401);
  check('GET /grades/class/:id with forged token → 401', (await send('GET', `/grades/class/${klass.id}`, `${acme}TAMPER`)).status === 401);

  // ==========================================================================
  banner('6. Events emitted on the backbone');
  const gotCreated = await waitFor(() => events.filter((e) => e.type === 'grades.grade.created' && e.tenantId === 'acme').length >= 6);
  check(
    'grade.created (×6: 1 single + 5 bulk), updated, deleted all published',
    gotCreated && events.some((e) => e.type === 'grades.grade.updated') && events.some((e) => e.type === 'grades.grade.deleted'),
  );

  // ==========================================================================
  banner('Grades plugin — Phase 5 E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ GRADES E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
