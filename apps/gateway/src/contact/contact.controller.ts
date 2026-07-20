import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { v4 as uuid } from 'uuid';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { Public } from '../auth/public.decorator';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { resolvePublicTenant } from '../public/public-tenant';

/**
 * Contact routes.
 *  - POST /contact is @Public() — the marketing site's contact form submits with
 *    no token, tenant resolved from X-Tenant-Code / PUBLIC_TENANT_CODE.
 *  - GET/PATCH/DELETE /contact/inquiries are Admin-only + @Feature('contact') —
 *    the staff inbox (triage, reply, status).
 * Both forward to the contact plugin over the bus.
 */
@Controller('contact')
@UseGuards(AuthGuard, RolesGuard, FeatureGuard)
@Roles('Admin', 'Manager')
@Feature('contact')
export class ContactController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  private call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin: 'contact',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
  }

  private fail(msg: string): never {
    if (msg.includes('not found')) throw new NotFoundException(msg);
    throw new BadRequestException(msg);
  }

  // --- public submission ----------------------------------------------------

  /** PUBLIC: submit a contact inquiry from the marketing site. */
  @Public()
  @Post()
  async submitPublic(@Req() req: unknown, @Body() body: Record<string, unknown>) {
    const tenantId = resolvePublicTenant(req);
    const res = await this.bus.request({
      targetPlugin: 'contact',
      operation: 'create',
      version: 1,
      tenantId,
      source: 'gateway',
      correlationId: uuid(),
      payload: body,
    });
    if (!res.ok) return this.fail(res.error?.message ?? 'submission failed');
    return res.payload; // { inquiry }
  }

  // --- admin inbox (Admin-only, @Feature('contact')) ------------------------

  @Get('inquiries')
  async list(@Query('status') status?: string) {
    const res = await this.call('list', { ...(status ? { status } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { inquiries: [...] }
  }

  @Get('inquiries/:id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getById', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { inquiry?: unknown }).inquiry) throw new NotFoundException('inquiry not found');
    return res.payload; // { inquiry }
  }

  @Patch('inquiries/:id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('update', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { inquiry }
  }

  @Delete('inquiries/:id')
  @HttpCode(204)
  async remove(@Param('id') id: string) {
    const res = await this.call('delete', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
  }
}
