import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { normalizeRolePermissions } from '@eduscola/contracts';
import { FEATURE_KEY } from './feature.decorator';
import { IS_PUBLIC_KEY } from './public.decorator';
import { UserClaims } from './auth.service';
import { CoreClient } from '../core-client.service';

/** HTTP methods that only READ — everything else is treated as a write. */
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Subscription feature gate. Runs after AuthGuard: it reads the required feature
 * from `@Feature(...)` and asks the CORE service (over the bus) whether the
 * caller's tenant tier unlocks it. Not unlocked → 403 with an upgrade message.
 * Routes with no `@Feature(...)` — or marked `@Public()` — pass through.
 *
 * On top of the tier gate it enforces the caller's ROLE grants (managed by an
 * Admin). Admin — and any role whose permissions are `null` — is unrestricted.
 * Otherwise access is checked at two levels by the request method: a READ (GET/
 * HEAD/OPTIONS) needs the feature in the role's `view` list; a WRITE (POST/PATCH/
 * PUT/DELETE) needs it in the `write` list.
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

    // Handler + controller requirements are MERGED (see @Feature): a portal tab
    // route requires its own key AND the portal's key. ALL must pass.
    const merged = this.reflector.getAllAndMerge<Array<string | string[]>>(FEATURE_KEY, [context.getHandler(), context.getClass()]);
    const features = [...new Set(merged.flat())].filter(Boolean);
    if (features.length === 0) return true; // no feature requirement on this route

    const req = context.switchToHttp().getRequest();
    const user = req.user as UserClaims | undefined;
    if (!user) throw new UnauthorizedException('Missing or invalid token');

    for (const feature of features) {
      const allowed = await this.core.checkFeature(user.tenantId, feature);
      if (!allowed) throw new ForbiddenException('Upgrade your subscription to access this feature');
    }

    // Role-level access (managed by an Admin). Admin is always unrestricted; any
    // other role with non-null permissions may only reach granted features, with
    // reads and writes checked against the `view` / `write` lists respectively.
    if (user.role && user.role !== 'Admin') {
      const role = await this.core.getRolePermissions(user.tenantId, user.role);
      const perms = normalizeRolePermissions(role.permissions);
      if (perms !== null) {
        const isWrite = !READ_METHODS.has((req.method ?? 'GET').toUpperCase());
        for (const feature of features) {
          if (isWrite) {
            if (!perms.write.includes(feature)) {
              throw new ForbiddenException('Your role has read-only access to this feature');
            }
          } else if (!perms.view.includes(feature)) {
            throw new ForbiddenException('Your role does not have access to this feature');
          }
        }
      }
    }
    return true;
  }
}
