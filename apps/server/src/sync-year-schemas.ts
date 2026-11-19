import 'reflect-metadata';
import { ConfigService, Database, LoggerService, RequestContextService, YearSchemaService } from '@eduscola/core';

/* eslint-disable no-console */
/**
 * Bring every registered per-year schema up to its tenant's base template.
 *
 *   DATABASE_URL=… MIGRATOR_DATABASE_URL=… npm run years:sync
 *
 * `prisma:migrate` only migrates the base `t_<tenant>` schemas. On a tenant split into
 * year schemas (docs/architecture/year-schemas.md), a migration that adds a PER-YEAR table
 * also needs that table in every `t_<tenant>_y<N>`, or rows written through the base land
 * where the year view never sees them. main.ts does this at boot, but prod runs dev.ts,
 * which does not, so deploy.sh calls this right after migrating prod and BEFORE the restart.
 *
 * Additive and idempotent; a no-op for a database with no split tenant. No .env fallback:
 * the database it targets must come from the caller's environment. Reads tenant ids
 * straight from `tenant_year_schemas`, NOT `listTenants()`, which decrypts tenant fields and
 * would need the prod DATA_ENCRYPTION_KEY.
 */
async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL is required (no default: it decides which database is synced).');
    process.exit(1);
  }
  const config = new ConfigService();
  const context = new RequestContextService();
  const db = new Database(config, context);
  const years = new YearSchemaService(db, new LoggerService(config, context));
  try {
    const tenants = await db.controlQuery<{ tenant_id: string }>(
      `SELECT DISTINCT tenant_id FROM tenant_year_schemas WHERE status = 'active' ORDER BY tenant_id`,
    );
    if (tenants.length === 0) console.log('No tenant is split into year schemas.');
    for (const { tenant_id } of tenants) {
      await years.syncAll(tenant_id);
      console.log(`✓ year schemas synced → ${tenant_id}`);
    }
  } finally {
    await db.onModuleDestroy();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
