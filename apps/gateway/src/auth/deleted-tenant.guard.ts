import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { UserClaims } from './auth.service';
import { CoreClient } from '../core-client.service';

/**
 * The soft-deleted-tenant bouncer (0035). Runs on EVERY request, after
 * ContextMiddleware has stamped `req.user` from a valid token.
 *
 * A member of an organization that has been deleted (15-day undo window open,
 * or already purged) must not reach the application: their data is gone or
 * doomed. The guard reads the tenant row over the bus — core caches it with a
 * 300s TTL and both softDeleteTenant/restoreTenant flush that cache — so the
 * block is correct the moment the backoffice acts, with no per-request DB cost
 * in the gateway.
 *
 * Deliberately skipped for platform owners: a super admin must still be able to
 * sign in and restore the organization (mirrors the suspension logic). Public
 * routes and the /admin surface have no member tenant to check, so they pass —
 * the login endpoint applies its own, human-readable message.
 */
@Injectable()
export class DeletedTenantGuard implements CanActivate {
  constructor(private readonly core: CoreClient) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const user = req.user as UserClaims | undefined;
    if (!user || user.isSuperAdmin === true) return true;

    const tenant = await this.core.getTenant(user.tenantId);
    // A missing row means the tenant was PURGED (its row gone) — same block.
    if (!tenant || tenant.deleted_at) {
      throw new ForbiddenException('This school has been deleted. Please contact your administrator.');
    }
    return true;
  }
}
