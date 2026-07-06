import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from './roles.decorator';
import { IS_PUBLIC_KEY } from './public.decorator';
import { UserClaims } from './auth.service';

/**
 * The RBAC bouncer. Runs after AuthGuard: it reads the required role names from
 * the `@Roles(...)` metadata and compares them against the authenticated user's
 * role (from the verified JWT). Missing token → 401 (defence in depth); wrong
 * role → 403 Forbidden. Routes with no `@Roles(...)` are unaffected.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    // @Public() routes bypass RBAC entirely (they also bypass AuthGuard).
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const required = this.reflector.getAllAndOverride<string[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true; // no role requirement on this route

    const req = context.switchToHttp().getRequest();
    const user = req.user as UserClaims | undefined;
    if (!user) throw new UnauthorizedException('Missing or invalid token');
    if (!user.role || !required.includes(user.role)) {
      throw new ForbiddenException(`Requires role: ${required.join(' or ')}`);
    }
    return true;
  }
}
