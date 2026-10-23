import { Injectable, OnModuleDestroy, Optional } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { ConfigService, recordDbQuery } from '@eduscola/bus';
import { TenantConnectionPoolService } from './tenant-connection-pool.service';
import { YearSchemaRegistry } from './year-schema.registry';

const TENANT_ID_RE = /^[a-z][a-z0-9_]*$/;

/**
 * Low-level Postgres access for the platform. Owns the single pool and encodes
 * the schema-per-tenant routing primitive: every tenant query runs with
 * `search_path` pinned to that tenant's schema, so a tenant physically cannot
 * read another tenant's tables through this layer.
 */
@Injectable()
export class Database implements OnModuleDestroy {
  private readonly pool: Pool;
  readonly controlSchema: string;
  /** Which schema holds a split tenant's per-year tables (null = tenant not split). */
  readonly yearSchemas: YearSchemaRegistry;

  constructor(
    config: ConfigService,
    @Optional() private readonly tenantPools?: TenantConnectionPoolService,
  ) {
    this.pool = new Pool({ connectionString: config.databaseUrl, max: 10 });
    this.controlSchema = config.controlPlaneSchema;
    this.yearSchemas = new YearSchemaRegistry(
      config.yearSchemas,
      (sql, params) => this.controlQuery(sql, params),
      (tenantId, sql) => this.baseQuery(tenantId, sql),
    );
  }

  /**
   * Client source for tenant-scoped work: the tenant's dedicated pool when
   * per-tenant pooling is enabled (TENANT_POOLING=true), the shared pool
   * otherwise. Same client contract either way — callers can't tell.
   */
  private connectFor(tenantId: string): Promise<PoolClient> {
    if (this.tenantPools?.enabled) return this.tenantPools.connect(tenantId);
    return this.pool.connect();
  }

  /** Deterministic schema name for a tenant. tenantId doubles as the slug. */
  schemaFor(tenantId: string): string {
    if (!TENANT_ID_RE.test(tenantId)) {
      throw new Error(`Invalid tenantId "${tenantId}" — must match ${TENANT_ID_RE}`);
    }
    return `t_${tenantId}`;
  }

  /** Run against the control-plane schema (tenants, plugins, ledger, outbox…). */
  async controlQuery<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const client = await this.pool.connect();
    const start = Date.now();
    try {
      await client.query(`SET search_path TO "${this.controlSchema}"`);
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

  /** The `search_path` value (quoted, control schema last) a transaction uses for one academic year. */
  async txSearchPath(tenantId: string, yearId?: string): Promise<string> {
    return `${Database.quotePath(await this.tenantPath(tenantId, yearId))}, "${this.controlSchema}"`;
  }

  private static quotePath(schemas: string[]): string {
    return schemas.map((s) => `"${s}"`).join(', ');
  }

  /** Read the tenant's BASE schema only - used to resolve the year, so it must never recurse into year routing. */
  private async baseQuery(tenantId: string, sql: string): Promise<Record<string, unknown>[]> {
    const client = await this.connectFor(tenantId);
    try {
      await client.query(`SET search_path TO "${this.schemaFor(tenantId)}"`);
      return (await client.query(sql)).rows;
    } finally {
      client.release();
    }
  }

  /** Run against a specific tenant's schema (and, when the tenant is split, one academic year's). */
  async tenantQuery<T = Record<string, unknown>>(
    tenantId: string,
    sql: string,
    params: unknown[] = [],
    yearId?: string,
  ): Promise<T[]> {
    const path = Database.quotePath(await this.tenantPath(tenantId, yearId));
    const client = await this.connectFor(tenantId);
    const start = Date.now();
    try {
      await client.query(`SET search_path TO ${path}`);
      const res = await client.query(sql, params);
      return res.rows as T[];
    } finally {
      recordDbQuery('tenant', (Date.now() - start) / 1000);
      client.release();
    }
  }

  /** Transactional unit of work inside a tenant schema (for outbox + writes). */
  async withTenantTx<T>(
    tenantId: string,
    fn: (client: PoolClient) => Promise<T>,
    yearId?: string,
  ): Promise<T> {
    const path = Database.quotePath(await this.tenantPath(tenantId, yearId));
    const client = await this.connectFor(tenantId);
    try {
      await client.query(`SET search_path TO ${path}, "${this.controlSchema}"`);
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /** Raw client for DDL (schema create/drop, migrations). */
  async withClient<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      return await fn(client);
    } finally {
      client.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
