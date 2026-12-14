import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import PgPool from 'pg-pool';
import { ConfigService, recordDbQuery, RequestContextService } from '@eduscola/bus';
import { ALL_YEARS, isYearId } from '@eduscola/contracts';
import { Client } from 'pg';
import { YearSchemaRegistry } from './year-schema.registry';
import { quoteSqlIdentifier } from './sql-identifiers';

const TENANT_ID_RE = /^[a-z][a-z0-9_]{0,40}$/;
const SCHEMA_NAME_RE = /^[a-z][a-z0-9_]{0,62}$/;

export interface TenantTransaction {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  inYear<T>(yearId: string, fn: () => Promise<T>): Promise<T>;
}

/**
 * Low-level Postgres access for the platform. Owns the single pool and encodes
 * the schema-per-tenant routing primitive: every tenant query runs with
 * `search_path` pinned to that tenant's schema, so a tenant physically cannot
 * read another tenant's tables through this layer.
 */
@Injectable()
export class Database implements OnModuleDestroy {
  private readonly pool: Pool;
  /** Schema-owner pool for DDL (MIGRATOR_DATABASE_URL); the app pool when that is unset. */
  private readonly ddlPool: Pool;
  /**
   * Year-routing lookups only (YearSchemaRegistry). A tenant query resolves its year schema
   * WHILE it holds a client, so these reads must never queue behind the pool that client came
   * from: ten concurrent tenant queries each holding one and waiting for an eleventh is a
   * deadlock that never clears. Lazy, so it opens nothing when YEAR_SCHEMAS is off.
   */
  private readonly routingPool: Pool;
  private appRoleName?: Promise<string>;
  private readonly tenantPools = new Map<string, PgPool<Client>>();
  private readonly tenantPoolingEnabled: boolean;
  private readonly tenantPoolMax: number;
  private readonly connectionString: string;
  readonly controlSchema: string;
  /** Which schema holds a split tenant's per-year tables (null = tenant not split). */
  readonly yearSchemas: YearSchemaRegistry;

  constructor(
    config: ConfigService,
    private readonly context: RequestContextService,
  ) {
    this.connectionString = config.databaseUrl;
    this.pool = new Pool({ connectionString: this.connectionString, max: 10 });
    this.ddlPool = config.migratorDatabaseUrl
      ? new Pool({ connectionString: config.migratorDatabaseUrl, max: 5 })
      : this.pool;
    this.tenantPoolingEnabled = (process.env.TENANT_POOLING ?? '').toLowerCase() === 'true';
    this.tenantPoolMax = Math.max(1, Number(process.env.TENANT_POOL_MAX ?? 5) || 5);
    this.controlSchema = config.controlPlaneSchema;
    this.validateSchemaName(this.controlSchema);
    this.routingPool = new Pool({ connectionString: this.connectionString, max: 2 });
    this.yearSchemas = new YearSchemaRegistry(
      config.yearSchemas,
      (sql, params) => this.routingQuery(this.controlSchema, sql, params),
      (tenantId, sql) => this.baseQuery(tenantId, sql),
    );
  }

  /**
   * Client source for tenant-scoped work: the tenant's dedicated pool when
   * per-tenant pooling is enabled (TENANT_POOLING=true), the shared pool
   * otherwise. Same client contract either way — callers can't tell.
   */
  private connectFor(tenantId: string): Promise<PoolClient> {
    this.schemaFor(tenantId);
    if (this.tenantPoolingEnabled) return this.tenantPoolFor(tenantId).connect() as unknown as Promise<PoolClient>;
    return this.pool.connect();
  }

  private tenantPoolFor(tenantId: string): PgPool<Client> {
    let pool = this.tenantPools.get(tenantId);
    if (!pool) {
      pool = new PgPool<Client>({ connectionString: this.connectionString, max: this.tenantPoolMax } as never, Client);
      this.tenantPools.set(tenantId, pool);
    }
    return pool;
  }

  /** Drain this tenant's dedicated pool after its schema is removed. */
  async closeTenantPool(tenantId: string): Promise<void> {
    this.schemaFor(tenantId);
    const pool = this.tenantPools.get(tenantId);
    if (!pool) return;
    this.tenantPools.delete(tenantId);
    await pool.end();
  }

  tenantPoolStats(): { tenants: number; maxPerTenant: number; enabled: boolean } {
    return { tenants: this.tenantPools.size, maxPerTenant: this.tenantPoolMax, enabled: this.tenantPoolingEnabled };
  }

  /** Deterministic schema name for a tenant. tenantId doubles as the slug. */
  schemaFor(tenantId: unknown): string {
    if (typeof tenantId !== 'string' || !TENANT_ID_RE.test(tenantId)) {
      throw new Error(`Invalid tenantId — expected 1-41 lowercase letters, digits or underscores, starting with a letter`);
    }
    return `t_${tenantId}`;
  }

  private validateSchemaName(schema: string): void {
    if (!SCHEMA_NAME_RE.test(schema)) throw new Error(`Invalid PostgreSQL schema name "${schema}"`);
  }

  private assertTenantContext(tenantId: string): void {
    this.schemaFor(tenantId);
    const activeContext = this.context.getOrNull();
    if (activeContext && this.schemaFor(activeContext.tenantId) !== this.schemaFor(tenantId)) {
      throw new Error('Tenant database access does not match the authenticated tenant context');
    }
  }

  /**
   * The SESSION search_path that `ensureSessionPath` last applied AND verified on
   * a pooled connection (performance pass 2026-11-20). Each routed autocommit
   * query used to cost three round trips — set_config, verify, query — and a bus
   * request makes several; on this host one round trip is ~0.8 ms.
   *
   * Why trusting it is safe: tenant SQL may not mention search_path
   * (assertTenantSql), so a session path changes only through applySearchPath —
   * which forgets the connection first — or on a raw client handed out by
   * withPoolClient, which forgets it before and after. A transaction's SET LOCAL
   * ends with the transaction, restoring the session value recorded here (and
   * applySearchPath forgets the entry anyway). A connection that breaks is
   * discarded by the pool, and a new one has no entry.
   */
  private readonly sessionPath = new WeakMap<PoolClient, string>();

  /** Pin the session search_path for an autocommit query, skipping the round trips when it is already pinned. */
  private async ensureSessionPath(client: PoolClient, schemas: string[]): Promise<void> {
    const key = schemas.join(',');
    if (this.sessionPath.get(client) === key) return;
    await this.applySearchPath(client, schemas, false);
    this.sessionPath.set(client, key);
  }

  private async applySearchPath(client: PoolClient, schemas: string[], local = false): Promise<void> {
    this.sessionPath.delete(client);
    if (schemas.length === 0) throw new Error('Refusing to set an empty search_path');
    for (const schema of schemas) this.validateSchemaName(schema);
    const quotedPath = schemas.map(quoteSqlIdentifier).join(', ');
    await client.query(`SELECT set_config('search_path', $1, $2)`, [quotedPath, local]);
    await this.assertSearchPath(client, schemas);
  }

  private async assertSearchPath(client: PoolClient, schemas: string[]): Promise<void> {
    const result = await client.query<{ schemas: string[] }>('SELECT array_to_json(current_schemas(false)) AS schemas');
    const actualPath = result.rows[0]?.schemas;
    if (!actualPath || actualPath.join(',') !== schemas.join(',')) {
      throw new Error(`Unexpected PostgreSQL search_path: expected "${schemas.join(',')}", got "${actualPath?.join(',') ?? ''}"`);
    }
  }

  /** Central control-plane path setter for core-owned migration/maintenance clients. */
  async setControlSearchPath(client: PoolClient, local = false): Promise<void> {
    await this.applySearchPath(client, [this.controlSchema], local);
  }

  async queryControlClient<T = Record<string, unknown>>(
    client: PoolClient,
    sql: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    if (/\bsearch_path\b/i.test(sql)) throw new Error('SQL may not override the centrally routed search_path');
    await this.assertSearchPath(client, [this.controlSchema]);
    return (await client.query(sql, params)).rows as T[];
  }

  /** Central tenant path setter for trusted explicit-tenant maintenance paths. */
  async setTenantSearchPathForTenant(
    client: PoolClient,
    tenantId: string,
    yearId?: string,
    options: { includeControl?: boolean; local?: boolean } = {},
  ): Promise<void> {
    const path = await this.resolvedTenantPath(tenantId, yearId);
    if (options.includeControl) path.push(this.controlSchema);
    await this.applySearchPath(client, path, options.local);
  }

  /** Validated tenant (+ year) path — the single place both path setters derive it from. */
  private async resolvedTenantPath(tenantId: string, yearId?: string): Promise<string[]> {
    this.assertTenantContext(tenantId);
    if (yearId !== undefined && yearId !== ALL_YEARS && !isYearId(yearId)) {
      throw new Error(`Invalid academic year id "${yearId}"`);
    }
    return this.tenantPath(tenantId, yearId);
  }

  /** Isolate schema-introspection DDL from every application schema. */
  async setCatalogSearchPath(client: PoolClient, local = false): Promise<void> {
    await this.applySearchPath(client, ['pg_catalog'], local);
  }

  /** Run against the control-plane schema (tenants, plugins, ledger, outbox…). */
  async controlQuery<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const client = await this.pool.connect();
    const start = Date.now();
    try {
      await this.ensureSessionPath(client, [this.controlSchema]);
      const res = await client.query(sql, params);
      return res.rows as T[];
    } finally {
      recordDbQuery('control', (Date.now() - start) / 1000);
      client.release();
    }
  }

  /**
   * `search_path` for tenant work: the academic year's schema first (when the
   * tenant is split into per-year schemas), then the tenant's base schema. A
   * tenant that is not split resolves to the base schema alone.
   */
  private async tenantPath(tenantId: string, yearId?: string): Promise<string[]> {
    const base = this.schemaFor(tenantId);
    const year = await this.yearSchemas.schemaFor(tenantId, yearId);
    return year ? [year, base] : [base];
  }

  /** Read the tenant's BASE schema only - used to resolve the year, so it must never recurse into year routing. */
  private async baseQuery(tenantId: string, sql: string): Promise<Record<string, unknown>[]> {
    this.assertTenantContext(tenantId);
    return this.routingQuery(this.schemaFor(tenantId), sql);
  }

  /** One read on the routing pool, pinned to a single schema. See `routingPool`. */
  private async routingQuery(schema: string, sql: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
    const client = await this.routingPool.connect();
    try {
      await this.applySearchPath(client, [schema]);
      return (await client.query(sql, params)).rows;
    } finally {
      client.release();
    }
  }

  /** Trusted explicit-tenant path for core maintenance and test fixtures. Application queries use tenantQueryFromContext. */
  async tenantQueryForTenant<T = Record<string, unknown>>(
    tenantId: string,
    sql: string,
    params: unknown[] = [],
    yearId?: string,
  ): Promise<T[]> {
    this.assertTenantSql(sql);
    this.assertTenantContext(tenantId);
    const client = await this.connectFor(tenantId);
    const start = Date.now();
    try {
      await this.ensureSessionPath(client, await this.resolvedTenantPath(tenantId, yearId));
      const res = await client.query(sql, params);
      return res.rows as T[];
    } finally {
      recordDbQuery('tenant', (Date.now() - start) / 1000);
      client.release();
    }
  }

  /** Run tenant SQL using only the authenticated ambient tenant/year context. */
  async tenantQueryFromContext<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
    yearId?: string,
  ): Promise<T[]> {
    const context = this.context.get();
    return this.tenantQueryForTenant<T>(context.tenantId, sql, params, yearId ?? context.academicYearId);
  }

  /** Reject SQL that tries to bypass the centrally enforced schema routing. */
  assertTenantSql(sql: string): void {
    if (/\bsearch_path\b/i.test(sql)) {
      throw new Error('Tenant SQL may not reference or alter search_path');
    }
    if (/(?:^|[^\w])"?t_[a-z][a-z0-9_]*"?\s*\./i.test(sql)) {
      throw new Error('Tenant SQL may not qualify tables with a tenant schema; use the routed search_path');
    }
  }

  private async queryTenantTransactionForTenant<T = Record<string, unknown>>(
    client: PoolClient,
    tenantId: string,
    sql: string,
    params: unknown[] = [],
    yearId?: string,
    includeControl = true,
  ): Promise<T[]> {
    this.assertTenantSql(sql);
    this.assertTenantContext(tenantId);
    const path = await this.tenantPath(tenantId, yearId);
    if (includeControl) path.push(this.controlSchema);
    await this.assertSearchPath(client, path);
    return (await client.query(sql, params)).rows as T[];
  }

  private createTenantTransaction(client: PoolClient, tenantId: string, initialYear?: string): TenantTransaction {
    let currentYear = initialYear;
    return {
      query: (sql, params = []) => this.queryTenantTransactionForTenant(client, tenantId, sql, params, currentYear),
      inYear: async <T>(yearId: string, fn: () => Promise<T>): Promise<T> => {
        const previousYear = currentYear;
        await this.setTenantSearchPathForTenant(client, tenantId, yearId, { includeControl: true, local: true });
        currentYear = yearId;
        try {
          return await fn();
        } finally {
          currentYear = previousYear;
          await this.setTenantSearchPathForTenant(client, tenantId, previousYear, { includeControl: true, local: true });
        }
      },
    };
  }

  /** Trusted explicit-tenant transaction for maintenance (app privileges). */
  async withTenantTxForTenant<T>(
    tenantId: string,
    fn: (tx: TenantTransaction) => Promise<T>,
    yearId?: string,
  ): Promise<T> {
    this.assertTenantContext(tenantId);
    return this.runTenantTx(await this.connectFor(tenantId), tenantId, fn, yearId);
  }

  /**
   * Tenant transaction on the schema-owner connection, pinned to the BASE schema:
   * for plugin migrations only. On prod the app user cannot CREATE in a tenant
   * schema, so activating a plugin whose migrations were never recorded failed
   * with "permission denied for schema t_<tenant>" (feedback #610 follow-up).
   */
  async withTenantDdlTx<T>(tenantId: string, fn: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    this.assertTenantContext(tenantId);
    return this.runTenantTx(await this.ddlPool.connect(), tenantId, fn, ALL_YEARS);
  }

  private async runTenantTx<T>(
    client: PoolClient,
    tenantId: string,
    fn: (tx: TenantTransaction) => Promise<T>,
    yearId?: string,
  ): Promise<T> {
    try {
      await client.query('BEGIN');
      await this.setTenantSearchPathForTenant(client, tenantId, yearId, { includeControl: true, local: true });
      const result = await fn(this.createTenantTransaction(client, tenantId, yearId));
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Read-only view of ONE tenant frozen at one instant, for a full export: its base
   * schema only, whose per-year tables are the parents of every year's table, so the
   * rows of every year are read. The control schema is not on the path, and Postgres
   * itself refuses any write.
   */
  async withTenantSnapshot<T>(
    tenantId: string,
    fn: (query: TenantTransaction['query']) => Promise<T>,
  ): Promise<T> {
    this.assertTenantContext(tenantId);
    const client = await this.connectFor(tenantId);
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await this.setTenantSearchPathForTenant(client, tenantId, ALL_YEARS, { local: true });
      return await fn((sql, params = []) => this.queryTenantTransactionForTenant(client, tenantId, sql, params, ALL_YEARS, false));
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
  }

  /** Run a tenant transaction using only the authenticated ambient tenant/year context. */
  async withTenantTxFromContext<T>(
    fn: (tx: TenantTransaction) => Promise<T>,
    yearId?: string,
  ): Promise<T> {
    const context = this.context.get();
    return this.withTenantTxForTenant(context.tenantId, fn, yearId ?? context.academicYearId);
  }

  /** Raw client for DDL (schema create/drop, migrations) — the schema-owner connection when configured. */
  async withClient<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.withPoolClient(this.ddlPool, fn);
  }

  /**
   * After a CREATE SCHEMA on the DDL connection, let the app role use the schema. Tables and
   * sequences reach it through the owner's default privileges, but Postgres has none for
   * schemas, so without this a new tenant or year schema would be unreadable to the app.
   * No-op when DDL already runs as the app role.
   */
  async grantSchemaUsageToApp(client: PoolClient, schema: string): Promise<void> {
    if (this.ddlPool === this.pool) return;
    this.validateSchemaName(schema);
    this.appRoleName ??= this.pool.query<{ role: string }>('SELECT current_user AS role').then((r) => r.rows[0].role);
    const role = await this.appRoleName.catch((err) => {
      this.appRoleName = undefined;
      throw err;
    });
    await client.query(`GRANT USAGE ON SCHEMA ${quoteSqlIdentifier(schema)} TO ${quoteSqlIdentifier(role)}`);
  }

  /**
   * Raw app-privilege client for session-scoped work that is not DDL (advisory locks).
   * Kept off the small DDL pool so a held lock can never starve the migration it guards.
   */
  async withSessionClient<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.withPoolClient(this.pool, fn);
  }

  private async withPoolClient<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    // A raw client may run anything, path changes included: forget what this
    // connection was pinned to, before and after (see sessionPath).
    this.sessionPath.delete(client);
    try {
      await client.query('RESET search_path');
      return await fn(client);
    } finally {
      this.sessionPath.delete(client);
      client.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    const tenantPools = [...this.tenantPools.values()];
    this.tenantPools.clear();
    const ddl = this.ddlPool !== this.pool ? [this.ddlPool.end()] : [];
    await Promise.all([this.pool.end(), this.routingPool.end(), ...ddl, ...tenantPools.map((pool) => pool.end())]);
  }
}
