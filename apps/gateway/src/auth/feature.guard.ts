import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FEATURE_KEY } from './feature.decorator';
import { IS_PUBLIC_KEY } from './public.decorator';
import { UserClaims } from './auth.service';
import { CoreClient } from '../core-client.service';

/**
 * Subscription feature gate. Runs after AuthGuard: it reads the required feature
 * from `@Feature(...)` and asks the CORE service (over the bus) whether the
 * caller's tenant tier unlocks it. Not unlocked → 403 with an upgrade message.
 * Routes with no `@Feature(...)` — or marked `@Public()` — pass through.
 */
@Injectable()
export class FeatureGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly core: CoreClient,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;

    const feature = this.reflector.getAllAndOverride<string | undefined>(FEATURE_KEY, [context.getHandler(), context.getClass()]);
    if (!feature) return true; // no feature requirement on this route

    const req = context.switchToHttp().getRequest();
    const user = req.user as UserClaims | undefined;
    if (!user) throw new UnauthorizedException('Missing or invalid token');

    const allowed = await this.core.checkFeature(user.tenantId, feature);
    if (!allowed) throw new ForbiddenException('Upgrade your subscription to access this feature');

    // Role-level access (managed by an Admin). Admin is always unrestricted; any
    // other role with a non-null `permissions` list may only reach listed features.
    if (user.role && user.role !== 'Admin') {
      const role = await this.core.getRoleByName(user.tenantId, user.role);
      const perms = role?.permissions ?? null;
      if (perms !== null && !perms.includes(feature)) {
        throw new ForbiddenException('Your role does not have access to this feature');
      }
    }
    return true;
  }
}
