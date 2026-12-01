import { BadRequestException, Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { EventBus } from '@eduscola/bus';
import { CompanyEvaluationSchema } from '@eduscola/contracts';
import { Public } from '../auth/public.decorator';
import { CoreClient } from '../core-client.service';
import { resolvePublicTenant } from '../public/public-tenant';
import { internshipsHttpError } from './internships.controller';

/**
 * The company supervisor's link (`/stage/entreprise/:token` in the SPA). PUBLIC: there is no
 * account — the link IS the credential, and it only opens this one internship: read its summary,
 * confirm hosting the student, send one evaluation. The tenant comes from the host like every
 * public route; the plugin checks the token (hashed at rest), its expiry and the status.
 */
@Controller('internships/company')
@Public()
export class InternshipsCompanyController {
  constructor(
    private readonly bus: EventBus,
    private readonly core: CoreClient,
  ) {}

  private async call(req: unknown, operation: string, payload: Record<string, unknown>): Promise<any> {
    const tenantId = resolvePublicTenant(req);
    const res = await this.bus.request({
      targetPlugin: 'internships',
      operation,
      version: 1,
      tenantId,
      source: 'gateway',
      correlationId: randomUUID(),
      payload,
    });
    if (!res.ok) internshipsHttpError(res.error?.message ?? `${operation} failed`);
    return res.payload as any;
  }

  @Get(':token')
  async view(@Req() req: unknown, @Param('token') token: string) {
    const { view } = await this.call(req, 'company.view', { token });
    const tenant = await this.core.getTenant(resolvePublicTenant(req)).catch(() => null);
    return { view: { ...view, schoolName: tenant?.name ?? null } };
  }

  @Post(':token/confirm')
  async confirm(@Req() req: unknown, @Param('token') token: string) {
    return this.call(req, 'company.confirm', { token });
  }

  @Post(':token/evaluate')
  async evaluate(@Req() req: unknown, @Param('token') token: string, @Body() body: unknown) {
    const parsed = CompanyEvaluationSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'invalid evaluation');
    return this.call(req, 'company.evaluate', { token, ...parsed.data });
  }
}
