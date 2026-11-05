import { CanActivate, ExecutionContext, Injectable, NotFoundException } from '@nestjs/common';
import { CoreClient } from '../core-client.service';

@Injectable()
export class HealthPluginEnabledGuard implements CanActivate {
  constructor(private readonly core: CoreClient) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{ user?: { tenantId?: string } }>();
    const tenantId = request.user?.tenantId;
    if (!tenantId) throw new NotFoundException();

    const subscription = await this.core.getSubscription(tenantId);
    if (!subscription.enabledPlugins?.includes('health-internships')) {
      throw new NotFoundException();
    }
    return true;
  }
}
