import { Injectable } from '@nestjs/common';
import { PluginManifest } from '@eduscola/contracts';
import { LoggerService } from '@eduscola/bus';
import { MigrationService } from './migration.service';

/**
 * The migration runner — the answer to schema-per-tenant's hardest operational
 * problem (migration fan-out across N tenants × M plugins). Every migration is:
 *   - idempotent  : recorded in migration_ledger; already-applied ones are skipped
 *   - scoped      : control-plane migrations vs per-(tenant, plugin) migrations
 *   - resumable   : a crash mid-run re-runs only the unapplied tail
 *
 * Since the umzug integration this class is a thin façade kept for API
 * stability: the engine (ordering, ledger storage, rollback, pending/executed
 * introspection) is MigrationService. Same ledger, same semantics.
 */
@Injectable()
export class MigrationRunner {
  private readonly log;

  constructor(
    private readonly migrations: MigrationService,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('migration-runner');
  }

  /** Bootstrap the control-plane schema + its tables. Safe to run repeatedly. */
  async runControlPlane(): Promise<void> {
    await this.migrations.upControlPlane();
  }

  /**
   * Apply a plugin's migrations to ONE tenant schema. Called when a plugin is
   * enabled for a tenant, and on upgrade. Idempotent per (tenant, plugin, id).
   */
  async runPluginMigrations(tenantId: string, manifest: PluginManifest): Promise<number> {
    return this.migrations.up(tenantId, manifest);
  }
}
