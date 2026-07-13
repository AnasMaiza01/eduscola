import { Injectable, OnModuleDestroy } from '@nestjs/common';
import PgPool from 'pg-pool';
import { Client, PoolClient } from 'pg';
import { ConfigService, LoggerService } from '@eduscola/bus';

/**
 * Per-tenant connection pooling (pg-pool). OPT-IN: set TENANT_POOLING=true.
 *
 * Default behavior is unchanged — one shared pool in the Database service.
 * When enabled, each tenant gets its own small pool (TENANT_POOL_MAX
 * connections, default 5), so a high-concurrency tenant reuses warm
 * connections and cannot exhaust the connections other tenants need. This is
 * deliberately a dial for LARGE fleets (~100+ concurrently active tenants);
 * below that the shared pool is simpler and just as fast — which is why it is
 * off by default.
 *
 * Pools are created lazily on first use, closed when a tenant is deprovisioned
 * and on shutdown. Watch total connections: tenants × TENANT_POOL_MAX must stay
 * under Postgres max_connections.
 */
@Injectable()
export class TenantConnectionPoolService implements OnModuleDestroy {
  readonly enabled: boolean;
  private readonly maxPerTenant: number;
  private readonly pools = new Map<string, PgPool<Client>>();
  private readonly connectionString: string;
  private readonly log;

  constructor(config: ConfigService, logger: LoggerService) {
    this.enabled = (process.env.TENANT_POOLING ?? '').toLowerCase() === 'true';
    this.maxPerTenant = Math.max(1, Number(process.env.TENANT_POOL_MAX ?? 5) || 5);
    this.connectionString = config.databaseUrl;
    this.log = logger.forComponent('tenant-pool');
    if (this.enabled) {
      this.log.info('per-tenant connection pooling ENABLED', { maxPerTenant: this.maxPerTenant });
    }
  }

  /** The tenant's dedicated pool (created lazily). Only call when enabled. */
  poolFor(tenantId: string): PgPool<Client> {
    let pool = this.pools.get(tenantId);
    if (!pool) {
      pool = new PgPool<Client>({ connectionString: this.connectionString, max: this.maxPerTenant } as never, Client);
      this.pools.set(tenantId, pool);
      this.log.info('tenant pool created', { tenantId, max: this.maxPerTenant });
    }
    return pool;
  }

  /** Checkout a client from the tenant's pool. */
  async connect(tenantId: string): Promise<PoolClient> {
    return (await this.poolFor(tenantId).connect()) as unknown as PoolClient;
  }

  /** Drain + drop a tenant's pool (deprovision, or admin eviction). */
  async close(tenantId: string): Promise<void> {
    const pool = this.pools.get(tenantId);
    if (!pool) return;
    this.pools.delete(tenantId);
    await pool.end();
    this.log.info('tenant pool closed', { tenantId });
  }

  /** Diagnostics: pools currently held open. */
  stats(): { tenants: number; maxPerTenant: number; enabled: boolean } {
    return { tenants: this.pools.size, maxPerTenant: this.maxPerTenant, enabled: this.enabled };
  }

  async onModuleDestroy(): Promise<void> {
    const open = [...this.pools.values()];
    this.pools.clear();
    await Promise.all(open.map((p) => p.end()));
  }
}
