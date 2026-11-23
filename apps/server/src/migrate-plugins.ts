import 'reflect-metadata';
import { ConfigService, Database, LoggerService, MigrationService, RequestContextService, YearSchemaService } from '@eduscola/core';
import { PluginModule } from '@eduscola/contracts';
import healthInternships from '@eduscola/plugin-health-internships';

/* eslint-disable no-console */
/**
 * Apply the pending runtime migrations of PLUGIN-OWNED plugins to every tenant
 * that has them enabled.
 *
 *   DATABASE_URL=… MIGRATOR_DATABASE_URL=… npm run plugins:migrate [-- --dry-run]
 *
 * Most plugins' tables live in the Prisma tenant template, so `prisma:migrate`
 * creates them. A marketplace plugin such as health-internships keeps its tables
 * OUT of that template (they exist only where it is installed), so only its own
 * manifest migrations create them — and since 4104ba5 nothing runs those on an
 * already-enabled plugin: prod runs dev.ts, which no longer migrates at boot, and
 * the marketplace's Update only appears after a version bump. A new migration in
 * such a plugin therefore never reached prod (the health tables of 0006 were
 * missing after a deploy). deploy.sh runs this right after prisma:migrate.
 *
 * Deliberately narrower than PluginRuntime.migrateEnabledForTenant (main.ts): it
 * touches only the plugins listed below, only where they are `enabled` at the
 * version this code registers, and it never changes an installation's status
 * (migrateEnabledForTenant switches a version-mismatched plugin OFF). A mismatch
 * is reported and skipped: that is the marketplace's Update to make.
 *
 * Additive and idempotent (the umzug ledger per tenant + plugin). No .env
 * fallback: the target database must come from the caller's environment. Reads
 * tenants straight from plugin_installations, not listTenants(), which decrypts
 * tenant fields and would need prod's DATA_ENCRYPTION_KEY.
 */
const PLUGIN_OWNED: PluginModule[] = [healthInternships];

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL is required (no default: it decides which database is migrated).');
    process.exit(1);
  }
  const dryRun = process.argv.includes('--dry-run');
  const config = new ConfigService();
  const context = new RequestContextService();
  const db = new Database(config, context);
  const logger = new LoggerService(config, context);
  const migrations = new MigrationService(db, logger);
  const years = new YearSchemaService(db, logger);
  let failed = false;
  try {
    for (const { manifest } of PLUGIN_OWNED) {
      const rows = await db.controlQuery<{ tenant_id: string; installed_version: string | null }>(
        `SELECT i.tenant_id, i.installed_version
           FROM plugin_installations i
           JOIN tenants t ON t.id = i.tenant_id AND t.status = 'active'
          WHERE i.plugin_id = $1 AND i.status = 'enabled'
          ORDER BY i.tenant_id`,
        [manifest.id],
      );
      if (rows.length === 0) console.log(`${manifest.id}: enabled for no tenant`);
      for (const { tenant_id: tenantId, installed_version: installed } of rows) {
        if (installed && installed !== manifest.version) {
          console.log(`! ${manifest.id} → ${tenantId}: installed ${installed}, code ${manifest.version} — skipped (run Update in the marketplace)`);
          continue;
        }
        try {
          const pending = await migrations.pending(tenantId, manifest);
          if (pending.length === 0) {
            console.log(`✓ ${manifest.id} → ${tenantId}: up to date`);
            continue;
          }
          if (dryRun) {
            console.log(`… ${manifest.id} → ${tenantId}: would apply ${pending.join(', ')}`);
            continue;
          }
          const applied = await migrations.up(tenantId, manifest);
          // A year-split tenant needs a new per-year table in each year schema too (no-op otherwise).
          if (applied > 0) await years.syncAll(tenantId);
          console.log(`✓ ${manifest.id} → ${tenantId}: applied ${pending.join(', ')}`);
        } catch (error) {
          failed = true;
          console.error(`✗ ${manifest.id} → ${tenantId}: ${(error as Error).message}`);
        }
      }
    }
  } finally {
    await db.onModuleDestroy();
  }
  if (failed) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
