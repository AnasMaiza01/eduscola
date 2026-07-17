import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ListTenantsSchema, SuspendTenantSchema, UpdateTenantSubscriptionSchema } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { SuperAdminGuard } from '../auth/super-admin.guard';
import { CoreClient } from '../core-client.service';
import { actorOf, firstIssue, mapCoreError, RequestWithUser } from './admin.util';

/**
 * Super Admin — tenant management (/admin/tenants). Cross-tenant: lists every
 * tenant, suspends/reactivates them, and changes their subscription tier. The
 * SuperAdminGuard (platform-owner JWT flag) gates the whole controller; every
 * mutating call is audited in the control plane by core.
 *
 * Isolation: these routes never touch tenant business data — only control-plane
 * tenant metadata (suspension flags, tier) plus a read-only usage count.
 */
@Controller('admin/tenants')
@UseGuards(AuthGuard, SuperAdminGuard)
export class AdminTenantsController {
  constructor(private readonly core: CoreClient) {}

  @Get()
  async list(@Query() query: Record<string, unknown>) {
    const parsed = ListTenantsSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException(firstIssue(parsed.error));
    return this.core.adminListTenants(parsed.data);
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    const tenant = await this.core.adminGetTenant(id);
    if (!tenant) throw new NotFoundException('tenant not found');
    return { tenant };
  }

  @Get(':id/usage')
  async usage(@Param('id') id: string) {
    try {
      return { usage: await this.core.adminGetTenantUsage(id) };
    } catch (e) {
      mapCoreError(e);
    }
  }

  @Post(':id/suspend')
  async suspend(@Param('id') id: string, @Body() body: unknown, @Req() req: RequestWithUser) {
    const parsed = SuspendTenantSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException(firstIssue(parsed.error));
    try {
      return { tenant: await this.core.adminSuspendTenant(id, parsed.data.reason, actorOf(req)) };
    } catch (e) {
      mapCoreError(e);
    }
  }

  @Post(':id/unsuspend')
  async unsuspend(@Param('id') id: string, @Req() req: RequestWithUser) {
    try {
      return { tenant: await this.core.adminUnsuspendTenant(id, actorOf(req)) };
    } catch (e) {
      mapCoreError(e);
    }
  }

  @Put(':id/subscription')
  async subscription(@Param('id') id: string, @Body() body: unknown, @Req() req: RequestWithUser) {
    const parsed = UpdateTenantSubscriptionSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(firstIssue(parsed.error));
    try {
      return { tenant: await this.core.adminUpdateTenantSubscription(id, parsed.data.tier, actorOf(req)) };
    } catch (e) {
      mapCoreError(e);
    }
  }
}
