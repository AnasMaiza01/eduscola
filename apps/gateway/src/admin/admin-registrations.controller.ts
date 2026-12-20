import { BadRequestException, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { REGISTRATION_STATUSES, RegistrationIdSchema } from '@eduscola/contracts';
import { AdminCapability, AdminCapabilityGuard } from '../auth/admin-capability.guard';
import { AuthGuard } from '../auth/auth.guard';
import { SuperAdminGuard } from '../auth/super-admin.guard';
import { CoreClient } from '../core-client.service';
import { actorOf, mapCoreError, RequestWithUser } from './admin.util';

/**
 * Super Admin — paid self-service registrations (/admin/registrations).
 *
 * A paid registration provisions itself; nothing here approves one. This page
 * shows the pipeline and is where a person steps in for the exceptions: a
 * provisioning that failed past its automatic retries, or a flagged one (code
 * taken by another school, a second payment to refund). Retry and cancel are
 * audited by core.
 */
@Controller('admin/registrations')
@UseGuards(AuthGuard, SuperAdminGuard, AdminCapabilityGuard)
@AdminCapability('tenants:read')
export class AdminRegistrationsController {
  constructor(private readonly core: CoreClient) {}

  @Get()
  async list(@Query('status') status?: string, @Query('limit') limit?: string) {
    if (status && !(REGISTRATION_STATUSES as readonly string[]).includes(status)) {
      throw new BadRequestException('unknown registration status');
    }
    const n = limit !== undefined ? Number(limit) : undefined;
    if (n !== undefined && !Number.isFinite(n)) throw new BadRequestException('limit must be a number');
    return this.core.adminListRegistrations({ status, limit: n });
  }

  @Post(':id/retry')
  @AdminCapability('tenants')
  @HttpCode(200)
  async retry(@Param('id') id: string, @Req() req: RequestWithUser) {
    if (!RegistrationIdSchema.safeParse(id).success) throw new BadRequestException('invalid id');
    try {
      return { registration: await this.core.adminRetryRegistration(id, actorOf(req)) };
    } catch (e) {
      mapCoreError(e);
    }
  }

  @Post(':id/cancel')
  @AdminCapability('tenants')
  @HttpCode(200)
  async cancel(@Param('id') id: string, @Req() req: RequestWithUser) {
    if (!RegistrationIdSchema.safeParse(id).success) throw new BadRequestException('invalid id');
    try {
      return { registration: await this.core.adminCancelRegistration(id, actorOf(req)) };
    } catch (e) {
      mapCoreError(e);
    }
  }
}
