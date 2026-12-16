import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Capability token for a private file. The token is the only thing a browser
 * needs: it names one storage key and an expiry, and it is signed with
 * AUTH_SECRET. It is not a session.
 *
 *   base64url(payloadJson) + "." + base64url(hmac-sha256)
 *   payload = { "k": "<tenant-scoped key>", "e": <unix seconds> }
 */

function b64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromB64url(value: string): Buffer {
  const pad = value.length % 4 === 0 ? '' : '='.repeat(4 - (value.length % 4));
  return Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

export function signStoredFileToken(key: string, expiresAtSec: number, secret: string): string {
  if (!secret) throw new Error('AUTH_SECRET is required to sign a file token');
  const payload = b64url(Buffer.from(JSON.stringify({ k: key, e: expiresAtSec }), 'utf8'));
  const sig = b64url(createHmac('sha256', secret).update(payload).digest());
  return `${payload}.${sig}`;
}

/** The storage key, or null when the token is missing, forged, or expired. */
export function verifyStoredFileToken(token: string, secret: string, nowSec = Math.floor(Date.now() / 1000)): string | null {
  if (!secret || typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = b64url(createHmac('sha256', secret).update(payload).digest());
  const got = Buffer.from(sig);
  const want = Buffer.from(expected);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const parsed = JSON.parse(fromB64url(payload).toString('utf8')) as { k?: unknown; e?: unknown };
    if (typeof parsed.k !== 'string' || !parsed.k) return null;
    if (typeof parsed.e !== 'number' || !Number.isFinite(parsed.e) || parsed.e < nowSec) return null;
    return parsed.k;
  } catch {
    return null;
  }
}
