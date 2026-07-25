import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { adminProfileAllows, AdminProfile } from '@eduscola/contracts';
import { CoreClient } from '../core-client.service';
import { UserClaims } from './auth.service';

/**
 * Narrows what a platform operator may reach, per the SEVEN administration
 * profiles of cahier des charges §9 (Super administrateur, Administrateur
 * technique, Administrateur fonctionnel, Support, Commercial, Gestionnaire de
 * contenu, Direction).
 *
 * This sits BEHIND SuperAdminGuard, never instead of it: the `is_super_admin`
 * flag remains the gate onto `/admin/*` at all, and this decides which parts of
 * it a given profile sees. Two independent questions — "may you be here?" and
 * "what may you do here?" — and collapsing them into one check is how a support
 * operator ends up able to suspend a tenant.
 *
 * NON-BREAKING BY CONSTRUCTION: `admin_profile` is NULL for every account that
 * predates it, and `adminProfileAllows(null, …)` returns true. Existing super
 * admins are unaffected until someone assigns them a profile.
 *
 * The profile is read from the DATABASE on each request rather than from the
 * JWT. A claim would be stale for the life of a token, so demoting someone from
 * `fonctionnel` to `support` would not take effect until they signed in again —
 * the wrong behaviour for a control that exists to remove access.
 */
export const ADMIN_CAPABILITY_KEY = 'adminCapability';

/** Require a capability (e.g. `@AdminCapability('cms')`) on a controller or handler. */
export const AdminCapability = (capability: string): MethodDecorator & ClassDecorator =>
  SetMetadata(ADMIN_CAPABILITY_KEY, capability);

@Injectable()
export class AdminCapabilityGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly core: CoreClient,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<string | undefined>(ADMIN_CAPABILITY_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!required) return true;

    const req = ctx.switchToHttp().getRequest<{ user?: UserClaims }>();
    const claims = req.user;
    if (!claims) throw new ForbiddenException('Not authenticated');

    // A read is implied by write access, so GETs ask for `<cap>:read` and a
    // profile holding plain `<cap>` satisfies it (see adminProfileAllows).
    const method = ctx.switchToHttp().getRequest<{ method?: string }>().method ?? 'GET';
    const capability = ['GET', 'HEAD', 'OPTIONS'].includes(method) ? `${required}:read` : required;

    const user = await this.core.getUserById(claims.userId).catch(() => null);
    const profile = (user as { admin_profile?: string | null } | null)?.admin_profile as AdminProfile | null | undefined;
    if (!adminProfileAllows(profile ?? null, capability)) {
      throw new ForbiddenException(
        `Your administration profile (${profile}) does not grant "${capability}".`,
      );
    }
    return true;
  }
}
