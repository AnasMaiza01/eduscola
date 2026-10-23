import { Inject, Injectable } from '@nestjs/common';
import { ALL_YEARS, TenantQuery } from '@eduscola/contracts';
import { RequestContextService } from '@eduscola/bus';
import { Database } from '../database/database.service';
import { TenantDbService } from '../database/tenant-db.service';

/**
 * Injection token for the AMBIENT tenant connection: a TenantQuery whose
 * tenant is resolved from the request context at call time. Inject it with
 * `@InjectTenantConnection()` in new services/handlers instead of talking to
 * the Database service directly.
 */
export const TENANT_CONNECTION = 'TENANT_CONNECTION';

/** Parameter decorator sugar: `constructor(@InjectTenantConnection() db: TenantQuery)`. */
export const InjectTenantConnection = (): ParameterDecorator & PropertyDecorator =>
  Inject(TENANT_CONNECTION);

/**
 * Per-tenant database connection management (core half of the tenancy module).
 * Every handle it returns runs with search_path pinned to that tenant's
 * schema — the same isolation primitive the Database service encodes — so
 * callers can't cross tenants by construction.
 *
 * `runMigrations` is intentionally NOT done here (mirrors the
 * { runMigrations: false } option of typical tenancy modules): migrations are
 * owned by the MigrationService/MigrationRunner + Prisma pipelines.
 */
@Injectable()
export class TenantConnectionFactory {
  constructor(
    private readonly db: Database,
    private readonly tenantDb: TenantDbService,
    private readonly context: RequestContextService,
  ) {}

  /** A TenantQuery permanently bound to one tenant's schema. */
  forTenant(tenantId: string, yearId?: string): TenantQuery {
    return this.tenantDb.forTenant(tenantId, yearId);
  }

  /**
   * A TenantQuery that resolves the tenant from the ambient RequestContext on
   * every call — the provider behind TENANT_CONNECTION. Refuses to run
   * un-scoped, exactly like TenantDbService.query.
   */
  ambient(): TenantQuery {
    const { context, db, tenantDb } = this;
    return {
      query: <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
        const { tenantId, academicYearId } = context.get();
        return db.tenantQuery<T>(tenantId, sql, params, academicYearId);
      },
      forYear: (yearId: string) => tenantDb.forTenant(context.get().tenantId, yearId),
      allYears: () => tenantDb.forTenant(context.get().tenantId, ALL_YEARS),
    };
  }
}
