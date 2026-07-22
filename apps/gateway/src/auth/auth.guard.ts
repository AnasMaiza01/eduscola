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
    if (!req.user) {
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
    return true;
  }
}
