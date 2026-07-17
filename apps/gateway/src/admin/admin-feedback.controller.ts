import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ListFeedbackSchema, UpdateFeedbackStatusSchema } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { SuperAdminGuard } from '../auth/super-admin.guard';
import { CoreClient } from '../core-client.service';
import { actorOf, firstIssue, mapCoreError, RequestWithUser } from './admin.util';

/**
 * Super Admin — cross-tenant feedback triage (/admin/feedback). Lists every
 * tenant's problem reports with the reporter resolved, lets an owner change
 * status (resolve / reject-as-failed-with-note / mark), and queue an item for
 * the AI Fixer. Guarded by SuperAdminGuard; status + fix actions are audited.
 *
 * IMPORTANT: "fix" here means QUEUE for the AI Fixer pipeline (the same
 * queueForFix the tenant "Fix Now" button uses — status → analyzing + event). It
 * does NOT synchronously edit code: auto-fixing untrusted feedback on a shared
 * host is deliberately gated (AUTO_FIX off / watcher sandboxed — see SECURITY.md).
 */
@Controller('admin/feedback')
@UseGuards(AuthGuard, SuperAdminGuard)
export class AdminFeedbackController {
  constructor(private readonly core: CoreClient) {}

  @Get()
  async list(@Query() query: Record<string, unknown>) {
    const parsed = ListFeedbackSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException(firstIssue(parsed.error));
    return this.core.adminListFeedback(parsed.data);
  }

  /** One report with its full detail (including the screenshot data URI). */
  @Get(':tenantId/:id')
  async get(@Param('tenantId') tenantId: string, @Param('id') id: string) {
    const feedback = await this.core.adminGetFeedback(tenantId, id);
    if (!feedback) throw new NotFoundException('feedback not found');
    return { feedback };
  }

  /** Set status (resolved/failed/…) with an optional resolution note. */
  @Post(':tenantId/:id/status')
  async setStatus(
    @Param('tenantId') tenantId: string,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: RequestWithUser,
  ) {
    const parsed = UpdateFeedbackStatusSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(firstIssue(parsed.error));
    try {
      await this.core.adminUpdateFeedbackStatus(tenantId, id, parsed.data.status, parsed.data.resolutionLog ?? undefined, actorOf(req));
      return { ok: true, status: parsed.data.status };
    } catch (e) {
      mapCoreError(e);
    }
  }

  /** Queue this feedback for the AI Fixer (human-in-the-loop "Fix"). */
  @Post(':tenantId/:id/fix')
  async fix(@Param('tenantId') tenantId: string, @Param('id') id: string, @Req() req: RequestWithUser) {
    try {
      const { queued } = await this.core.adminQueueFeedbackFix(tenantId, id, actorOf(req));
      return {
        queued,
        message: queued
          ? 'Queued for the AI Fixer (status → analyzing). It will be picked up when the fixer runs. On this environment auto-fix is disabled for security, so a maintainer processes the queue — or run the "fix next feedback" workflow to fix it in a reviewed session.'
          : 'This item is already queued or being fixed.',
      };
    } catch (e) {
      mapCoreError(e);
    }
  }
}
