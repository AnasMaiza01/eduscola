import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PlatformModule, loadDotenv, MigrationRunner, ProvisioningService, ControlPlaneRepo, PluginRuntime } from '@eduscola/core';
import studentsPlugin from '@eduscola/plugin-students';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { extractTenantCode } from '../../gateway/src/middleware/subdomain.tenant.resolver';

/* eslint-disable no-console */
/**
 * Multi-tenant subdomain resolution e2e. Unit-tests the Host → tenant-code
 * parser, then verifies over HTTP that a token is enforced against the subdomain
 * (via the X-Tenant-Code header), that no-subdomain requests are unchanged
 * (non-breaking), and that /health reports readiness.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
const check = (c: string, ok: boolean) => { results[c] = ok; console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${c}`); };
const banner = (t: string) => console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set');

  // ==========================================================================
  banner('1. Host → tenant code extraction (unit)');
  const t = extractTenantCode;
  check('bare localhost → null (no tenant)', t('localhost:4010', undefined) === null);
  check('IPv4 → null', t('144.91.111.53:4010', undefined) === null);
  check('apex eduscola.com → null', t('eduscola.com', undefined) === null);
  check('www.eduscola.com → null (reserved)', t('www.eduscola.com', undefined) === null);
  check('api.eduscola.com → null (reserved)', t('api.eduscola.com', undefined) === null);
  check('acme.eduscola.com → "acme"', t('acme.eduscola.com', undefined) === 'acme');
  check('iteam.localhost:4010 → "iteam" (dev)', t('iteam.localhost:4010', undefined) === 'iteam');
  check('UPPER.eduscola.com → lowercased', t('ACME.eduscola.com', undefined) === 'acme');
  // Hostname labels are the public SLUG (hyphens) and decode to the internal
  // code (underscores) — DNS/certs forbid underscores, codes forbid hyphens,
  // so the mapping is a bijection (see tenantCodeFromSlug in contracts).
  check('slug host decodes to internal code', t('iteam-university.eduscola.com', undefined) === 'iteam_university');
  check('slug starting with a digit → null (invalid code)', t('1bad-code.eduscola.com', undefined) === null);
  check('X-Tenant-Code header wins over host', t('acme.eduscola.com', 'globex') === 'globex');
  check('slug in X-Tenant-Code header decodes too', t('acme.eduscola.com', 'iteam-university') === 'iteam_university');

  // ==========================================================================
  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  await migrations.runControlPlane();
  for (const [id, name] of [['acme', 'Acme'], ['globex', 'Globex']] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }
  await runtime.register(studentsPlugin);
  for (const tn of ['acme', 'globex']) { await repo.grantEntitlement(tn, studentsPlugin.manifest.entitlement); await runtime.enableForTenant(tn, studentsPlugin.manifest.id); }

  const token = (tenantId: string) => jwt.sign({ userId: `u-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId, role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = token('acme');

  const PORT = Number(process.env.E2E_SUBDOMAIN_PORT ?? 4108);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (path: string, headers: Record<string, string>) => {
    const r = await fetch(`${B}${path}`, { headers });
    return { status: r.status, body: (await r.json().catch(() => ({}))) as any };
  };

  banner('2. Subdomain guard (via X-Tenant-Code) is enforced but non-breaking');
  check('no subdomain + acme token → 200 (unchanged behaviour)', (await send('/students', { Authorization: `Bearer ${acme}` })).status === 200);
  check('matching subdomain (acme) + acme token → 200', (await send('/students', { Authorization: `Bearer ${acme}`, 'X-Tenant-Code': 'acme' })).status === 200);
  check('MISMATCHED subdomain (globex) + acme token → 403', (await send('/students', { Authorization: `Bearer ${acme}`, 'X-Tenant-Code': 'globex' })).status === 403);
  check('mismatch 403 carries a clear message', (await send('/students', { Authorization: `Bearer ${acme}`, 'X-Tenant-Code': 'globex' })).body.message?.includes('tenant'));
  check('unauthenticated request on a subdomain still 401 (no token)', (await send('/students', { 'X-Tenant-Code': 'acme' })).status === 401);
  check('reserved/empty subdomain header ignored → acme token 200', (await send('/students', { Authorization: `Bearer ${acme}`, 'X-Tenant-Code': '' })).status === 200);

  banner('3. Health readiness (gateway → core → database over the bus)');
  const health = await send('/health', {});
  check('/health → ok:true (liveness)', health.body.ok === true);
  check('/health reports services (core + database ok)', health.body.services?.core === 'ok' && health.body.services?.database === 'ok' && health.body.status === 'ok');

  banner('Subdomain resolution & health — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ SUBDOMAIN E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
