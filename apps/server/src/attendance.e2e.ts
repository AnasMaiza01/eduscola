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
import attendancePlugin from '@eduscola/plugin-attendance';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Attendance end-to-end suite (Phase 5).
 *
 * Sessions per class/date, bulk present/absent marking (roster resolved over the
 * bus from Classes), single-record updates, by-class / by-student / today
 * lookups, cross-module name resolution, isolation, and auth — over real HTTP.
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the attendance e2e');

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
  const plugins = [students, teachers, coursesPlugin, classesPlugin, attendancePlugin];
  for (const p of plugins) await runtime.register(p);
  // Subscription: these suites exercise Professional/Enterprise features — upgrade the tenants.
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['attendance__record', 'attendance__session', 'classes__class_student', 'classes__class', 'courses__course', 'teachers__teacher', 'students__student']) {
      await db.tenantQuery(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of ['attendance.session.created', 'attendance.record.marked', 'attendance.record.updated']) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const token = (tenantId: string) =>
    jwt.sign({ userId: `e2e-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = token('acme');
  const globex = token('globex');

  const PORT = Number(process.env.E2E_ATTENDANCE_PORT ?? 4091);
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

  const today = new Date().toISOString().slice(0, 10);

  // --- prerequisites in acme: class with 3 enrolled students -----------------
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
  for (let i = 1; i <= 3; i++) {
    const s = (await send('POST', '/students', acme, { name: `Stu ${i}`, email: `s${i}@acme.test` })).body.student;
    await send('POST', `/classes/${klass.id}/students`, acme, { studentId: s.id });
    stu.push(s);
  }

  // ==========================================================================
  banner('1. createSession (+ duplicate → 409, + cross-module resolution)');
  const created = await send('POST', '/attendance/sessions', acme, { classId: klass.id, date: today, time: '10:00', teacherId: teacher.id });
  const session = created.body.session;
  const sid = session?.id ?? '';
  check('createSession → 2xx + session (empty roster)', created.ok && !!sid && session.presentCount === 0 && session.records.length === 0);
  check(
    'session resolved className, courseName, teacherName over the bus',
    session.className === 'CS101 Fall' && session.courseName === 'Algorithms' && session.teacherName === 'Ada Lovelace',
  );
  const dupe = await send('POST', '/attendance/sessions', acme, { classId: klass.id, date: today });
  check('duplicate session (same class + date) → 409', dupe.status === 409);

  // ==========================================================================
  banner('2. markAttendance (present list → others absent) + resolution');
  const marked = await send('POST', `/attendance/sessions/${sid}/mark`, acme, { presentStudentIds: [stu[0].id, stu[1].id] });
  const ms = marked.body.session;
  check('mark → present 2, absent 1 (roster of 3)', marked.ok && ms.presentCount === 2 && ms.absentCount === 1 && ms.records.length === 3);
  const s1rec = (ms.records as any[]).find((r) => String(r.studentId) === String(stu[0].id));
  const s3rec = (ms.records as any[]).find((r) => String(r.studentId) === String(stu[2].id));
  check('records carry resolved studentName + correct status', s1rec?.studentName === 'Stu 1' && s1rec?.status === 'present' && s3rec?.status === 'absent');

  // ==========================================================================
  banner('3. updateRecord (absent → present)');
  const updated = await send('PATCH', `/attendance/sessions/${sid}/records/${stu[2].id}`, acme, { status: 'present' });
  check('update S3 → present → presentCount 3, absentCount 0', updated.ok && updated.body.session.presentCount === 3 && updated.body.session.absentCount === 0);

  // ==========================================================================
  banner('4. listSessions / getById / getByStudent');
  const list = (await send('GET', `/attendance/sessions?classId=${klass.id}`, acme)).body.sessions as any[];
  check('listSessions by class → the session with 3 records', list.length === 1 && list[0].records.length === 3);
  const byId = await send('GET', `/attendance/sessions/${sid}`, acme);
  check('getById → 200 + session', byId.status === 200 && byId.body.session.id === sid);
  const hist = (await send('GET', `/attendance/students/${stu[0].id}`, acme)).body.sessions as any[];
  const s1inHist = hist[0] && (hist[0].records as any[]).find((r: any) => String(r.studentId) === String(stu[0].id));
  check('getByStudent → the session, S1 present in its records', hist.length === 1 && s1inHist?.status === 'present');

  // ==========================================================================
  banner('5. getToday (teacher filter)');
  const todayForTeacher = (await send('GET', `/attendance/sessions/today?teacherId=${teacher.id}`, acme)).body.sessions as any[];
  check("getToday for the teacher → today's session", todayForTeacher.some((s) => s.id === sid));
  const todayOther = (await send('GET', `/attendance/sessions/today?teacherId=999999`, acme)).body.sessions as any[];
  check('getToday for a different teacher → none', todayOther.length === 0);

  // ==========================================================================
  banner('6. Tenant isolation (acme ↔ globex)');
  const gTeacher = (await send('POST', '/teachers', globex, { name: 'Grace', email: 'grace@globex.test' })).body.teacher;
  const gCourse = (await send('POST', '/courses', globex, { name: 'GX', code: 'G1', credits: 1 })).body.course;
  const gClass = (await send('POST', '/classes', globex, { courseId: gCourse.id, teacherId: gTeacher.id, name: 'GX Class', startDate: '2026-09-01', endDate: '2026-12-15', room: 'G', capacity: 10 })).body.class;
  await send('POST', '/attendance/sessions', globex, { classId: gClass.id, date: today });
  const acmeSessions = (await send('GET', '/attendance/sessions', acme)).body.sessions as any[];
  const globexSessions = (await send('GET', '/attendance/sessions', globex)).body.sessions as any[];
  check('each tenant sees only its own sessions', acmeSessions.length === 1 && globexSessions.length === 1 && !acmeSessions.some((s) => s.className === 'GX Class'));
  const acmeDb = Number((await db.tenantQuery<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM attendance__session'))[0]?.c);
  const globexDb = Number((await db.tenantQuery<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM attendance__session'))[0]?.c);
  check('row counts isolated per schema (t_acme=1, t_globex=1)', acmeDb === 1 && globexDb === 1);

  // ==========================================================================
  banner('7. Authentication (AuthGuard on every /attendance route)');
  check('GET /attendance/sessions without token → 401', (await send('GET', '/attendance/sessions')).status === 401);
  check('POST /attendance/sessions without token → 401', (await send('POST', '/attendance/sessions', undefined, { classId: klass.id, date: today })).status === 401);
  check('POST /attendance/sessions/:id/mark with forged token → 401', (await send('POST', `/attendance/sessions/${sid}/mark`, `${acme}TAMPER`, { presentStudentIds: [] })).status === 401);

  // ==========================================================================
  banner('8. Events emitted on the backbone');
  const gotCreated = await waitFor(() => events.some((e) => e.type === 'attendance.session.created' && e.tenantId === 'acme'));
  check(
    'session.created + record.marked + record.updated all published',
    gotCreated && events.some((e) => e.type === 'attendance.record.marked') && events.some((e) => e.type === 'attendance.record.updated'),
  );

  // ==========================================================================
  banner('Attendance plugin — Phase 5 E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ ATTENDANCE E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
