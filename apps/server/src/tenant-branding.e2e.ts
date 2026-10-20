import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PlatformModule, loadDotenv, MigrationRunner, ProvisioningService, ControlPlaneRepo } from '@eduscola/core';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { compareStudentNames, studentDisplayName } from '@eduscola/contracts';

/* eslint-disable no-console */
/**
 * Per-tenant sign-in branding e2e.
 *
 * Covers the PUBLIC endpoint the white-labelled sign-in page reads
 * (GET /tenants/branding — no token, tenant resolved from the subdomain), the
 * authenticated read/write pair, and the property that actually matters for a
 * multi-tenant product: one tenant's branding NEVER appears on another's.
 *
 * Uses X-Tenant-Code to stand in for the subdomain, exactly as
 * subdomain.e2e.ts does — SubdomainTenantResolver treats the header and the
 * Host label identically, so this exercises the same code path without needing
 * real DNS in the test.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
const check = (c: string, ok: boolean) => { results[c] = ok; console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${c}`); };
const banner = (t: string) => console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));

/** A 1x1 transparent PNG — the smallest valid image data URI. */
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  await migrations.runControlPlane();
  for (const [id, name] of [['acme', 'Acme Institute'], ['globex', 'Globex College']] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }

  const token = (tenantId: string, role = 'Admin') =>
    jwt.sign({ userId: `u-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId, role }, secret, {
      algorithm: 'HS256',
      expiresIn: 3600,
    });

  const PORT = Number(process.env.E2E_BRANDING_PORT ?? 4126);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (path: string, init: RequestInit = {}) => {
    const r = await fetch(`${B}${path}`, init);
    return { status: r.status, body: (await r.json().catch(() => ({}))) as any };
  };
  const asTenant = (code: string) => ({ 'X-Tenant-Code': code });
  const put = (t: string, patch: unknown) =>
    send('/branding', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token(t)}` },
      body: JSON.stringify(patch),
    });

  // Start from a known state so a re-run is idempotent (the shared dev DB may
  // carry branding from a previous run or from manual poking).
  await put('acme', { logoUrl: null, faviconUrl: null, loginBackground: null, primaryColor: null, secondaryColor: null });
  await put('globex', { logoUrl: null, faviconUrl: null, loginBackground: null, primaryColor: null, secondaryColor: null });

  try {
    // ========================================================================
    banner('1. Migration 0029 — every tenant has a usable default palette');
    const acmeRow = await repo.getTenant('acme');
    check('acme row exposes primary_color', acmeRow?.primary_color === '#4F46E5');
    check('acme row exposes secondary_color', acmeRow?.secondary_color === '#06B6D4');
    check('login_background defaults to null', acmeRow?.login_background === null);

    // ========================================================================
    banner('2. PUBLIC GET /tenants/branding — no token required');
    const pub = await send('/tenants/branding', { headers: asTenant('acme') });
    check('public branding → 200 with NO Authorization header', pub.status === 200);
    check('returns the tenant name', pub.body.tenantName === 'Acme Institute');
    check('falls back to the default primary colour', pub.body.primaryColor === '#4F46E5');
    check('falls back to the default secondary colour', pub.body.secondaryColor === '#06B6D4');
    check('logo/background null when unset', pub.body.logoUrl === null && pub.body.loginBackground === null);
    check('does NOT leak the tenant id', pub.body.tenantId === undefined);

    banner('3. Unknown tenant / unresolvable host');
    check('unknown tenant code → 404', (await send('/tenants/branding', { headers: asTenant('nosuchtenant') })).status === 404);
    // No subdomain and no PUBLIC_TENANT_CODE → the request names no institution.
    const ambiguous = await send('/tenants/branding');
    check('no tenant resolvable → 400 (not a 500)', ambiguous.status === 400 || ambiguous.status === 404);

    // ========================================================================
    banner('4. Admin sets branding (authenticated PUT /branding)');
    const saved = await put('acme', { primaryColor: '#1a56db', secondaryColor: '#0891B2', logoUrl: PNG, loginBackground: PNG });
    check('PUT /branding → 200', saved.status === 200);
    check('hex is normalised to upper case', saved.body.branding?.primaryColor === '#1A56DB');
    check('secondary colour stored', saved.body.branding?.secondaryColor === '#0891B2');
    check('logo stored as a data URI', saved.body.branding?.logoUrl === PNG);
    check('login background stored', saved.body.branding?.loginBackground === PNG);

    banner('5. The public endpoint reflects it (cache was invalidated)');
    const pub2 = await send('/tenants/branding', { headers: asTenant('acme') });
    check('public primaryColor updated', pub2.body.primaryColor === '#1A56DB');
    check('public logo updated', pub2.body.logoUrl === PNG);
    check('public background updated', pub2.body.loginBackground === PNG);

    // ========================================================================
    banner('6. Tenant isolation — acme branding must not appear on globex');
    const globex = await send('/tenants/branding', { headers: asTenant('globex') });
    // The globex tenant may pre-exist in the shared dev DB under any name; assert
    // it reports ITS OWN name (from its row) and not acme's, rather than a literal.
    const globexRow = await repo.getTenant('globex');
    check('globex reports its own name', !!globexRow?.name && globex.body.tenantName === globexRow.name);
    check('globex name differs from acme', globex.body.tenantName !== 'Acme Institute');
    check('globex did NOT inherit acme colours', globex.body.primaryColor === '#4F46E5');
    check('globex did NOT inherit acme logo', globex.body.logoUrl === null);
    check('globex did NOT inherit acme background', globex.body.loginBackground === null);

    banner('7. Authenticated read is scoped to the caller, not the header');
    const asAcme = await send('/branding', { headers: { Authorization: `Bearer ${token('acme')}` } });
    check('acme token reads acme branding', asAcme.body.branding?.primaryColor === '#1A56DB');
    // The JWT decides, so a globex token cannot read acme branding by sending
    // acme's subdomain header — it is refused outright by the subdomain guard.
    const spoof = await send('/branding', { headers: { Authorization: `Bearer ${token('globex')}`, ...asTenant('acme') } });
    check('globex token + acme subdomain → 403 (never acme data)', spoof.status === 403);

    // ========================================================================
    banner('8. Validation');
    check('non-hex colour → 400', (await put('acme', { primaryColor: 'red' })).status === 400);
    check('3-digit hex → 400', (await put('acme', { primaryColor: '#fff' })).status === 400);
    check('non-image background → 400', (await put('acme', { loginBackground: 'https://example.com/bg.jpg' })).status === 400);
    check('empty patch → 400', (await put('acme', {})).status === 400);
    check('writing branding requires a token', (await send('/branding', { method: 'PUT' })).status === 401);

    banner('9. Clearing restores the defaults (the way back)');
    const cleared = await put('acme', { primaryColor: null, secondaryColor: null, logoUrl: null, loginBackground: null });
    check('cleared primary → default', cleared.body.branding?.primaryColor === '#4F46E5');
    check('cleared secondary → default', cleared.body.branding?.secondaryColor === '#06B6D4');
    check('cleared logo → null', cleared.body.branding?.logoUrl === null);
    check('public endpoint agrees after clearing', (await send('/tenants/branding', { headers: asTenant('acme') })).body.primaryColor === '#4F46E5');

    banner('10. Non-breaking — a non-Admin member can still READ branding');
    const asTeacher = await send('/branding', { headers: { Authorization: `Bearer ${token('acme', 'Teacher')}` } });
    check('Teacher can read branding (the shell needs the logo)', asTeacher.status === 200);
    check('Teacher CANNOT write branding', (await send('/branding', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token('acme', 'Teacher')}` },
      body: JSON.stringify({ primaryColor: '#000000' }),
    })).status === 403);

    banner('11. Student name order (feedback #551)');
    const fresh = await send('/branding', { headers: { Authorization: `Bearer ${token('globex')}` } });
    check('default student name order is by last name', fresh.body.branding?.studentNameOrder === 'last');
    const byFirst = await put('acme', { studentNameOrder: 'first' });
    check('Admin sets it to first name', byFirst.status === 200 && byFirst.body.branding?.studentNameOrder === 'first');
    check('the setting survives a re-read (not dropped across the bus)',
      (await send('/branding', { headers: { Authorization: `Bearer ${token('acme')}` } })).body.branding?.studentNameOrder === 'first');
    check('globex unaffected by acme\'s choice',
      (await send('/branding', { headers: { Authorization: `Bearer ${token('globex')}` } })).body.branding?.studentNameOrder === 'last');
    check('an unknown order → 400', (await put('acme', { studentNameOrder: 'middle' })).status === 400);
    check('Teacher CANNOT change it', (await send('/branding', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token('acme', 'Teacher')}` },
      body: JSON.stringify({ studentNameOrder: 'last' }),
    })).status === 403);
    const named = { first_name: 'Eya', last_name: 'Jouini', name: 'Eya Jouini' };
    check('"Nom Prénom" when ordered by last name', studentDisplayName(named, 'last') === 'Jouini Eya' && studentDisplayName(named, 'first') === 'Eya Jouini');
    const people = [
      { first_name: 'Ahmed', last_name: 'Dachraoui' },
      { first_name: 'Ahmed Rayen', last_name: 'Barkallah' },
      { first_name: 'eya', last_name: 'Jouini' },
    ];
    const byLast = [...people].sort((x, y) => compareStudentNames(x, y, 'last')).map((p) => p.last_name);
    const byFirstName = [...people].sort((x, y) => compareStudentNames(x, y, 'first')).map((p) => p.last_name);
    check('ordered by last name: Barkallah, Dachraoui, Jouini', byLast.join(',') === 'Barkallah,Dachraoui,Jouini');
    check('ordered by first name: Ahmed (Dachraoui), Ahmed Rayen, eya — case-insensitive', byFirstName.join(',') === 'Dachraoui,Barkallah,Jouini');
  } finally {
    // ALWAYS leave the shared dev database as we found it, so the demo tenants
    // are never left wearing test branding.
    await put('acme', { logoUrl: null, faviconUrl: null, loginBackground: null, primaryColor: null, secondaryColor: null });
    await put('globex', { logoUrl: null, faviconUrl: null, loginBackground: null, primaryColor: null, secondaryColor: null });
    await put('acme', { studentNameOrder: 'last' });
  }

  banner('Per-tenant branding — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ TENANT BRANDING E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
