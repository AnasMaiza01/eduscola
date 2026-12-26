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
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import schedulingPlugin from '@eduscola/plugin-scheduling';
import examsPlugin from '@eduscola/plugin-exams';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Exams v2 end-to-end suite (iteam-parity Phase 16): invigilators (resolved
 * teacher names), the optional scheduling-room link (resolved name + capacity
 * check), and the DETERMINISTIC seating plan (seeded shuffle → same seed, same
 * plan; regeneration replaces; cascade on exam delete).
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the exam-seating e2e');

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
  const plugins = [studentsPlugin, teachersPlugin, coursesPlugin, classesPlugin, schedulingPlugin, examsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of [
      'exams__seating',
      'exams__exam',
      'classes__class_student',
      'classes__class',
      'courses__course',
      'scheduling__room',
      'students__student',
      'teachers__teacher',
    ]) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  await bus.subscribe(eventSubscriptionSubject('exams.seating.generated', 1), async (env) => {
    events.push(env);
  });

  const token = (tenantId: string) =>
    // role: this suite creates rooms as setup, and POST /rooms is Admin/Manager
    // (@Roles). It covers seating allocation, not authorization.
    jwt.sign({ userId: `e2e-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId, role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = token('acme');

  const PORT = Number(process.env.E2E_EXAM_SEATING_PORT ?? 4127);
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

  // fixtures
  const teacher = (await send('POST', '/teachers', acme, { name: 'Dr Watch', email: 'watch@acme.test' })).body.teacher;
  const invig = (await send('POST', '/teachers', acme, { name: 'Ms Vigil', email: 'vigil@acme.test' })).body.teacher;
  const course = (await send('POST', '/courses', acme, { name: 'Algo', code: 'ALG', credits: 4, teacherId: teacher.id })).body.course;
  const cls = (await send('POST', '/classes', acme, {
    name: 'ALG-A', courseId: course.id, teacherId: teacher.id, capacity: 30, room: 'X', startDate: '2026-09-01', endDate: '2027-06-30',
  })).body.class;
  const students = [] as any[];
  for (const n of ['S One', 'S Two', 'S Three']) {
    const s = (await send('POST', '/students', acme, { gender: 'F', name: n, email: `${n.replace(/\s/g, '').toLowerCase()}@acme.test` })).body.student;
    students.push(s);
    await send('POST', `/classes/${cls.id}/students`, acme, { studentId: s.id });
  }
  const bigRoom = (await send('POST', '/rooms', acme, { name: 'Amphi A', code: 'AMP-A', capacity: 100 })).body.room;
  const tinyRoom = (await send('POST', '/rooms', acme, { name: 'Box', code: 'BOX', capacity: 2 })).body.room;

  // ==========================================================================
  banner('1. Invigilators + room link on the exam');
  const created = await send('POST', '/exams', acme, {
    examType: 'exam',
    classId: cls.id,
    name: 'Final',
    date: '2027-01-15',
    startTime: '09:00',
    endTime: '11:00',
    roomId: String(bigRoom.id),
    invigilators: [String(invig.id)],
  });
  const exam = created.body.exam;
  check('create with invigilators + roomId → 2xx', created.ok && !!exam?.id);
  check('invigilator names resolved', Array.isArray(exam.invigilatorNames) && exam.invigilatorNames.includes('Ms Vigil'));
  check('room name resolved from scheduling', exam.roomName === 'Amphi A');
  const upd = await send('PATCH', `/exams/${exam.id}`, acme, { invigilators: [String(invig.id), String(teacher.id)] });
  check('update replaces invigilators', upd.ok && upd.body.exam.invigilatorNames.length === 2);

  // ==========================================================================
  banner('2. Deterministic seating plan');
  const gen1 = await send('POST', `/exams/${exam.id}/seating/generate`, acme, { seed: 42 });
  const seating1 = gen1.body.seating as any[];
  check('generate → one seat per enrolled student', gen1.ok && seating1.length === 3);
  check('seat numbers are 1..N', seating1.map((s) => s.seatNumber).sort().join(',') === '1,2,3');
  check('student names resolved', seating1.every((s) => typeof s.studentName === 'string'));
  const gen2 = (await send('POST', `/exams/${exam.id}/seating/generate`, acme, { seed: 42 })).body.seating as any[];
  check('same seed → identical plan', JSON.stringify(gen1.body.seating) === JSON.stringify(gen2));
  const fetched = (await send('GET', `/exams/${exam.id}/seating`, acme)).body.seating as any[];
  check('getSeating returns the stored plan', JSON.stringify(fetched) === JSON.stringify(gen2));
  check('unknown exam → 404', (await send('POST', '/exams/999999/seating/generate', acme, {})).status === 404);

  // ==========================================================================
  banner('3. Room capacity guard');
  await send('PATCH', `/exams/${exam.id}`, acme, { roomId: String(tinyRoom.id) });
  check('roster > room capacity → 400', (await send('POST', `/exams/${exam.id}/seating/generate`, acme, {})).status === 400);

  // ==========================================================================
  banner('4. Seating cascades with the exam');
  await send('DELETE', `/exams/${exam.id}`, acme);
  const orphans = Number((await db.tenantQueryForTenant<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM exams__seating WHERE exam_id = $1', [exam.id]))[0]?.c);
  check('deleting the exam removes its seating rows', orphans === 0);

  // ==========================================================================
  banner('5. Event emitted');
  check('seating.generated published', await waitFor(() => events.some((e) => e.type === 'exams.seating.generated' && e.tenantId === 'acme')));

  banner('Exams v2 — E2E');
  const allPass = Object.values(results).every(Boolean);
  console.log(allPass ? '\nALL CHECKS PASSED ✅' : '\nSOME CHECKS FAILED ❌');
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
