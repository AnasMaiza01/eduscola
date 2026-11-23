import { randomUUID } from 'crypto';
import { BadRequestException, Body, Controller, Get, InternalServerErrorException, Param, Post, Req } from '@nestjs/common';
import { EventBus } from '@eduscola/bus';
import { Public } from '../auth/public.decorator';
import { resolvePublicTenant } from '../public/public-tenant';

/**
 * The hospital supervisor's side of the carnet d'évaluation. PUBLIC: there is no
 * session, so the school comes from the host / X-Tenant-Code like every public
 * controller, and the link's token is the only credential — the plugin checks
 * that it exists, has not expired and has not been used, and it reaches the one
 * placement it was minted for. A school without the plugin enabled answers as an
 * invalid link (the runtime refuses the call).
 */
@Controller('health-plugin/external/evaluation')
export class HealthEvaluationLinkController {
  constructor(private readonly bus: EventBus) {}

  private async call(req: unknown, operation: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const result = await this.bus.request({
      targetPlugin: 'health-internships',
      operation,
      version: 1,
      tenantId: resolvePublicTenant(req),
      source: 'gateway',
      correlationId: randomUUID(),
      payload,
    });
    if (result.ok) return result.payload ?? {};
    const message = result.error?.message ?? '';
    // Only messages the plugin wrote for the evaluator are passed through.
    if (/invalid|required|not found/.test(message)) throw new BadRequestException(message);
    if (/not enabled|disabled|not installed/i.test(message)) throw new BadRequestException('link is invalid or has expired');
    throw new InternalServerErrorException('the evaluation could not be processed');
  }

  @Public()
  @Get(':token')
  async preview(@Req() req: unknown, @Param('token') token: string): Promise<unknown> {
    return (await this.call(req, 'evaluations.linkPreview', { token })).preview;
  }

  @Public()
  @Post(':token')
  async submit(@Req() req: unknown, @Param('token') token: string, @Body() body: Record<string, unknown>): Promise<unknown> {
    return this.call(req, 'evaluations.linkSubmit', {
      scores: body?.scores, comment: body?.comment, evaluatorName: body?.evaluatorName, token,
    });
  }
}
