import {
  Controller,
  Get,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Query,
  Req,
} from '@nestjs/common';
import { v4 as uuid } from 'uuid';
import { EventBus } from '@eduscola/bus';
import { Public } from '../auth/public.decorator';
import { resolvePublicTenant } from '../public/public-tenant';

/**
 * PUBLIC programs surface for the marketing website. Every route is @Public() and
 * read-only; the tenant is resolved from the request (subdomain / X-Tenant-Code /
 * PUBLIC_TENANT_CODE). Detail pages are addressed by CODE (SEO-friendly, stable),
 * forwarding to the programs plugin's getByCode over the bus.
 */
@Controller('public/programs')
export class PublicProgramsController {
  constructor(private readonly bus: EventBus) {}

  private call(req: unknown, operation: string, payload: Record<string, unknown>) {
    const tenantId = resolvePublicTenant(req);
    return this.bus.request({
      targetPlugin: 'programs',
      operation,
      version: 1,
      tenantId,
      source: 'gateway',
      correlationId: uuid(),
      payload,
    });
  }

  @Public()
  @Get()
  async list(@Req() req: unknown, @Query('search') search?: string, @Query('limit') limit?: string, @Query('offset') offset?: string) {
    const res = await this.call(req, 'list', {
      ...(search ? { search } : {}),
      ...(limit !== undefined ? { limit: Number(limit) } : {}),
      ...(offset !== undefined ? { offset: Number(offset) } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { programs: [...] }
  }

  @Public()
  @Get(':code')
  async getByCode(@Req() req: unknown, @Param('code') code: string) {
    const res = await this.call(req, 'getByCode', { code });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { program?: unknown }).program) throw new NotFoundException('program not found');
    return res.payload; // { program }
  }
}
