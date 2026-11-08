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
import teachersPlugin from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import schedulingPlugin from '@eduscola/plugin-scheduling';
import documentsPlugin from '@eduscola/plugin-documents';
import { PDFDocument } from 'pdf-lib';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Timetable Builder end-to-end suite (Phase 8 Step 2).
 *
 * CRUD + by-class/teacher/room + CONFLICT PREVENTION (same class / teacher /
 * room overlapping on the same day → 409; adjacent windows and other days OK;
 * update excludes self) + cross-module resolution (class/course/teacher/room
 * names over the bus) + tenant isolation + auth + events — over real HTTP.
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the timetable e2e');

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
  const plugins = [teachersPlugin, coursesPlugin, classesPlugin, schedulingPlugin, documentsPlugin];
  for (const p of plugins) await runtime.register(p);
  // Subscription: these suites exercise Professional/Enterprise features — upgrade the tenants.
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['documents__generated_template', 'scheduling__timetable_slot', 'scheduling__room', 'classes__class_student', 'classes__class', 'courses__course', 'teachers__teacher']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of ['scheduling.timetable-slot.created', 'scheduling.timetable-slot.updated', 'scheduling.timetable-slot.deleted']) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const token = (tenantId: string) =>
    // role: building the timetable is Admin/Manager work (@Roles on the
    // POST/PATCH/DELETE slot handlers). This suite exercises conflict detection,
    // not authorization, so it signs in as the role that really does the work.
    jwt.sign({ userId: `e2e-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId, role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = token('acme');
  const globex = token('globex');

  const PORT = Number(process.env.E2E_TIMETABLE_PORT ?? 4099);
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
  const mkRoom = async (tok: string, name: string, code: string) => (await send('POST', '/rooms', tok, { name, code, capacity: 40 })).body.room;

  // Fixtures: two teachers, one course, three classes (two share teacher Ada), two rooms.
  const ada = (await send('POST', '/teachers', acme, { name: 'Ada Lovelace', email: 'ada@acme.test' })).body.teacher;
  const alan = (await send('POST', '/teachers', acme, { name: 'Alan Turing', email: 'alan@acme.test' })).body.teacher;
  const course = (await send('POST', '/courses', acme, { name: 'Algorithms', code: 'CS101', credits: 3 })).body.course;
  const classA1 = await mkClass(acme, course.id, ada.id, 'CS101 Group 1');
  const classA2 = await mkClass(acme, course.id, ada.id, 'CS101 Group 2'); // same teacher Ada
  const classB = await mkClass(acme, course.id, alan.id, 'CS101 Group 3'); // teacher Alan
  const room1 = await mkRoom(acme, 'Hall 1', 'H-1');
  const room2 = await mkRoom(acme, 'Hall 2', 'H-2');

  // ==========================================================================
  banner('1. CRUD + cross-module resolution');
  const s1res = await send('POST', '/timetable', acme, { classId: classA1.id, dayOfWeek: 0, startTime: '08:00', endTime: '10:00', roomId: room1.id, term: 'Fall' });
  const S1 = s1res.body.slot;
  const s1id = S1?.id ?? '';
  check('create → 2xx + slot', s1res.status === 201 && !!s1id && S1.dayOfWeek === 0 && S1.startTime === '08:00' && S1.endTime === '10:00');
  check('resolved className/courseName/teacherName/roomName over the bus', S1.className === 'CS101 Group 1' && S1.courseName === 'Algorithms' && S1.teacherName === 'Ada Lovelace' && S1.roomName === 'Hall 1');
  const listed = await send('GET', '/timetable', acme);
  check('list returns { slots, days:7 }', (listed.body.slots as any[]).some((s) => s.id === s1id) && Array.isArray(listed.body.days) && listed.body.days.length === 7);
  check('getById → 200', (await send('GET', `/timetable/${s1id}`, acme)).status === 200);
  const upd = await send('PATCH', `/timetable/${s1id}`, acme, { term: 'Fall 2026' });
  check('update patches term', upd.ok && upd.body.slot.term === 'Fall 2026');

  // ==========================================================================
  banner('2. Conflict prevention (same class / teacher / room; adjacent OK)');
  check('same class, same day, overlap → 409', (await send('POST', '/timetable', acme, { classId: classA1.id, dayOfWeek: 0, startTime: '09:00', endTime: '11:00', roomId: room2.id })).status === 409);
  check('same teacher (diff class), same day, overlap → 409', (await send('POST', '/timetable', acme, { classId: classA2.id, dayOfWeek: 0, startTime: '09:00', endTime: '11:00', roomId: room2.id })).status === 409);
  check('same room (diff teacher), same day, overlap → 409', (await send('POST', '/timetable', acme, { classId: classB.id, dayOfWeek: 0, startTime: '09:00', endTime: '11:00', roomId: room1.id })).status === 409);
  const adjacent = await send('POST', '/timetable', acme, { classId: classA1.id, dayOfWeek: 0, startTime: '10:00', endTime: '11:00', roomId: room1.id });
  check('adjacent window (10:00-11:00 touches 08:00-10:00) → 2xx', adjacent.status === 201);
  const S2 = adjacent.body.slot;
  const otherDay = await send('POST', '/timetable', acme, { classId: classA1.id, dayOfWeek: 1, startTime: '08:00', endTime: '10:00', roomId: room1.id });
  check('same class/room DIFFERENT day → 2xx', otherDay.status === 201);
  // A non-conflicting slot for teacher Alan / class B (different room, so no room clash; different teacher).
  const bSlot = await send('POST', '/timetable', acme, { classId: classB.id, dayOfWeek: 0, startTime: '08:00', endTime: '10:00', roomId: room2.id });
  check('class B (other teacher + other room) same time → 2xx', bSlot.status === 201);

  // ==========================================================================
  banner('3. Validation');
  check('class not found → 404', (await send('POST', '/timetable', acme, { classId: '999999', dayOfWeek: 2, startTime: '08:00', endTime: '09:00' })).status === 404);
  check('room not found → 404', (await send('POST', '/timetable', acme, { classId: classA1.id, dayOfWeek: 2, startTime: '08:00', endTime: '09:00', roomId: '999999' })).status === 404);
  check('startTime >= endTime → 400', (await send('POST', '/timetable', acme, { classId: classA1.id, dayOfWeek: 2, startTime: '10:00', endTime: '09:00' })).status === 400);
  check('dayOfWeek out of range → 400', (await send('POST', '/timetable', acme, { classId: classA1.id, dayOfWeek: 7, startTime: '08:00', endTime: '09:00' })).status === 400);

  // ==========================================================================
  banner('4. Update conflict check excludes self');
  const selfUpd = await send('PATCH', `/timetable/${S2.id}`, acme, { startTime: '10:30' });
  check('narrowing a slot (excludes itself) → 2xx', selfUpd.status === 200 && selfUpd.body.slot.startTime === '10:30');
  check('moving S2 to overlap S1 (same class+room) → 409', (await send('PATCH', `/timetable/${S2.id}`, acme, { startTime: '09:00', endTime: '11:00' })).status === 409);

  // ==========================================================================
  banner('5. check-conflicts endpoint');
  const conflictYes = (await send('POST', '/timetable/check-conflicts', acme, { classId: classA1.id, dayOfWeek: 0, startTime: '08:30', endTime: '09:30' })).body;
  check('check-conflicts (overlap) → hasConflict true + details', conflictYes.hasConflict === true && conflictYes.conflicts.length >= 1);
  const conflictNo = (await send('POST', '/timetable/check-conflicts', acme, { classId: classA1.id, dayOfWeek: 3, startTime: '08:00', endTime: '09:00' })).body;
  check('check-conflicts (free day) → hasConflict false', conflictNo.hasConflict === false && conflictNo.conflicts.length === 0);

  // ==========================================================================
  banner('6. Get by class / teacher / room');
  const byClass = (await send('GET', `/timetable/class/${classA1.id}`, acme)).body.slots as any[];
  check('getByClass(classA1) → only its slots', byClass.length >= 3 && byClass.every((s) => s.classId === String(classA1.id)));
  const byTeacher = (await send('GET', `/timetable/teacher/${ada.id}`, acme)).body.slots as any[];
  check('getByTeacher(Ada) → slots for Ada-taught classes only', byTeacher.length >= 3 && byTeacher.every((s) => s.teacherName === 'Ada Lovelace'));
  const byRoom = (await send('GET', `/timetable/room/${room1.id}`, acme)).body.slots as any[];
  check('getByRoom(room1) → only slots using room1', byRoom.length >= 1 && byRoom.every((s) => String(s.roomId) === String(room1.id)));

  // ==========================================================================
  banner('7. delete');
  check('delete slot → 2xx', (await send('DELETE', `/timetable/${s1id}`, acme)).ok);
  check('getById after delete → 404', (await send('GET', `/timetable/${s1id}`, acme)).status === 404);

  // ==========================================================================
  banner('8. Tenant isolation (acme ↔ globex)');
  const gTeacher = (await send('POST', '/teachers', globex, { name: 'Grace', email: 'grace@globex.test' })).body.teacher;
  const gCourse = (await send('POST', '/courses', globex, { name: 'GX', code: 'G1', credits: 1 })).body.course;
  const gClass = await mkClass(globex, gCourse.id, gTeacher.id, 'GX Class');
  await send('POST', '/timetable', globex, { classId: gClass.id, dayOfWeek: 0, startTime: '08:00', endTime: '10:00' });
  const acmeSlots = (await send('GET', '/timetable', acme)).body.slots as any[];
  const globexSlots = (await send('GET', '/timetable', globex)).body.slots as any[];
  check('each tenant sees only its own slots', globexSlots.length === 1 && !acmeSlots.some((s) => s.className === 'GX Class'));
  const globexDb = Number((await db.tenantQueryForTenant<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM scheduling__timetable_slot'))[0]?.c);
  check('row counts isolated per schema (t_globex=1)', globexDb === 1);

  // ==========================================================================
  banner('9. Authentication');
  check('GET /timetable without token → 401', (await send('GET', '/timetable')).status === 401);
  check('POST /timetable without token → 401', (await send('POST', '/timetable', undefined, { classId: classA1.id, dayOfWeek: 0, startTime: '08:00', endTime: '09:00' })).status === 401);
  check('POST /timetable/check-conflicts with forged token → 401', (await send('POST', '/timetable/check-conflicts', `${acme}TAMPER`, { classId: classA1.id, dayOfWeek: 0, startTime: '08:00', endTime: '09:00' })).status === 401);

  // ==========================================================================
  banner('10. Events emitted on the backbone');
  const gotCreated = await waitFor(() => events.some((e) => e.type === 'scheduling.timetable-slot.created' && e.tenantId === 'acme'));
  check(
    'timetable-slot.created + updated + deleted published',
    gotCreated && events.some((e) => e.type === 'scheduling.timetable-slot.updated') && events.some((e) => e.type === 'scheduling.timetable-slot.deleted'),
  );

  // ==========================================================================
  banner('11. Room types + automatic generation (timetable generator)');
  // Rooms with kinds so the generator can match course types.
  const lab = (await send('POST', '/rooms', acme, { name: 'Phys Lab', code: 'P-LAB', capacity: 20, type: 'tp_lab' })).body.room;
  const td = (await send('POST', '/rooms', acme, { name: 'TD Room', code: 'P-TD', capacity: 30, type: 'td_room' })).body.room;
  check('room created with type → reflected', lab.type === 'tp_lab' && td.type === 'td_room' && lab.isActive === true);
  // Deterministic before generation runs: room1 is booked Tue 08-10 (otherDay), free Thu 08-10.
  const rmAvailBusy = await send('GET', `/rooms/${room1.id}/availability?dayOfWeek=1&startTime=08:00&endTime=10:00`, acme);
  check('room availability (booked Tue 8-10) → available false + conflicts', rmAvailBusy.ok && rmAvailBusy.body.available === false && rmAvailBusy.body.conflicts.length >= 1);
  const rmAvailFree = await send('GET', `/rooms/${room1.id}/availability?dayOfWeek=3&startTime=08:00&endTime=10:00`, acme);
  check('room availability (free Thu 8-10) → available true', rmAvailFree.ok && rmAvailFree.body.available === true);

  const labCourse = (await send('POST', '/courses', acme, { name: 'Thermodynamics', code: 'PHY201', credits: 4, hoursPerWeek: 4, type: 'TP' })).body.course;
  // Give the existing CS101 course weekly hours too, so classA2 (no slots yet,
  // teacher Ada) becomes a second generation candidate alongside labClass.
  await send('PATCH', `/courses/${course.id}`, acme, { hoursPerWeek: 4 });
  const labClass = await mkClass(acme, labCourse.id, ada.id, 'PHY201 Lab Group');
  // classA2 already exists, has a course/teacher and NO slots → it will be generated.
  const gen = await send('POST', '/timetable/generate', acme, { assignRooms: true, days: [0, 1, 2, 3, 4], startHour: 8, endHour: 18 });
  check('generate → 2xx with created count', gen.ok && typeof gen.body.created === 'number' && gen.body.created >= 2);
  check('generate reports per-class results (classes ≥ 2)', typeof gen.body.classes === 'number' && gen.body.classes >= 2);
  // The TP-lab course's sessions must land in the tp_lab room (preference).
  const genSlots = (await send('GET', `/timetable/class/${labClass.id}`, acme)).body.slots as any[];
  check('TP course generated 2 sessions (4h/week → 2×2h)', genSlots.length === 2);
  check('TP course sessions resolved course+teacher names', genSlots.every((s: any) => s.courseName === 'Thermodynamics' && s.teacherName === 'Ada Lovelace'));
  check('TP course sessions placed in the tp_lab room (preference)', genSlots.every((s: any) => s.roomName === 'Phys Lab'));

  // Re-running without replaceExisting skips classes that already have slots.
  const gen2 = await send('POST', '/timetable/generate', acme, { assignRooms: true });
  check('generate again skips already-scheduled classes', gen2.ok && gen2.body.skipped.some((s: any) => s.reason.includes('already has slots')));
  // replaceExisting deletes + rebuilds (still conflict-free).
  const gen3 = await send('POST', '/timetable/generate', acme, { assignRooms: true, replaceExisting: true });
  check('generate with replaceExisting → 2xx', gen3.ok && gen3.body.created >= 2);

  // ==========================================================================
  banner('12. Exports (iCal / CSV / PDF)');
  const ical = await fetch(`${B}/timetable/export/class/${labClass.id}?format=ical`, { headers: { Authorization: `Bearer ${acme}` } });
  const icalText = await ical.text();
  check('iCal export → text/calendar + VEVENT', ical.status === 200 && (ical.headers.get('content-type') ?? '').includes('text/calendar') && icalText.includes('BEGIN:VEVENT') && icalText.includes('END:VCALENDAR'));
  check('iCal export mentions the course + class', icalText.includes('Thermodynamics') && icalText.includes('PHY201 Lab Group'));
  const csv = await fetch(`${B}/timetable/export/class/${labClass.id}?format=csv`, { headers: { Authorization: `Bearer ${acme}` } });
  const csvText = await csv.text();
  check('CSV export → text/csv + header + row', csv.status === 200 && (csv.headers.get('content-type') ?? '').includes('text/csv') && csvText.startsWith('Day,Start,End,Class,Course,Teacher,Room,Type'));
  check('CSV export contains the course row', csvText.includes('Thermodynamics'));
  const timetableTemplatePdf = await PDFDocument.create();
  const timetableTemplatePage = timetableTemplatePdf.addPage();
  timetableTemplatePdf.getForm().createTextField('title').addToPage(timetableTemplatePage, { x: 40, y: 700, width: 350, height: 24 });
  const templateUpload = await send('POST', '/documents/generated-templates/timetable', acme, {
    originalName: 'timetable.pdf',
    mimeType: 'application/pdf',
    dataBase64: Buffer.from(await timetableTemplatePdf.save()).toString('base64'),
  });
  check('Admin configures a tenant-wide timetable template', templateUpload.ok);
  const pdf = await fetch(`${B}/timetable/export/class/${labClass.id}/pdf`, { headers: { Authorization: `Bearer ${acme}` } });
  check(
    'PDF export uses the configured template',
    pdf.status === 200 &&
      (pdf.headers.get('content-type') ?? '').includes('application/pdf') &&
      pdf.headers.get('x-document-source') === 'template',
  );
  await send('DELETE', '/documents/generated-templates/timetable', acme);
  check('bad export scope → 400', (await send('GET', `/timetable/export/bogus/${labClass.id}?format=ical`, acme)).status === 400);

  // ==========================================================================
  banner('Timetable Builder — Phase 8 Step 2 E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ TIMETABLE E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
