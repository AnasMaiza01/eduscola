import { Injectable, NestMiddleware } from '@nestjs/common';
import { RequestContextService } from '@eduscola/bus';
import { v4 as uuid } from 'uuid';
import { AuthService, UserClaims } from '../auth/auth.service';
import { TokenBlacklistService } from '../auth/token-blacklist.service';
import { sessionFingerprint, fingerprintingEnabled } from '../auth/session-fingerprint';

/** Best-effort client IP (honours X-Forwarded-For behind Caddy/Cloudflare). */
function clientIp(req: any): string {
  const fwd = (req.headers?.['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim();
  return fwd || req.ip || req.socket?.remoteAddress || '';
}

/**
 * Tenant resolution — the middleware every request passes through first.
 *
 * In plain terms: it looks at your token, figures out WHICH SCHOOL you belong to,
 * and "stamps" that onto the request so the core platform automatically opens the
 * right school's data and nobody else's. It also gives each request a
 * correlationId — a tracking number so we can follow one request through the logs.
 *
 * Requests without a valid token simply pass through un-stamped (e.g. /health and
 * /auth/login, which don't belong to a school yet).
 */
@Injectable()
export class ContextMiddleware implements NestMiddleware {
  constructor(
    private readonly auth: AuthService,
    private readonly context: RequestContextService,
    private readonly blacklist: TokenBlacklistService,
  ) {}

  use(req: any, res: any, next: () => void): void {
    const correlationId = (req.headers['x-correlation-id'] as string) || uuid();
    // Accept the token from EITHER the Authorization header (existing clients,
    // all e2e) OR the httpOnly `token` cookie (Phase 2). Header wins if both are
    // present. cookie-parser (main.ts) populates req.cookies.
    const header = req.headers['authorization'];
    const bearer =
      typeof header === 'string' && header.startsWith('Bearer ')
        ? header.slice(7)
        : (req.cookies?.token as string | undefined);

    if (bearer) {
      const claims: UserClaims | null = this.auth.verifyToken(bearer);
      // A revoked (logged-out), globally-invalidated (password/MFA change), or
      // fingerprint-mismatched token is treated as no token: fall through
      // un-stamped so AuthGuard answers 401.
      const bad =
        !claims ||
        this.blacklist.isRevoked(claims.jti) ||
        this.blacklist.isStale(claims.userId, claims.iat) ||
        (fingerprintingEnabled() &&
          !!claims.fp &&
          claims.fp !== sessionFingerprint({ userAgent: req.headers['user-agent'], ip: clientIp(req) }));
      if (claims && !bad) {
        // Multi-tenant subdomain guard: when the request came in on a tenant's
        // subdomain (resolved by SubdomainTenantResolver into req.tenantCode), the
        // token MUST belong to that tenant — otherwise a valid token for tenant A
        // could be replayed on tenant B's subdomain. No subdomain → unchanged.
        const tenantCode: string | null = req.tenantCode ?? null;
        if (tenantCode && tenantCode !== claims.tenantId) {
          res.status(403).json({ statusCode: 403, message: 'Token does not belong to this tenant subdomain' });
          return;
        }
        req.user = claims;
        // Run the rest of this request INSIDE this school's context.
        this.context.run(
          { tenantId: claims.tenantId, correlationId, userId: claims.userId, role: claims.role ?? null },
          () => next(),
        );
        return;
      }
    }
    next();
  }
}
