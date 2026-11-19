import { BadRequestException, Body, Controller, HttpCode, HttpException, InternalServerErrorException, Post, Req, UseGuards } from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AskAssistantSchema } from '@eduscola/contracts';
import { UserClaims } from '../auth/auth.service';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';

/**
 * Per-tenant hourly budget for AI calls (Layer 5.1). Opt-in via AI_RATE_LIMIT=true
 * (default off so nothing changes); AI_RATE_LIMIT_PER_HOUR overrides the count.
 * In-memory fixed window — for multi-instance, front it with the edge limiter.
 */
const aiHits = new Map<string, { count: number; resetAt: number }>();
function aiOverBudget(tenantId: string): number {
  if (process.env.AI_RATE_LIMIT !== 'true') return 0;
  const limit = Number(process.env.AI_RATE_LIMIT_PER_HOUR) || 10;
  const now = Date.now();
  const b = aiHits.get(tenantId);
  if (!b || b.resetAt <= now) {
    aiHits.set(tenantId, { count: 1, resetAt: now + 3_600_000 });
    return 0;
  }
  b.count += 1;
  return b.count > limit ? Math.ceil((b.resetAt - now) / 1000) : 0;
}

/**
 * AI Assistant — POST /ai/ask { question, context? }. Enterprise-gated
 * (@Feature('ai')). Forwards to the ai-assistant plugin, which fetches context
 * over the bus and asks the platform AI service. The school's monthly AI budget
 * being spent, or the provider rate-limiting the platform, is a 429; any other
 * provider/API error surfaces as 500.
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
  async ask(@Body() body: unknown, @Req() req: { user?: UserClaims }) {
    const parsed = AskAssistantSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('question is required');
    const ctx = this.context.get();
    const retry = aiOverBudget(ctx.tenantId);
    if (retry > 0) throw new HttpException('AI request budget exceeded for this hour.', 429);
    const res = await this.bus.request({
      targetPlugin: 'ai-assistant',
      operation: 'ask',
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      // Who asked, for the per-tenant AI usage log. From the verified token, never the body.
      payload: { ...parsed.data, actorUserId: req.user?.userId ?? null },
    });
    if (!res.ok) {
      const message = res.error?.message ?? 'AI assistant failed';
      if (/monthly AI budget/i.test(message)) throw new HttpException(message, 429);
      // The provider's own limit (a low-tier key allows very few requests per minute).
      if (/rate limiting/i.test(message)) throw new HttpException('The assistant is busy right now. Please try again in a minute.', 429);
      throw new InternalServerErrorException(message);
    }
    return (res.payload as { assistant: unknown }).assistant; // { answer, sources }
  }
}
