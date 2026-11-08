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
import courses from '@eduscola/plugin-courses';
import programsPlugin from '@eduscola/plugin-programs';
import modulesPlugin from '@eduscola/plugin-modules';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Courses end-to-end suite (Phase 4).
 *
 * Drives the real HTTP path (GatewayModule + PlatformModule co-hosted over the
 * shared bus). The headline is CROSS-MODULE resolution: a course references a
 * teacher by id, and the course response carries the teacher NAME — resolved by
 * the courses plugin calling teachers.getById over the bus (no import, no FK).
 *
 * Covers: CRUD, teacher-name resolution via the bus, tenant isolation, auth.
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the courses e2e');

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
  // Courses needs Teachers (and Programs/Modules for the hierarchy fields) enabled in the same tenant to resolve names over the bus.
  const plugins = [teachers, courses, programsPlugin, modulesPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    // courses__course_teacher FIRST and always: course ids are a BIGSERIAL that
    // this DELETE does not reset, but a fresh tenant's does — so leaving the
    // join rows behind lets a previous run's teachers reappear on a new course
    // that happens to reuse the id.
    for (const tbl of ['courses__course_teacher', 'modules__module', 'programs__program', 'courses__course', 'teachers__teacher']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of ['courses.course.created', 'courses.course.updated', 'courses.course.deleted']) {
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

  const PORT = Number(process.env.E2E_COURSES_PORT ?? 4095);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const req = (method: string, path: string, tok?: string, body?: unknown) =>
    fetch(`${B}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  // Node's global fetch types .json() as Promise<unknown>; cast for terse assertions.
  const json = (r: Response): Promise<any> => r.json() as Promise<any>;

  // Two teachers to reference (created via the real Teachers HTTP route).
  const ada = (await json(await req('POST', '/teachers', acme, { name: 'Ada Lovelace', email: 'ada@acme.test' }))).teacher as { id: string };
  const grace = (await json(await req('POST', '/teachers', acme, { name: 'Grace Hopper', email: 'grace@acme.test' }))).teacher as { id: string };

  // A program + module to hang the hierarchy fields off of.
  const prog = (await json(await req('POST', '/programs', acme, { name: 'E2E Program', code: 'E2EP' }))).program as { id: string };
  const mod = (await json(await req('POST', '/modules', acme, { programId: prog.id, name: 'E2E Module', code: 'E2EM', semester: 1 }))).module as { id: string; programName: string };

  // ==========================================================================
  banner('1. CRUD + cross-module teacher resolution (acme)');
  const createRes = await req('POST', '/courses', acme, {
    name: 'Algorithms',
    code: 'CS101',
    description: 'Intro to algorithms',
    credits: 3,
    teacherId: ada.id,
    programId: prog.id,
    moduleId: mod.id,
    type: 'TD',
    hoursPerWeek: 4,
    coefficient: 2,
  });
  const created = (await json(createRes)).course as {
    id: string;
    credits: number;
    teacher_id: string | null;
    teacher_name: string | null;
    type: string | null;
    hours_per_week: number | null;
    coefficient: number | null;
    module_name: string | null;
    program_name: string | null;
  };
  const id = created.id;
  check('create → 2xx + course, credits is a number', createRes.ok && !!id && created.credits === 3 && typeof created.credits === 'number');
  check('create resolved teacher NAME over the bus', created.teacher_id === ada.id && created.teacher_name === 'Ada Lovelace');
  check('create stored session metadata (type/hours/coefficient)', created.type === 'TD' && created.hours_per_week === 4 && created.coefficient === 2);
  check('create resolved module_name + program_name over the bus', created.module_name === 'E2E Module' && created.program_name === 'E2E Program');

  const listed = (await json(await req('GET', '/courses', acme))).courses as Array<{ id: string; teacher_name: string | null; module_name: string | null }>;
  check('list includes the course with resolved teacher name', listed.some((c) => c.id === id && c.teacher_name === 'Ada Lovelace'));
  check('list resolves module_name too', listed.some((c) => c.id === id && c.module_name === 'E2E Module'));

  const got = (await json(await req('GET', `/courses/${id}`, acme))).course as { teacher_name: string | null; module_name: string | null; program_name: string | null };
  check('getById resolves teacher + module + program name over the bus', got.teacher_name === 'Ada Lovelace' && got.module_name === 'E2E Module' && got.program_name === 'E2E Program');

  const reassigned = (await json(await req('PATCH', `/courses/${id}`, acme, { teacherId: grace.id, credits: 4 }))).course as {
    credits: number;
    teacher_name: string | null;
  };
  check('update reassigns teacher → new name resolved + credits changed', reassigned.teacher_name === 'Grace Hopper' && reassigned.credits === 4);

  const retyped = (await json(await req('PATCH', `/courses/${id}`, acme, { type: 'CM', hoursPerWeek: 6, coefficient: 3 }))).course as {
    type: string | null;
    hours_per_week: number | null;
    coefficient: number | null;
  };
  check('update patches type/hours/coefficient', retyped.type === 'CM' && retyped.hours_per_week === 6 && retyped.coefficient === 3);

  const unassigned = (await json(await req('PATCH', `/courses/${id}`, acme, { teacherId: null }))).course as {
    teacher_id: string | null;
    teacher_name: string | null;
  };
  check('update can unassign the teacher (null → name null)', unassigned.teacher_id === null && unassigned.teacher_name === null);

  // ==========================================================================
  // A course is taught by a SET of teachers (0..N). The singular teacherId /
  // teacher_id / teacher_name above still work and are the FIRST of that set —
  // every assertion before this point is the back-compat proof.
  type WithTeachers = {
    teachers: Array<{ id: string; name: string | null }>;
    teacher_id: string | null;
    teacher_name: string | null;
  };
  const both = (await json(await req('PATCH', `/courses/${id}`, acme, { teacherIds: [grace.id, ada.id] }))).course as WithTeachers;
  check(
    'update accepts a SET of teachers, names resolved, order preserved',
    both.teachers.length === 2 &&
      both.teachers[0].id === grace.id && both.teachers[0].name === 'Grace Hopper' &&
      both.teachers[1].id === ada.id && both.teachers[1].name === 'Ada Lovelace',
  );
  check('legacy teacher_id/teacher_name report the FIRST of the set', both.teacher_id === grace.id && both.teacher_name === 'Grace Hopper');

  const bothRead = (await json(await req('GET', `/courses/${id}`, acme))).course as WithTeachers;
  check('getById returns the whole set', bothRead.teachers.length === 2 && bothRead.teacher_id === grace.id);
  const bothListed = (await json(await req('GET', '/courses', acme))).courses as Array<{ id: string } & WithTeachers>;
  check('list returns the whole set too', bothListed.find((c) => c.id === id)?.teachers.length === 2);

  // Both teachers must find it — matching only the legacy column would hide a
  // co-taught course from the second teacher, including in ScopeService.
  const graceSees = (await json(await req('GET', `/courses?teacherId=${grace.id}`, acme))).courses as Array<{ id: string }>;
  const adaSees = (await json(await req('GET', `/courses?teacherId=${ada.id}`, acme))).courses as Array<{ id: string }>;
  check('?teacherId= matches ANY of a course\'s teachers, not just the first',
    graceSees.some((c) => c.id === id) && adaSees.some((c) => c.id === id));

  const deduped = (await json(await req('PATCH', `/courses/${id}`, acme, { teacherIds: [ada.id, ada.id] }))).course as WithTeachers;
  check('a repeated id is stored once (replace is idempotent)', deduped.teachers.length === 1 && deduped.teachers[0].id === ada.id);

  const untouched = (await json(await req('PATCH', `/courses/${id}`, acme, { credits: 5 }))).course as WithTeachers;
  check('an update that mentions no teacher leaves the set alone', untouched.teachers.length === 1 && untouched.teachers[0].id === ada.id);

  const none = (await json(await req('PATCH', `/courses/${id}`, acme, { teacherIds: [] }))).course as WithTeachers;
  check('[] clears the set — a course may be taught by nobody', none.teachers.length === 0 && none.teacher_id === null && none.teacher_name === null);
  check('a cleared course no longer answers its old teacher filter',
    !((await json(await req('GET', `/courses?teacherId=${ada.id}`, acme))).courses as Array<{ id: string }>).some((c) => c.id === id));

  const multiCreated = (await json(await req('POST', '/courses', acme, {
    name: 'Co-taught Seminar', code: 'COT101', credits: 2, teacherIds: [ada.id, grace.id],
  }))).course as WithTeachers & { id: string };
  check('create accepts a SET of teachers', multiCreated.teachers.length === 2 && multiCreated.teacher_id === ada.id);
  await req('DELETE', `/courses/${multiCreated.id}`, acme);

  check('delete → 2xx', (await req('DELETE', `/courses/${id}`, acme)).ok);
  check('getById after delete → 404', (await req('GET', `/courses/${id}`, acme)).status === 404);

  // ==========================================================================
  banner('2. Tenant isolation (acme ↔ globex)');
  await req('POST', '/courses', acme, { name: 'Acme Course', code: 'A1', credits: 1 });
  await req('POST', '/courses', globex, { name: 'Globex Course', code: 'G1', credits: 1 });
  const acmeCodes = ((await json(await req('GET', '/courses', acme))).courses as Array<{ code: string }>).map((c) => c.code);
  const globexCodes = ((await json(await req('GET', '/courses', globex))).courses as Array<{ code: string }>).map((c) => c.code);
  check(
    'each tenant sees only its own courses',
    acmeCodes.includes('A1') && !acmeCodes.includes('G1') && globexCodes.includes('G1') && !globexCodes.includes('A1'),
  );
  const acmeCount = Number(
    (await db.tenantQueryForTenant<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM courses__course WHERE deleted_at IS NULL'))[0]?.c,
  );
  const globexCount = Number(
    (await db.tenantQueryForTenant<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM courses__course WHERE deleted_at IS NULL'))[0]?.c,
  );
  check('row counts isolated per schema (t_acme=1, t_globex=1, tombstones excluded)', acmeCount === 1 && globexCount === 1);

  // ==========================================================================
  banner('3. Authentication (AuthGuard on every /courses route)');
  check('GET /courses without token → 401', (await req('GET', '/courses')).status === 401);
  check('GET /courses with forged token → 401', (await req('GET', '/courses', `${acme}TAMPER`)).status === 401);
  check('POST /courses without token → 401', (await req('POST', '/courses', undefined, { name: 'x', code: 'y', credits: 1 })).status === 401);

  // ==========================================================================
  banner('4. Events emitted on the backbone');
  const gotCreated = await waitFor(() => events.some((e) => e.type === 'courses.course.created' && e.tenantId === 'acme'));
  check(
    'course.created / updated / deleted all published + consumed',
    gotCreated &&
      events.some((e) => e.type === 'courses.course.updated') &&
      events.some((e) => e.type === 'courses.course.deleted'),
  );

  // ==========================================================================
  banner('5. Server-side filters (name/type/module/teacher, combined AND)');
  await req('POST', '/courses', acme, { name: 'Linear Algebra', code: 'LA101', credits: 3, type: 'CM', moduleId: mod.id, teacherId: ada.id });
  await req('POST', '/courses', acme, { name: 'Database Design', code: 'DB101', credits: 3, type: 'TP', teacherId: grace.id });
  const byName = (await json(await req('GET', '/courses?name=Linear', acme))).courses as Array<{ code: string }>;
  check('name filter matches', byName.length === 1 && byName[0].code === 'LA101');
  const byType = (await json(await req('GET', '/courses?type=TP', acme))).courses as Array<{ type: string | null }>;
  check('type filter returns only that type', byType.length === 1 && byType[0].type === 'TP');
  const byModule = (await json(await req('GET', `/courses?moduleId=${mod.id}`, acme))).courses as Array<{ code: string }>;
  check('module filter returns only that module', byModule.length === 1 && byModule[0].code === 'LA101');
  const byTeacher = (await json(await req('GET', `/courses?teacherId=${grace.id}`, acme))).courses as Array<{ teacher_name: string | null }>;
  check('teacher filter returns only that teacher', byTeacher.length === 1 && byTeacher[0].teacher_name === 'Grace Hopper');
  const combined = (await json(await req('GET', `/courses?type=CM&moduleId=${mod.id}`, acme))).courses as Array<{ code: string }>;
  check('filters combine (AND)', combined.length === 1 && combined[0].code === 'LA101');
  const noMatch = (await json(await req('GET', '/courses?name=zzzznomatch', acme))).courses as unknown[];
  check('no match → empty', noMatch.length === 0);

  // ==========================================================================
  banner('6. Soft delete (tombstone, counts exclude it)');
  const softCourse = (await json(await req('POST', '/courses', acme, { name: 'Soft Course', code: 'SOFTC', credits: 3, moduleId: mod.id }))).course as { id: string };
  const modBefore = (await json(await req('GET', `/modules/${mod.id}`, acme))).module as { courseCount: number };
  check('module courseCount includes the soft course', modBefore.courseCount === 2);
  await req('DELETE', `/courses/${softCourse.id}`, acme);
  const modAfter = (await json(await req('GET', `/modules/${mod.id}`, acme))).module as { courseCount: number };
  check('courseCount excludes soft-deleted course', modAfter.courseCount === 1);
  check('getById after soft delete → 404', (await req('GET', `/courses/${softCourse.id}`, acme)).status === 404);
  const allCodes = ((await json(await req('GET', '/courses', acme))).courses as Array<{ code: string }>).map((c) => c.code);
  check('list excludes soft-deleted course', !allCodes.includes('SOFTC'));
  const softRow = await db.tenantQueryForTenant<{ d: string | null }>('acme', 'SELECT deleted_at::text AS d FROM courses__course WHERE code = $1', ['SOFTC']);
  check('DB row kept with deleted_at set (soft, not hard)', softRow[0]?.d != null);

  // ==========================================================================
  banner('Courses plugin — Phase 4 E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ COURSES E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
