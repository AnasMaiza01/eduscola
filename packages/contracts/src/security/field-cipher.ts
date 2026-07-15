import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';

/**
 * Application-level field encryption at rest — the "safe even if the whole
 * codebase leaks" control. Sensitive column values are envelope-encrypted with
 * AES-256-GCM under a key that lives ONLY in the environment (or a secrets
 * manager / Vault), never in the source tree. If the repo and even the database
 * dump leak but the key does not, the protected fields are ciphertext.
 *
 * Design goals:
 *  - Non-breaking + opt-in. When ENCRYPTION_AT_REST is not 'true', encrypt() is
 *    a pass-through, so nothing changes until an operator opts in.
 *  - Migration-safe reads. decrypt() detects the versioned envelope prefix; any
 *    value WITHOUT it is assumed to be legacy plaintext and returned as-is. So
 *    you can flip the flag on and let rows re-encrypt lazily on their next write
 *    — no big-bang migration, and old rows never break.
 *  - Fail closed. If encryption is enabled but no key is configured, we throw
 *    rather than silently writing plaintext.
 *  - Authenticated. GCM's auth tag means tampering with ciphertext is detected.
 *  - Deterministic blind index for equality lookups on encrypted columns
 *    (HMAC-SHA256), so you can still find a row by an encrypted email WITHOUT
 *    being able to decrypt it from the index.
 *
 * Envelope format (single opaque string, safe to store in a TEXT column):
 *   enc:v1:<base64url(iv[12] || authTag[16] || ciphertext)>
 */

const PREFIX = 'enc:v1:';
const ALGO = 'aes-256-gcm';
const IV_LEN = 12; // 96-bit nonce, the GCM standard
const TAG_LEN = 16;

/** Whether field encryption is switched on for this process. */
export function encryptionAtRestEnabled(): boolean {
  return process.env.ENCRYPTION_AT_REST === 'true';
}

/**
 * Derive the 32-byte data key from DATA_ENCRYPTION_KEY. Accepts a 64-char hex
 * string, a 44-char base64 string (both = raw 32 bytes), or any passphrase
 * (normalised to 32 bytes via SHA-256). Returns null when unset.
 */
function loadKey(): Buffer | null {
  const raw = process.env.DATA_ENCRYPTION_KEY?.trim();
  if (!raw) return null;
  if (/^[A-Fa-f0-9]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
  if (/^[A-Za-z0-9+/]{43}=$/.test(raw)) return Buffer.from(raw, 'base64');
  // Any other string is treated as a passphrase and hashed to 32 bytes.
  return createHash('sha256').update(raw, 'utf8').digest();
}

/** Separate key for the blind index so index and ciphertext keys never coincide. */
function loadBlindIndexKey(): Buffer | null {
  const raw = process.env.BLIND_INDEX_KEY?.trim();
  if (raw) return createHash('sha256').update(raw, 'utf8').digest();
  // Fall back to a domain-separated derivation of the data key, so a single
  // configured secret is enough to run, while still not reusing the raw key.
  const dataKey = loadKey();
  return dataKey ? createHash('sha256').update(Buffer.concat([dataKey, Buffer.from('blind-index')])).digest() : null;
}

function requireKey(): Buffer {
  const key = loadKey();
  if (!key) {
    // Fail closed: never fall back to plaintext when encryption was requested.
    throw new Error('ENCRYPTION_AT_REST is enabled but DATA_ENCRYPTION_KEY is not set (refusing to write plaintext).');
  }
  return key;
}

/** Is this stored value one of our encrypted envelopes? */
export function isEncrypted(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

/**
 * Encrypt a field value for storage. Returns the value unchanged when encryption
 * is disabled, and passes null/undefined through untouched (so NULL columns stay
 * NULL). Never double-encrypts an already-enveloped value.
 */
export function encryptField(plain: string | null | undefined): string | null | undefined {
  if (plain == null) return plain;
  if (!encryptionAtRestEnabled()) return plain;
  if (isEncrypted(plain)) return plain;
  const key = requireKey();
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, key, iv);
  const ct = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return PREFIX + Buffer.concat([iv, tag, ct]).toString('base64url');
}

/**
 * Decrypt a stored value. A value without our envelope prefix is treated as
 * legacy plaintext and returned as-is — this is what makes turning encryption on
 * non-breaking for existing rows. Throws only when a genuine envelope can't be
 * authenticated (tampering / wrong key).
 */
export function decryptField(value: string | null | undefined): string | null | undefined {
  if (value == null) return value;
  if (!isEncrypted(value)) return value; // legacy plaintext or not encrypted
  const key = requireKey();
  const raw = Buffer.from(value.slice(PREFIX.length), 'base64url');
  const iv = raw.subarray(0, IV_LEN);
  const tag = raw.subarray(IV_LEN, IV_LEN + TAG_LEN);
  const ct = raw.subarray(IV_LEN + TAG_LEN);
  const decipher = createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

/**
 * Deterministic, keyed blind index for an encrypted value — lets you look a row
 * up by (say) an email address stored encrypted, without the index revealing the
 * plaintext. Normalises case/whitespace so lookups are stable. Returns null when
 * no key is configured (caller should fall back to the plaintext column).
 */
export function blindIndex(value: string | null | undefined): string | null {
  if (value == null) return null;
  const key = loadBlindIndexKey();
  if (!key) return null;
  return createHmac('sha256', key).update(String(value).trim().toLowerCase(), 'utf8').digest('hex');
}

/** Constant-time compare for two blind-index (or any secret) hex/strings. */
export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}
