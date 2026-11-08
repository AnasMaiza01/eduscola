import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  PlatformModule,
  loadDotenv,
  MigrationRunner,
  MigrationService,
  ProvisioningService,
  ControlPlaneRepo,
  Database,
} from '@eduscola/core';
import { validateManifest, PluginManifest } from '@eduscola/contracts';

/* eslint-disable no-console */
/**
 * Umzug migration management end-to-end suite.
 *
 * Proves the umzug-backed MigrationService across a tenant schema: pending()/
 * executed() introspection, up() ordering + idempotency, down() rollback with
 * ledger unlogging, the loud failure on migrations without down SQL, and that
 * the legacy MigrationRunner façade shares the exact same ledger history.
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

function manifest(raw: Record<string, unknown>): PluginManifest {
  const v = validateManifest(raw);
  if (!v.valid || !v.manifest) throw new Error(`test manifest invalid: ${v.errors.join('; ')}`);
  return v.manifest;
}

const TENANT = 'miglab';

const LAB = manifest({
  id: 'mig-lab',
  name: 'Migration Lab',
  version: '1.0.0',
  data: { namespace: 'mig_lab' },
  entitlement: 'mig-lab',
  migrations: [
    {
      id: '0001_create_thing',
      up: `CREATE TABLE IF NOT EXISTS mig_lab__thing (id BIGSERIAL PRIMARY KEY, a TEXT NOT NULL);`,
      down: `DROP TABLE IF EXISTS mig_lab__thing;`,
    },
    {
      id: '0002_add_b',
      up: `ALTER TABLE mig_lab__thing ADD COLUMN IF NOT EXISTS b TEXT;`,
      down: `ALTER TABLE mig_lab__thing DROP COLUMN IF EXISTS b;`,
    },
  ],
});

const NO_DOWN = manifest({
  id: 'mig-nodown',
  name: 'Migration Without Down',
  version: '1.0.0',
  data: { namespace: 'mig_nodown' },
  entitlement: 'mig-nodown',
  migrations: [
    { id: '0001_create', up: `CREATE TABLE IF NOT EXISTS mig_nodown__t (id BIGSERIAL PRIMARY KEY);` },
  ],
});

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const app = await NestFactory.create(TestBackendModule, { logger: false });
  await app.init();
  const runner = app.get(MigrationRunner);
  const migrations = app.get(MigrationService);
  const provisioning = app.get(ProvisioningService);
  const repo = app.get(ControlPlaneRepo);
  const db = app.get(Database);

  await runner.runControlPlane();
  if (await repo.getTenant(TENANT)) await provisioning.deprovisionTenant(TENANT); // clean slate
  await provisioning.provisionTenant(TENANT, 'Migration Lab School');

  const columnsOfThing = async () =>
    (
      await db.tenantQueryForTenant<{ column_name: string }>(
        TENANT,
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = 'mig_lab__thing' ORDER BY ordinal_position`,
      )
    ).map((r) => r.column_name);

  banner('pending() / executed() introspection');
  check('all migrations pending before up()',
    JSON.stringify(await migrations.pending(TENANT, LAB)) === JSON.stringify(['0001_create_thing', '0002_add_b']));
  check('nothing executed before up()', (await migrations.executed(TENANT, LAB)).length === 0);

  banner('up(): ordered apply + idempotency');
  const applied = await migrations.up(TENANT, LAB);
  check('up() applies both migrations in order', applied === 2);
  check('table exists with both columns', JSON.stringify(await columnsOfThing()) === JSON.stringify(['id', 'a', 'b']));
  check('nothing pending after up()', (await migrations.pending(TENANT, LAB)).length === 0);
  check('executed() lists both, in order',
    JSON.stringify(await migrations.executed(TENANT, LAB)) === JSON.stringify(['0001_create_thing', '0002_add_b']));
  check('up() again is a no-op (idempotent)', (await migrations.up(TENANT, LAB)) === 0);

  banner('Ledger compatibility (umzug ⇄ legacy runner share one history)');
  const ledger = await db.controlQuery<{ migration_id: string }>(
    `SELECT migration_id FROM migration_ledger WHERE scope=$1 AND plugin_id=$2 ORDER BY applied_at, migration_id`,
    [TENANT, LAB.id],
  );
  check('migration_ledger rows match executed()',
    JSON.stringify(ledger.map((r) => r.migration_id)) === JSON.stringify(['0001_create_thing', '0002_add_b']));
  check('legacy MigrationRunner.runPluginMigrations sees nothing to do',
    (await runner.runPluginMigrations(TENANT, LAB)) === 0);

  banner('down(): emergency rollback');
  const reverted = await migrations.down(TENANT, LAB);
  check('down() reverts exactly the LAST migration', JSON.stringify(reverted) === JSON.stringify(['0002_add_b']));
  check('column b is gone after rollback', JSON.stringify(await columnsOfThing()) === JSON.stringify(['id', 'a']));
  check('rolled-back migration is pending again',
    JSON.stringify(await migrations.pending(TENANT, LAB)) === JSON.stringify(['0002_add_b']));
  check('up() re-applies the rolled-back migration', (await migrations.up(TENANT, LAB)) === 1);

  banner('down() without down SQL fails loudly and atomically');
  await migrations.up(TENANT, NO_DOWN);
  let downErr = '';
  try {
    await migrations.down(TENANT, NO_DOWN);
  } catch (err) {
    downErr = (err as Error).message;
  }
  check('down() throws a clear error when no down SQL is declared', downErr.includes('declares no down SQL'));
  check('failed down() left the ledger intact (transactional)',
    JSON.stringify(await migrations.executed(TENANT, NO_DOWN)) === JSON.stringify(['0001_create']));

  banner('Control plane via umzug');
  check('upControlPlane() is idempotent over existing history', (await migrations.upControlPlane()) === 0);

  await provisioning.deprovisionTenant(TENANT);
  check('scratch tenant deprovisioned (ledger cleared)',
    (await db.controlQuery(`SELECT 1 FROM migration_ledger WHERE scope=$1`, [TENANT])).length === 0);

  await app.close();
  const allPass = Object.values(results).every(Boolean);
  console.log(`\n${allPass ? '✅ MIGRATIONS E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
