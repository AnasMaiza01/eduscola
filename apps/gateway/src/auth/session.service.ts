import { Injectable } from '@nestjs/common';
import { AuthService } from './auth.service';
import { UserRecord } from '../core-client.service';
import { sessionFingerprint, fingerprintingEnabled } from './session-fingerprint';
import { clientIp as resolveClientIp } from '../client-ip';

/** Minimal request shape needed to derive the device fingerprint. */
type ReqLike = { headers?: Record<string, string>; ip?: string; socket?: { remoteAddress?: string } };

function clientIp(req?: ReqLike): string {
  return resolveClientIp(req);
}

/**
 * Builds a full session JWT for an authenticated user, applying the Phase-2
 * claims (device fingerprint when binding is on, plus MFA-enabled + grace
 * deadline). Shared by the password login flow (AuthController) and SSO
 * (SsoController) so both mint identical, policy-consistent sessions.
 */
@Injectable()
export class SessionService {
  constructor(private readonly auth: AuthService) {}

  buildToken(user: UserRecord, req?: ReqLike, impersonator?: { userId: string; email: string }): string {
    const fp = fingerprintingEnabled()
      ? sessionFingerprint({ userAgent: req?.headers?.['user-agent'], ip: clientIp(req) })
      : undefined;
    const graceDays = Number(process.env.MFA_GRACE_PERIOD_DAYS ?? 7);
    const createdSecs = Math.floor(new Date(user.created_at).getTime() / 1000) || Math.floor(Date.now() / 1000);
    const mfaGraceUntil = user.mfa_enabled ? undefined : createdSecs + graceDays * 86400;
    return this.auth.issueToken({
      userId: user.id,
      email: user.email,
      tenantId: user.tenant_id as string,
      role: user.role ?? null,
      emailVerified: user.email_verified,
      fp,
      mfaEnabled: user.mfa_enabled,
      mfaGraceUntil,
      // An impersonated session never carries the platform-owner flag, whatever
      // the target account holds: "log in as" must not be a door to the backoffice.
      isSuperAdmin: impersonator ? false : user.is_super_admin === true,
      ...(impersonator ? { impersonatorId: impersonator.userId, impersonatorEmail: impersonator.email } : {}),
    });
  }
}
