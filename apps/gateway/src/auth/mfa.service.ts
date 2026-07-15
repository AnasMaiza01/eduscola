import { Injectable } from '@nestjs/common';
import * as speakeasy from 'speakeasy';
import * as QRCode from 'qrcode';
import * as argon2 from 'argon2';
import { randomBytes, createHash } from 'crypto';

/**
 * MFA primitives (Phase 2): TOTP (speakeasy, RFC 6238) + one-time recovery codes
 * (Argon2id-hashed) + the device fingerprint used for session binding. All crypto
 * stays here in the gateway; the secret is persisted (encrypted at rest) by core.
 */
@Injectable()
export class MfaService {
  /** Generate a new TOTP secret + provisioning URI for an account. */
  generateSecret(email: string): { base32: string; otpauthUrl: string } {
    const s = speakeasy.generateSecret({ name: `EduScola (${email})`, issuer: 'EduScola', length: 20 });
    return { base32: s.base32, otpauthUrl: s.otpauth_url ?? '' };
  }

  /** Render the provisioning URI as a QR-code data URL (self-contained; no network). */
  qrDataUrl(otpauthUrl: string): Promise<string> {
    return QRCode.toDataURL(otpauthUrl);
  }

  /** Verify a 6-digit TOTP against the secret, tolerating ±1 step of clock drift. */
  verifyTotp(secretBase32: string, token: string): boolean {
    if (!secretBase32 || !token) return false;
    return speakeasy.totp.verify({ secret: secretBase32, encoding: 'base32', token: token.trim(), window: 1 });
  }

  /** 10 human-friendly one-time recovery codes (shown once) + their Argon2 hashes. */
  async generateRecoveryCodes(): Promise<{ codes: string[]; hashes: string[] }> {
    const codes = Array.from({ length: 10 }, () => {
      const raw = randomBytes(5).toString('hex'); // 10 hex chars
      return `${raw.slice(0, 5)}-${raw.slice(5)}`;
    });
    const hashes = await Promise.all(codes.map((c) => argon2.hash(c, { type: argon2.argon2id })));
    return { codes, hashes };
  }

  /** Check a submitted recovery code against a stored hash (constant-time; never throws). */
  async verifyRecovery(hash: string, code: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, code.trim());
    } catch {
      return false;
    }
  }

  /**
   * Deterministic device fingerprint for session binding. Combines the client's
   * device id (from the frontend) with the User-Agent. IP is deliberately NOT
   * included by default (mobile IPs churn and would force constant re-auth);
   * opt in with DEVICE_BIND_IP=true if you accept that trade-off.
   */
  fingerprint(input: { deviceId?: string; userAgent?: string; ip?: string }): string {
    const parts = [input.deviceId ?? '', input.userAgent ?? ''];
    if (process.env.DEVICE_BIND_IP === 'true') parts.push(input.ip ?? '');
    return createHash('sha256').update(parts.join('|')).digest('hex');
  }
}
