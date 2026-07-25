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
import { CreateLeadSchema } from '@eduscola/contracts';
import { CoreClient } from '../core-client.service';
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
    private readonly core: CoreClient,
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

  /**
   * PUBLIC: submit a contact inquiry.
   *
   * TWO AUDIENCES, ONE PATH. On a tenant subdomain (or with an explicit
   * X-Tenant-Code / PUBLIC_TENANT_CODE) this is a school's own visitor writing to
   * that school, and the inquiry goes to the tenant's `contact` plugin, unchanged.
   *
   * On the APEX there is no tenant to resolve, and this used to answer 400 —
   * so every enquiry sent from the platform's own marketing site was rejected
   * and lost. A visitor there is a PROSPECT writing to Neivos, so the submission
   * now falls back to the control-plane lead pipeline (the same store
   * POST /leads writes to) instead of failing.
   *
   * New marketing-site code should call POST /leads directly — it carries the
   * anti-spam envelope, the UTM attribution and the confirmation emails. This
   * fallback exists so the endpoint can never 400 again, including for any
   * client still pointed at the old path.
   */
  @Public()
  @Post()
  async submitPublic(@Req() req: unknown, @Body() body: Record<string, unknown>) {
    let tenantId: string;
    try {
      tenantId = resolvePublicTenant(req);
    } catch {
      return this.submitAsPlatformLead(body);
    }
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

  /**
   * No tenant → store centrally as a platform lead. The legacy body shape is
   * `{ name, email, phone, subject, message }`; a newer client may already send
   * `organization`/`jobTitle`, so prefer those when present.
   *
   * The response mirrors the tenant path's `{ inquiry }` envelope so the old
   * clients that read `.inquiry` keep working — with the id and status the lead
   * store actually assigned, not a fabricated one.
   */
  private async submitAsPlatformLead(body: Record<string, unknown>) {
    const str = (v: unknown): string | undefined => {
      const s = typeof v === 'string' ? v.trim() : '';
      return s === '' ? undefined : s;
    };
    const parsed = CreateLeadSchema.safeParse({
      kind: 'contact',
      name: str(body.name) ?? '',
      email: str(body.email) ?? '',
      phone: str(body.phone),
      organization: str(body.organization) ?? str(body.subject),
      jobTitle: str(body.jobTitle),
      message: str(body.message) ?? '',
    });
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid submission');
    const d = parsed.data;
    const lead = await this.core.createLead({
      kind: 'contact',
      name: d.name,
      email: d.email,
      phone: d.phone ?? null,
      organization: d.organization ?? null,
      jobTitle: d.jobTitle ?? null,
      message: d.message ?? null,
      details: {},
      utm: {},
      pageUrl: null,
      consent: false,
    });
    return {
      inquiry: {
        id: lead.id,
        name: lead.name,
        email: lead.email,
        phone: lead.phone,
        subject: lead.organization,
        message: lead.message,
        status: 'new',
        reply: null,
        createdAt: lead.createdAt,
        updatedAt: lead.updatedAt,
      },
    };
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
