import { Injectable, NestMiddleware } from '@nestjs/common';
import { clientIp as resolveClientIp } from '../client-ip';
import { AuthService } from '../auth/auth.service';

/**
 * Aggressive rate limiting (Layer 4.5), in-memory sliding window per client IP.
 *
 * OPT-IN and default OFF (RATE_LIMIT=true to enable), so it never interferes with
 * the e2e suites or a single-tenant dev box. Three buckets, each configurable:
 *   - auth attempts  (login/register/verify/resend): 5 per 15 min   [RATE_LIMIT_LOGIN]
 *     (admin-token /auth/admin/* is exempt — see below; it guesses no secret)
 *   - authenticated API calls:            100 per min PER USER      [RATE_LIMIT_AUTH]
 *     + a per-IP ceiling for all signed-in users together:
 *                                        1000 per min              [RATE_LIMIT_AUTH_IP]
 *   - unauthenticated API calls:                      10 per min     [RATE_LIMIT_ANON]
 *
 * Signed-in traffic is counted per USER, not per IP. Keyed by IP, one school
 * behind one office NAT shared a single 100/min budget — a dashboard page makes
 * 15–30 calls, so a handful of staff working at once got "Too many requests"
 * all day (and on the dev stack, reached through an SSH tunnel, EVERY request
 * — the SPA, the workers, the Dev Editor, scripts — arrives from 127.0.0.1).
 * The user id comes from a VERIFIED token (HMAC, same check ContextMiddleware
 * runs); an invalid/expired token gets the anonymous bucket, so forging tokens
 * cannot mint fresh per-user budgets.
 * Over the limit → 429 with a Retry-After hint.
 *
 * Storage note: in-memory = per-instance. Behind multiple gateways, put this at
 * the edge (Cloudflare / a Redis-backed limiter) so counts are shared — the WAF
 * config in deploy/security/ does exactly that.
 */
type Bucket = { count: number; resetAt: number };

@Injectable()
export class RateLimitMiddleware implements NestMiddleware {
  private readonly hits = new Map<string, Bucket>();
  private lastSweep = 0;

  constructor(private readonly auth: AuthService) {}

  /** Account id of a VERIFIED bearer/cookie token, or null. */
  private verifiedUserId(req: any): string | null {
    const header = req.headers?.['authorization'];
    const token =
      typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : (req.cookies?.token as string | undefined);
    if (!token) return null;
    return this.auth.verifyToken(token)?.userId ?? null;
  }

  /** Signed-in bucket: per user, plus a generous per-IP ceiling (NAT-wide flood guard). */
  private overAuthed(userId: string, ip: string, now: number): number {
    const perUser = this.over(`user:${userId}`, this.num(process.env.RATE_LIMIT_AUTH, 100), 60_000, now);
    const perIp = this.over(`authip:${ip}`, this.num(process.env.RATE_LIMIT_AUTH_IP, 1000), 60_000, now);
    return Math.max(perUser, perIp);
  }

  private num(env: string | undefined, def: number): number {
    const n = Number(env);
    return Number.isFinite(n) && n > 0 ? n : def;
  }

  // Spoof-resistant: a forgeable IP here means a fresh bucket per request,
  // i.e. no rate limiting at all. See client-ip.ts.
  private clientIp(req: any): string {
    return resolveClientIp(req, 'unknown');
  }

  /** Fixed-window check; returns remaining seconds if the key is over budget, else 0. */
  private over(key: string, limit: number, windowMs: number, now: number): number {
    const b = this.hits.get(key);
    if (!b || b.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + windowMs });
      return 0;
    }
    b.count += 1;
    return b.count > limit ? Math.ceil((b.resetAt - now) / 1000) : 0;
  }

  private sweep(now: number): void {
    if (now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    for (const [k, b] of this.hits) if (b.resetAt <= now) this.hits.delete(k);
  }

  use(req: any, res: any, next: () => void): void {
    if (process.env.RATE_LIMIT !== 'true') return next();
    const now = Date.now();
    this.sweep(now);
    const ip = this.clientIp(req);
    // originalUrl, not path/url: '*'-mounted middleware sees a stripped '/'.
    const path: string = req.originalUrl || req.url || '';
    // Stripe retries this endpoint. The signature is the credential, and a
    // 429 would make Stripe back off a payment that already succeeded.
    if (path.startsWith('/billing/stripe/webhook')) return next();

    let retry = 0;
    if (req.method === 'POST' && path.startsWith('/auth/mfa/setup') && req.headers['authorization']) {
      /**
       * MFA ENROLMENT must never be rate-limited into a lockout.
       *
       * When MFA_ENFORCED is on, an account past its grace deadline gets 403
       * MFA_SETUP_REQUIRED on every protected route, and MfaEnforcementMiddleware
       * deliberately exempts /auth/mfa so enrolment stays reachable. But this
       * limiter put /auth/mfa/setup in the 5-per-15-min LOGIN bucket, so a user
       * who had just spent those attempts logging in hit 429 on the one route
       * that could have unblocked them — locked out with no way to comply.
       *
       * Only `setup`, and only WITH a token: it requires a valid session and
       * generates the secret server-side, guessing nothing. mfa/verify,
       * mfa/login, mfa/recovery and mfa/disable all submit a code and stay in
       * the strict bucket below, because those ARE brute-force surfaces.
       */
      const uid = this.verifiedUserId(req);
      retry = uid ? this.overAuthed(uid, ip, now) : this.over(`login:${ip}`, this.num(process.env.RATE_LIMIT_LOGIN, 5), 15 * 60_000, now);
    } else if (req.method === 'POST' && path.startsWith('/auth/admin/') && req.headers['authorization']) {
      /**
       * Admin-only auth operations (currently /auth/admin/set-password) are NOT
       * a brute-force surface: they require an Admin token and involve guessing
       * no secret. Sharing the 5-per-15-min login bucket meant an admin
       * provisioning users in bulk was cut off after the fifth account, with the
       * user row created and its login silently missing.
       *
       * Deliberately narrow: only `/auth/admin/*`, and only WITH a token. Plain
       * /auth/login, /auth/register and /auth/change-password keep the strict
       * window — those DO involve guessing a password.
       */
      const uid = this.verifiedUserId(req);
      retry = uid ? this.overAuthed(uid, ip, now) : this.over(`login:${ip}`, this.num(process.env.RATE_LIMIT_LOGIN, 5), 15 * 60_000, now);
    } else if (req.method === 'POST' && /^\/auth\/logout(\/|\?|$)/.test(path) && this.verifiedUserId(req)) {
      /**
       * Signing OUT guesses no secret and needs a valid session. In the strict
       * 5-per-15-min sign-in bucket, a user who logged out and back in a couple
       * of times was then told "Too many requests" on the NEXT real login.
       */
      retry = this.overAuthed(this.verifiedUserId(req) as string, ip, now);
    } else if (req.method === 'POST' && path.startsWith('/auth/')) {
      // Brute-force surface: strict window on auth attempts.
      retry = this.over(`login:${ip}`, this.num(process.env.RATE_LIMIT_LOGIN, 5), 15 * 60_000, now);
    } else if (path.startsWith('/admin')) {
      // Super Admin backoffice: a tiny, trusted surface — limit it aggressively
      // (checked before the generic authed bucket, since admin requests carry a
      // token). Tune with ADMIN_RATE_LIMIT (default 60/min).
      retry = this.over(`admin:${ip}`, this.num(process.env.ADMIN_RATE_LIMIT, 60), 60_000, now);
    } else {
      const uid = this.verifiedUserId(req);
      if (uid) retry = this.overAuthed(uid, ip, now);
      else retry = this.over(`anon:${ip}`, this.num(process.env.RATE_LIMIT_ANON, 10), 60_000, now);
    }

    if (retry > 0) {
      res.setHeader('Retry-After', String(retry));
      res.status(429).json({ statusCode: 429, message: 'Too many requests — slow down.' });
      return;
    }
    next();
  }
}
