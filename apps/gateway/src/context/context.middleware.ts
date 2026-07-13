import { Injectable, NestMiddleware } from '@nestjs/common';
import { RequestContextService } from '@eduscola/bus';
import { v4 as uuid } from 'uuid';
import { AuthService, UserClaims } from '../auth/auth.service';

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
  ) {}

  use(req: any, res: any, next: () => void): void {
    const correlationId = (req.headers['x-correlation-id'] as string) || uuid();
    const header = req.headers['authorization'];

    if (typeof header === 'string' && header.startsWith('Bearer ')) {
      const claims: UserClaims | null = this.auth.verifyToken(header.slice(7));
      if (claims) {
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
