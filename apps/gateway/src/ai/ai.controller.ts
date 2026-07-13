import { BadRequestException, Body, Controller, HttpCode, InternalServerErrorException, Post, UseGuards } from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AskAssistantSchema } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';

/**
 * AI Assistant — POST /ai/ask { question, context? }. Enterprise-gated
 * (@Feature('ai')). Forwards to the ai-assistant plugin, which fetches context
 * over the bus and calls the LLM. A provider/API error surfaces as 500.
 */
@Controller('ai')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('ai')
export class AiController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  @Post('ask')
  @HttpCode(200)
  async ask(@Body() body: unknown) {
    const parsed = AskAssistantSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('question is required');
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin: 'ai-assistant',
      operation: 'ask',
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload: parsed.data,
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'AI assistant failed');
    return (res.payload as { assistant: unknown }).assistant; // { answer, sources }
  }
}
