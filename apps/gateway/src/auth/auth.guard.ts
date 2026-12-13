import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from './public.decorator';

/**
 * Endpoints an IMPERSONATED session ("log in as", UsersController.impersonate)
 * may never reach. The token is the student's/teacher's/parent's in every other
 * respect, so without this list an Admin looking at a student's view could
 * change that person's password, enrol their TOTP, hop to another school the
 * person belongs to, or mint a further session — none of which is "seeing what
 * they see". Matched on the path prefix (originalUrl, see ContextMiddleware).
 */
const IMPERSONATION_BLOCKED_PREFIXES = [
  '/auth/change-password',
  '/auth/mfa',
  '/auth/switch-school',
  '/auth/schools',
  '/auth/admin',
  '/auth/resend-verification',
  '/users',
];

function requestPath(req: { originalUrl?: string; path?: string }): string {
  return (req.originalUrl ?? req.path ?? '').split('?')[0];
}

/**
 * A guard is a bouncer on a door. This one checks that the request already has a
 * valid user attached (put there by the ContextMiddleware after reading a good
 * token). No user → 401 Unauthorized, the request never reaches the handler.
 *
 * Routes marked @Public() are waved through — they need no token at all.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest();
    // `scope` backstop: verifyToken already refuses single-purpose tokens (MFA
    // challenge, SSO state); one that still got here is not a session.
    if (!req.user || req.user.scope !== undefined) {
      throw new UnauthorizedException('Missing or invalid token');
    }
    // Email-verification gate (defense in depth). Login already refuses unverified
    // users; this also catches any token minted while a flag was off but presented
    // after it was turned on. A missing claim (older token) is treated as verified,
    // so nothing breaks. Enforced globally (EMAIL_VERIFICATION_ENFORCED) OR, for
    // Admin accounts only, via ADMIN_EMAIL_VERIFICATION_ENFORCED — kept in lockstep
    // with mustVerifyEmail() in auth.controller.
    const adminOnly = process.env.ADMIN_EMAIL_VERIFICATION_ENFORCED === 'true' && req.user.role === 'Admin';
    if ((process.env.EMAIL_VERIFICATION_ENFORCED === 'true' || adminOnly) && req.user.emailVerified === false) {
      throw new ForbiddenException('Please verify your email before accessing this resource.');
    }
    if (req.user.impersonatorId) {
      const path = requestPath(req);
      if (IMPERSONATION_BLOCKED_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) {
        throw new ForbiddenException('This action is not available while viewing the app as another user.');
      }
    }
    return true;
  }
}
