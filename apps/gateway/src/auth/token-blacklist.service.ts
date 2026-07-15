import { Injectable } from '@nestjs/common';

/**
 * Token revocation list. Logout — and forced logout on password change — add the
 * token's `jti` here; ContextMiddleware then refuses any request that presents a
 * revoked token, even though its signature is still valid and unexpired. Entries
 * self-expire at the token's own `exp`, so the set can never grow unbounded (a
 * revoked token is pointless to track once it would have expired anyway).
 *
 * Storage note: this in-memory map is correct for a single gateway instance. For
 * a horizontally-scaled deployment, back it with Redis (SET jti EX <ttl>) so
 * revocation is shared across instances — the interface here is deliberately the
 * minimal { revoke, isRevoked } that a Redis adapter can implement unchanged.
 */
@Injectable()
export class TokenBlacklistService {
  /** jti → expiry (epoch ms). */
  private readonly revoked = new Map<string, number>();
  /** userId → cutoff (epoch SECONDS): tokens issued before this are stale. */
  private readonly userEpoch = new Map<string, number>();
  private lastSweep = 0;

  /**
   * Invalidate ALL current sessions for a user ("log out everywhere") — used on
   * password change and MFA change. Any token with iat before now is rejected.
   * O(1) and instance-local; back with Redis for multi-instance parity.
   */
  bumpUser(userId: string, nowSeconds = Math.floor(Date.now() / 1000)): void {
    this.userEpoch.set(userId, nowSeconds);
  }

  /** Whether a token (by its userId + iat) predates the user's log-out-everywhere cut-off. */
  isStale(userId: string | undefined, iatSeconds: number | undefined): boolean {
    if (!userId) return false;
    const cutoff = this.userEpoch.get(userId);
    return cutoff !== undefined && (iatSeconds ?? 0) < cutoff;
  }

  /** Revoke a token by its jti until its natural expiry (epoch SECONDS). */
  revoke(jti: string | undefined, expEpochSeconds?: number): void {
    if (!jti) return;
    // Default TTL matches the max JWT lifetime if no exp is supplied.
    const ttlMs = expEpochSeconds ? expEpochSeconds * 1000 : Date.now() + 24 * 60 * 60 * 1000;
    this.revoked.set(jti, ttlMs);
  }

  /** Whether this token has been revoked (and not yet naturally expired). */
  isRevoked(jti: string | undefined, nowMs = Date.now()): boolean {
    if (!jti) return false;
    this.sweep(nowMs);
    const exp = this.revoked.get(jti);
    if (exp === undefined) return false;
    if (exp <= nowMs) {
      this.revoked.delete(jti);
      return false;
    }
    return true;
  }

  /** Drop expired entries at most once per minute (cheap amortised cleanup). */
  private sweep(nowMs: number): void {
    if (nowMs - this.lastSweep < 60_000) return;
    this.lastSweep = nowMs;
    for (const [jti, exp] of this.revoked) if (exp <= nowMs) this.revoked.delete(jti);
  }
}
