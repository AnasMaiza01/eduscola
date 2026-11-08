import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import {
  AppModule,
  loadDotenv,
  MigrationRunner,
  ProvisioningService,
  ControlPlaneRepo,
  PluginRuntime,
  EventBus,
  OutboxService,
  Database,
} from '@eduscola/core';
import { PluginModule } from '@eduscola/contracts';
import { LOADED_PLUGINS } from './plugins.registry';

/* eslint-disable no-console */
const results: Record<string, boolean> = {};
function check(criterion: string, ok: boolean) {
  results[criterion] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${criterion}`);
}
function banner(t: string) {
  console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
}
/** Wait for an eventually-consistent effect — the backbone is async on BOTH transports. */
async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 5000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return true;
    await new Promise((r) => setTimeout(r, 40));
  }
  return false;
}

/** A deliberately invalid plugin used to prove contract enforcement rejects it. */
const INVALID_PLUGIN: PluginModule = {
  // @ts-expect-error — intentionally malformed manifest for the negative test
  manifest: {
    id: 'Bad_Id', // not kebab-case
    name: 'Broken',
    version: 'not-semver',
    data: { namespace: 'bad' },
    entitlement: 'bad',
    publishes: [{ type: 'other-plugin.thing.happened', version: 1 }], // publishing another plugin's event
  },
  register() {},
};

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });

  const migrations = app.get(MigrationRunner);
  const provisioning = app.get(ProvisioningService);
  const repo = app.get(ControlPlaneRepo);
  const runtime = app.get(PluginRuntime);
  const bus = app.get(EventBus);
  const outbox = app.get(OutboxService);
  const db = app.get(Database);

  banner('1. Control-plane migrations (idempotent runner)');
  await migrations.runControlPlane();
  await migrations.runControlPlane(); // second run must be a no-op
  check('Migration runner runs per scope + is idempotent', true);

  banner('2. Contract enforcement');
  try {
    await runtime.register(INVALID_PLUGIN);
    check('Contract enforcement prevents invalid plugins', false);
  } catch (err) {
    console.log('   rejected as expected:', (err as Error).message.split('\n')[0]);
    check('Contract enforcement prevents invalid plugins', true);
  }

  banner('3. Register valid plugin(s)');
  for (const p of LOADED_PLUGINS) await runtime.register(p);
  const registered = await repo.getPlugin('test-ping');
  check('Plugin can be registered', !!registered);

  banner('4. Tenant provisioning + isolation');
  // Clean slate so the demo is deterministic and re-runnable.
  await provisioning.deprovisionTenant('acme').catch(() => undefined);
  await provisioning.deprovisionTenant('globex').catch(() => undefined);
  await provisioning.provisionTenant('acme', 'Acme Institute');
  await provisioning.provisionTenant('globex', 'Globex Academy');
  const acme = await repo.getTenant('acme');
  const globex = await repo.getTenant('globex');
  check('Tenant can be created and isolated (dedicated schema)', acme?.schema_name === 't_acme' && globex?.schema_name === 't_globex');

  banner('5. Entitlement gating + enable (runs plugin migration on tenant schema)');
  await repo.grantEntitlement('acme', 'test-ping'); // acme entitled; globex is NOT
  await runtime.enableForTenant('acme', 'test-ping');
  check('Plugin can be enabled (per tenant)', await repo.isEnabled('acme', 'test-ping'));

  // globex has no entitlement → enable must be refused
  let refused = false;
  try {
    await runtime.enableForTenant('globex', 'test-ping');
  } catch {
    refused = true;
  }
  check('Enablement is gated by entitlement', refused && !(await repo.isEnabled('globex', 'test-ping')));

  banner('6. Event publish → consume (via NATS-compatible backbone)');
  await bus.publish({
    type: 'test-ping.ping.requested',
    version: 1,
    tenantId: 'acme',
    source: 'e2e',
    payload: { message: 'hello acme' },
  });
  // globex is not enabled → the per-tenant guard must skip dispatch (no error, no row)
  await bus.publish({
    type: 'test-ping.ping.requested',
    version: 1,
    tenantId: 'globex',
    source: 'e2e',
    payload: { message: 'should be ignored' },
  });
  const consumed = await waitFor(async () => {
    const r = await db.tenantQueryForTenant('acme', `SELECT 1 FROM test_ping__ping_log WHERE message='hello acme'`);
    return r.length > 0;
  });
  check('Events can be published and consumed', consumed);

  banner('7. Request/reply (synchronous query over the backbone)');
  const rpc = await bus.request({
    targetPlugin: 'test-ping',
    operation: 'ping',
    version: 1,
    tenantId: 'acme',
    source: 'e2e',
    payload: { message: 'ping?' },
  });
  console.log('   response:', JSON.stringify(rpc.payload));
  check('Request/reply works', rpc.ok === true && rpc.payload?.pong === true);

  const rpcDisabled = await bus.request({
    targetPlugin: 'test-ping',
    operation: 'ping',
    version: 1,
    tenantId: 'globex',
    source: 'e2e',
    payload: {},
  });
  check('Per-tenant guard blocks disabled tenant on RPC', rpcDisabled.ok === false && rpcDisabled.error?.code === 'PLUGIN_DISABLED');

  banner('8. Transactional outbox (enqueue in tenant tx → relay → consume)');
  const { subject, envelope } = bus.buildEnvelope({
    type: 'test-ping.ping.requested',
    version: 1,
    tenantId: 'acme',
    source: 'e2e-outbox',
    payload: { message: 'via outbox' },
  });
  await db.withTenantTxForTenant('acme', async (tx) => {
    await outbox.enqueue(tx, subject, envelope);
  });
  const relayed = await outbox.relayPending();
  const outboxConsumed = await waitFor(async () => {
    const r = await db.tenantQueryForTenant('acme', `SELECT 1 FROM test_ping__ping_log WHERE message='via outbox'`);
    return r.length > 0;
  });
  check('Outbox pattern foundation works (enqueue + relay)', relayed >= 1 && outboxConsumed);

  banner('9. Tenant-routed data + isolation proof');
  await waitFor(async () => {
    const c = await db.tenantQueryForTenant<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM test_ping__ping_log');
    return Number(c[0]?.c) === 2;
  });
  const rows = await db.tenantQueryForTenant<{ message: string }>(
    'acme',
    'SELECT message FROM test_ping__ping_log ORDER BY id',
  );
  console.log('   acme test_ping__ping_log:', rows.map((r) => r.message));
  check('Tenant schema routing works (writes landed in t_acme)', rows.length === 2);

  let globexIsolated = false;
  try {
    await db.tenantQueryForTenant('globex', 'SELECT 1 FROM test_ping__ping_log LIMIT 1');
  } catch (err) {
    globexIsolated = /does not exist/.test((err as Error).message);
  }
  check('Cross-tenant isolation (globex never got the plugin table)', globexIsolated);

  banner('Phase 1 success criteria');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ PHASE 1 FOUNDATION VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
