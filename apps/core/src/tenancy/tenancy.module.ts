import { Global, Module } from '@nestjs/common';
import {
  TENANT_CONNECTION,
  TenantConnectionFactory,
} from './tenant-connection.factory';

/**
 * Core-side tenancy module (in-repo equivalent of the "@nestjs/tenancy"
 * pattern — no such official package exists). The gateway half resolves WHICH
 * tenant a request is for (apps/gateway/src/tenancy); this half owns the
 * per-tenant DATABASE CONNECTIONS:
 *
 *   - TenantConnectionFactory   → forTenant(id) / ambient() handles
 *   - TENANT_CONNECTION token   → ambient TenantQuery, via @InjectTenantConnection()
 *
 * It builds on the existing Database service, so existing code keeps working
 * untouched — this is the standardized entry point for NEW code.
 */
@Global()
@Module({
  providers: [
    TenantConnectionFactory,
    {
      provide: TENANT_CONNECTION,
      useFactory: (factory: TenantConnectionFactory) => factory.ambient(),
      inject: [TenantConnectionFactory],
    },
  ],
  exports: [TenantConnectionFactory, TENANT_CONNECTION],
})
export class TenancyModule {}
