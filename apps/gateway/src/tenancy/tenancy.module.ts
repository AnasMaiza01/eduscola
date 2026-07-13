import { Global, Module } from '@nestjs/common';
import { TenantResolver } from './tenant-resolver.service';
import { SubdomainTenantResolver } from '../middleware/subdomain.tenant.resolver';

/**
 * Gateway-side tenancy module (in-repo equivalent of the "@nestjs/tenancy"
 * pattern — no such official package exists, so the same API is provided
 * here). It standardizes TENANT RESOLUTION for the HTTP front door:
 *
 *   - TenantResolver          → injectable Host-header/X-Tenant-Code resolution
 *   - SubdomainTenantResolver → the middleware (kept, now delegating to the
 *                               resolver) that stamps req.tenantCode
 *
 * Deliberately NO tenant database connections here: the gateway is
 * database-free by design — data access happens in core over the bus, where
 * the connection-side TenancyModule lives (apps/core/src/tenancy).
 */
@Global()
@Module({
  providers: [TenantResolver, SubdomainTenantResolver],
  exports: [TenantResolver, SubdomainTenantResolver],
})
export class TenancyModule {}
