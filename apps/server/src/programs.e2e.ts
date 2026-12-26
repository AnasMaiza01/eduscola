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
import coursesPlugin from '@eduscola/plugin-courses';
import programsPlugin from '@eduscola/plugin-programs';
import modulesPlugin from '@eduscola/plugin-modules';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Programs (Filières) end-to-end suite (Phase 5).
 *
 * CRUD + per-tenant code uniqueness (409) + CROSS-MODULE counts (studentCount /
 * courseCount resolved over the bus from the Students/Courses plugins, which now
 * carry an optional programId) + search + isolation + auth — over real HTTP.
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the programs e2e');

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
  const plugins = [students, coursesPlugin, programsPlugin, modulesPlugin];
  for (const p of plugins) await runtime.register(p);
  // Subscription: these suites exercise Professional/Enterprise features — upgrade the tenants.
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['modules__module', 'programs__program', 'students__student', 'courses__course']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of ['programs.program.created', 'programs.program.updated', 'programs.program.deleted']) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const token = (tenantId: string) =>
    jwt.sign({ userId: `e2e-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = token('acme');
  const globex = token('globex');

  const PORT = Number(process.env.E2E_PROGRAMS_PORT ?? 4089);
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
  banner('1. CRUD (acme)');
  const created = await send('POST', '/programs', acme, {
    name: 'Bachelor CS',
    code: 'BCS',
    description: 'CS track',
    durationYears: 4,
    level: 'Licence',
    tuition: 2500000,
  });
  const program = created.body.program;
  const pid = program?.id ?? '';
  check('create → 2xx + program, durationYears + zero counts', created.ok && !!pid && program.durationYears === 4 && program.studentCount === 0 && program.courseCount === 0);
  check('create stores level + tuition', program.level === 'Licence' && program.tuition === 2500000);
  check('list includes the program', ((await send('GET', '/programs', acme)).body.programs as any[]).some((p) => p.id === pid));
  const gotRes = await send('GET', `/programs/${pid}`, acme);
  check('getById → 200 + program (nested modules: [] on first read)', gotRes.body.program?.id === pid && Array.isArray(gotRes.body.modules) && gotRes.body.modules.length === 0);
  const upd = await send('PATCH', `/programs/${pid}`, acme, { name: 'Bachelor Computer Science', durationYears: 3, level: 'Master', tuition: 3000000 });
  check('update patches name + durationYears + level + tuition', upd.ok && upd.body.program.name === 'Bachelor Computer Science' && upd.body.program.durationYears === 3 && upd.body.program.level === 'Master' && upd.body.program.tuition === 3000000);
  const cleared = await send('PATCH', `/programs/${pid}`, acme, { tuition: null });
  check('update can clear tuition (null)', cleared.ok && cleared.body.program.tuition === null);
  check('delete → 2xx', (await send('DELETE', `/programs/${pid}`, acme)).ok);
  check('getById after delete → 404', (await send('GET', `/programs/${pid}`, acme)).status === 404);

  // ==========================================================================
  banner('2. Per-tenant code uniqueness');
  const m1 = await send('POST', '/programs', acme, { name: 'Math', code: 'MATH' });
  check('first program code MATH → 2xx', m1.ok);
  check('duplicate code MATH → 409', (await send('POST', '/programs', acme, { name: 'Math 2', code: 'MATH' })).status === 409);
  const other = await send('POST', '/programs', acme, { name: 'Physics', code: 'PHY-TMP' });
  check('updating another program to code MATH → 409', (await send('PATCH', `/programs/${other.body.program.id}`, acme, { code: 'MATH' })).status === 409);

  // ==========================================================================
  banner('3. Cross-module counts (studentCount / courseCount over the bus)');
  const phy = (await send('POST', '/programs', acme, { name: 'Physics Program', code: 'PHY' })).body.program;
  // Link 2 students + 3 courses to PHY; one of each NOT linked.
  await send('POST', '/students', acme, { gender: 'F', name: 'S1', email: 's1@acme.test', programId: phy.id });
  await send('POST', '/students', acme, { gender: 'F', name: 'S2', email: 's2@acme.test', programId: phy.id });
  await send('POST', '/students', acme, { gender: 'F', name: 'S3', email: 's3@acme.test' }); // no program
  await send('POST', '/courses', acme, { name: 'C1', code: 'C1', credits: 3, programId: phy.id });
  await send('POST', '/courses', acme, { name: 'C2', code: 'C2', credits: 3, programId: phy.id });
  await send('POST', '/courses', acme, { name: 'C3', code: 'C3', credits: 3, programId: phy.id });
  await send('POST', '/courses', acme, { name: 'C4', code: 'C4', credits: 3 }); // no program
  const phyResolved = (await send('GET', `/programs/${phy.id}`, acme)).body.program;
  check('studentCount resolved via bus = 2 (only linked students)', phyResolved.studentCount === 2);
  check('courseCount resolved via bus = 3 (only linked courses)', phyResolved.courseCount === 3);

  // ==========================================================================
  banner('4. Search + tenant isolation');
  const searchPhy = (await send('GET', '/programs?search=Physics', acme)).body.programs as any[];
  check('search matches by name', searchPhy.some((p) => p.code === 'PHY'));
  check('search with no match → empty', ((await send('GET', '/programs?search=zzzznomatch', acme)).body.programs as any[]).length === 0);
  await send('POST', '/programs', globex, { name: 'Globex Prog', code: 'GXP' });
  const acmeCodes = ((await send('GET', '/programs', acme)).body.programs as any[]).map((p) => p.code);
  const globexCodes = ((await send('GET', '/programs', globex)).body.programs as any[]).map((p) => p.code);
  check('each tenant sees only its own programs', !acmeCodes.includes('GXP') && globexCodes.includes('GXP') && !globexCodes.includes('MATH'));
  // acme code MATH reused in globex proves uniqueness is per-tenant, not global.
  check('same code allowed in a DIFFERENT tenant', (await send('POST', '/programs', globex, { name: 'GX Math', code: 'MATH' })).ok);

  // ==========================================================================
  banner('5. Authentication (AuthGuard on every /programs route)');
  check('GET /programs without token → 401', (await send('GET', '/programs')).status === 401);
  check('POST /programs without token → 401', (await send('POST', '/programs', undefined, { name: 'x', code: 'x' })).status === 401);
  check('GET /programs/:id with forged token → 401', (await send('GET', `/programs/${phy.id}`, `${acme}TAMPER`)).status === 401);

  // ==========================================================================
  banner('6. Events emitted on the backbone');
  const gotCreated = await waitFor(() => events.some((e) => e.type === 'programs.program.created' && e.tenantId === 'acme'));
  check('program.created + updated + deleted all published', gotCreated && events.some((e) => e.type === 'programs.program.updated') && events.some((e) => e.type === 'programs.program.deleted'));

  // ==========================================================================
  banner('7. Level filter (server-side)');
  await send('POST', '/programs', acme, { name: 'MSc Data', code: 'MSC', level: 'Master' });
  await send('POST', '/programs', acme, { name: 'Eng Telecom', code: 'TEL', level: 'Ingénieur' });
  const masters = (await send('GET', '/programs?level=Master', acme)).body.programs as any[];
  check('level filter returns only that level', masters.length >= 1 && masters.every((p) => p.level === 'Master') && !masters.some((p) => p.code === 'TEL'));
  const unleveled = (await send('GET', '/programs?level=Licence', acme)).body.programs as any[];
  check('no program at a level → empty list', unleveled.every((p) => p.level === 'Licence') && !unleveled.some((p) => p.code === 'MSC'));

  // ==========================================================================
  banner('8. Nested modules (getById merges over the bus)');
  const nestProg = (await send('POST', '/programs', acme, { name: 'Nest Program', code: 'NST' })).body.program;
  const nestMod1 = (await send('POST', '/modules', acme, { programId: nestProg.id, name: 'Nest Module 1', code: 'NST-1', semester: 1 })).body.module;
  const nestMod2 = (await send('POST', '/modules', acme, { programId: nestProg.id, name: 'Nest Module 2', code: 'NST-2', semester: 2 })).body.module;
  check('module resolves its programName over the bus', nestMod1.programName === 'Nest Program');
  const nestDetail = await send('GET', `/programs/${nestProg.id}`, acme);
  const nestedIds = ((nestDetail.body.modules ?? []) as any[]).map((m: any) => m.id);
  check('getById returns its modules nested', Array.isArray(nestDetail.body.modules) && nestedIds.includes(nestMod1.id) && nestedIds.includes(nestMod2.id));

  // ==========================================================================
  banner('9. Soft delete (tombstone, counts exclude it)');
  const sdProg = (await send('POST', '/programs', acme, { name: 'SoftDel Prog', code: 'SOFT' })).body.program;
  await send('POST', '/courses', acme, { name: 'Soft C1', code: 'SOFTC1', credits: 3, programId: sdProg.id });
  await send('POST', '/courses', acme, { name: 'Soft C2', code: 'SOFTC2', credits: 3, programId: sdProg.id });
  const before = (await send('GET', `/programs/${sdProg.id}`, acme)).body.program;
  check('courseCount counts both linked courses', before.courseCount === 2);
  const softC1 = ((await send('GET', '/courses', acme)).body.courses as any[]).find((c) => c.code === 'SOFTC1');
  await send('DELETE', `/courses/${softC1.id}`, acme);
  const after = (await send('GET', `/programs/${sdProg.id}`, acme)).body.program;
  check('courseCount excludes soft-deleted courses', after.courseCount === 1);
  await send('DELETE', `/programs/${sdProg.id}`, acme);
  check('getById after soft delete → 404', (await send('GET', `/programs/${sdProg.id}`, acme)).status === 404);
  const listCodes = ((await send('GET', '/programs', acme)).body.programs as any[]).map((p) => p.code);
  check('list excludes soft-deleted program', !listCodes.includes('SOFT'));
  const dbRow = await db.tenantQueryForTenant<{ d: string | null }>('acme', 'SELECT deleted_at::text AS d FROM programs__program WHERE code = $1', ['SOFT']);
  check('DB row kept with deleted_at set (soft, not hard)', dbRow[0]?.d != null);

  // ==========================================================================
  banner('Programs plugin — Phase 5 E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ PROGRAMS E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
