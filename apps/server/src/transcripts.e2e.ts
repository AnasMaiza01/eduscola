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
import transcriptsPlugin from '@eduscola/plugin-transcripts';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Transcripts end-to-end suite (Phase 5).
 *
 * Verifies the aggregation module: generate pulls grades over the bus, computes
 * subject-based class averages + an overall average + a credit total, and stores a
 * JSON snapshot. Uses KNOWN grade values so the arithmetic is asserted exactly.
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the transcripts e2e');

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
  const plugins = [students, teachers, coursesPlugin, classesPlugin, gradesPlugin, transcriptsPlugin];
  for (const p of plugins) await runtime.register(p);
  // Subscription: these suites exercise Professional/Enterprise features — upgrade the tenants.
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['transcripts__transcript', 'grades__grade', 'classes__class_student', 'classes__class', 'courses__course', 'teachers__teacher', 'students__student']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of ['transcripts.transcript.generated', 'transcripts.transcript.deleted']) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const token = (tenantId: string) =>
    jwt.sign({ userId: `e2e-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = token('acme');
  const globex = token('globex');

  const PORT = Number(process.env.E2E_TRANSCRIPTS_PORT ?? 4092);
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

  // --- prerequisites: 1 teacher, 2 courses/classes, 1 student, known grades ---
  const teacher = (await send('POST', '/teachers', acme, { name: 'Ada Lovelace', email: 'ada@acme.test' })).body.teacher;
  const courseA = (await send('POST', '/courses', acme, { name: 'Algorithms', code: 'CS101', credits: 3, coefficient: 3 })).body.course;
  const courseB = (await send('POST', '/courses', acme, { name: 'Databases', code: 'CS102', credits: 4, coefficient: 1 })).body.course;
  const mkClass = async (courseId: string, name: string) =>
    (await send('POST', '/classes', acme, { courseId, teacherId: teacher.id, name, startDate: '2026-09-01', endDate: '2026-12-15', room: 'R', capacity: 30 })).body.class;
  const classA = await mkClass(courseA.id, 'Algorithms Fall');
  const classB = await mkClass(courseB.id, 'Databases Fall');
  const student = (await send('POST', '/students', acme, { name: 'Stu One', email: 's1@acme.test' })).body.student;

  // Feedback #717: an average is made of the SUBJECTS' final marks, as on the grade sheet and the PV.
  // Class A (subject coefficient 3): exam 16 + CC 10 under the default 60/40 formula → 13.6 (the mean
  // of the raw marks would say 14); Class B (coefficient 1): the jury's PV mark 12 stands as it is.
  await send('POST', '/grades', acme, { classId: classA.id, studentId: student.id, value: 16, coefficient: 2, type: 'exam', category: 'exam' });
  await send('POST', '/grades', acme, { classId: classA.id, studentId: student.id, value: 10, coefficient: 1, type: 'CC', category: 'cc' });
  await send('POST', '/grades', acme, { classId: classB.id, studentId: student.id, value: 12, coefficient: 1, type: 'exam', category: 'final' });

  // ==========================================================================
  banner('1. Generate + verify computed data structure');
  const gen = await send('POST', '/transcripts', acme, { studentId: student.id });
  const tr = gen.body.transcript;
  const d = tr?.data;
  check('generate → 2xx + transcript with id, studentName, data', gen.ok && !!tr?.id && tr.studentName === 'Stu One' && !!d);
  check('student block resolved (name + email)', d.student.name === 'Stu One' && d.student.email === 's1@acme.test');
  const a = (d.classes as any[]).find((c) => c.classId === String(classA.id));
  const b = (d.classes as any[]).find((c) => c.classId === String(classB.id));
  check('two class blocks, class/course/teacher names resolved', d.classes.length === 2 && a?.courseName === 'Algorithms' && a?.teacherName === 'Ada Lovelace' && b?.courseName === 'Databases');
  check('class averages are the subjects\' final marks (A=13.6, B=12)', a?.average === 13.6 && b?.average === 12);
  check('each class lists its subjects with their coefficient and final mark', a?.subjects?.length === 1 && a.subjects[0].courseName === 'Algorithms' && a.subjects[0].coefficient === 3 && a.subjects[0].average === 13.6);
  check('overall average = coefficient-weighted mean of the subjects ((13.6×3 + 12×1) / 4 = 13.2)', d.overallAverage === 13.2);
  check('total credits summed over classes (3+4=7)', d.totalCredits === 7);
  check('per-grade details included by default (class A has 2 grades)', Array.isArray(a?.grades) && a.grades.length === 2);
  // Feedback #538: a class teaches many subjects, so each mark carries its own for the printed sheet.
  check('each per-grade line carries its subject (courseName)', a?.grades?.every((g: any) => g.courseName === 'Algorithms') && b?.grades?.every((g: any) => g.courseName === 'Databases'));

  // ==========================================================================
  banner('2. Generate with class filter');
  const filtered = await send('POST', '/transcripts', acme, { studentId: student.id, classIds: [String(classA.id)] });
  const fd = filtered.body.transcript.data;
  check('filtered transcript has only the selected class', fd.classes.length === 1 && fd.classes[0].classId === String(classA.id));
  check('filtered overall average = that class average (13.6), credits = 3', fd.overallAverage === 13.6 && fd.totalCredits === 3);

  // ==========================================================================
  banner('3. List + getById + delete');
  const byStudent = (await send('GET', `/transcripts/student/${student.id}`, acme)).body.transcripts as any[];
  check('list by student returns both generated transcripts', byStudent.length === 2);
  const one = await send('GET', `/transcripts/${tr.id}`, acme);
  check('getById → 200 + the transcript', one.status === 200 && one.body.transcript.id === tr.id);
  check('delete → 2xx', (await send('DELETE', `/transcripts/${tr.id}`, acme)).ok);
  check('getById after delete → 404', (await send('GET', `/transcripts/${tr.id}`, acme)).status === 404);
  check('list by student now returns 1', ((await send('GET', `/transcripts/student/${student.id}`, acme)).body.transcripts as any[]).length === 1);

  // ==========================================================================
  banner('4. Tenant isolation (acme ↔ globex)');
  const gStudent = (await send('POST', '/students', globex, { name: 'Globex Stu', email: 'gs@globex.test' })).body.student;
  await send('POST', '/transcripts', globex, { studentId: gStudent.id });
  const acmeAll = (await send('GET', '/transcripts', acme)).body.transcripts as any[];
  const globexAll = (await send('GET', '/transcripts', globex)).body.transcripts as any[];
  check(
    'each tenant sees only its own transcripts',
    !acmeAll.some((t) => t.studentName === 'Globex Stu') && globexAll.length === 1 && globexAll[0].studentName === 'Globex Stu',
  );
  const acmeDb = Number((await db.tenantQueryForTenant<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM transcripts__transcript'))[0]?.c);
  const globexDb = Number((await db.tenantQueryForTenant<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM transcripts__transcript'))[0]?.c);
  check('row counts isolated per schema (t_acme=1, t_globex=1)', acmeDb === 1 && globexDb === 1);

  // ==========================================================================
  banner('5. Authentication (AuthGuard on every /transcripts route)');
  check('GET /transcripts without token → 401', (await send('GET', '/transcripts')).status === 401);
  check('POST /transcripts without token → 401', (await send('POST', '/transcripts', undefined, { studentId: student.id })).status === 401);
  check('GET /transcripts/student/:id with forged token → 401', (await send('GET', `/transcripts/student/${student.id}`, `${acme}TAMPER`)).status === 401);

  // ==========================================================================
  banner('6. Events emitted on the backbone');
  const gotGen = await waitFor(() => events.filter((e) => e.type === 'transcripts.transcript.generated' && e.tenantId === 'acme').length >= 2);
  check('transcript.generated (×acme) + transcript.deleted published', gotGen && events.some((e) => e.type === 'transcripts.transcript.deleted'));

  // ==========================================================================
  banner('Transcripts plugin — Phase 5 E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ TRANSCRIPTS E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
