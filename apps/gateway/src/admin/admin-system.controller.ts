import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ListAuditSchema, ServiceStatus, SystemHealthResponse } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { SuperAdminGuard } from '../auth/super-admin.guard';
import { CoreClient } from '../core-client.service';
import { firstIssue } from './admin.util';

/**
 * Super Admin — system health, stats and the cross-tenant audit log
 * (/admin/health, /admin/stats, /admin/audit). Read-only; guarded by
 * SuperAdminGuard.
 */
@Controller('admin')
@UseGuards(AuthGuard, SuperAdminGuard)
export class AdminSystemController {
  constructor(private readonly core: CoreClient) {}

  @Get('health')
  async health(): Promise<SystemHealthResponse> {
    // The gateway is 'up' by definition (it is answering this request). Core is
    // 'up' iff its health RPC round-trips; a failure means core — and the DB view
    // it reports — is unreachable.
    let core: ServiceStatus = 'up';
    let database: ServiceStatus = 'down';
    let nats: ServiceStatus = 'not_configured';
    let redis: ServiceStatus | undefined;
    try {
      const h = await this.core.getSystemHealth();
      database = h.database;
      nats = h.nats;
      redis = h.redis;
    } catch {
      core = 'down';
      database = 'down';
    }

    const services = { gateway: 'up' as ServiceStatus, core, database, nats, ...(redis ? { redis } : {}) };
    // Overall status keys ONLY off required services (gateway/core/database);
    // absent optional services (NATS on the in-memory bus, Redis) never degrade.
    const required: ServiceStatus[] = [services.gateway, services.core, services.database];
    const status: SystemHealthResponse['status'] = required.includes('down')
      ? 'down'
      : required.every((s) => s === 'up')
        ? 'ok'
        : 'degraded';
    return { status, services, checkedAt: new Date().toISOString() };
  }

  @Get('stats')
  async stats() {
    return { stats: await this.core.adminGetSystemStats() };
  }

  @Get('audit')
  async audit(@Query() query: Record<string, unknown>) {
    const parsed = ListAuditSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException(firstIssue(parsed.error));
    return this.core.adminGetAuditLogs(parsed.data);
  }
}
