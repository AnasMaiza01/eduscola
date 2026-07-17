import { Injectable, OnModuleDestroy, Optional } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { ConfigService, recordDbQuery } from '@eduscola/bus';
import { TenantConnectionPoolService } from './tenant-connection-pool.service';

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

  constructor(
    config: ConfigService,
    @Optional() private readonly tenantPools?: TenantConnectionPoolService,
  ) {
    this.pool = new Pool({ connectionString: config.databaseUrl, max: 10 });
    this.controlSchema = config.controlPlaneSchema;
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

  /** Run against a specific tenant's schema. */
  async tenantQuery<T = Record<string, unknown>>(
    tenantId: string,
    sql: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    const schema = this.schemaFor(tenantId);
    const client = await this.connectFor(tenantId);
    const start = Date.now();
    try {
      await client.query(`SET search_path TO "${schema}"`);
      const res = await client.query(sql, params);
      return res.rows as T[];
    } finally {
      recordDbQuery('tenant', (Date.now() - start) / 1000);
      client.release();
    }
  }

  /** Transactional unit of work inside a tenant schema (for outbox + writes). */
  async withTenantTx<T>(tenantId: string, fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const schema = this.schemaFor(tenantId);
    const client = await this.connectFor(tenantId);
    try {
      await client.query(`SET search_path TO "${schema}", "${this.controlSchema}"`);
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
