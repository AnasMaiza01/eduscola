import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PlatformModule, loadDotenv, MigrationRunner, ProvisioningService, ControlPlaneRepo } from '@eduscola/core';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Predefined tenant THEMES e2e (Phase 24).
 *
 * Covers the tier-gated catalogue (GET /tenants/themes), selecting a theme
 * (PUT /tenants/theme), the effective palette + dark mode surfacing through BOTH
 * branding endpoints (authenticated GET /branding and the public sign-in
 * GET /tenants/branding), the tier gate (locked themes refused), the read-time
 * DOWNGRADE clamp (a premium theme silently falls back to default when the tier
 * no longer includes it, and returns on re-upgrade), the "default theme = my own
 * branding colours" rule, Admin-only writes, and tenant isolation.
 *
 * Uses X-Tenant-Code as the subdomain stand-in, exactly like the branding suite.
 * Mutates acme/globex tier + theme and ALWAYS restores both in a finally block so
 * the shared dev DB is never left changed.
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

  const PORT = Number(process.env.E2E_THEMES_PORT ?? 4127);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (path: string, init: RequestInit = {}) => {
    const r = await fetch(`${B}${path}`, init);
    return { status: r.status, body: (await r.json().catch(() => ({}))) as any };
  };
  const asTenant = (code: string) => ({ 'X-Tenant-Code': code });
  const auth = (t: string, role = 'Admin') => ({ Authorization: `Bearer ${token(t, role)}` });

  const listThemes = (t: string, role = 'Admin') => send('/tenants/themes', { headers: auth(t, role) });
  const getBranding = (t: string) => send('/branding', { headers: auth(t) });
  const pub = (code: string) => send('/tenants/branding', { headers: asTenant(code) });
  const putTheme = (t: string, themeId: unknown, role = 'Admin') =>
    send('/tenants/theme', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...auth(t, role) },
      body: JSON.stringify({ themeId }),
    });
  const putBranding = (t: string, patch: unknown) =>
    send('/branding', { method: 'PUT', headers: { 'Content-Type': 'application/json', ...auth(t) }, body: JSON.stringify(patch) });
  const setTier = (id: string, tier: 'starter' | 'professional' | 'enterprise') => repo.updateSubscription(id, tier);
  const avail = (body: any, id: string): boolean => !!body.themes?.find((x: any) => x.id === id)?.available;

  // Capture original state so the shared dev DB is restored exactly.
  const origAcmeTier = ((await repo.getTenant('acme'))?.subscription_tier ?? 'starter') as 'starter' | 'professional' | 'enterprise';
  const origGlobexTier = ((await repo.getTenant('globex'))?.subscription_tier ?? 'starter') as 'starter' | 'professional' | 'enterprise';
  await putTheme('acme', 'default');
  await putTheme('globex', 'default');
  await putBranding('acme', { primaryColor: null, secondaryColor: null, logoUrl: null, loginBackground: null });

  try {
    // ========================================================================
    banner('1. Migration 0030 — every tenant has a nullable theme column');
    const row = await repo.getTenant('acme');
    check('acme row exposes a `theme` column', row !== null && 'theme' in row);

    // ========================================================================
    banner('2. Catalogue is tier-gated (STARTER)');
    await setTier('acme', 'starter');
    const starter = await listThemes('acme');
    check('GET /tenants/themes → 200', starter.status === 200);
    check('catalogue has 9 themes', starter.body.themes?.length === 9);
    check('the stock green look is offered, named "Default"', starter.body.themes?.find((x: any) => x.id === 'eduscola')?.name === 'Default' && avail(starter.body, 'eduscola'));
    check('the own-colours entry is named "Current theme", not Default', starter.body.themes?.find((x: any) => x.id === 'default')?.name === 'Current theme');
    check('reports the tenant tier', starter.body.tier === 'starter');
    check('default available on starter', avail(starter.body, 'default'));
    check('ocean available on starter', avail(starter.body, 'ocean'));
    check('forest available on starter', avail(starter.body, 'forest'));
    check('sunset LOCKED on starter (professional)', !avail(starter.body, 'sunset'));
    check('midnight LOCKED on starter (professional)', !avail(starter.body, 'midnight'));
    check('premium LOCKED on starter (enterprise)', !avail(starter.body, 'premium'));
    check('vibrant LOCKED on starter (enterprise)', !avail(starter.body, 'vibrant'));
    check('current theme is default', starter.body.current === 'default');

    // ========================================================================
    banner('3. Selecting a locked / unknown theme is refused');
    check('locked theme (midnight on starter) → 403', (await putTheme('acme', 'midnight')).status === 403);
    check('unknown theme id → 400', (await putTheme('acme', 'no-such-theme')).status === 400);
    check('empty theme id → 400', (await putTheme('acme', '')).status === 400);
    check('writing a theme requires a token', (await send('/tenants/theme', { method: 'PUT' })).status === 401);

    // ========================================================================
    banner('4. Selecting an available theme applies its colours (light)');
    const ocean = await putTheme('acme', 'ocean');
    check('PUT ocean → 200', ocean.status === 200);
    check('effective current = ocean', ocean.body.current === 'ocean');
    check('ocean mode is light', ocean.body.mode === 'light');
    const oceanBrand = await getBranding('acme');
    check('branding theme = ocean', oceanBrand.body.branding?.theme === 'ocean');
    check("branding primaryColor = ocean's #0369A1", oceanBrand.body.branding?.primaryColor === '#0369A1');
    check('branding dark = false', oceanBrand.body.branding?.dark === false);
    const oceanPub = await pub('acme');
    check('PUBLIC sign-in reflects ocean colours', oceanPub.body.primaryColor === '#0369A1' && oceanPub.body.theme === 'ocean');
    check('PUBLIC sign-in dark = false', oceanPub.body.dark === false);

    // ========================================================================
    banner('5. Upgrade unlocks more themes; a DARK theme toggles dark mode');
    await setTier('acme', 'professional');
    const pro = await listThemes('acme');
    check('midnight now available on professional', avail(pro.body, 'midnight'));
    check('premium still locked on professional (enterprise)', !avail(pro.body, 'premium'));
    const midnight = await putTheme('acme', 'midnight');
    check('PUT midnight → 200', midnight.status === 200);
    check('midnight mode is dark', midnight.body.mode === 'dark');
    const midBrand = await getBranding('acme');
    check("branding primaryColor = midnight's #6366F1", midBrand.body.branding?.primaryColor === '#6366F1');
    check('dashboard branding dark = true', midBrand.body.branding?.dark === true);
    // The AUTH page is always light: the public sign-in endpoint never reports
    // dark, even when the effective theme is dark (its COLOURS still apply).
    const midPub = await pub('acme');
    check('PUBLIC sign-in dark = false even under a dark theme (auth never dark)', midPub.body.dark === false);
    check('PUBLIC sign-in still carries the dark theme id + colours', midPub.body.theme === 'midnight' && midPub.body.primaryColor === '#6366F1');

    // ========================================================================
    banner('6. Enterprise themes');
    await setTier('acme', 'enterprise');
    check('premium available on enterprise', avail((await listThemes('acme')).body, 'premium'));
    const premium = await putTheme('acme', 'premium');
    check('PUT premium → 200 (dark, gold)', premium.status === 200 && premium.body.mode === 'dark');
    check("branding primaryColor = premium's #A16207", (await getBranding('acme')).body.branding?.primaryColor === '#A16207');

    // ========================================================================
    banner('7. DOWNGRADE clamps a locked theme back to default (read-time)');
    await setTier('acme', 'starter'); // premium (enterprise) is now out of tier
    const downBrand = await getBranding('acme');
    check('downgraded → branding theme clamps to default', downBrand.body.branding?.theme === 'default');
    check('downgraded → dark = false again', downBrand.body.branding?.dark === false);
    check('downgraded → primaryColor back to default #078359', downBrand.body.branding?.primaryColor === '#078359');
    check('downgraded → GET /tenants/themes current = default', (await listThemes('acme')).body.current === 'default');
    check('downgraded → PUBLIC sign-in also default', (await pub('acme')).body.theme === 'default');
    // Re-upgrade restores the previously-chosen theme (the selection is preserved).
    await setTier('acme', 'enterprise');
    check('re-upgrade restores premium (selection preserved, not erased)', (await getBranding('acme')).body.branding?.theme === 'premium');

    // ========================================================================
    banner('8. The DEFAULT theme uses the tenant\'s OWN branding colours');
    await putBranding('acme', { primaryColor: '#1A56DB', secondaryColor: '#0891B2' });
    await putTheme('acme', 'default');
    const def = await getBranding('acme');
    check('default theme → uses the custom primary #1A56DB', def.body.branding?.primaryColor === '#1A56DB');
    check('default theme → dark = false', def.body.branding?.dark === false);
    const forest = await putTheme('acme', 'forest');
    check('a real theme OVERRIDES the custom colour', (await getBranding('acme')).body.branding?.primaryColor === '#15803D');
    check('forest mode reported light', forest.body.mode === 'light');
    check('…while the school\'s OWN colour is still reported as customPrimaryColor', (await getBranding('acme')).body.branding?.customPrimaryColor === '#1A56DB');
    await putTheme('acme', 'default');
    check('switching back to default restores the custom colour', (await getBranding('acme')).body.branding?.primaryColor === '#1A56DB');
    await putTheme('acme', 'eduscola');
    check('eduscola theme → stock green #078359 even with a custom colour set', (await getBranding('acme')).body.branding?.primaryColor === '#078359');
    await putTheme('acme', 'default');
    await putBranding('acme', { primaryColor: null, secondaryColor: null });

    // ========================================================================
    banner('9. Admin-only writes; any member may READ the catalogue');
    check('Teacher can list themes (read)', (await listThemes('acme', 'Teacher')).status === 200);
    check('Teacher CANNOT set a theme', (await putTheme('acme', 'ocean', 'Teacher')).status === 403);

    // ========================================================================
    banner('10. Tenant isolation — acme theme must not appear on globex');
    await setTier('acme', 'enterprise');
    await putTheme('acme', 'vibrant');
    check('globex theme is NOT vibrant', (await pub('globex')).body.theme !== 'vibrant');
    check('globex sign-in is not forced dark by acme', (await pub('globex')).body.dark === false);
  } finally {
    // ALWAYS restore the shared dev DB: themes back to default, colours cleared,
    // and the ORIGINAL tiers (updateSubscription also resets the limit caps to
    // that tier's defaults, which is the tier's own contract).
    await putTheme('acme', 'default').catch(() => undefined);
    await putTheme('globex', 'default').catch(() => undefined);
    await putBranding('acme', { primaryColor: null, secondaryColor: null, logoUrl: null, loginBackground: null }).catch(() => undefined);
    await setTier('acme', origAcmeTier).catch(() => undefined);
    await setTier('globex', origGlobexTier).catch(() => undefined);
  }

  banner('Tenant themes — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ TENANT THEMES E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
