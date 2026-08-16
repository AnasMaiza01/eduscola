import { Body, Controller, Post, UseGuards, BadRequestException, InternalServerErrorException } from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { BroadcastNotificationSchema } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CoreClient } from '../core-client.service';

/**
 * Notifications administration — system announcements.
 *
 * Portal-scoped reads (list / unread / mark-read) live on the portal controllers
 * (they resolve the recipient by the caller's own JWT email). This controller is
 * the ONE staff-side write: an Admin broadcasts an announcement to every
 * user of the tenant (Manager is an operational finance/HR role now, not a
 * second Admin — system-wide broadcasts aren't in its remit).
 * The recipient list is resolved from the control plane (CoreClient.listUsers)
 * and shipped to the notifications plugin over the bus.
 */
@Controller('notifications')
@UseGuards(AuthGuard, RolesGuard)
@Roles('Admin')
export class NotificationsController {
  constructor(
    private readonly core: CoreClient,
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  @Post('broadcast')
  async broadcast(@Body() body: unknown) {
    const parsed = BroadcastNotificationSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('title is required');
    const tenantId = this.context.get().tenantId;
    let users;
    try {
      users = await this.core.listUsers(tenantId);
    } catch (e) {
      throw new InternalServerErrorException((e as Error).message);
    }
    const userEmails = [...new Set((users as { email?: string }[]).map((u) => String(u.email ?? '').trim().toLowerCase()).filter(Boolean))];
    if (!userEmails.length) throw new BadRequestException('this tenant has no users to notify');
    const res = await this.bus.request({
      targetPlugin: 'notifications',
      operation: 'broadcast',
      version: 1,
      tenantId,
      source: 'gateway',
      payload: { userEmails, ...parsed.data },
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'broadcast failed');
    return res.payload; // { count }
  }
}
