import { Injectable } from '@nestjs/common';
import { TenantQuery } from '@eduscola/contracts';
import { Database } from './database.service';
import { RequestContextService } from '@eduscola/bus';

/**
 * The tenant-routed query surface handed to plugins and services. `query()`
 * resolves the tenant from the ambient RequestContext and refuses to run if
 * none is set — an un-scoped query is a bug, not a default.
 */
@Injectable()
export class TenantDbService implements TenantQuery {
  constructor(
    private readonly db: Database,
    private readonly context: RequestContextService,
  ) {}

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const tenantId = this.context.get().tenantId; // throws if unscoped
    return this.db.tenantQuery<T>(tenantId, sql, params);
  }

  /** Bind a TenantQuery to an explicit tenant (used by the handler dispatcher). */
  forTenant(tenantId: string): TenantQuery {
    return {
      query: <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
        this.db.tenantQuery<T>(tenantId, sql, params),
    };
  }
}
