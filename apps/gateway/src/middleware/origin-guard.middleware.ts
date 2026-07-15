import { Injectable, NestMiddleware } from '@nestjs/common';

/**
 * CSRF defense via server-side Origin/Referer validation (Layer 4.4), for
 * state-changing methods only (POST/PUT/PATCH/DELETE). Safe methods are never
 * blocked.
 *
 * OPT-IN and default OFF (CSRF_ORIGIN_CHECK=true to enable), because a bare
 * token-in-header API (like the current SPA) legitimately sends requests with no
 * Origin from some clients. Enable it once the frontend runs from known origins.
 *
 *   CSRF_ORIGIN_CHECK=true
 *   CSRF_ALLOWED_ORIGINS="https://app.eduscola.com,https://*.eduscola.com"
 *
 * When on: an allowed Origin/Referer passes; a request whose Origin/Referer host
 * equals the request Host passes (same-origin); anything cross-origin is 403.
 * A missing Origin AND Referer is allowed unless CSRF_STRICT=true (then 403),
 * so non-browser API clients aren't broken by default.
 */
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

@Injectable()
export class OriginGuardMiddleware implements NestMiddleware {
  private allowlist(): string[] {
    return (process.env.CSRF_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
  }

  /** Match a host against an allow entry that may be an origin, host, or *.suffix wildcard. */
  private matches(host: string, entry: string): boolean {
    const e = entry.replace(/^https?:\/\//, '').replace(/\/$/, '');
    if (e.startsWith('*.')) return host === e.slice(2) || host.endsWith(e.slice(1)); // *.x → x or *.x
    return host === e;
  }

  private hostOf(value: string | undefined): string | null {
    if (!value) return null;
    try {
      return new URL(value).host.toLowerCase();
    } catch {
      return null;
    }
  }

  use(req: any, res: any, next: () => void): void {
    if (process.env.CSRF_ORIGIN_CHECK !== 'true') return next();
    if (!MUTATING.has(req.method)) return next();

    const originHost = this.hostOf(req.headers['origin']) ?? this.hostOf(req.headers['referer']);
    const requestHost = String(req.headers['host'] ?? '').toLowerCase();

    if (!originHost) {
      // No browser-set origin: allow (API clients) unless strict mode demands it.
      if (process.env.CSRF_STRICT === 'true') {
        res.status(403).json({ statusCode: 403, message: 'Missing Origin/Referer on a state-changing request.' });
        return;
      }
      return next();
    }

    const ok = originHost === requestHost || this.allowlist().some((e) => this.matches(originHost, e));
    if (!ok) {
      res.status(403).json({ statusCode: 403, message: 'Cross-origin request blocked.' });
      return;
    }
    next();
  }
}
