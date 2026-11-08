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
import schedulingPlugin from '@eduscola/plugin-scheduling';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Scheduling v2 end-to-end suite (iteam-parity Phase 16): WEEK PARITY on
 * timetable slots (even/odd never conflict; 'all' conflicts with both) and
 * DAILY PLANNING (day-of-week + ISO-week-parity filtered day sheet, holiday
 * awareness). Deterministic dates: 2026-07-06 is a Monday in ISO week 28 (odd
 * parity); 2026-07-13 is a Monday in ISO week 29... — actually asserted from
 * the API response itself to stay calendar-proof.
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

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the daily-planning e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  if (!(await repo.getTenant('acme'))) await provisioning.provisionTenant('acme', 'Acme Institute');
  const plugins = [studentsPlugin, teachersPlugin, coursesPlugin, classesPlugin, schedulingPlugin];
  for (const p of plugins) await runtime.register(p);
  await repo.updateSubscription('acme', 'enterprise');
  for (const p of plugins) {
    await repo.grantEntitlement('acme', p.manifest.entitlement);
    await runtime.enableForTenant('acme', p.manifest.id);
  }
  for (const tbl of [
    'scheduling__timetable_slot',
    'scheduling__calendar_event',
    'scheduling__room',
    'classes__class_student',
    'classes__class',
    'courses__course',
    'teachers__teacher',
    'students__student',
  ]) {
    await db.tenantQueryForTenant('acme', `DELETE FROM ${tbl}`);
  }

  // role: creating slots requires Admin/Manager (@Roles on the timetable write
  // handlers). This suite covers week-parity planning, not authorization.
  const acme = jwt.sign({ userId: 'e2e-dp', email: 'dp@acme.test', tenantId: 'acme', role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 3600 });

  const PORT = Number(process.env.E2E_DAILY_PLANNING_PORT ?? 4130);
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

  // fixtures: two classes sharing the same teacher (teacher conflicts).
  const teacher = (await send('POST', '/teachers', acme, { name: 'Dr Parity', email: 'parity@acme.test' })).body.teacher;
  const course = (await send('POST', '/courses', acme, { name: 'Physics', code: 'PHY', credits: 4, teacherId: teacher.id })).body.course;
  const clsA = (await send('POST', '/classes', acme, { name: 'PHY-A', courseId: course.id, teacherId: teacher.id, capacity: 20, room: 'r', startDate: '2026-09-01', endDate: '2027-06-30' })).body.class;
  const clsB = (await send('POST', '/classes', acme, { name: 'PHY-B', courseId: course.id, teacherId: teacher.id, capacity: 20, room: 'r', startDate: '2026-09-01', endDate: '2027-06-30' })).body.class;

  // ==========================================================================
  banner('1. Week parity on slots');
  const even = await send('POST', '/timetable', acme, { classId: clsA.id, dayOfWeek: 0, startTime: '08:00', endTime: '10:00', weekParity: 'even' });
  check('create an even-week slot', even.ok && even.body.slot.weekParity === 'even');
  // Same teacher, same time — but ODD weeks: not a conflict.
  const odd = await send('POST', '/timetable', acme, { classId: clsB.id, dayOfWeek: 0, startTime: '08:00', endTime: '10:00', weekParity: 'odd' });
  check('odd-week slot at the same time does NOT conflict', odd.ok && odd.body.slot.weekParity === 'odd');
  // 'all' clashes with the even one (same teacher).
  const all = await send('POST', '/timetable', acme, { classId: clsB.id, dayOfWeek: 0, startTime: '08:00', endTime: '10:00' });
  check("an every-week slot at the same time DOES conflict → 409", all.status === 409);
  // Same parity clashes too.
  const evenClash = await send('POST', '/timetable', acme, { classId: clsB.id, dayOfWeek: 0, startTime: '09:00', endTime: '11:00', weekParity: 'even' });
  check('same-parity overlap conflicts → 409', evenClash.status === 409);

  // ==========================================================================
  banner('2. Daily planning (parity-aware day sheet)');
  // Find two consecutive Mondays: their parities must differ.
  const monday1 = '2026-07-06';
  const monday2 = '2026-07-13';
  const day1 = (await send('GET', `/timetable/daily?date=${monday1}`, acme)).body;
  const day2 = (await send('GET', `/timetable/daily?date=${monday2}`, acme)).body;
  check('both dates resolve to Monday (dayOfWeek 0)', day1.dayOfWeek === 0 && day2.dayOfWeek === 0);
  check('consecutive weeks alternate parity', day1.weekParity !== day2.weekParity);
  const evenDay = day1.weekParity === 'even' ? day1 : day2;
  const oddDay = day1.weekParity === 'odd' ? day1 : day2;
  check('even Monday shows only the even slot', (evenDay.slots as any[]).length === 1 && evenDay.slots[0].weekParity === 'even');
  check('odd Monday shows only the odd slot', (oddDay.slots as any[]).length === 1 && oddDay.slots[0].weekParity === 'odd');
  check('slots carry resolved class/teacher names', evenDay.slots[0].className === 'PHY-A' && evenDay.slots[0].teacherName === 'Dr Parity');
  check('a Sunday has no slots', ((await send('GET', '/timetable/daily?date=2026-07-12', acme)).body.slots as any[]).length === 0);
  check('missing date → 400', (await send('GET', '/timetable/daily', acme)).status === 400);

  // ==========================================================================
  banner('3. Holidays empty the day sheet');
  await send('POST', '/calendar/events', acme, { title: 'Summer break', type: 'holiday', date: monday1 });
  const holidayDay = (await send('GET', `/timetable/daily?date=${monday1}`, acme)).body;
  check('holiday flag set and slots emptied', holidayDay.holiday?.title === 'Summer break' && (holidayDay.slots as any[]).length === 0);

  // ==========================================================================
  banner('4. Auth');
  check('no token → 401', (await send('GET', `/timetable/daily?date=${monday1}`)).status === 401);

  banner('Scheduling v2 — E2E');
  const allPass = Object.values(results).every(Boolean);
  console.log(allPass ? '\nALL CHECKS PASSED ✅' : '\nSOME CHECKS FAILED ❌');
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
