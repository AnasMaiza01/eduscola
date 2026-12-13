import { Injectable, NestMiddleware } from '@nestjs/common';
import { RequestContextService } from '@eduscola/bus';
import { ACADEMIC_YEAR_HEADER, isYearId } from '@eduscola/contracts';
import { v4 as uuid } from 'uuid';
import { AuthService, UserClaims } from '../auth/auth.service';
import { TokenBlacklistService } from '../auth/token-blacklist.service';
import { sessionFingerprint, fingerprintingEnabled } from '../auth/session-fingerprint';
import { clientIp as resolveClientIp } from '../client-ip';

/** Client IP for the session fingerprint — see client-ip.ts (spoof-resistant). */
function clientIp(req: any): string {
  return resolveClientIp(req);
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

/**
 * Paths that must survive a host/token disagreement (0036) — either because
 * they are the way OUT of it ("which schools do I belong to?" / "put me in
 * this one"), or because they ESTABLISH a session in the first place and so
 * must never be blocked by a token left over from a different one.
 *
 * The second half is not hypothetical: a login that once resolved to the
 * wrong school (no tenantCode sent, a stale cached bundle, whatever) sets a
 * cookie on THIS host for THAT school. Every later request here — including a
 * RETRY of the very login that would fix it — then carries that mismatched
 * token and gets rejected before the fresh credentials are ever checked,
 * leaving the account permanently unable to sign in on this host until the
 * cookie expires or is cleared by hand. None of login/mfa-login/mfa-recovery
 * read req.user, so letting a stale token ride through unstamped costs
 * nothing — and switch-school/memberships already re-check membership and
 * suspension server-side, so exempting the lot grants nothing either: a token
 * for school A still cannot READ school B through any of these doors.
 */
const SUBDOMAIN_GUARD_EXEMPT_PATHS = [
  '/auth/memberships',
  '/auth/switch-school',
  '/auth/login',
  '/auth/mfa/login',
  '/auth/mfa/recovery',
];
/**
 * Read the path from `originalUrl`, NOT `req.path`: this middleware is bound
 * with forRoutes('*'), which mounts it under a wildcard, so Express reports the
 * matched prefix in `baseUrl` and leaves `req.path` as '/' for every request.
 */
function isSubdomainGuardExemptPath(req: { originalUrl?: string; path?: string }): boolean {
  const raw = req.originalUrl ?? req.path ?? '';
  const p = raw.split('?')[0].replace(/\/+$/, '');
  return SUBDOMAIN_GUARD_EXEMPT_PATHS.includes(p);
}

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
        claims.scope !== undefined || // backstop: a single-purpose token is never a session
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
        if (tenantCode && tenantCode !== claims.tenantId && !isSubdomainGuardExemptPath(req)) {
          res.status(403).json({ statusCode: 403, message: 'Token does not belong to this tenant subdomain' });
          return;
        }
        // The academic year the user is looking at. A malformed value is refused rather
        // than ignored: silently falling back to the active year would write into the
        // wrong year's schema. Absent = the tenant's active year (resolved in core).
        const rawYear = req.headers[ACADEMIC_YEAR_HEADER];
        const yearHeader = Array.isArray(rawYear) ? rawYear[0] : rawYear;
        if (yearHeader !== undefined && yearHeader !== '' && !isYearId(yearHeader)) {
          res.status(400).json({ statusCode: 400, message: 'Invalid X-Academic-Year header' });
          return;
        }
        req.user = claims;
        // Run the rest of this request INSIDE this school's context.
        this.context.run(
          {
            tenantId: claims.tenantId,
            correlationId,
            userId: claims.userId,
            email: claims.email ?? null,
            role: claims.role ?? null,
            ...(claims.impersonatorEmail ? { impersonatorEmail: String(claims.impersonatorEmail) } : {}),
            ...(yearHeader ? { academicYearId: yearHeader } : {}),
          },
          () => next(),
        );
        return;
      }
    }
    next();
  }
}
