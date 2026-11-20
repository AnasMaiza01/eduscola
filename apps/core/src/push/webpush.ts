import { createCipheriv, createECDH, createHmac, createPrivateKey, randomBytes, sign as cryptoSign } from 'crypto';

/**
 * Web Push, by the RFCs, on Node's own crypto:
 *   RFC 8291 — message encryption (ECDH P-256 + HKDF-SHA256 + AES-128-GCM)
 *   RFC 8188 — the `aes128gcm` body framing
 *   RFC 8292 — VAPID (an ES256-signed JWT identifying this server)
 *
 * Written here rather than taken from a package on purpose: dev and prod share
 * one node_modules, so a new dependency reaches production the moment it is
 * installed, and the whole protocol is the ~80 lines below. apps/server/src/
 * pwa.e2e.ts decrypts what this produces, playing the browser's part.
 */

const b64u = (b: Buffer): string => b.toString('base64url');
const hmac = (key: Buffer, data: Buffer): Buffer => createHmac('sha256', key).update(data).digest();
/** HKDF-Expand for a single block (every output here is ≤ 32 bytes). */
const expand = (prk: Buffer, info: Buffer, length: number): Buffer =>
  hmac(prk, Buffer.concat([info, Buffer.from([1])])).subarray(0, length);

export interface VapidKeys {
  /** 65-byte uncompressed P-256 point, base64url — what the browser subscribes with. */
  publicKey: string;
  /** 32-byte private scalar, base64url. */
  privateKey: string;
  /** `mailto:` or https URL a push service can contact about this sender. */
  subject: string;
}

export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey()) };
}

/** True when the pair is well-formed AND the private key really is the public key's. */
export function vapidKeysAreValid(keys: Pick<VapidKeys, 'publicKey' | 'privateKey'>): boolean {
  try {
    const priv = Buffer.from(keys.privateKey, 'base64url');
    const pub = Buffer.from(keys.publicKey, 'base64url');
    if (priv.length !== 32 || pub.length !== 65 || pub[0] !== 4) return false;
    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(priv);
    return ecdh.getPublicKey().equals(pub);
  } catch {
    return false;
  }
}

/** The `Authorization` header value for one push service origin. */
export function vapidAuthorization(endpoint: string, keys: VapidKeys, now = Date.now()): string {
  const pub = Buffer.from(keys.publicKey, 'base64url');
  const key = createPrivateKey({
    format: 'jwk',
    key: { kty: 'EC', crv: 'P-256', d: keys.privateKey, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) },
  });
  const header = b64u(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(
    Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: keys.subject })),
  );
  const signature = cryptoSign('sha256', Buffer.from(`${header}.${claims}`), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${header}.${claims}.${b64u(signature)}, k=${keys.publicKey}`;
}

/** Encrypt `plaintext` for one subscription. Returns the request body (RFC 8188 framing). */
export function encryptPushMessage(plaintext: Buffer, p256dh: string, auth: string): Buffer {
  const uaPublic = Buffer.from(p256dh, 'base64url');
  const authSecret = Buffer.from(auth, 'base64url');
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error('invalid p256dh key');
  if (authSecret.length < 16) throw new Error('invalid auth secret');

  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);

  const ikm = expand(hmac(authSecret, shared), Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32);
  const salt = randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = expand(prk, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = expand(prk, Buffer.from('Content-Encoding: nonce\0'), 12);

  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  // 0x02 marks the last (here: only) record.
  const ciphertext = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);

  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(4096);
  return Buffer.concat([salt, recordSize, Buffer.from([asPublic.length]), asPublic, ciphertext]);
}

export type PushOutcome = 'sent' | 'gone' | 'failed';

/**
 * Deliver one message. `gone` (404/410) means the push service has forgotten
 * this subscription — the browser unsubscribed, the app was removed — and the
 * caller must delete it. Anything else that is not a 2xx is `failed` (retryable).
 */
export async function sendPushMessage(
  target: { endpoint: string; p256dh: string; auth: string },
  payload: unknown,
  keys: VapidKeys,
  opts: { ttlSeconds?: number; timeoutMs?: number } = {},
): Promise<{ outcome: PushOutcome; status: number }> {
  const body = encryptPushMessage(Buffer.from(JSON.stringify(payload)), target.p256dh, target.auth);
  if (body.length > 4096) throw new Error('push payload too large');
  try {
    const res = await fetch(target.endpoint, {
      method: 'POST',
      headers: {
        Authorization: vapidAuthorization(target.endpoint, keys),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(opts.ttlSeconds ?? 24 * 3600),
        Urgency: 'normal',
      },
      body,
      // A redirect would take the request (and its VAPID token) to a host that
      // was never checked against the allow-list.
      redirect: 'error',
      signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
    });
    if (res.status === 404 || res.status === 410) return { outcome: 'gone', status: res.status };
    return { outcome: res.ok ? 'sent' : 'failed', status: res.status };
  } catch {
    return { outcome: 'failed', status: 0 };
  }
}
