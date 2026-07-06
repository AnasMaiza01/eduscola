import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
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
    return true;
  }
}
