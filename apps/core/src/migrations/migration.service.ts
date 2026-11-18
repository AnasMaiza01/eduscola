import { Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';
import { Umzug, UmzugStorage } from 'umzug';
import { ALL_YEARS, PluginManifest, PluginMigration } from '@eduscola/contracts';
import { LoggerService } from '@eduscola/bus';
import { Database } from '../database/database.service';
import { quoteSqlIdentifier } from '../database/sql-identifiers';
import { CONTROL_PLANE_MIGRATIONS } from './control-plane.migrations';

const CONTROL_SCOPE = '__control__';
const CORE_PLUGIN = '__core__';

/** The context umzug hands every migration function: a live pg client. */
interface MigrationContext {
  client: { query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> };
}

/**
 * Umzug storage backed by the EXISTING control-plane migration_ledger — same
 * table, same (scope, plugin_id, migration_id) key, so umzug and the legacy
 * runner see one shared history. `migration_ledger` is deliberately referenced
 * unqualified: inside a tenant transaction the search_path is
 * "<tenant>, <control>", which resolves it to the control-plane table exactly
 * as the legacy runner did.
 */
class LedgerStorage implements UmzugStorage<MigrationContext> {
  constructor(
    private readonly scope: string,
    private readonly pluginId: string,
  ) {}

  async logMigration({ name, context }: { name: string; context?: MigrationContext }): Promise<void> {
    await context!.client.query(
      `INSERT INTO migration_ledger (scope, plugin_id, migration_id) VALUES ($1,$2,$3)
       ON CONFLICT DO NOTHING`,
      [this.scope, this.pluginId, name],
    );
  }

  async unlogMigration({ name, context }: { name: string; context?: MigrationContext }): Promise<void> {
    await context!.client.query(
      `DELETE FROM migration_ledger WHERE scope=$1 AND plugin_id=$2 AND migration_id=$3`,
      [this.scope, this.pluginId, name],
    );
  }

  async executed({ context }: { context?: MigrationContext }): Promise<string[]> {
    const res = await context!.client.query<{ migration_id: string }>(
      `SELECT migration_id FROM migration_ledger
        WHERE scope=$1 AND plugin_id=$2 ORDER BY applied_at, migration_id`,
      [this.scope, this.pluginId],
    );
    return res.rows.map((r) => r.migration_id);
  }
}

/**
 * Standardized migration management on umzug — the engine underneath
 * MigrationRunner (which keeps its public API for all existing callers).
 *
 * Adds what the hand-rolled runner never had:
 *   up()       run pending migrations (control plane, or one tenant × plugin)
 *   down()     roll back the last applied migration (needs `down` SQL)
 *   pending()  list not-yet-applied migration ids
 *   executed() list applied migration ids
 *
 * Everything runs inside the same transactional / search_path discipline as
 * before: tenant migrations inside withTenantTx (schema pinned), control-plane
 * migrations on a client pinned to the control schema.
 */
@Injectable()
export class MigrationService {
  private readonly log;

  constructor(
    private readonly db: Database,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('migration-service');
  }

  // --- umzug assembly --------------------------------------------------------

  private buildUmzug(
    defs: PluginMigration[],
    scope: string,
    pluginId: string,
    query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>,
  ): Umzug<MigrationContext> {
    return new Umzug<MigrationContext>({
      migrations: defs.map((m) => ({
        name: m.id,
        up: async ({ context }: { context: MigrationContext }) => {
          await context.client.query(m.up);
        },
        down: async ({ context }: { context: MigrationContext }) => {
          if (!m.down) {
            throw new Error(`migration "${m.id}" of "${pluginId}" declares no down SQL — cannot roll back`);
          }
          await context.client.query(m.down);
        },
      })),
      context: {
        client: {
          query: async <T = Record<string, unknown>>(sql: string, params?: unknown[]) => ({
            rows: await query<T>(sql, params),
          }),
        },
      },
      storage: new LedgerStorage(scope, pluginId),
      logger: undefined, // we log ourselves, through the platform logger
    });
  }

  /** Run fn with a client whose search_path is pinned to the control schema. */
  private withControlClient<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.db.withClient(async (client) => {
      await client.query(`CREATE SCHEMA IF NOT EXISTS ${quoteSqlIdentifier(this.db.controlSchema)}`);
      await this.db.grantSchemaUsageToApp(client, this.db.controlSchema);
      await this.db.setControlSearchPath(client);
      // The ledger must exist before umzug can consult it (bootstrap chicken-and-egg).
      await this.db.queryControlClient(client, `CREATE TABLE IF NOT EXISTS migration_ledger (
        scope TEXT NOT NULL, plugin_id TEXT NOT NULL, migration_id TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (scope, plugin_id, migration_id));`);
      return fn(client);
    });
  }

  // --- control plane -----------------------------------------------------------

  /** Bring the control-plane schema up to date. Safe to run repeatedly. */
  async upControlPlane(): Promise<number> {
    return this.withControlClient(async (client) => {
      const umzug = this.buildUmzug(
        CONTROL_PLANE_MIGRATIONS,
        CONTROL_SCOPE,
        CORE_PLUGIN,
        (sql, params = []) => this.db.queryControlClient(client, sql, params),
      );
      const applied = await umzug.up();
      for (const m of applied) this.log.info('control-plane migration applied', { migration: m.name });
      return applied.length;
    });
  }

  // --- tenant × plugin -----------------------------------------------------------

  /**
   * Apply a plugin's pending migrations to ONE tenant schema (transactional).
   *
   * Every tenant migration runs against the tenant's BASE schema alone (ALL_YEARS):
   * the base is the template the year schemas are derived from (YearSchemaService),
   * never a year schema. Without the pin, a tenant split into per-year schemas got
   * `search_path = "<active year>", "<base>"`, so unqualified DDL targeted the year
   * schema — "permission denied for schema t_<tenant>_y<id>" on activation (feedback #610).
   */
  async up(tenantId: string, manifest: PluginManifest): Promise<number> {
    return this.db.withTenantDdlTx(tenantId, async (tx) => {
      const umzug = this.buildUmzug(
        manifest.migrations, tenantId, manifest.id,
        (sql, params = []) => tx.query(sql, params),
      );
      const applied = await umzug.up();
      for (const m of applied) {
        this.log.info('plugin migration applied', { tenantId, plugin: manifest.id, migration: m.name });
      }
      return applied.length;
    });
  }

  /** EMERGENCY rollback of the most recent applied migration (requires down SQL). */
  async down(tenantId: string, manifest: PluginManifest): Promise<string[]> {
    return this.db.withTenantDdlTx(tenantId, async (tx) => {
      const umzug = this.buildUmzug(
        manifest.migrations, tenantId, manifest.id,
        (sql, params = []) => tx.query(sql, params),
      );
      const reverted = await umzug.down();
      for (const m of reverted) {
        this.log.warn('plugin migration ROLLED BACK', { tenantId, plugin: manifest.id, migration: m.name });
      }
      return reverted.map((m) => m.name);
    });
  }

  /** Migration ids of `manifest` not yet applied to this tenant. */
  async pending(tenantId: string, manifest: PluginManifest): Promise<string[]> {
    return this.db.withTenantTxForTenant(tenantId, async (tx) => {
      const umzug = this.buildUmzug(
        manifest.migrations, tenantId, manifest.id,
        (sql, params = []) => tx.query(sql, params),
      );
      return (await umzug.pending()).map((m) => m.name);
    }, ALL_YEARS);
  }

  /** Migration ids of `manifest` already applied to this tenant. */
  async executed(tenantId: string, manifest: PluginManifest): Promise<string[]> {
    return this.db.withTenantTxForTenant(tenantId, async (tx) => {
      const umzug = this.buildUmzug(
        manifest.migrations, tenantId, manifest.id,
        (sql, params = []) => tx.query(sql, params),
      );
      return (await umzug.executed()).map((m) => m.name);
    }, ALL_YEARS);
  }
}
