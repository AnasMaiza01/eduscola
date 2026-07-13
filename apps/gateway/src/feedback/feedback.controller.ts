import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';

/**
 * Feedback routes (@Feature('ai-fixer'), Enterprise).
 *  - POST /feedback + GET /feedback are open to ANY authenticated user (no
 *    @Roles) — the dashboard widget submits and tracks the user's own feedback.
 *  - /feedback/admin, PATCH /:id/status, POST /:id/fix, GET /:id/log are
 *    Admin-only — the triage dashboard and the manual "Fix Now" trigger.
 * All forward to the feedback plugin over the bus; the fix itself runs
 * asynchronously in the ai-fixer plugin.
 */
@Controller('feedback')
@UseGuards(AuthGuard, RolesGuard, FeatureGuard)
@Feature('ai-fixer')
export class FeedbackController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  private call(operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin: 'feedback',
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

  // --- any authenticated user -----------------------------------------------

  /** Submit feedback from the dashboard widget. */
  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const ctx = this.context.get();
    const res = await this.call('create', { ...body, userId: ctx.userId ?? null });
    if (!res.ok) return this.fail(res.error?.message ?? 'submission failed');
    return res.payload; // { feedback }
  }

  /** The caller's own feedback (widget history / status tracking). */
  @Get()
  async listMine() {
    const ctx = this.context.get();
    const res = await this.call('list', { userId: ctx.userId ?? '' });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { feedbacks: [...] }
  }

  // --- admin triage ----------------------------------------------------------

  @Get('admin')
  @Roles('Admin')
  async listAll(@Query('status') status?: string) {
    const res = await this.call('list', { ...(status ? { status } : {}) });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { feedbacks: [...] }
  }

  /** The AI Fixer watcher's poll target — oldest item queued for a fix. */
  @Get('next-pending')
  @Roles('Admin')
  async nextPending(@Query('includePending') includePending?: string) {
    const res = await this.call('nextPending', { includePending: includePending === 'true' });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    return res.payload; // { feedback: Feedback | null }
  }

  @Patch(':id/status')
  @Roles('Admin')
  async updateStatus(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('updateStatus', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { feedback }
  }

  /** Manually queue this feedback for an AI fix ("Fix Now"). */
  @Post(':id/fix')
  @Roles('Admin')
  @HttpCode(200)
  async fix(@Param('id') id: string) {
    const res = await this.call('queueForFix', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'fix trigger failed');
    return res.payload; // { feedback, queued }
  }

  @Get(':id/log')
  @Roles('Admin')
  async resolutionLog(@Param('id') id: string) {
    const res = await this.call('getResolutionLog', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'log lookup failed');
    return res.payload; // { id, status, resolutionLog }
  }
}
