import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Post,
  Put,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { RequestContextService } from '@eduscola/bus';
import { CreateSubscriptionRequestSchema, StripeCheckoutSchema, UpdateSubscriptionSchema } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CoreClient } from '../core-client.service';
import { leadsNotifyAddress } from '../leads/notify-address';
import { tenantAppUrl } from '../auth/tenant-app-url';

/**
 * Whether a tenant Admin may change their own tier directly (PUT /subscription).
 *
 * Default OFF, and that is the point: a plan is a commercial agreement, so a
 * school ASKS for a different one (POST /subscription/requests) and the platform
 * owner approves it. Leaving the direct route open would have made the whole
 * request queue theatre — any Admin could simply set `enterprise` on themselves
 * and unlock every paid feature.
 *
 * Read dynamically rather than captured at module load, like every other switch
 * in this codebase: an operator must be able to flip it without a rebuild, and a
 * test must be able to configure the process after the module is imported.
 */
export function selfServiceTierChangeAllowed(): boolean {
  return process.env.SELF_SERVICE_TIER_CHANGE === 'true';
}

/**
 * Subscription surface. Reading tier/usage is open to any authenticated member;
 * asking to change the tier is Admin-only. Everything is resolved from the CORE
 * service over the bus (CoreClient) — the gateway holds no database.
 */
@Controller('subscription')
@UseGuards(AuthGuard)
export class SubscriptionController {
  constructor(
    private readonly core: CoreClient,
    private readonly context: RequestContextService,
  ) {}

  private tenant(): string {
    return this.context.get().tenantId;
  }

  /** GET /subscription — tier + unlocked features + limits. */
  @Get()
  async get() {
    return this.core.getSubscription(this.tenant()); // SubscriptionResponse
  }

  /** GET /subscription/limits — current usage vs. limits (for progress bars). */
  @Get('limits')
  async limits() {
    return this.core.checkLimits(this.tenant()); // SubscriptionLimitsResponse
  }

  /** GET /subscription/feature/:key — whether a single feature is unlocked. */
  @Get('feature/:key')
  async feature(@Param('key') key: string) {
    return { allowed: await this.core.checkFeature(this.tenant(), key) };
  }

  // --- plan change requests (0043) -----------------------------------------
  // The supported way to move tiers. Admin-only: everyone in the school can SEE
  // the plan, but committing the institution to a different one is the Admin's
  // decision, the same bar the old direct route used.

  /** GET /subscription/requests — this school's own request history. */
  @Get('requests')
  @UseGuards(RolesGuard)
  @Roles('Admin')
  async listRequests() {
    return { requests: await this.core.listSubscriptionRequests(this.tenant()) };
  }

  /** POST /subscription/requests — ask the platform owner for a different plan. */
  @Post('requests')
  @UseGuards(RolesGuard)
  @Roles('Admin')
  async createRequest(@Body() body: unknown) {
    const parsed = CreateSubscriptionRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues[0]?.message ?? 'requestedTier must be one of starter, professional, enterprise',
      );
    }
    const ctx = this.context.get();
    try {
      const request = await this.core.createSubscriptionRequest(ctx.tenantId, {
        requestedTier: parsed.data.requestedTier,
        message: parsed.data.message,
        requestedBy: ctx.userId,
      });
      // Nudge the platform team. Best-effort and awaited-but-swallowed: the
      // request is already stored and visible in the backoffice queue, so a mail
      // outage must never turn a successful submission into an error. Same
      // arrangement as the lead forms, including the Reply-To.
      await this.core
        .sendMail({
          to: leadsNotifyAddress(),
          subject: `[Plan] ${request.tenantName ?? request.tenantId}: ${request.currentTier} → ${request.requestedTier}`,
          text: [
            `Organization : ${request.tenantName ?? request.tenantId} (${request.tenantId})`,
            `Requested by : ${request.requestedByEmail ?? '—'}`,
            `Change       : ${request.currentTier} → ${request.requestedTier}`,
            '',
            `Message      : ${request.message ?? '—'}`,
            '',
            'Approve or reject it in the backoffice under Plan Requests.',
          ].join('\n'),
          ...(request.requestedByEmail ? { replyTo: request.requestedByEmail } : {}),
          plain: true,
        })
        .catch(() => false);
      return { request };
    } catch (e) {
      // "already pending" / "already on that plan" are both the caller's
      // situation, not a server fault.
      throw new BadRequestException((e as Error).message);
    }
  }

  /** DELETE /subscription/requests/:id — withdraw a request nobody has reviewed yet. */
  @Delete('requests/:id')
  @UseGuards(RolesGuard)
  @Roles('Admin')
  async cancelRequest(@Param('id') id: string) {
    try {
      return { request: await this.core.cancelSubscriptionRequest(this.tenant(), id) };
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  /**
   * POST /subscription/checkout — Admin starts Stripe Checkout for one configured price.
   * The browser is sent to Stripe. The tier changes only when the signed webhook arrives.
   */
  @Post('checkout')
  @UseGuards(RolesGuard)
  @Roles('Admin')
  async checkout(@Body() body: unknown) {
    const parsed = StripeCheckoutSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('tier and interval are required');
    const ctx = this.context.get();
    try {
      return await this.core.createStripeCheckout(ctx.tenantId, {
        tier: parsed.data.tier,
        interval: parsed.data.interval,
        email: ctx.email ?? '',
        returnBase: tenantAppUrl(ctx.tenantId),
      });
    } catch (e) {
      throw billingHttpError(e);
    }
  }

  /** POST /subscription/portal — Admin opens the Stripe Customer Portal. */
  @Post('portal')
  @UseGuards(RolesGuard)
  @Roles('Admin')
  async portal() {
    const ctx = this.context.get();
    try {
      return await this.core.createStripePortal(ctx.tenantId, tenantAppUrl(ctx.tenantId));
    } catch (e) {
      throw billingHttpError(e);
    }
  }

  /**
   * PUT /subscription — set the tier directly.
   *
   * Off by default (see selfServiceTierChangeAllowed): a school cannot grant
   * itself a paid plan. It stays behind the flag because the test stacks need a
   * one-call way to put a tenant on a tier, and because a self-hosted operator
   * running the platform for their own institution has nobody to ask.
   */
  @Put()
  @UseGuards(RolesGuard)
  @Roles('Admin')
  async update(@Body() body: unknown) {
    if (!selfServiceTierChangeAllowed()) {
      throw new ForbiddenException(
        'Plan changes are reviewed by the platform team. Submit a request from the Subscription page.',
      );
    }
    const parsed = UpdateSubscriptionSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('tier must be one of starter, professional, enterprise');
    await this.core.updateSubscription(this.tenant(), parsed.data.tier);
    return this.core.getSubscription(this.tenant()); // updated SubscriptionResponse
  }
}

function billingHttpError(err: unknown): BadRequestException | ServiceUnavailableException {
  const message = err instanceof Error ? err.message : 'Stripe billing could not be started';
  if (message === 'Stripe billing is not configured') return new ServiceUnavailableException(message);
  if (
    message === 'Stripe customer is not linked' ||
    message === 'invalid return url' ||
    message === 'school not found' ||
    message.startsWith('A paid subscription is already active')
  ) {
    return new BadRequestException(message);
  }
  return new ServiceUnavailableException('Stripe billing could not be started');
}
