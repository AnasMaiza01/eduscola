import { BadRequestException, Body, Controller, HttpCode, HttpException, Post, Req, UseGuards } from '@nestjs/common';
import { AskAssistantSchema } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { SuperAdminGuard } from '../auth/super-admin.guard';
import { CoreClient } from '../core-client.service';
import { actorOf, RequestWithUser } from './admin.util';

/**
 * Super Admin — platform operations assistant (POST /admin/assistant).
 *
 * A READ-ONLY natural-language Q&A over PLATFORM METADATA only: the tenant list,
 * system stats, health, and recent audit — never any tenant's business data
 * (students/grades/etc.), preserving the backoffice's isolation guarantee. It
 * asks core's AI service over the bus (`core.aiComplete`, logged with no tenant),
 * so it needs no tenant-scoped ai-assistant plugin and the gateway holds no AI
 * key. Guarded by SuperAdminGuard; per-actor hourly budget; no provider key on
 * the server → a friendly message, never an error.
 */
const SYSTEM_PROMPT = `You are the EduScola platform operations assistant for a super administrator.
Answer ONLY from the platform data provided in the user message (tenant list, stats, health, recent audit).
Rules:
- Use only the given data. If it does not contain the answer, say so plainly — never invent tenants, numbers, or events.
- You are READ-ONLY and cannot take actions (suspend, change subscriptions, reset passwords). If asked to act, say the admin must use the panel.
- This is platform metadata ONLY. You have NO access to any tenant's students, grades, payments, or other business data; refuse such questions.
- Be concise and factual, and prefer exact figures from the data.`;

// Per-super-admin hourly budget (separate from the /admin request rate limit).
const budget = new Map<string, { count: number; resetAt: number }>();
function overBudget(userId: string): boolean {
  const now = Date.now();
  const limit = Number(process.env.ADMIN_AI_BUDGET ?? 30);
  const b = budget.get(userId);
  if (!b || b.resetAt <= now) {
    budget.set(userId, { count: 1, resetAt: now + 3_600_000 });
    return false;
  }
  b.count += 1;
  return b.count > limit;
}

@Controller('admin/assistant')
@UseGuards(AuthGuard, SuperAdminGuard)
export class AdminAssistantController {
  constructor(private readonly core: CoreClient) {}

  @Post()
  @HttpCode(200)
  async ask(@Body() body: unknown, @Req() req: RequestWithUser): Promise<{ answer: string; configured: boolean }> {
    const parsed = AskAssistantSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('question is required');

    const actor = actorOf(req);
    if (overBudget(actor.userId)) throw new HttpException('AI request budget exceeded for this hour.', 429);

    const unconfigured = {
      answer: "The assistant isn't configured yet — set an AI provider key on the server to enable it.",
      configured: false,
    };
    // Asked first so an unconfigured server does not gather platform data for nothing.
    if (!(await this.core.aiStatus()).configured) return unconfigured;

    // Gather PLATFORM metadata only. Tenant list is capped to bound the prompt.
    const [stats, tenants, health, audit] = await Promise.all([
      this.core.adminGetSystemStats(),
      this.core.adminListTenants({ limit: 50, offset: 0 }),
      this.core.getSystemHealth().catch(() => null),
      this.core.adminGetAuditLogs({ limit: 20, offset: 0, excludeTechnical: 'true' }),
    ]);
    const context = {
      stats,
      health,
      tenants: tenants.tenants.map((t) => ({
        code: t.code,
        name: t.name,
        type: t.type,
        tier: t.subscriptionTier,
        users: t.userCount,
        suspended: t.isSuspended,
      })),
      recentAudit: audit.entries.map((e) => ({
        when: e.createdAt,
        actor: e.actorEmail,
        action: e.action,
        target: e.targetId,
      })),
    };
    const userPrompt = `PLATFORM DATA (JSON):\n${JSON.stringify(context)}\n\nQUESTION: ${parsed.data.question}`;

    const res = await this.core
      .aiCompleteForPlatform({ feature: 'admin-assistant', system: SYSTEM_PROMPT, prompt: userPrompt, userId: actor.userId })
      .catch(() => ({ status: 'error' as const, text: '' }));
    if (res.status === 'not_configured') return unconfigured;
    if (res.status !== 'ok') throw new HttpException('The assistant is temporarily unavailable. Please try again.', 502);
    return { answer: res.text || 'I could not generate an answer.', configured: true };
  }
}
