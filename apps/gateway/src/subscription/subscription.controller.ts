import { BadRequestException, Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { RequestContextService } from '@eduscola/bus';
import { UpdateSubscriptionSchema } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CoreClient } from '../core-client.service';

/**
 * Subscription surface. Reading tier/usage is open to any authenticated member;
 * changing the tier is Admin-only. Everything is resolved from the CORE service
 * over the bus (CoreClient) — the gateway holds no database.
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

  /** PUT /subscription — change the tier (Admin only). Limits reset to the tier. */
  @Put()
  @UseGuards(RolesGuard)
  @Roles('Admin')
  async update(@Body() body: unknown) {
    const parsed = UpdateSubscriptionSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('tier must be one of starter, professional, enterprise');
    await this.core.updateSubscription(this.tenant(), parsed.data.tier);
    return this.core.getSubscription(this.tenant()); // updated SubscriptionResponse
  }
}
