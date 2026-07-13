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
import programsPlugin from '@eduscola/plugin-programs';
import modulesPlugin from '@eduscola/plugin-modules';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Modules (Unités d'Enseignement) end-to-end suite.
 *
 * CRUD + per-tenant code uniqueness (409) + program-existence validation (404) +
 * CROSS-MODULE resolution (programName from the Programs plugin, courseCount from
 * the Courses plugin via getCountByModule, both over the bus) + getByProgram +
 * isolation + auth — over real HTTP.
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the modules e2e');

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
  const plugins = [programsPlugin, coursesPlugin, modulesPlugin];
  for (const p of plugins) await runtime.register(p);
  // Subscription: these suites exercise Professional/Enterprise features — upgrade the tenants.
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['modules__module', 'courses__course', 'programs__program']) {
      await db.tenantQuery(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of ['modules.module.created', 'modules.module.updated', 'modules.module.deleted']) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const token = (tenantId: string) =>
    jwt.sign({ userId: `e2e-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = token('acme');
  const globex = token('globex');

  const PORT = Number(process.env.E2E_MODULES_PORT ?? 4088);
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

  // A program for acme + one for globex to hang modules off of.
  const acmeProg = (await send('POST', '/programs', acme, { name: 'Bachelor CS', code: 'BCS' })).body.program;
  const globexProg = (await send('POST', '/programs', globex, { name: 'Globex Track', code: 'GXT' })).body.program;

  // ==========================================================================
  banner('1. CRUD (acme)');
  const created = await send('POST', '/modules', acme, {
    programId: acmeProg.id,
    name: 'Semester 1 Core',
    code: 'S1-CORE',
    semester: 1,
    credits: 12,
    description: 'Foundational courses',
  });
  const mod = created.body.module;
  const mid = mod?.id ?? '';
  check('create → 2xx + module with programId/semester/credits + zero courseCount', created.ok && !!mid && mod.programId === acmeProg.id && mod.semester === 1 && mod.credits === 12 && mod.courseCount === 0);
  check('create resolves programName over the bus', mod.programName === 'Bachelor CS');
  check('list includes the module', ((await send('GET', '/modules', acme)).body.modules as any[]).some((m) => m.id === mid));
  check('getById → 200 + module', (await send('GET', `/modules/${mid}`, acme)).body.module?.id === mid);
  const upd = await send('PATCH', `/modules/${mid}`, acme, { name: 'Semester 1 Foundations', semester: 2 });
  check('update patches name + semester', upd.ok && upd.body.module.name === 'Semester 1 Foundations' && upd.body.module.semester === 2);
  check('delete → 2xx', (await send('DELETE', `/modules/${mid}`, acme)).ok);
  check('getById after delete → 404', (await send('GET', `/modules/${mid}`, acme)).status === 404);

  // ==========================================================================
  banner('2. Per-tenant code uniqueness');
  const u1 = await send('POST', '/modules', acme, { programId: acmeProg.id, name: 'Math UE', code: 'UE-MATH', semester: 1 });
  check('first module code UE-MATH → 2xx', u1.ok);
  check('duplicate code UE-MATH → 409', (await send('POST', '/modules', acme, { programId: acmeProg.id, name: 'Math 2', code: 'UE-MATH', semester: 1 })).status === 409);
  const other = await send('POST', '/modules', acme, { programId: acmeProg.id, name: 'Physics UE', code: 'UE-PHY-TMP', semester: 1 });
  check('updating another module to code UE-MATH → 409', (await send('PATCH', `/modules/${other.body.module.id}`, acme, { code: 'UE-MATH' })).status === 409);

  // ==========================================================================
  banner('3. Program-existence validation (over the bus)');
  check('create with non-existent programId → 404', (await send('POST', '/modules', acme, { programId: '99999999', name: 'Ghost', code: 'UE-GHOST', semester: 1 })).status === 404);
  check("create with another tenant's programId → 404 (isolation)", (await send('POST', '/modules', acme, { programId: globexProg.id, name: 'X', code: 'UE-X', semester: 1 })).status === 404);
  check('update to a non-existent programId → 404', (await send('PATCH', `/modules/${other.body.module.id}`, acme, { programId: '99999999' })).status === 404);

  // ==========================================================================
  banner('4. Cross-module courseCount (courses.getCountByModule over the bus)');
  const ue = (await send('POST', '/modules', acme, { programId: acmeProg.id, name: 'Programming UE', code: 'UE-PROG', semester: 1 })).body.module;
  // Link 2 courses to this module; one course NOT linked.
  await send('POST', '/courses', acme, { name: 'Intro Prog', code: 'CS101', credits: 3, programId: acmeProg.id, moduleId: ue.id });
  await send('POST', '/courses', acme, { name: 'Data Structures', code: 'CS102', credits: 3, programId: acmeProg.id, moduleId: ue.id });
  await send('POST', '/courses', acme, { name: 'Unlinked', code: 'CS999', credits: 3, programId: acmeProg.id }); // no module
  const ueResolved = (await send('GET', `/modules/${ue.id}`, acme)).body.module;
  check('courseCount resolved via bus = 2 (only linked courses)', ueResolved.courseCount === 2);

  // ==========================================================================
  banner('5. getByProgram + search + semester filter');
  const byProg = (await send('GET', `/modules/program/${acmeProg.id}`, acme)).body.modules as any[];
  check('getByProgram returns this program\'s modules', byProg.length >= 3 && byProg.every((m) => m.programId === acmeProg.id));
  check('search matches by code', ((await send('GET', '/modules?search=UE-PROG', acme)).body.modules as any[]).some((m) => m.id === ue.id));
  check('search with no match → empty', ((await send('GET', '/modules?search=zzzznomatch', acme)).body.modules as any[]).length === 0);
  await send('POST', '/modules', acme, { programId: acmeProg.id, name: 'Sem2 UE', code: 'UE-S2', semester: 2 });
  const s2 = (await send('GET', '/modules?semester=2', acme)).body.modules as any[];
  check('semester filter returns only that semester', s2.length >= 1 && s2.every((m) => m.semester === 2));

  // ==========================================================================
  banner('6. Tenant isolation');
  await send('POST', '/modules', globex, { programId: globexProg.id, name: 'Globex UE', code: 'GX-UE', semester: 1 });
  const acmeCodes = ((await send('GET', '/modules', acme)).body.modules as any[]).map((m) => m.code);
  const globexCodes = ((await send('GET', '/modules', globex)).body.modules as any[]).map((m) => m.code);
  check('each tenant sees only its own modules', !acmeCodes.includes('GX-UE') && globexCodes.includes('GX-UE') && !globexCodes.includes('UE-MATH'));
  check('same code allowed in a DIFFERENT tenant', (await send('POST', '/modules', globex, { programId: globexProg.id, name: 'GX Math', code: 'UE-MATH', semester: 1 })).ok);

  // ==========================================================================
  banner('7. Authentication (AuthGuard on every /modules route)');
  check('GET /modules without token → 401', (await send('GET', '/modules')).status === 401);
  check('POST /modules without token → 401', (await send('POST', '/modules', undefined, { programId: acmeProg.id, name: 'x', code: 'x', semester: 1 })).status === 401);
  check('GET /modules/:id with forged token → 401', (await send('GET', `/modules/${ue.id}`, `${acme}TAMPER`)).status === 401);

  // ==========================================================================
  banner('8. Events emitted on the backbone');
  const gotCreated = await waitFor(() => events.some((e) => e.type === 'modules.module.created' && e.tenantId === 'acme'));
  check('module.created + updated + deleted all published', gotCreated && events.some((e) => e.type === 'modules.module.updated') && events.some((e) => e.type === 'modules.module.deleted'));

  // ==========================================================================
  banner('Modules plugin — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ MODULES E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
