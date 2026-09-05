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
    await db.tenantQuery(t, 'DELETE FROM classes__class_course_teacher');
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
    'classes.course-teacher.assigned',
    'classes.course-teacher.removed',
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
  banner('2b. Course-teacher assignments (cc_formula + semester override)');
  const teacher2 = (await send('POST', '/teachers', acme, { name: 'Alan Turing', email: 'alan@acme.test' })).body.teacher;
  const course2 = (await send('POST', '/courses', acme, { name: 'Databases', code: 'CS102', credits: 3 })).body.course;

  const asn1 = await send('POST', `/classes/${classId}/course-teachers`, acme, {
    courseId: course.id, teacherId: teacher.id, ccFormula: 'Best 3 of 4 DS', semester: 'S1',
  });
  check('assign → 2xx + course/teacher names resolved', asn1.ok && asn1.body.assignment.courseName === 'Algorithms' && asn1.body.assignment.teacherName === 'Ada Lovelace');
  check('assign stores ccFormula + semester', asn1.body.assignment.ccFormula === 'Best 3 of 4 DS' && asn1.body.assignment.semester === 'S1');

  const asn2 = await send('POST', `/classes/${classId}/course-teachers`, acme, { courseId: course2.id, teacherId: teacher2.id });
  check('a second course/teacher on the same class → 2xx, no formula/semester = null', asn2.ok && asn2.body.assignment.ccFormula === null && asn2.body.assignment.semester === null);

  const listAsn = (await send('GET', `/classes/${classId}/course-teachers`, acme)).body.assignments as any[];
  check('list returns both assignments', listAsn.length === 2 && listAsn.some((a: any) => a.courseId === String(course.id)) && listAsn.some((a: any) => a.courseId === String(course2.id)));

  // Assigning the SAME course again reassigns the teacher rather than duplicating.
  const reassign = await send('POST', `/classes/${classId}/course-teachers`, acme, { courseId: course.id, teacherId: teacher2.id, semester: 'S2' });
  check('reassigning the same course upserts (same assignment id, new teacher)', reassign.ok && reassign.body.assignment.id === asn1.body.assignment.id && reassign.body.assignment.teacherName === 'Alan Turing');
  const listAfterReassign = (await send('GET', `/classes/${classId}/course-teachers`, acme)).body.assignments as any[];
  check('upsert did not create a 3rd row', listAfterReassign.length === 2);

  check('assign missing teacherId → 400', (await send('POST', `/classes/${classId}/course-teachers`, acme, { courseId: course.id })).status === 400);
  check('remove → 2xx', (await send('DELETE', `/classes/${classId}/course-teachers/${course2.id}`, acme)).ok);
  const listAfterRemove = (await send('GET', `/classes/${classId}/course-teachers`, acme)).body.assignments as any[];
  check('removed assignment gone, the other remains', listAfterRemove.length === 1 && listAfterRemove[0].courseId === String(course.id));
  check('remove unknown assignment → 404', (await send('DELETE', `/classes/${classId}/course-teachers/999999`, acme)).status === 404);
  check('POST .../course-teachers without token → 401', (await send('POST', `/classes/${classId}/course-teachers`, undefined, { courseId: course.id, teacherId: teacher.id })).status === 401);

  /*
   * Tenant-wide listing (feedback #433). The per-class endpoint above needs a
   * class id, so "every affectation in the school" used to cost one request per
   * class — 104 of them in iteam_university. `GET /classes/course-teachers`
   * answers it in one, and MUST stay declared above `@Get(':id')` or Nest
   * swallows it as a class id, which is what the 404 check below would catch.
   */
  const allAsn = await send('GET', '/classes/course-teachers', acme);
  check('GET /classes/course-teachers → 2xx (route not swallowed by :id)', allAsn.ok);
  const allRows = allAsn.body.assignments as any[];
  check('tenant-wide list contains the surviving assignment', allRows.some((a: any) => a.courseId === String(course.id) && a.classId === String(classId)));
  check('tenant-wide list resolves className', allRows.every((a: any) => 'className' in a)
    && allRows.find((a: any) => a.classId === String(classId))?.className === 'CS101 Fall (updated)');
  check('tenant-wide list resolves course + teacher names in bulk',
    allRows.find((a: any) => a.courseId === String(course.id))?.courseName === 'Algorithms'
    && allRows.find((a: any) => a.courseId === String(course.id))?.teacherName === 'Alan Turing');
  check('GET /classes/course-teachers without token → 401', (await send('GET', '/classes/course-teachers', undefined)).status === 401);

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
  check(
    'course-teacher assigned + removed both published',
    events.some((e) => e.type === 'classes.course-teacher.assigned') && events.some((e) => e.type === 'classes.course-teacher.removed'),
  );
  // delete emits too
  await send('DELETE', `/classes/${classId}`, acme);
  const gotDeleted = await waitFor(() => events.some((e) => e.type === 'classes.class.deleted'));
  check('delete emits class.deleted', gotDeleted);

  // ==========================================================================
  banner('6. Cohort fallback (tenants that model groups as cohorts, not classes)');
  // Section 5 just deleted the only class, so acme now has an EMPTY
  // classes__class — exactly the shape of the imported iTeam tenant, and the
  // only shape in which the fallback is allowed to engage.
  await db.tenantQuery('acme', 'DELETE FROM classes__class');
  await db.tenantQuery(
    'acme',
    `INSERT INTO classes__cohort (id, name, capacity, deleted_at) VALUES
       (900001, 'Cohort Alpha', 30, NULL),
       (900002, 'Cohort Archived', 20, now())
     ON CONFLICT (id) DO NOTHING`,
  );
  // Two students in the live cohort — enrollment for a cohort is the student's
  // own class_id, NOT classes__class_student, so this also proves the roster
  // count is coming over the bus from the students plugin.
  await db.tenantQuery('acme', 'UPDATE students__student SET class_id = $1 WHERE id = $2', ['900001', s1.id]);
  await db.tenantQuery('acme', 'UPDATE students__student SET class_id = $1 WHERE id = $2', ['900001', s2.id]);

  const cohortList = await send('GET', '/classes', acme);
  const cohortRows = (cohortList.body.classes ?? []) as Array<{ id: string; name: string; student_count: number }>;
  check('empty classes__class → GET /classes falls back to cohorts', cohortRows.some((c) => c.name === 'Cohort Alpha'));
  check('soft-deleted cohorts are not listed as schedulable', !cohortRows.some((c) => c.name === 'Cohort Archived'));
  check(
    'cohort roster count resolved over the bus from students.class_id',
    cohortRows.find((c) => c.name === 'Cohort Alpha')?.student_count === 2,
  );

  const cohortById = await send('GET', '/classes/900001', acme);
  check('GET /classes/:id resolves a cohort by name', cohortById.body?.class?.name === 'Cohort Alpha');
  // Archived cohorts still resolve by id: a timetable slot or grade may point at
  // one, and its name is more useful than a bare id.
  check('GET /classes/:id still resolves an ARCHIVED cohort', (await send('GET', '/classes/900002', acme)).body?.class?.name === 'Cohort Archived');

  // The predicate must DISENGAGE the moment the tenant has a real class — this
  // is what keeps id spaces unambiguous (cohort 900001 and a class could
  // otherwise both answer to the same id).
  const realClass = await send('POST', '/classes', acme, {
    courseId: course.id,
    teacherId: teacher.id,
    name: 'Real Class',
    startDate: '2026-01-01',
    endDate: '2026-06-30',
    room: 'R1',
    capacity: 10,
  });
  const afterList = ((await send('GET', '/classes', acme)).body.classes ?? []) as Array<{ name: string }>;
  check('a real class DISENGAGES the fallback (no cohorts listed)', afterList.some((c) => c.name === 'Real Class') && !afterList.some((c) => c.name === 'Cohort Alpha'));
  check('with classes present, a cohort id resolves to null, not a class', (await send('GET', '/classes/900001', acme)).status === 404);

  // Leave the schema as we found it — this tenant is shared with other suites.
  await send('DELETE', `/classes/${realClass.body?.class?.id}`, acme);
  await db.tenantQuery('acme', 'UPDATE students__student SET class_id = NULL WHERE class_id = $1', ['900001']);
  await db.tenantQuery('acme', 'DELETE FROM classes__cohort WHERE id IN (900001, 900002)');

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
