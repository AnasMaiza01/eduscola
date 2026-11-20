import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, Post, Query, Req, ServiceUnavailableException, UseGuards,
} from '@nestjs/common';
import { PushSubscriptionSchema, PushUnsubscribeSchema } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { RequestWithUser } from '../admin/admin.util';
import { CoreClient } from '../core-client.service';

/**
 * Web push for the installable app — a signed-in person managing THEIR OWN
 * devices in the school they are signed in to.
 *
 * Every role may use it (a notification preference is not an ERP feature, and
 * installing the app grants nothing), so there is no @Feature and no @Roles.
 * WHO and WHICH SCHOOL are never read from the request: both come from the
 * verified session, and core checks the membership again. There is no route
 * here that names another user.
 */
@Controller('push')
@UseGuards(AuthGuard)
export class PushController {
  constructor(private readonly core: CoreClient) {}

  private who(req: RequestWithUser): { tenantId: string; userId: string } {
    const tenantId = req.user?.tenantId;
    const userId = req.user?.userId;
    if (!tenantId || !userId) throw new BadRequestException('a school session is required');
    return { tenantId, userId };
  }

  /** Whether push is available on this platform, and the key a browser subscribes with (public by nature). */
  @Get('config')
  async config() {
    return this.core.pushConfig();
  }

  /** The caller's devices. `endpoint` (this browser's own) only marks which row is "this device". */
  @Get('devices')
  async devices(@Req() req: RequestWithUser, @Query('endpoint') endpoint?: string) {
    const { tenantId, userId } = this.who(req);
    return { devices: await this.core.pushDevices(tenantId, userId, endpoint) };
  }

  @Post('subscriptions')
  @HttpCode(204)
  async subscribe(@Req() req: RequestWithUser, @Body() body: unknown): Promise<void> {
    const { tenantId, userId } = this.who(req);
    const parsed = PushSubscriptionSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('invalid push subscription');
    if (!(await this.core.pushConfig()).enabled) throw new ServiceUnavailableException('push notifications are not enabled');
    const ua = String((req as unknown as { headers?: Record<string, unknown> }).headers?.['user-agent'] ?? '').slice(0, 400);
    await this.core.pushSubscribe(tenantId, userId, parsed.data, ua);
  }

  /** Remove this browser (`endpoint`) or one listed device (`id`). Only ever the caller's own. */
  @Delete('subscriptions')
  async unsubscribe(@Req() req: RequestWithUser, @Body() body: unknown, @Query('id') id?: string) {
    const { tenantId, userId } = this.who(req);
    if (id) return { removed: await this.core.pushUnsubscribe(tenantId, userId, { id: String(id).slice(0, 32) }) };
    const parsed = PushUnsubscribeSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('endpoint or id is required');
    return { removed: await this.core.pushUnsubscribe(tenantId, userId, { endpoint: parsed.data.endpoint }) };
  }

  /** "Send me a test notification" — to the caller's own devices. */
  @Post('test')
  async test(@Req() req: RequestWithUser) {
    const { tenantId, userId } = this.who(req);
    if (!(await this.core.pushConfig()).enabled) throw new ServiceUnavailableException('push notifications are not enabled');
    return { sent: await this.core.pushTest(tenantId, userId) };
  }
}
