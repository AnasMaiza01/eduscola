import { BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpException, Param, Post, Req, UseGuards } from '@nestjs/common';
import { RequestContextService } from '@eduscola/bus';
import { AssistantApproveSchema, AssistantChatSchema, AssistantContinueSchema } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { callerOf, AssistantCaller } from './caller';
import { ActionError, AssistantActions } from './actions.service';
import { AssistantService } from './assistant.service';

const ID = /^\d{1,18}$/;
const TURN = /^[0-9a-f]{32}$/;

/** Per-user message budget, on top of the school's monthly AI cap enforced in core. */
const MESSAGES_PER_HOUR = 60;
const sent = new Map<string, { count: number; resetAt: number }>();
function overBudget(key: string): boolean {
  const limit = Number(process.env.ASSISTANT_MESSAGES_PER_HOUR) || MESSAGES_PER_HOUR;
  const now = Date.now();
  const bucket = sent.get(key);
  if (!bucket || bucket.resetAt <= now) {
    if (sent.size > 5000) for (const [k, b] of sent) if (b.resetAt <= now) sent.delete(k);
    sent.set(key, { count: 1, resetAt: now + 3_600_000 });
    return false;
  }
  bucket.count += 1;
  return bucket.count > limit;
}

/**
 * The operational assistant, as the browser sees it. The browser talks ONLY to
 * these routes: it never reaches the model or MCP itself.
 *
 *   POST   /ai/assistant/chat                      one message → answer, tool indicators, prepared actions,
 *                                                  or steps for the user's screen (then `continue`)
 *   POST   /ai/assistant/turns/:id/continue        the browser carried out those steps: their results + the screen now
 *   GET    /ai/assistant/tools                     what the assistant can do for THIS user
 *   GET    /ai/assistant/conversations             the user's conversations
 *   GET    /ai/assistant/conversations/:id         one conversation with its messages and actions
 *   DELETE /ai/assistant/conversations/:id
 *   GET    /ai/assistant/actions/:id
 *   POST   /ai/assistant/actions/:id/approve       the ONLY route that executes a prepared action
 *   POST   /ai/assistant/actions/:id/reject
 *
 * Every route takes the user and the school from the session; nothing in a body
 * or a path can name another user's conversation or action (the store filters
 * on the session's user id, so a foreign id is simply "not found").
 */
@Controller('ai/assistant')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('ai')
export class AssistantController {
  constructor(
    private readonly assistant: AssistantService,
    private readonly actions: AssistantActions,
    private readonly context: RequestContextService,
  ) {}

  private caller(req: any): AssistantCaller {
    return callerOf(req, this.context.get().correlationId);
  }

  private async guarded<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof ActionError) throw new HttpException({ statusCode: err.status, message: err.message, ...(err.action ? { action: err.action } : {}) }, err.status);
      throw err;
    }
  }

  private id(raw: string, what: string): string {
    if (!ID.test(raw)) throw new HttpException(`${what} not found`, 404);
    return raw;
  }

  @Post('chat')
  @HttpCode(200)
  chat(@Body() body: unknown, @Req() req: any) {
    const parsed = AssistantChatSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('message is required (at most 4000 characters)');
    const caller = this.caller(req);
    if (overBudget(`${caller.user.tenantId}:${caller.user.userId}`)) throw new HttpException('You have sent many messages this hour. Please try again later.', 429);
    return this.guarded(() => this.assistant.chat(caller, parsed.data));
  }

  /** Not a new message: bounded by the turn's own step caps, so it does not spend the hourly budget. */
  @Post('turns/:id/continue')
  @HttpCode(200)
  continue(@Param('id') id: string, @Body() body: unknown, @Req() req: any) {
    if (!TURN.test(id)) throw new HttpException('The assistant is no longer waiting for this step. Ask again.', 404);
    const parsed = AssistantContinueSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('invalid step results');
    return this.guarded(() => this.assistant.continue(this.caller(req), id, parsed.data));
  }

  @Get('tools')
  async tools(@Req() req: any) {
    const tools = await this.guarded(() => this.assistant.tools(this.caller(req)));
    return { tools: tools.map((t) => ({ name: t.name, title: t.title, titleFr: t.titleFr, risk: t.risk })) };
  }

  @Get('conversations')
  conversations(@Req() req: any) {
    return this.guarded(() => this.actions.store(this.caller(req), 'conversations.list', {}));
  }

  @Get('conversations/:id')
  conversation(@Param('id') id: string, @Req() req: any) {
    return this.guarded(() => this.actions.store(this.caller(req), 'conversations.get', { id: this.id(id, 'Conversation') }));
  }

  @Delete('conversations/:id')
  remove(@Param('id') id: string, @Req() req: any) {
    return this.guarded(() => this.actions.store(this.caller(req), 'conversations.delete', { id: this.id(id, 'Conversation') }));
  }

  @Get('actions/:id')
  async action(@Param('id') id: string, @Req() req: any) {
    return { action: await this.guarded(() => this.actions.get(this.caller(req), this.id(id, 'Action'))) };
  }

  @Post('actions/:id/approve')
  @HttpCode(200)
  approve(@Param('id') id: string, @Body() body: unknown, @Req() req: any) {
    const parsed = AssistantApproveSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException('invalid confirmation');
    return this.guarded(async () => ({ action: (await this.actions.approve(this.caller(req), this.id(id, 'Action'), parsed.data.confirmation)).action }));
  }

  @Post('actions/:id/reject')
  @HttpCode(200)
  async reject(@Param('id') id: string, @Req() req: any) {
    return { action: await this.guarded(() => this.actions.reject(this.caller(req), this.id(id, 'Action'))) };
  }
}
