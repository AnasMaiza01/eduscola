import { createHash } from 'crypto';

/**
 * Per-request device fingerprint for session binding (Phase 2, Step 3).
 *
 * Bound to the User-Agent by default (and the IP only when DEVICE_BIND_IP=true,
 * since mobile IPs churn and would otherwise force constant re-auth). This is the
 * value stamped into the JWT `fp` claim at login and re-computed on every request
 * by ContextMiddleware — a mismatch (token replayed from a different UA/IP) is
 * rejected. It must be computable from request headers ALONE, so the client's
 * device id is intentionally NOT part of it (that is tracked separately in
 * users.trusted_devices).
 */
export function sessionFingerprint(input: { userAgent?: string; ip?: string }): string {
  const parts = [input.userAgent ?? ''];
  if (process.env.DEVICE_BIND_IP === 'true') parts.push(input.ip ?? '');
  return createHash('sha256').update(parts.join('|')).digest('hex');
}

/** Whether device/session binding is switched on. */
export function fingerprintingEnabled(): boolean {
  return process.env.DEVICE_FINGERPRINTING_ENABLED === 'true';
}
