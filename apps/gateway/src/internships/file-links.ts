import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Short-lived signed links for internship files (documents, the report, the
 * assignment letter, the PV). A link names ONE file of ONE tenant for ONE user
 * and expires in minutes, so it can be opened in a new tab without putting the
 * session token in a URL, and it is useless anywhere else: another tenant,
 * another file or a tampered expiry all fail the HMAC.
 *
 * Files themselves stay in the tenant's own schema (never on a shared disk);
 * the link is how they are reached, not where they live.
 */
export type FileLinkKind = 'document' | 'report';
export interface FileLinkClaims { t: string; k: FileLinkKind; i: string; u: string | null; e: number }

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

function key(): Buffer {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET is not set');
  // A dedicated sub-key: a file link can never be replayed as a session token, nor the reverse.
  return createHmac('sha256', secret).update('internships:file-link:v1').digest();
}

export function fileLinkTtlSeconds(): number {
  const n = Number(process.env.INTERNSHIP_FILE_LINK_TTL_SECONDS);
  return Number.isFinite(n) && n >= 30 && n <= 3600 ? Math.floor(n) : 300;
}

export function signFileLink(claims: Omit<FileLinkClaims, 'e'>, now = Date.now()): { token: string; expiresAt: string } {
  const e = Math.floor(now / 1000) + fileLinkTtlSeconds();
  const body = b64url(JSON.stringify({ ...claims, e }));
  const sig = b64url(createHmac('sha256', key()).update(body).digest());
  return { token: `${body}.${sig}`, expiresAt: new Date(e * 1000).toISOString() };
}

/** The claims of a valid, unexpired link, or null. Constant-time signature check. */
export function verifyFileLink(token: string, now = Date.now()): FileLinkClaims | null {
  const [body, sig, extra] = String(token ?? '').split('.');
  if (!body || !sig || extra !== undefined || body.length > 1024) return null;
  const expected = createHmac('sha256', key()).update(body).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const c = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as FileLinkClaims;
    if (typeof c.t !== 'string' || typeof c.i !== 'string' || (c.k !== 'document' && c.k !== 'report') || typeof c.e !== 'number') return null;
    if (c.e * 1000 < now) return null;
    return c;
  } catch {
    return null;
  }
}
