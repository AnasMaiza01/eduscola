import { Injectable, NestMiddleware } from '@nestjs/common';
import { UserClaims } from '../auth/auth.service';

/**
 * Mandatory-MFA enforcement (Phase 2, Step 1) with a grace period.
 *
 * OPT-IN via MFA_ENFORCED=true (default off → non-breaking; existing users are
 * never forced). When on: an authenticated account WITHOUT MFA is allowed until
 * its grace deadline (mfaGraceUntil, stamped at login = created_at +
 * MFA_GRACE_PERIOD_DAYS). After that, protected routes answer 403 with
 * code MFA_SETUP_REQUIRED so the SPA can route the user to enrolment. The
 * enrolment/auth/health routes stay reachable so setup is always possible.
 */
const EXEMPT_PREFIXES = [
  '/auth/mfa',
  '/auth/logout',
  '/auth/me',
  '/auth/login',
  '/auth/register',
  '/auth/verify',
  '/auth/resend-verification',
  '/auth/change-password',
  '/health',
];

@Injectable()
export class MfaEnforcementMiddleware implements NestMiddleware {
  use(req: any, res: any, next: () => void): void {
    if (process.env.MFA_ENFORCED !== 'true') return next();
    const u: UserClaims | undefined = req.user;
    if (!u) return next(); // unauthenticated → AuthGuard handles it
    if (u.mfaEnabled) return next(); // already enrolled

    const url: string = req.originalUrl || req.url || '';
    if (EXEMPT_PREFIXES.some((p) => url.startsWith(p))) return next();

    const grace = u.mfaGraceUntil ?? 0;
    if (Math.floor(Date.now() / 1000) > grace) {
      res.status(403).json({
        statusCode: 403,
        code: 'MFA_SETUP_REQUIRED',
        message: 'Multi-factor authentication setup is required to continue.',
      });
      return;
    }
    next();
  }
}
