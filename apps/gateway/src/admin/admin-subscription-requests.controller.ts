import { BadRequestException, Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ReviewSubscriptionRequestSchema, SUBSCRIPTION_REQUEST_STATUSES } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { SuperAdminGuard } from '../auth/super-admin.guard';
import { CoreClient } from '../core-client.service';
import { actorOf, firstIssue, mapCoreError, RequestWithUser } from './admin.util';

/**
 * Super Admin — the plan-change queue (/admin/subscription-requests).
 *
 * Standing up a school is self-service and needs nobody's approval; deciding
 * what that school PAYS is the platform owner's call, so it arrives here. This
 * is the only place a tenant's tier moves in normal operation — the tenant-side
 * PUT /subscription is off by default (see subscription.controller.ts), and the
 * per-tenant override on the tenant detail page stays for the cases where an
 * owner is acting without a request in front of them.
 *
 * Reads are unaudited; the approve/reject write is audited by core in the same
 * handler that applies the tier, so the trail can never disagree with the plan.
 */
@Controller('admin/subscription-requests')
@UseGuards(AuthGuard, SuperAdminGuard)
export class AdminSubscriptionRequestsController {
  constructor(private readonly core: CoreClient) {}

  @Get()
  async list(@Query() query: Record<string, unknown>) {
    const status = query.status ? String(query.status) : undefined;
    if (status && !(SUBSCRIPTION_REQUEST_STATUSES as readonly string[]).includes(status)) {
      throw new BadRequestException('unknown request status');
    }
    const limit = query.limit !== undefined ? Number(query.limit) : undefined;
    const offset = query.offset !== undefined ? Number(query.offset) : undefined;
    if ((limit !== undefined && !Number.isFinite(limit)) || (offset !== undefined && !Number.isFinite(offset))) {
      throw new BadRequestException('limit and offset must be numbers');
    }
    return this.core.adminListSubscriptionRequests({ status, limit, offset });
  }

  /**
   * POST /admin/subscription-requests/:id/review — approve (applies the tier)
   * or reject (leaves it alone). Core refuses anything that is no longer
   * pending, so a second reviewer racing the first is told the decision was
   * already made rather than silently re-applying it.
   */
  @Post(':id/review')
  async review(@Param('id') id: string, @Body() body: unknown, @Req() req: RequestWithUser) {
    const parsed = ReviewSubscriptionRequestSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(firstIssue(parsed.error));
    let request;
    try {
      request = await this.core.adminReviewSubscriptionRequest(id, parsed.data, actorOf(req));
    } catch (e) {
      mapCoreError(e);
    }
    // Tell the school. Best-effort: the decision is already applied and readable
    // on their Subscription page, so a mail failure must not undo or 500 it.
    if (request.requestedByEmail) {
      const approved = request.status === 'approved';
      await this.core
        .sendMail({
          to: request.requestedByEmail,
          subject: approved
            ? `Your plan change to ${request.requestedTier} is active`
            : `About your ${request.requestedTier} plan request`,
          text: [
            approved
              ? `${request.tenantName ?? request.tenantId} is now on the ${request.requestedTier} plan.`
              : `We could not switch ${request.tenantName ?? request.tenantId} to the ${request.requestedTier} plan for now.`,
            ...(request.reviewNote ? ['', request.reviewNote] : []),
            '',
            '— The EduScola team',
          ].join('\n'),
        })
        .catch(() => false);
    }
    return { request };
  }
}
