import { Injectable, Optional } from '@nestjs/common';
import { PluginManifest } from '@eduscola/contracts';
import { LoggerService } from '@eduscola/bus';
import { MigrationService } from './migration.service';
import { YearSchemaService } from '../tenancy/year-schema.service';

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
  constructor(
    private readonly migrations: MigrationService,
    @Optional() private readonly yearSchemas?: YearSchemaService,
    @Optional() private readonly logger?: LoggerService,
  ) {}

  /** Bootstrap the control-plane schema + its tables. Safe to run repeatedly. */
  async runControlPlane(): Promise<void> {
    await this.migrations.upControlPlane();
  }

  /**
   * Apply a plugin's migrations to ONE tenant schema. Called when a plugin is
   * enabled for a tenant, and on upgrade. Idempotent per (tenant, plugin, id).
   */
  async runPluginMigrations(tenantId: string, manifest: PluginManifest): Promise<number> {
    const applied = await this.migrations.up(tenantId, manifest);
    // Migrations run on the base schema (the template). A tenant split into per-year
    // schemas then needs its years brought up to it, or a newly created per-year table
    // would exist in the base only. Additive and a no-op for an unsplit tenant. Best-effort:
    // the migration itself is committed and reads still resolve through the base (the year
    // tables are INHERITS children), so a failed sync is logged, never turned into a failed
    // activation; the next boot sync (main.ts) retries it.
    if (applied > 0 && this.yearSchemas) {
      try {
        await this.yearSchemas.syncAll(tenantId);
      } catch (err) {
        this.logger?.forComponent('migrations').warn('year schema sync after plugin migration failed', {
          tenantId, plugin: manifest.id, error: (err as Error).message,
        });
      }
    }
    return applied;
  }
}
