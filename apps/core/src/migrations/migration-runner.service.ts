import { Injectable } from '@nestjs/common';
import { PluginManifest } from '@eduscola/contracts';
import { Database } from '../database/database.service';
import { LoggerService } from '@eduscola/bus';
import { CONTROL_PLANE_MIGRATIONS } from './control-plane.migrations';

const CONTROL_SCOPE = '__control__';
const CORE_PLUGIN = '__core__';

/**
 * The migration runner — the answer to schema-per-tenant's hardest operational
 * problem (migration fan-out across N tenants × M plugins). Every migration is:
 *   - idempotent  : recorded in migration_ledger; already-applied ones are skipped
 *   - scoped      : control-plane migrations vs per-(tenant, plugin) migrations
 *   - resumable   : a crash mid-run re-runs only the unapplied tail
 */
@Injectable()
export class MigrationRunner {
  private readonly log;

  constructor(
    private readonly db: Database,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('migration-runner');
  }

  /** Bootstrap the control-plane schema + its tables. Safe to run repeatedly. */
  async runControlPlane(): Promise<void> {
    await this.db.withClient(async (client) => {
      await client.query(`CREATE SCHEMA IF NOT EXISTS "${this.db.controlSchema}"`);
      await client.query(`SET search_path TO "${this.db.controlSchema}"`);
      // The ledger must exist before we can consult it (bootstrap chicken-and-egg).
      await client.query(`CREATE TABLE IF NOT EXISTS migration_ledger (
        scope TEXT NOT NULL, plugin_id TEXT NOT NULL, migration_id TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (scope, plugin_id, migration_id));`);

      for (const mig of CONTROL_PLANE_MIGRATIONS) {
        const applied = await client.query(
          `SELECT 1 FROM migration_ledger WHERE scope=$1 AND plugin_id=$2 AND migration_id=$3`,
          [CONTROL_SCOPE, CORE_PLUGIN, mig.id],
        );
        if ((applied.rowCount ?? 0) > 0) continue;
        await client.query(mig.up);
        await client.query(
          `INSERT INTO migration_ledger (scope, plugin_id, migration_id) VALUES ($1,$2,$3)`,
          [CONTROL_SCOPE, CORE_PLUGIN, mig.id],
        );
        this.log.info('control-plane migration applied', { migration: mig.id });
      }
    });
  }

  /**
   * Apply a plugin's migrations to ONE tenant schema. Called when a plugin is
   * enabled for a tenant, and on upgrade. Idempotent per (tenant, plugin, id).
   */
  async runPluginMigrations(tenantId: string, manifest: PluginManifest): Promise<number> {
    let applied = 0;
    await this.db.withTenantTx(tenantId, async (client) => {
      for (const mig of manifest.migrations) {
        const seen = await client.query(
          `SELECT 1 FROM migration_ledger WHERE scope=$1 AND plugin_id=$2 AND migration_id=$3`,
          [tenantId, manifest.id, mig.id],
        );
        if ((seen.rowCount ?? 0) > 0) continue;
        await client.query(mig.up);
        await client.query(
          `INSERT INTO migration_ledger (scope, plugin_id, migration_id) VALUES ($1,$2,$3)`,
          [tenantId, manifest.id, mig.id],
        );
        applied++;
        this.log.info('plugin migration applied', {
          tenantId,
          plugin: manifest.id,
          migration: mig.id,
        });
      }
    });
    return applied;
  }
}
