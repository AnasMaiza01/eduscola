import { Injectable } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import * as argon2 from 'argon2';
import { v4 as uuid } from 'uuid';

/**
 * Real authentication primitives (Phase 3).
 *
 * Two jobs, both keyed off AUTH_SECRET / argon2:
 *   1. Tokens  — issue and verify a proper HS256 JWT via the vetted `jsonwebtoken`
 *      library. The payload says who you are (userId, email) and which school
 *      (tenantId). Anyone can read it; nobody can forge it without AUTH_SECRET.
 *   2. Passwords — hash with Argon2id (memory-hard, the current best practice)
 *      and verify in constant time via the library.
 *
 * User accounts now live in the control-plane `users` table (see ControlPlaneRepo),
 * not in this file — this service only does crypto, never storage.
 */

export interface UserClaims {
  userId: string;
  email: string;
  tenantId: string; // which school this user belongs to
  role: string | null; // RBAC role name (null if unassigned)
  // Email-verification state stamped at issue time. OPTIONAL for back-compat:
  // tokens minted before this claim existed omit it, and the guard treats a
  // missing value as verified so old sessions keep working.
  emailVerified?: boolean;
  jti?: string; // unique token id — the handle used to revoke this exact token
  fp?: string; // device fingerprint bound to this session (Phase 2, opt-in)
  mfaEnabled?: boolean; // whether this account has TOTP active
  mfaGraceUntil?: number; // epoch secs: setup deadline for accounts without MFA
  // Platform-owner flag (Super Admin backoffice). Set MANUALLY in the DB, never
  // at registration; copied into the token at login. A user flagged after their
  // token was minted must re-login to gain backoffice access.
  isSuperAdmin?: boolean;
  // "Log in as" (impersonation): the Admin whose session minted this token.
  // Present ONLY on impersonation tokens; everything else about the token
  // (userId/email/role) is the impersonated person's, so scoping and the
  // portals see exactly what they would see. The guard uses it to refuse the
  // account-security endpoints and the audit trail records the real actor.
  impersonatorId?: string;
  impersonatorEmail?: string;
  // NEVER set on a session token. Only single-purpose tokens (MFA challenge,
  // SSO state) carry a scope, and verifyToken refuses them; declared so the
  // middleware and the guard can assert its absence.
  scope?: unknown;
  exp: number; // expiry, seconds since epoch (JWT standard)
  iat?: number; // issued-at, seconds since epoch
}

/** Fields we mint a token from. */
export interface TokenSubject {
  userId: string;
  email: string;
  tenantId: string;
  role: string | null;
  emailVerified?: boolean;
  fp?: string;
  mfaEnabled?: boolean;
  mfaGraceUntil?: number;
  isSuperAdmin?: boolean;
  impersonatorId?: string;
  impersonatorEmail?: string;
}

/** Short-lived pre-auth token issued between password success and OTP entry. */
export interface MfaChallengeClaims {
  userId: string;
  tenantId: string;
  scope: 'mfa';
  exp: number;
}

// Argon2id with sensible, deliberately-costed defaults: ~64 MB memory, 3 passes,
// single lane. Memory-hardness is what makes offline cracking expensive.
const ARGON2_OPTS: argon2.Options = {
  type: argon2.argon2id,
  memoryCost: 65536, // 64 MB (KiB)
  timeCost: 3,
  parallelism: 1,
};

const JWT_ALG: jwt.Algorithm = 'HS256';
const DEFAULT_EXPIRY_SECONDS = 8 * 60 * 60; // 8h
const DEFAULT_ADMIN_EXPIRY_SECONDS = 15 * 60; // 15 min — short backoffice session
const DEFAULT_IMPERSONATION_EXPIRY_SECONDS = 60 * 60; // 1h — a "log in as" session is a look, not a workday

@Injectable()
export class AuthService {
  private readonly secret: string;
  private readonly expirySeconds: number;
  /** Super-admin sessions are deliberately short (default 15 min, Step 7). */
  private readonly adminExpirySeconds: number;
  /** Impersonation sessions are short too (IMPERSONATION_JWT_EXPIRY, default 1h). */
  private readonly impersonationExpirySeconds: number;

  constructor() {
    // Fail closed: no insecure default. The gateway refuses to boot without a
    // real secret, so tokens can never be signed with a publicly-known key.
    const secret = process.env.AUTH_SECRET;
    if (!secret || secret.trim() === '') {
      throw new Error('AUTH_SECRET is required and must be non-empty (no insecure default).');
    }
    this.secret = secret;

    const raw = Number(process.env.JWT_EXPIRY ?? DEFAULT_EXPIRY_SECONDS);
    this.expirySeconds = Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_EXPIRY_SECONDS;

    const adminRaw = Number(process.env.ADMIN_JWT_EXPIRY ?? DEFAULT_ADMIN_EXPIRY_SECONDS);
    this.adminExpirySeconds = Number.isFinite(adminRaw) && adminRaw > 0 ? adminRaw : DEFAULT_ADMIN_EXPIRY_SECONDS;

    const impRaw = Number(process.env.IMPERSONATION_JWT_EXPIRY ?? DEFAULT_IMPERSONATION_EXPIRY_SECONDS);
    this.impersonationExpirySeconds = Number.isFinite(impRaw) && impRaw > 0 ? impRaw : DEFAULT_IMPERSONATION_EXPIRY_SECONDS;
  }

  // --- passwords -----------------------------------------------------------

  /** Hash a plaintext password with Argon2id. Store the returned string. */
  hashPassword(plain: string): Promise<string> {
    return argon2.hash(plain, ARGON2_OPTS);
  }

  /** Verify a plaintext password against a stored Argon2 hash (constant-time). */
  async verifyPassword(hash: string, plain: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, plain);
    } catch {
      return false; // malformed/foreign hash → treat as a mismatch, never throw
    }
  }

  // --- tokens (HS256 JWT via jsonwebtoken) ---------------------------------

  /** Mint a signed JWT that says who you are + which school. */
  issueToken(subject: TokenSubject): string {
    // jsonwebtoken adds `iat` and `exp` (from expiresIn) itself.
    return jwt.sign(
      {
        userId: subject.userId,
        email: subject.email,
        tenantId: subject.tenantId,
        role: subject.role ?? null,
        // A per-token id so a single session can be revoked (logout / forced
        // logout on password change) without invalidating the shared secret.
        jti: uuid(),
        ...(subject.emailVerified !== undefined ? { emailVerified: subject.emailVerified } : {}),
        ...(subject.fp !== undefined ? { fp: subject.fp } : {}),
        ...(subject.mfaEnabled !== undefined ? { mfaEnabled: subject.mfaEnabled } : {}),
        ...(subject.mfaGraceUntil !== undefined ? { mfaGraceUntil: subject.mfaGraceUntil } : {}),
        ...(subject.isSuperAdmin ? { isSuperAdmin: true } : {}),
        ...(subject.impersonatorId
          ? { impersonatorId: subject.impersonatorId, impersonatorEmail: subject.impersonatorEmail ?? '' }
          : {}),
      },
      this.secret,
      // Super-admin and impersonation sessions expire fast; everyone else gets the normal window.
      {
        algorithm: JWT_ALG,
        expiresIn: subject.impersonatorId
          ? this.impersonationExpirySeconds
          : subject.isSuperAdmin
            ? this.adminExpirySeconds
            : this.expirySeconds,
      },
    );
  }

  /**
   * Mint a short-lived pre-auth token for the MFA step. It carries scope:'mfa'
   * and cannot be used as a session token (verifyToken refuses any scoped token).
   */
  issueMfaChallenge(userId: string, tenantId: string): string {
    return jwt.sign({ userId, tenantId, scope: 'mfa' }, this.secret, {
      algorithm: JWT_ALG,
      expiresIn: Number(process.env.MFA_CHALLENGE_EXPIRY ?? 300), // 5 min default
    });
  }

  /** Verify an MFA challenge token; returns its subject or null. */
  verifyMfaChallenge(token: string): MfaChallengeClaims | null {
    try {
      const decoded = jwt.verify(token, this.secret, { algorithms: [JWT_ALG] });
      if (typeof decoded !== 'object' || decoded === null) return null;
      const c = decoded as MfaChallengeClaims;
      return c.scope === 'mfa' && c.userId && c.tenantId ? c : null;
    } catch {
      return null;
    }
  }

  /**
   * Sign the OAuth `state` value (Phase 3). Carries the provider + optional
   * tenant hint + a nonce, so the callback can validate it statelessly (no
   * server-side session store) — CSRF protection for the SSO round-trip.
   */
  issueSsoState(payload: { provider: string; tenant?: string }): string {
    return jwt.sign({ ...payload, scope: 'sso', nonce: uuid() }, this.secret, {
      algorithm: JWT_ALG,
      expiresIn: 600, // 10 min to complete the round-trip
    });
  }

  /** Verify an OAuth state token; returns { provider, tenant? } or null. */
  verifySsoState(token: string): { provider: string; tenant?: string } | null {
    try {
      const decoded = jwt.verify(token, this.secret, { algorithms: [JWT_ALG] });
      if (typeof decoded !== 'object' || decoded === null) return null;
      const c = decoded as { scope?: string; provider?: string; tenant?: string };
      return c.scope === 'sso' && c.provider ? { provider: c.provider, tenant: c.tenant } : null;
    } catch {
      return null;
    }
  }

  /**
   * Read a SESSION JWT back and confirm it's genuine, well-formed, and not expired.
   * All our tokens share one secret, so a valid signature alone does not make a
   * session: anything carrying a `scope` is a single-purpose token and is refused.
   */
  verifyToken(token: string): UserClaims | null {
    try {
      // Pin the algorithm: only HS256 is accepted (blocks alg-confusion / "none").
      // jsonwebtoken enforces signature + expiry and throws on any failure.
      const decoded = jwt.verify(token, this.secret, { algorithms: [JWT_ALG] });
      if (typeof decoded !== 'object' || decoded === null) return null;
      const claims = decoded as UserClaims;
      if (claims.scope !== undefined) return null; // MFA challenge / SSO state, not a session
      if (!claims.userId || !claims.tenantId) return null; // missing routing claims
      return claims;
    } catch {
      return null; // invalid signature, expired, malformed, wrong alg → not authenticated
    }
  }
}
