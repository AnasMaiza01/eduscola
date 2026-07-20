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
import schedulingPlugin from '@eduscola/plugin-scheduling';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Scheduling end-to-end suite (Phase 8 Step 1).
 *
 * Rooms (CRUD + code uniqueness → 409) + Calendar events (CRUD + date-range /
 * type filters) + Academic years (CRUD + single-active enforcement + getActive)
 * + tenant isolation + auth + events — all over real HTTP. Self-contained (no
 * cross-module resolution yet).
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the scheduling e2e');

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
  await runtime.register(schedulingPlugin);
  for (const t of ['acme', 'globex']) {
    await repo.grantEntitlement(t, schedulingPlugin.manifest.entitlement);
    await runtime.enableForTenant(t, schedulingPlugin.manifest.id);
    for (const tbl of ['scheduling__room', 'scheduling__calendar_event', 'scheduling__academic_year']) {
      await db.tenantQuery(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of ['scheduling.room.created', 'scheduling.room.updated', 'scheduling.room.deleted', 'scheduling.calendar-event.created', 'scheduling.calendar-event.updated', 'scheduling.calendar-event.deleted', 'scheduling.academic-year.set-active']) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const token = (tenantId: string) =>
    // role: rooms, calendar events and academic years are all Admin/Manager to
    // WRITE (@Roles on those handlers) while staying readable for everyone.
    // This suite exercises the CRUD behaviour, not authorization.
    jwt.sign({ userId: `e2e-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId, role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = token('acme');
  const globex = token('globex');

  const PORT = Number(process.env.E2E_SCHEDULING_PORT ?? 4098);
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

  // ==========================================================================
  banner('1. Rooms — CRUD + code uniqueness (409)');
  const created = await send('POST', '/rooms', acme, { name: 'Lecture Hall A', code: 'A-101', capacity: 120, equipment: ['Projector', 'Microphone'], description: 'Main hall' });
  const room = created.body.room;
  const rid = room?.id ?? '';
  check('create → 2xx + room, equipment array preserved', created.ok && !!rid && room.capacity === 120 && Array.isArray(room.equipment) && room.equipment.length === 2);
  check('duplicate code → 409', (await send('POST', '/rooms', acme, { name: 'X', code: 'A-101', capacity: 10 })).status === 409);
  check('capacity <= 0 → 400', (await send('POST', '/rooms', acme, { name: 'Y', code: 'B-1', capacity: 0 })).status === 400);
  check('list includes the room', ((await send('GET', '/rooms', acme)).body.rooms as any[]).some((r) => r.id === rid));
  check('getById → 200', (await send('GET', `/rooms/${rid}`, acme)).status === 200);
  const uRoom = await send('PATCH', `/rooms/${rid}`, acme, { capacity: 150 });
  check('update capacity', uRoom.ok && uRoom.body.room.capacity === 150);
  check('minCapacity filter (>=200 excludes it)', ((await send('GET', '/rooms?minCapacity=200', acme)).body.rooms as any[]).length === 0);
  check('delete → 2xx', (await send('DELETE', `/rooms/${rid}`, acme)).ok);
  check('getById after delete → 404', (await send('GET', `/rooms/${rid}`, acme)).status === 404);

  // ==========================================================================
  banner('2. Calendar events — CRUD + date-range + type filters');
  const holiday = (await send('POST', '/calendar/events', acme, { title: 'New Year', date: '2026-01-01', type: 'holiday', color: '#ef4444' })).body.event;
  const exam = (await send('POST', '/calendar/events', acme, { title: 'Final Exam', date: '2026-06-15', type: 'exam', startTime: '09:00', endTime: '11:00' })).body.event;
  await send('POST', '/calendar/events', acme, { title: 'Open Day', date: '2026-06-20', type: 'event' });
  check('create event returns HH:MM times', exam.startTime === '09:00' && exam.endTime === '11:00');
  check('list all → 3', ((await send('GET', '/calendar/events', acme)).body.events as any[]).length === 3);
  const ranged = (await send('GET', '/calendar/events?from=2026-06-01&to=2026-06-30', acme)).body.events as any[];
  check('date-range filter (June) → 2 events', ranged.length === 2 && ranged.every((e) => e.date >= '2026-06-01' && e.date <= '2026-06-30'));
  const holidays = (await send('GET', '/calendar/events?type=holiday', acme)).body.events as any[];
  check('type filter (holiday) → 1', holidays.length === 1 && holidays[0].id === holiday.id);
  const uEvent = await send('PATCH', `/calendar/events/${holiday.id}`, acme, { title: "New Year's Day" });
  check('update event title', uEvent.ok && uEvent.body.event.title === "New Year's Day");
  check('delete event → 2xx', (await send('DELETE', `/calendar/events/${exam.id}`, acme)).ok);
  check('list after delete → 2', ((await send('GET', '/calendar/events', acme)).body.events as any[]).length === 2);

  // ==========================================================================
  banner('3. Academic years — CRUD + single active + getActive');
  const y1 = (await send('POST', '/academic-years', acme, { name: '2025-2026', startDate: '2025-09-01', endDate: '2026-06-30', isActive: true })).body.year;
  check('create year1 active', y1.isActive === true);
  const y2 = (await send('POST', '/academic-years', acme, { name: '2026-2027', startDate: '2026-09-01', endDate: '2027-06-30', isActive: true })).body.year;
  check('create year2 active', y2.isActive === true);
  const activeAfterY2 = (await send('GET', '/academic-years/active', acme)).body.year;
  check('only ONE active: getActive === year2', activeAfterY2.id === y2.id);
  const y1AfterY2 = (await send('GET', `/academic-years/${y1.id}`, acme)).body.year;
  check('creating year2 active deactivated year1', y1AfterY2.isActive === false);
  // Re-activate year1 via update → year2 must deactivate.
  await send('PATCH', `/academic-years/${y1.id}`, acme, { isActive: true });
  const activeAfterUpdate = (await send('GET', '/academic-years/active', acme)).body.year;
  const y2After = (await send('GET', `/academic-years/${y2.id}`, acme)).body.year;
  check('update year1→active makes it the only active', activeAfterUpdate.id === y1.id && y2After.isActive === false);
  check('invalid range (start >= end) → 400', (await send('POST', '/academic-years', acme, { name: 'bad', startDate: '2026-06-30', endDate: '2026-01-01' })).status === 400);
  check('list → 2 years', ((await send('GET', '/academic-years', acme)).body.years as any[]).length === 2);
  check('delete year → 2xx', (await send('DELETE', `/academic-years/${y2.id}`, acme)).ok);

  // ==========================================================================
  banner('4. Tenant isolation (acme ↔ globex)');
  await send('POST', '/rooms', globex, { name: 'GX Room', code: 'A-101', capacity: 50 }); // same code as acme's deleted one — fine, separate schema
  await send('POST', '/calendar/events', globex, { title: 'GX Holiday', date: '2026-01-01', type: 'holiday' });
  const acmeRooms = (await send('GET', '/rooms', acme)).body.rooms as any[];
  const globexRooms = (await send('GET', '/rooms', globex)).body.rooms as any[];
  check('rooms isolated per schema', globexRooms.length === 1 && !acmeRooms.some((r) => r.name === 'GX Room'));
  const globexEvents = (await send('GET', '/calendar/events', globex)).body.events as any[];
  check('calendar isolated per schema (globex has its own 1)', globexEvents.length === 1 && globexEvents[0].title === 'GX Holiday');
  const globexActive = (await send('GET', '/academic-years/active', globex)).body.year;
  check('academic years isolated (globex has no active year → null)', globexActive === null);

  // ==========================================================================
  banner('5. Authentication (AuthGuard on every route)');
  check('GET /rooms without token → 401', (await send('GET', '/rooms')).status === 401);
  check('POST /calendar/events without token → 401', (await send('POST', '/calendar/events', undefined, { title: 'x', date: '2026-01-01', type: 'event' })).status === 401);
  check('GET /academic-years with forged token → 401', (await send('GET', '/academic-years', `${acme}TAMPER`)).status === 401);

  // ==========================================================================
  banner('6. Events emitted on the backbone');
  const gotRoom = await waitFor(() => events.some((e) => e.type === 'scheduling.room.created' && e.tenantId === 'acme'));
  check(
    'room.created + updated + deleted published',
    gotRoom && events.some((e) => e.type === 'scheduling.room.updated') && events.some((e) => e.type === 'scheduling.room.deleted'),
  );
  check(
    'calendar-event.created + updated + deleted published',
    events.some((e) => e.type === 'scheduling.calendar-event.created') && events.some((e) => e.type === 'scheduling.calendar-event.updated') && events.some((e) => e.type === 'scheduling.calendar-event.deleted'),
  );
  check('academic-year.set-active published', events.some((e) => e.type === 'scheduling.academic-year.set-active'));

  // ==========================================================================
  banner('Scheduling plugin — Phase 8 Step 1 E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ SCHEDULING E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
