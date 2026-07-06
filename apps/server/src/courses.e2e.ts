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
  // Courses needs Teachers enabled in the same tenant to resolve names over the bus.
  for (const p of [teachers, courses]) await runtime.register(p);
  for (const t of ['acme', 'globex']) {
    for (const p of [teachers, courses]) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    await db.tenantQuery(t, 'DELETE FROM courses__course');
    await db.tenantQuery(t, 'DELETE FROM teachers__teacher');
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

  // ==========================================================================
  banner('1. CRUD + cross-module teacher resolution (acme)');
  const createRes = await req('POST', '/courses', acme, {
    name: 'Algorithms',
    code: 'CS101',
    description: 'Intro to algorithms',
    credits: 3,
    teacherId: ada.id,
  });
  const created = (await json(createRes)).course as {
    id: string;
    credits: number;
    teacher_id: string | null;
    teacher_name: string | null;
  };
  const id = created.id;
  check('create → 2xx + course, credits is a number', createRes.ok && !!id && created.credits === 3 && typeof created.credits === 'number');
  check('create resolved teacher NAME over the bus', created.teacher_id === ada.id && created.teacher_name === 'Ada Lovelace');

  const listed = (await json(await req('GET', '/courses', acme))).courses as Array<{ id: string; teacher_name: string | null }>;
  check('list includes the course with resolved teacher name', listed.some((c) => c.id === id && c.teacher_name === 'Ada Lovelace'));

  const got = (await json(await req('GET', `/courses/${id}`, acme))).course as { teacher_name: string | null };
  check('getById resolves teacher name over the bus', got.teacher_name === 'Ada Lovelace');

  const reassigned = (await json(await req('PATCH', `/courses/${id}`, acme, { teacherId: grace.id, credits: 4 }))).course as {
    credits: number;
    teacher_name: string | null;
  };
  check('update reassigns teacher → new name resolved + credits changed', reassigned.teacher_name === 'Grace Hopper' && reassigned.credits === 4);

  const unassigned = (await json(await req('PATCH', `/courses/${id}`, acme, { teacherId: null }))).course as {
    teacher_id: string | null;
    teacher_name: string | null;
  };
  check('update can unassign the teacher (null → name null)', unassigned.teacher_id === null && unassigned.teacher_name === null);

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
  const acmeCount = Number((await db.tenantQuery<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM courses__course'))[0]?.c);
  const globexCount = Number((await db.tenantQuery<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM courses__course'))[0]?.c);
  check('row counts isolated per schema (t_acme=1, t_globex=1)', acmeCount === 1 && globexCount === 1);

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
