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
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Classes end-to-end suite (Phase 4).
 *
 * The most connected module: a class resolves BOTH a course name and a teacher
 * name over the bus, and its roster resolves student names over the bus. Also
 * exercises enrollment rules (capacity, duplicates) and tenant isolation, all
 * over the real HTTP path with per-tenant JWTs.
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the classes e2e');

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
  const plugins = [students, teachers, coursesPlugin, classesPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    await db.tenantQuery(t, 'DELETE FROM classes__class_student');
    await db.tenantQuery(t, 'DELETE FROM classes__class');
    await db.tenantQuery(t, 'DELETE FROM courses__course');
    await db.tenantQuery(t, 'DELETE FROM teachers__teacher');
    await db.tenantQuery(t, 'DELETE FROM students__student');
  }

  const events: EventEnvelope[] = [];
  for (const type of [
    'classes.class.created',
    'classes.class.updated',
    'classes.class.deleted',
    'classes.class.enrolled',
    'classes.class.unenrolled',
  ]) {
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

  const PORT = Number(process.env.E2E_CLASSES_PORT ?? 4094);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, tok?: string, body?: unknown) => {
    const r = await fetch(`${B}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const parsed = (await r.json().catch(() => ({}))) as any;
    return { status: r.status, ok: r.ok, body: parsed };
  };

  // --- prerequisites in acme (via the real HTTP routes) ----------------------
  const teacher = (await send('POST', '/teachers', acme, { name: 'Ada Lovelace', email: 'ada@acme.test' })).body.teacher;
  const course = (await send('POST', '/courses', acme, { name: 'Algorithms', code: 'CS101', credits: 3 })).body.course;
  const s1 = (await send('POST', '/students', acme, { name: 'Stu One', email: 's1@acme.test' })).body.student;
  const s2 = (await send('POST', '/students', acme, { name: 'Stu Two', email: 's2@acme.test' })).body.student;
  const s3 = (await send('POST', '/students', acme, { name: 'Stu Three', email: 's3@acme.test' })).body.student;

  // ==========================================================================
  banner('1. CRUD + cross-module course/teacher resolution (acme)');
  const created = await send('POST', '/classes', acme, {
    courseId: course.id,
    teacherId: teacher.id,
    name: 'CS101 Fall',
    startDate: '2026-09-01',
    endDate: '2026-12-15',
    room: 'A-101',
    capacity: 2,
    schedule: 'Mon/Wed 10:00',
  });
  const cls = created.body.class;
  const classId = cls?.id ?? '';
  check('create → 2xx + class with capacity + 0 roster', created.ok && !!classId && cls.capacity === 2 && cls.student_count === 0);
  check('create resolved BOTH course_name and teacher_name over the bus', cls.course_name === 'Algorithms' && cls.teacher_name === 'Ada Lovelace');

  const listed = (await send('GET', '/classes', acme)).body.classes as any[];
  check('list includes the class with both names resolved', listed.some((c) => c.id === classId && c.course_name === 'Algorithms' && c.teacher_name === 'Ada Lovelace'));

  const upd = await send('PATCH', `/classes/${classId}`, acme, { room: 'B-202', name: 'CS101 Fall (updated)' });
  check('update patches fields, keeps resolved names', upd.ok && upd.body.class.room === 'B-202' && upd.body.class.teacher_name === 'Ada Lovelace');

  // ==========================================================================
  banner('2. Enrollment (capacity + duplicates) + roster name resolution');
  check('enroll S1 → 2xx', (await send('POST', `/classes/${classId}/students`, acme, { studentId: s1.id })).ok);
  check('enroll S2 → 2xx (now 2/2, full)', (await send('POST', `/classes/${classId}/students`, acme, { studentId: s2.id })).ok);

  const full = await send('POST', `/classes/${classId}/students`, acme, { studentId: s3.id });
  check('enroll S3 → 409 (class is full)', full.status === 409 && String(full.body.message).includes('full'));

  const dup = await send('POST', `/classes/${classId}/students`, acme, { studentId: s1.id });
  check('enroll S1 again → 409 (already enrolled)', dup.status === 409 && String(dup.body.message).includes('already enrolled'));

  const roster = (await send('GET', `/classes/${classId}/students`, acme)).body.students as any[];
  check(
    'roster resolves student names over the bus',
    roster.length === 2 && roster.some((r) => r.id === String(s1.id) && r.name === 'Stu One') && roster.some((r) => r.name === 'Stu Two'),
  );
  check('getById reflects student_count = 2', (await send('GET', `/classes/${classId}`, acme)).body.class.student_count === 2);

  check('unenroll S1 → 2xx', (await send('DELETE', `/classes/${classId}/students/${s1.id}`, acme)).ok);
  check('after unenroll, roster = 1', ((await send('GET', `/classes/${classId}/students`, acme)).body.students as any[]).length === 1);
  check('enroll S3 now succeeds (capacity freed)', (await send('POST', `/classes/${classId}/students`, acme, { studentId: s3.id })).ok);
  const unenrollMissing = await send('DELETE', `/classes/${classId}/students/999999`, acme);
  check('unenroll non-enrolled student → 404', unenrollMissing.status === 404);

  // ==========================================================================
  banner('3. Tenant isolation (acme ↔ globex)');
  const gTeacher = (await send('POST', '/teachers', globex, { name: 'Grace Globex', email: 'grace@globex.test' })).body.teacher;
  const gCourse = (await send('POST', '/courses', globex, { name: 'Globex Course', code: 'G1', credits: 2 })).body.course;
  await send('POST', '/classes', globex, {
    courseId: gCourse.id,
    teacherId: gTeacher.id,
    name: 'Globex Class',
    startDate: '2026-09-01',
    endDate: '2026-12-15',
    room: 'G-1',
    capacity: 10,
  });
  const acmeClassNames = ((await send('GET', '/classes', acme)).body.classes as any[]).map((c) => c.name);
  const globexClassNames = ((await send('GET', '/classes', globex)).body.classes as any[]).map((c) => c.name);
  check(
    'each tenant sees only its own classes',
    acmeClassNames.includes('CS101 Fall (updated)') &&
      !acmeClassNames.includes('Globex Class') &&
      globexClassNames.includes('Globex Class') &&
      !globexClassNames.includes('CS101 Fall (updated)'),
  );
  const acmeCount = Number((await db.tenantQuery<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM classes__class'))[0]?.c);
  const globexCount = Number((await db.tenantQuery<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM classes__class'))[0]?.c);
  check('row counts isolated per schema (t_acme=1, t_globex=1)', acmeCount === 1 && globexCount === 1);

  // ==========================================================================
  banner('4. Authentication (AuthGuard on every /classes route)');
  check('GET /classes without token → 401', (await send('GET', '/classes')).status === 401);
  check('GET /classes with forged token → 401', (await send('GET', '/classes', `${acme}TAMPER`)).status === 401);
  check('POST /classes/:id/students without token → 401', (await send('POST', `/classes/${classId}/students`, undefined, { studentId: s1.id })).status === 401);

  // ==========================================================================
  banner('5. Events emitted on the backbone');
  const gotCreated = await waitFor(() => events.some((e) => e.type === 'classes.class.created' && e.tenantId === 'acme'));
  check(
    'created / updated / deleted-path + enrolled / unenrolled all published',
    gotCreated &&
      events.some((e) => e.type === 'classes.class.updated') &&
      events.some((e) => e.type === 'classes.class.enrolled') &&
      events.some((e) => e.type === 'classes.class.unenrolled'),
  );
  // delete emits too
  await send('DELETE', `/classes/${classId}`, acme);
  const gotDeleted = await waitFor(() => events.some((e) => e.type === 'classes.class.deleted'));
  check('delete emits class.deleted', gotDeleted);

  // ==========================================================================
  banner('Classes plugin — Phase 4 E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ CLASSES E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
