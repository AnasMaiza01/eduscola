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
import teachers from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import examsPlugin from '@eduscola/plugin-exams';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Exams end-to-end suite (Phase 5).
 *
 * CRUD + cross-module resolution (class/course/teacher) + OVERLAP PREVENTION
 * (same class + date + overlapping time window → 409; adjacent windows and other
 * classes are fine) + by-class / by-date lookups, isolation, auth — over real HTTP.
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the exams e2e');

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
  const plugins = [teachers, coursesPlugin, classesPlugin, examsPlugin];
  for (const p of plugins) await runtime.register(p);
  // Subscription: these suites exercise Professional/Enterprise features — upgrade the tenants.
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['exams__exam', 'classes__class_student', 'classes__class', 'courses__course', 'teachers__teacher']) {
      await db.tenantQuery(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of ['exams.exam.created', 'exams.exam.updated', 'exams.exam.deleted']) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const token = (tenantId: string) =>
    jwt.sign({ userId: `e2e-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = token('acme');
  const globex = token('globex');

  const PORT = Number(process.env.E2E_EXAMS_PORT ?? 4090);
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

  const mkClass = async (tok: string, courseId: string, teacherId: string, name: string) =>
    (await send('POST', '/classes', tok, { courseId, teacherId, name, startDate: '2026-09-01', endDate: '2026-12-15', room: 'R', capacity: 30 })).body.class;

  const teacher = (await send('POST', '/teachers', acme, { name: 'Ada Lovelace', email: 'ada@acme.test' })).body.teacher;
  const course = (await send('POST', '/courses', acme, { name: 'Algorithms', code: 'CS101', credits: 3 })).body.course;
  const classA = await mkClass(acme, course.id, teacher.id, 'CS101 Fall');
  const classB = await mkClass(acme, course.id, teacher.id, 'CS101 Fall B');

  // ==========================================================================
  banner('1. CRUD + cross-module resolution (acme)');
  const created = await send('POST', '/exams', acme, {
    classId: classA.id,
    name: 'Midterm',
    date: '2026-10-01',
    startTime: '09:00',
    endTime: '11:00',
    room: 'A-101',
    coefficient: 2,
    description: 'Chapters 1-5',
  });
  const exam = created.body.exam;
  const eid = exam?.id ?? '';
  check('create → 2xx + exam, coefficient is a number', created.ok && !!eid && exam.coefficient === 2 && typeof exam.coefficient === 'number');
  check(
    'create resolved className, courseName, teacherName over the bus',
    exam.className === 'CS101 Fall' && exam.courseName === 'Algorithms' && exam.teacherName === 'Ada Lovelace',
  );
  check('camelCase fields present (startTime, endTime, createdAt)', exam.startTime === '09:00' && exam.endTime === '11:00' && !!exam.createdAt);

  const listed = (await send('GET', '/exams', acme)).body.exams as any[];
  check('list includes the exam (resolved)', listed.some((e) => e.id === eid && e.className === 'CS101 Fall'));
  const got = await send('GET', `/exams/${eid}`, acme);
  check('getById → 200 + exam', got.status === 200 && got.body.exam.id === eid);
  const upd = await send('PATCH', `/exams/${eid}`, acme, { room: 'B-202', coefficient: 3 });
  check('update patches room + coefficient', upd.ok && upd.body.exam.room === 'B-202' && upd.body.exam.coefficient === 3);
  check('delete → 2xx', (await send('DELETE', `/exams/${eid}`, acme)).ok);
  check('getById after delete → 404', (await send('GET', `/exams/${eid}`, acme)).status === 404);

  // ==========================================================================
  banner('2. Overlap prevention (same class + date)');
  const D = '2026-11-01';
  const e1 = await send('POST', '/exams', acme, { classId: classA.id, name: 'E1', date: D, startTime: '09:00', endTime: '11:00' });
  check('first exam 09:00-11:00 → 2xx', e1.ok);
  const e2 = await send('POST', '/exams', acme, { classId: classA.id, name: 'E2', date: D, startTime: '10:00', endTime: '12:00' });
  check('overlapping 10:00-12:00 same class/date → 409', e2.status === 409);
  const e3 = await send('POST', '/exams', acme, { classId: classA.id, name: 'E3', date: D, startTime: '11:00', endTime: '12:00' });
  check('adjacent 11:00-12:00 (touching, not overlapping) → 2xx', e3.ok);
  const e4 = await send('POST', '/exams', acme, { classId: classB.id, name: 'E4', date: D, startTime: '10:00', endTime: '12:00' });
  check('overlapping time but DIFFERENT class → 2xx', e4.ok);

  // ==========================================================================
  banner('3. getByClass / getByDate');
  const byClass = (await send('GET', `/exams/class/${classA.id}`, acme)).body.exams as any[];
  check('getByClass(classA) → its 2 exams (E1, E3)', byClass.length === 2 && byClass.every((e) => e.classId === String(classA.id)));
  const byDate = (await send('GET', `/exams/date/${D}`, acme)).body.exams as any[];
  check('getByDate → all 3 exams on that date (E1, E3, E4)', byDate.length === 3);

  // ==========================================================================
  banner('4. Tenant isolation (acme ↔ globex)');
  const gTeacher = (await send('POST', '/teachers', globex, { name: 'Grace', email: 'grace@globex.test' })).body.teacher;
  const gCourse = (await send('POST', '/courses', globex, { name: 'GX', code: 'G1', credits: 1 })).body.course;
  const gClass = await mkClass(globex, gCourse.id, gTeacher.id, 'GX Class');
  await send('POST', '/exams', globex, { classId: gClass.id, name: 'GX Exam', date: D, startTime: '09:00', endTime: '10:00' });
  const acmeExams = (await send('GET', '/exams', acme)).body.exams as any[];
  const globexExams = (await send('GET', '/exams', globex)).body.exams as any[];
  check('each tenant sees only its own exams', acmeExams.length === 3 && globexExams.length === 1 && !acmeExams.some((e) => e.name === 'GX Exam'));
  const acmeDb = Number((await db.tenantQuery<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM exams__exam'))[0]?.c);
  const globexDb = Number((await db.tenantQuery<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM exams__exam'))[0]?.c);
  check('row counts isolated per schema (t_acme=3, t_globex=1)', acmeDb === 3 && globexDb === 1);

  // ==========================================================================
  banner('5. Authentication (AuthGuard on every /exams route)');
  check('GET /exams without token → 401', (await send('GET', '/exams')).status === 401);
  check('POST /exams without token → 401', (await send('POST', '/exams', undefined, { classId: classA.id, name: 'x', date: D, startTime: '08:00', endTime: '09:00' })).status === 401);
  check('GET /exams/class/:id with forged token → 401', (await send('GET', `/exams/class/${classA.id}`, `${acme}TAMPER`)).status === 401);

  // ==========================================================================
  banner('6. Events emitted on the backbone');
  const gotCreated = await waitFor(() => events.some((e) => e.type === 'exams.exam.created' && e.tenantId === 'acme'));
  check('exam.created + updated + deleted all published', gotCreated && events.some((e) => e.type === 'exams.exam.updated') && events.some((e) => e.type === 'exams.exam.deleted'));

  // ==========================================================================
  banner('Exams plugin — Phase 5 E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ EXAMS E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
