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
import coursesPlugin from '@eduscola/plugin-courses';
import teachersPlugin from '@eduscola/plugin-teachers';
import teacherPaymentsPlugin from '@eduscola/plugin-teacher-payments';
import teacherSessionsPlugin from '@eduscola/plugin-teacher-sessions';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Teacher sessions end-to-end suite (iteam-parity Phase 16).
 *
 * Session lifecycle (planned → start → end with DETERMINISTIC clocked hours via
 * explicit timestamps → completed; cancel; invalid transitions) + hours summary
 * + teacher attendance upsert/stats + teacher-payments calculateFromSessions
 * companion + teacher-portal self-clock with ownership enforcement + isolation
 * + auth + events.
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the teacher-sessions e2e');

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
  const plugins = [teachersPlugin, coursesPlugin, teacherPaymentsPlugin, teacherSessionsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['teacher_sessions__attendance', 'teacher_sessions__session', 'teacher_payments__payment', 'teacher_payments__rate', 'teachers__teacher', 'courses__course']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of [
    'teacher-sessions.session.created',
    'teacher-sessions.session.started',
    'teacher-sessions.session.ended',
    'teacher-sessions.attendance.marked',
  ]) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  // The staff token is an ADMIN: marking teacher attendance is Admin/Manager-only (#461).
  const token = (tenantId: string, email = `${tenantId}@e2e.test`, role: string | undefined = 'Admin') =>
    jwt.sign({ userId: `e2e-${email}`, email, tenantId, ...(role ? { role } : {}) }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = token('acme');
  const globex = token('globex');

  const PORT = Number(process.env.E2E_TEACHER_SESSIONS_PORT ?? 4125);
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

  const prof = (await send('POST', '/teachers', acme, { name: 'Prof Hourly', email: 'prof@acme.test' })).body.teacher;
  const other = (await send('POST', '/teachers', acme, { name: 'Prof Other', email: 'other@acme.test' })).body.teacher;

  // ==========================================================================
  banner('1. Session lifecycle with deterministic clock');
  const created = await send('POST', '/teacher-sessions', acme, {
    teacherId: prof.id,
    date: '2026-07-01',
    plannedStart: '09:00',
    plannedEnd: '11:00',
    sessionType: 'course',
  });
  const session = created.body.session;
  check('create → planned + teacherName resolved', created.ok && session.status === 'planned' && session.teacherName === 'Prof Hourly');
  const course = (await send('POST', '/courses', acme, { code: 'E2E-SUBJ', name: 'Algorithmique', credits: 3 })).body.course;
  const withSubject = (await send('POST', '/teacher-sessions', acme, { teacherId: other.id, courseId: String(course?.id), date: '2026-06-01' })).body.session;
  check('create with a subject → courseName resolved', withSubject?.courseName === 'Algorithmique');
  check('create without a subject → courseName null', session.courseId === null && session.courseName === null);
  check('unknown teacher → 404', (await send('POST', '/teacher-sessions', acme, { teacherId: '999999', date: '2026-07-01' })).status === 404);
  check('end before start → 400 (cannot end a planned session)', (await send('POST', `/teacher-sessions/${session.id}/end`, acme, {})).status === 400);

  const started = await send('POST', `/teacher-sessions/${session.id}/start`, acme, { at: '2026-07-01T09:00:00+00:00' });
  check('start → in-progress with actual_start', started.ok && started.body.session.status === 'in-progress' && !!started.body.session.actualStart);
  check('double start → 400', (await send('POST', `/teacher-sessions/${session.id}/start`, acme, {})).status === 400);

  const ended = await send('POST', `/teacher-sessions/${session.id}/end`, acme, { at: '2026-07-01T11:30:00+00:00' });
  check('end → completed with actualHours = 2.5 (deterministic)', ended.ok && ended.body.session.status === 'completed' && ended.body.session.actualHours === 2.5);
  check('cannot cancel a completed session → 400', (await send('POST', `/teacher-sessions/${session.id}/cancel`, acme)).status === 400);

  const toCancel = (await send('POST', '/teacher-sessions', acme, { teacherId: prof.id, date: '2026-07-02' })).body.session;
  check('cancel a planned session', (await send('POST', `/teacher-sessions/${toCancel.id}/cancel`, acme)).ok);

  // ==========================================================================
  banner('2. Hours summary + calculateFromSessions companion');
  // Second completed session: 1.5h → total 4h.
  const s2 = (await send('POST', '/teacher-sessions', acme, { teacherId: prof.id, date: '2026-07-03' })).body.session;
  await send('POST', `/teacher-sessions/${s2.id}/start`, acme, { at: '2026-07-03T14:00:00+00:00' });
  await send('POST', `/teacher-sessions/${s2.id}/end`, acme, { at: '2026-07-03T15:30:00+00:00' });
  const summary = (await send('GET', `/teacher-sessions/hours-summary?teacherId=${prof.id}&from=2026-07-01&to=2026-07-31`, acme)).body;
  check('hours summary = 4h over 2 completed sessions', summary.totalHours === 4 && summary.sessionCount === 2);

  await send('PUT', '/teacher-payments/rates', acme, { teacherId: prof.id, ratePerHour: 50, effectiveDate: '2026-01-01' });
  const calc = (await send('POST', '/teacher-payments/calculate-from-sessions', acme, { teacherId: prof.id, periodStart: '2026-07-01', periodEnd: '2026-07-31' })).body.calculation;
  check('calculateFromSessions: 4h × 50 = 200', calc.totalHours === 4 && calc.ratePerHour === 50 && calc.amount === 200 && calc.sessionCount === 2);

  // ==========================================================================
  banner('3. Teacher attendance (upsert + stats)');
  const marked = await send('POST', '/teacher-attendance', acme, { teacherId: prof.id, date: '2026-07-01', status: 'present' });
  check('mark present → 2xx + name resolved', marked.ok && marked.body.attendance.status === 'present' && marked.body.attendance.teacherName === 'Prof Hourly');
  const remarked = await send('POST', '/teacher-attendance', acme, { teacherId: prof.id, date: '2026-07-01', status: 'late', justification: 'traffic' });
  check('same-day re-mark upserts (present → late)', remarked.ok && remarked.body.attendance.status === 'late' && remarked.body.attendance.justification === 'traffic');
  const listAtt = (await send('GET', `/teacher-attendance?teacherId=${prof.id}`, acme)).body.attendance as any[];
  check('one row per (teacher, day)', listAtt.length === 1);
  await send('POST', '/teacher-attendance', acme, { teacherId: other.id, date: '2026-07-01', status: 'absent' });
  const stats = (await send('GET', '/teacher-attendance/stats', acme)).body.stats;
  check('stats: late=1, absent=1', stats.late === 1 && stats.absent === 1 && stats.present === 0);
  check('invalid status → 400', (await send('POST', '/teacher-attendance', acme, { teacherId: prof.id, date: '2026-07-01', status: 'vacation' })).status === 400);

  // ==========================================================================
  banner('4. Teacher portal self-clock (ownership enforced)');
  const profToken = token('acme', 'prof@acme.test');
  const otherToken = token('acme', 'other@acme.test');
  const mine = (await send('POST', '/teacher-sessions', acme, { teacherId: prof.id, date: '2026-07-04' })).body.session;
  const myView = await send('GET', '/portal/teacher/sessions', profToken);
  check('portal lists my sessions', myView.status === 200 && (myView.body.sessions as any[]).some((s) => s.id === mine.id));
  check('another teacher cannot start my session → 403', (await send('POST', `/portal/teacher/sessions/${mine.id}/start`, otherToken)).status === 403);
  const selfStart = await send('POST', `/portal/teacher/sessions/${mine.id}/start`, profToken);
  check('owner starts own session via portal', selfStart.ok && selfStart.body.session.status === 'in-progress');
  const selfEnd = await send('POST', `/portal/teacher/sessions/${mine.id}/end`, profToken);
  check('owner ends own session via portal', selfEnd.ok && selfEnd.body.session.status === 'completed');

  // Module routes as a real TEACHER role (feedback #461): everything is pinned
  // to the caller's own teacher record, whatever the request names.
  const asTeacher = token('acme', 'prof@acme.test', 'Teacher');
  const theirs = (await send('POST', '/teacher-sessions', acme, { teacherId: other.id, date: '2026-07-05' })).body.session;
  const tList = await send('GET', '/teacher-sessions', asTeacher);
  check('teacher: GET /teacher-sessions lists only their own', tList.ok && (tList.body.sessions as any[]).length > 0 && (tList.body.sessions as any[]).every((x) => String(x.teacherId) === String(prof.id)));
  const tFilter = await send('GET', `/teacher-sessions?teacherId=${other.id}`, asTeacher);
  check("teacher: ?teacherId=<colleague> still returns only their own", tFilter.ok && (tFilter.body.sessions as any[]).every((x) => String(x.teacherId) === String(prof.id)));
  check("teacher: cannot read a colleague's session by id → 404", (await send('GET', `/teacher-sessions/${theirs.id}`, asTeacher)).status === 404);
  const tCreate = await send('POST', '/teacher-sessions', asTeacher, { teacherId: other.id, date: '2026-07-06' });
  check("teacher: a session booked in a colleague's name is pinned to themselves", tCreate.ok && String(tCreate.body.session.teacherId) === String(prof.id));
  check('teacher: cannot mark teacher attendance → 403', (await send('POST', '/teacher-attendance', asTeacher, { teacherId: prof.id, date: '2026-07-02', status: 'present' })).status === 403);
  const tAtt = await send('GET', '/teacher-attendance', asTeacher);
  check('teacher: attendance list is their own only', tAtt.ok && (tAtt.body.attendance as any[]).every((a) => String(a.teacherId) === String(prof.id)));
  check('student: /teacher-sessions refused → 403', (await send('GET', '/teacher-sessions', token('acme', 'kid@acme.test', 'Student'))).status === 403);

  // ==========================================================================
  banner('4b. Sessions with planned times run by themselves (feedback #764)');
  const past = { teacherId: other.id, date: '2026-05-04', plannedStart: '08:30', plannedEnd: '10:00' };
  const due = (await send('POST', '/teacher-sessions', acme, past)).body.session;
  const absentDay = (await send('POST', '/teacher-sessions', acme, { ...past, date: '2026-05-05' })).body.session;
  await send('POST', '/teacher-attendance', acme, { teacherId: other.id, date: '2026-05-05', status: 'absent' });
  const future = (await send('POST', '/teacher-sessions', acme, { ...past, date: '2099-05-04' })).body.session;
  const untimed = (await send('POST', '/teacher-sessions', acme, { teacherId: other.id, date: '2026-05-06' })).body.session;
  const autoHours = (await send('GET', `/teacher-sessions/hours-summary?teacherId=${other.id}&from=2026-05-01&to=2026-05-31`, acme)).body;
  check('the planned hours of a past session count, an absent day does not', autoHours.totalHours === 1.5 && autoHours.sessionCount === 1);
  const after = new Map(((await send('GET', `/teacher-sessions?teacherId=${other.id}`, acme)).body.sessions as any[]).map((x) => [x.id, x.status]));
  check('past → completed; absent, future and untimed sessions stay planned', after.get(due.id) === 'completed' && [absentDay, future, untimed].every((x) => after.get(x.id) === 'planned'));

  // ==========================================================================
  banner('5. Tenant isolation + auth');
  const gTeacher = (await send('POST', '/teachers', globex, { name: 'G Teacher', email: 'gt@globex.test' })).body.teacher;
  await send('POST', '/teacher-sessions', globex, { teacherId: gTeacher.id, date: '2026-07-01' });
  const acmeSessions = (await send('GET', '/teacher-sessions', acme)).body.sessions as any[];
  const globexSessions = (await send('GET', '/teacher-sessions', globex)).body.sessions as any[];
  check('sessions isolated per tenant', globexSessions.length === 1 && acmeSessions.every((s) => s.teacherName !== 'G Teacher'));
  check('GET /teacher-sessions without token → 401', (await send('GET', '/teacher-sessions')).status === 401);
  check('POST /teacher-attendance without token → 401', (await send('POST', '/teacher-attendance', undefined, {})).status === 401);

  // ==========================================================================
  banner('6. Events emitted on the backbone');
  const gotCreated = await waitFor(() => events.some((e) => e.type === 'teacher-sessions.session.created' && e.tenantId === 'acme'));
  check(
    'created + started + ended + attendance.marked all published',
    gotCreated &&
      events.some((e) => e.type === 'teacher-sessions.session.started') &&
      events.some((e) => e.type === 'teacher-sessions.session.ended') &&
      events.some((e) => e.type === 'teacher-sessions.attendance.marked'),
  );

  // ==========================================================================
  banner('Teacher sessions plugin — E2E');
  const allPass = Object.values(results).every(Boolean);
  console.log(allPass ? '\nALL CHECKS PASSED ✅' : '\nSOME CHECKS FAILED ❌');
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
