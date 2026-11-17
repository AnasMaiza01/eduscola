import { CanActivate, ExecutionContext, Injectable, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../auth/public.decorator';
import { CoreClient } from '../core-client.service';

/**
 * The Internships module is enabled per tenant (plugin installation). When a
 * school has it switched off, every authenticated route answers 404 — the module
 * does not exist for that school — instead of a 400 from the bus. The tier gate
 * (FeatureGuard 'internships') still applies on top. Public magic-link / file-link
 * routes carry their own tenant; their bus call fails closed if the plugin is off.
 */
@Injectable()
export class InternshipsEnabledGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly core: CoreClient,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()])) return true;
    const tenantId = context.switchToHttp().getRequest<{ user?: { tenantId?: string } }>().user?.tenantId;
    if (!tenantId) throw new NotFoundException();
    const subscription = await this.core.getSubscription(tenantId).catch(() => null);
    if (!subscription?.enabledPlugins?.includes('internships')) throw new NotFoundException('the internships module is not enabled for this school');
    return true;
  }
}
