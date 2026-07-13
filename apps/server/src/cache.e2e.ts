import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  PlatformModule,
  loadDotenv,
  MigrationRunner,
  ProvisioningService,
  ControlPlaneRepo,
  TenantCacheService,
  TenantSettingsService,
  EventBus,
} from '@eduscola/core';

/* eslint-disable no-console */
/**
 * Tenant metadata cache + tenant settings end-to-end suite.
 *
 * Proves the node-cache layer in front of the control-plane RPCs: read-through
 * caching (getSubscription/checkFeature/tenant config), write-triggered
 * invalidation (updateSubscription/updateTenantBranding), tenant-scoped
 * flushes, the never-cache-null rule, a hot-path hit-ratio benchmark, and the
 * nestjs-config-backed TenantSettingsService defaults/overrides merge.
 */
@Module({ imports: [PlatformModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
function check(criterion: string, ok: boolean) {
  results[criterion] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${criterion}`);
}
function banner(t: string) {
  console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const app = await NestFactory.create(TestBackendModule, { logger: false });
  await app.init(); // run lifecycle hooks → ControlPlaneRpc registers its responders
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const cache = app.get(TenantCacheService);
  const settings = app.get(TenantSettingsService);
  const bus = app.get(EventBus);

  await app.get(MigrationRunner).runControlPlane();
  if (!(await repo.getTenant('acme'))) await provisioning.provisionTenant('acme', 'Acme Institute');
  // Remember the tier the shared dev tenant ACTUALLY has and restore it at the
  // end — leaving acme downgraded breaks the live app's enterprise features
  // (feedback widget, portals) until someone notices.
  const originalTier = (await repo.getTenant('acme'))!.subscription_tier ?? 'starter';
  await repo.updateSubscription('acme', 'starter');
  cache.flushAll();

  const rpc = (operation: string, tenantId: string, payload: Record<string, unknown> = {}) =>
    bus.request({ targetPlugin: 'core', operation, version: 1, tenantId, source: 'cache-e2e', payload });

  banner('Read-through caching (getSubscription / checkFeature)');
  const s0 = cache.stats();
  const sub1 = await rpc('getSubscription', 'acme');
  const sub2 = await rpc('getSubscription', 'acme');
  const s1 = cache.stats();
  check('getSubscription #1 ok over the bus', sub1.ok === true);
  check('first read is a MISS (fetched from DB)', s1.misses === s0.misses + 1);
  check('second read is a HIT (no DB round-trip)', s1.hits === s0.hits + 1);
  check(
    'both reads return the identical subscription',
    JSON.stringify(sub1.payload) === JSON.stringify(sub2.payload),
  );
  await rpc('checkFeature', 'acme', { feature: 'grades' });
  const f2 = await rpc('checkFeature', 'acme', { feature: 'grades' });
  const s2 = cache.stats();
  check('checkFeature verdict is cached per feature', s2.hits === s1.hits + 1 && f2.ok === true);

  banner('Write-triggered invalidation');
  const up = await rpc('updateSubscription', 'acme', { tier: 'professional' });
  const after = await rpc('getSubscription', 'acme');
  check('updateSubscription succeeds', up.ok === true);
  check(
    'read AFTER update sees the new tier immediately (cache invalidated)',
    (after.payload as { subscription?: { tier?: string } }).subscription?.tier === 'professional',
  );
  const brandBefore = await rpc('getTenantBranding', 'acme');
  await rpc('updateTenantBranding', 'acme', { logoUrl: 'data:image/png;base64,CACHEE2E' });
  const brandAfter = await rpc('getTenantBranding', 'acme');
  check(
    'branding read AFTER update sees the new logo immediately',
    (brandAfter.payload as { tenant?: { logo_url?: string } }).tenant?.logo_url === 'data:image/png;base64,CACHEE2E' &&
      brandBefore.ok === true,
  );
  await rpc('updateTenantBranding', 'acme', { logoUrl: null }); // restore
  await repo.updateSubscription('acme', 'starter'); // baseline for the benchmark below
  cache.invalidateAll('acme');

  banner('Tenant-scoped flush + never-cache-null');
  await cache.getOrSet('acme', 'probe', 60, async () => 'A');
  await cache.getOrSet('globex', 'probe', 60, async () => 'B');
  cache.invalidateAll('acme');
  let acmeRefetched = false;
  const acmeAgain = await cache.getOrSet('acme', 'probe', 60, async () => {
    acmeRefetched = true;
    return 'A2';
  });
  let globexRefetched = false;
  const globexAgain = await cache.getOrSet('globex', 'probe', 60, async () => {
    globexRefetched = true;
    return 'B2';
  });
  check('invalidateAll(acme) evicts acme entries', acmeRefetched && acmeAgain === 'A2');
  check('invalidateAll(acme) does NOT touch globex entries', !globexRefetched && globexAgain === 'B');
  const ghost1 = await rpc('getTenantById', 'platform', { id: 'no_such_tenant' });
  const missesBefore = cache.stats().misses;
  await rpc('getTenantById', 'platform', { id: 'no_such_tenant' });
  check(
    'a null tenant row is never cached (second lookup misses again)',
    (ghost1.payload as { tenant: unknown }).tenant === null && cache.stats().misses === missesBefore + 1,
  );

  banner('Hot-path benchmark (50 getSubscription calls)');
  cache.flushAll();
  const t0 = process.hrtime.bigint();
  await rpc('getSubscription', 'acme');
  const coldMs = Number(process.hrtime.bigint() - t0) / 1e6;
  const t1 = process.hrtime.bigint();
  for (let i = 0; i < 49; i++) await rpc('getSubscription', 'acme');
  const warmAvgMs = Number(process.hrtime.bigint() - t1) / 1e6 / 49;
  const stats = cache.stats();
  console.log(
    `  cold(read-through): ${coldMs.toFixed(2)}ms · warm avg: ${warmAvgMs.toFixed(3)}ms · ` +
      `hits=${stats.hits} misses=${stats.misses} hitRatio=${(stats.hitRatio * 100).toFixed(1)}%`,
  );
  check('cache hit ratio > 80% on the hot path', stats.hitRatio > 0.8);
  check('cached reads are faster than the cold read', warmAvgMs < coldMs);

  banner('Tenant settings (nestjs-config: YAML defaults + overrides)');
  check('defaults come from config/tenant-defaults.yml (UTC/en)',
    settings.defaults().timezone === 'UTC' && settings.defaults().locale === 'en');
  check('unknown tenant code → defaults only', settings.timezoneFor('acme') === 'UTC');
  const fake = new TenantSettingsService({
    get: (key: string) =>
      key === 'tenant-config.defaults'
        ? { timezone: 'UTC', locale: 'en' }
        : key === 'tenant-config.overrides'
          ? { sunrise_academy: { timezone: 'America/New_York' } }
          : undefined,
  } as never);
  check(
    'per-tenant override merges over defaults',
    fake.timezoneFor('sunrise_academy') === 'America/New_York' && fake.settingsFor('sunrise_academy').locale === 'en',
  );

  await repo.updateSubscription('acme', originalTier); // leave the dev tenant as we found it
  await app.close();
  const allPass = Object.values(results).every(Boolean);
  console.log(`\n${allPass ? '✅ CACHE E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
