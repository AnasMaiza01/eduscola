import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PlatformModule, loadDotenv, MigrationRunner, ProvisioningService, ControlPlaneRepo, PluginRuntime, Database } from '@eduscola/core';
import teachersPlugin from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import studentsPlugin from '@eduscola/plugin-students';
import searchPlugin from '@eduscola/plugin-search';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/** Global Search e2e — search by name/email, type filter, limit, tenant isolation, auth, gating. */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
const check = (c: string, ok: boolean) => { results[c] = ok; console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${c}`); };
const banner = (t: string) => console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  for (const [id, name] of [['acme', 'Acme'], ['globex', 'Globex']] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }
  const plugins = [teachersPlugin, coursesPlugin, classesPlugin, studentsPlugin, searchPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) { await repo.grantEntitlement(t, p.manifest.entitlement); await runtime.enableForTenant(t, p.manifest.id); }
    await repo.updateSubscription(t, 'enterprise'); // search is @Feature('ai')
    for (const tbl of ['classes__class_student', 'classes__class', 'courses__course', 'students__student', 'teachers__teacher']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const token = (tenantId: string) => jwt.sign({ userId: `u-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId, role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = token('acme');
  const globex = token('globex');

  const PORT = Number(process.env.E2E_SEARCH_PORT ?? 4104);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, tok?: string, body?: unknown) => {
    const r = await fetch(`${B}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };

  // Fixtures (acme)
  await send('POST', '/teachers', acme, { name: 'Ada Lovelace', email: 'ada@acme.test', subject: 'Math' });
  await send('POST', '/students', acme, { gender: 'F', name: 'Alan Turing', email: 'alan@acme.test' });
  await send('POST', '/students', acme, { gender: 'F', name: 'Grace Hopper', email: 'grace@acme.test' });
  await send('POST', '/courses', acme, { name: 'Algorithms', code: 'ALG101', credits: 3 });
  // Fixtures (globex) — isolation
  await send('POST', '/students', globex, { gender: 'F', name: 'Ada Globex', email: 'ada@globex.test' });

  banner('1. Search by name / email / code + type filter + limit');
  const byName = (await send('GET', '/search?q=ada', acme)).body.results as any[];
  check('search "ada" finds teacher Ada (by name)', byName.some((r) => r.type === 'teacher' && r.name === 'Ada Lovelace'));
  const byEmail = (await send('GET', '/search?q=grace@acme', acme)).body.results as any[];
  check('search by email finds the student', byEmail.some((r) => r.type === 'student' && r.name === 'Grace Hopper'));
  const byCode = (await send('GET', '/search?q=alg101', acme)).body.results as any[];
  check('search by course code finds the course', byCode.some((r) => r.type === 'course' && r.name === 'Algorithms'));
  check('too-short query (< 2 chars) → 400', (await send('GET', '/search?q=a', acme)).status === 400);
  // "al" matches student "Alan Turing" AND course "Algorithms" — filter to students only.
  const onlyStudents = (await send('GET', '/search?q=al&types=student', acme)).body.results as any[];
  check('type filter restricts results to the requested type', onlyStudents.length > 0 && onlyStudents.every((r) => r.type === 'student'));
  const limited = (await send('GET', '/search?q=al&limit=1', acme)).body.results as any[];
  check('limit caps the number of results', limited.length <= 1);
  check('results carry a navigation url + type', byName.length > 0 && byName.every((r) => typeof r.url === 'string' && r.url.startsWith('/')));

  banner('2. Tenant isolation');
  const acmeAda = (await send('GET', '/search?q=ada', acme)).body.results as any[];
  const globexAda = (await send('GET', '/search?q=ada', globex)).body.results as any[];
  check('acme search excludes globex records', !acmeAda.some((r) => r.name === 'Ada Globex'));
  check('globex search sees only its own record', globexAda.some((r) => r.name === 'Ada Globex') && !globexAda.some((r) => r.name === 'Ada Lovelace'));

  banner('3. Auth + feature gating');
  check('no token → 401', (await send('GET', '/search?q=ada')).status === 401);
  await repo.updateSubscription('acme', 'starter'); // no ai feature
  check('non-enterprise tenant → 403 (feature gated)', (await send('GET', '/search?q=ada', acme)).status === 403);
  await repo.updateSubscription('acme', 'enterprise');

  banner('Global Search — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ SEARCH E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
