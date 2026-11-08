import { Injectable } from '@nestjs/common';
import { ALL_YEARS, TenantQuery } from '@eduscola/contracts';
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
    return this.db.tenantQueryFromContext<T>(sql, params);
  }

  forYear(yearId: string): TenantQuery {
    return this.forTenant(this.context.get().tenantId, yearId);
  }

  allYears(): TenantQuery {
    return this.forTenant(this.context.get().tenantId, ALL_YEARS);
  }

  /**
   * Bind a TenantQuery to an explicit tenant (used by the handler dispatcher),
   * and optionally to one academic year (undefined = the tenant's active year).
   */
  forTenant(tenantId: string, yearId?: string): TenantQuery {
    this.assertContextTenant(tenantId);
    return {
      query: <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
        this.assertContextTenant(tenantId);
        return this.db.tenantQueryFromContext<T>(sql, params, yearId);
      },
      forYear: (y: string) => this.forTenant(tenantId, y),
      allYears: () => this.forTenant(tenantId, ALL_YEARS),
    };
  }

  private assertContextTenant(tenantId: string): void {
    if (this.db.schemaFor(this.context.get().tenantId) !== this.db.schemaFor(tenantId)) {
      throw new Error('Tenant database handle does not match the authenticated tenant context');
    }
  }
}
