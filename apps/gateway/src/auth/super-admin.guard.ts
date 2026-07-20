import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { UserClaims } from './auth.service';
import { clientIp } from '../client-ip';

/**
 * The platform-owner bouncer for the Super Admin backoffice. Runs after
 * AuthGuard on the /admin/* controllers: a request is allowed ONLY if the
 * verified JWT carries `isSuperAdmin === true`. Missing/invalid token → 401;
 * authenticated but not a platform owner → 403.
 *
 * The flag is set MANUALLY in the DB (or the bootstrap script) and copied into
 * the token at login, so a normal tenant Admin — however privileged inside their
 * own tenant — can never reach these cross-tenant routes.
 *
 * MFA hardening (Step 7): when ADMIN_REQUIRE_MFA=true a super admin whose token
 * says MFA is not active is refused, forcing TOTP enrolment before any backoffice
 * access. Off by default so a freshly-bootstrapped owner isn't locked out before
 * they can enrol.
 *
 * IP allow-list (Step 7): when ADMIN_IP_ALLOWLIST is set (comma-separated), any
 * /admin request from an IP not on the list is refused before auth is even
 * considered. Empty (default) = no network restriction.
 */
// The IP this allow-list trusts comes from the single shared resolver — see
// client-ip.ts for why X-Real-IP wins and why the FIRST X-Forwarded-For entry
// must never be used (it is attacker-controlled and defeated this check).

@Injectable()
export class SuperAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();

    // Network restriction first (defence in depth, before any auth logic).
    const allow = (process.env.ADMIN_IP_ALLOWLIST ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (allow.length && !allow.includes(clientIp(req))) {
      throw new ForbiddenException('Access from this network is not permitted');
    }

    const user = req.user as UserClaims | undefined;
    if (!user) throw new UnauthorizedException('Missing or invalid token');
    if (user.isSuperAdmin !== true) throw new ForbiddenException('Super admin access required');

    if (process.env.ADMIN_REQUIRE_MFA === 'true' && user.mfaEnabled !== true) {
      throw new ForbiddenException('Super admin access requires MFA to be enabled');
    }
    return true;
  }
}
