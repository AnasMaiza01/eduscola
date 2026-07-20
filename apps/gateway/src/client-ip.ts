/**
 * The client IP, resolved so a caller cannot choose it.
 *
 * This is the ONE place the gateway derives a client IP. It backs the super
 * admin IP allow-list, rate limiting, session fingerprinting and auth audit
 * lines — every one of which is a security control that an attacker-chosen IP
 * defeats:
 *   - allow-list  → spoof an allowed IP and walk past the network restriction
 *   - rate limit  → rotate the header per request for a fresh bucket, so login
 *                   brute-force and ADMIN_RATE_LIMIT stop applying
 *   - fingerprint → forge the IP half of a stolen token's binding
 *   - audit       → poison the forensic record
 *
 * The rule: forwarding headers are trusted ONLY when the socket peer is our own
 * reverse proxy (loopback or a private/container address). Anyone can set
 * X-Forwarded-For / X-Real-IP, so on a DIRECT connection — and the gateway does
 * listen on a public port — those headers are ignored entirely in favour of the
 * socket address.
 *
 * When we are behind a proxy:
 *   1. X-Real-IP — nginx sets it from $remote_addr, which a client cannot forge.
 *   2. X-Forwarded-For, LAST entry — client-supplied and comma-joined; with
 *      nginx/Caddy's `$proxy_add_x_forwarded_for` style the proxy APPENDS the
 *      true IP, so only the last hop is trustworthy. Reading [0] (as five
 *      separate copies of this code used to) let anyone spoof any IP with one
 *      header.
 *   3. The socket address.
 *
 * The edge should also overwrite rather than append XFF
 * (`proxy_set_header X-Forwarded-For $remote_addr;`). Do not "simplify" this
 * back to taking the first entry, and do not trust headers unconditionally.
 */
type ReqLike = {
  headers?: Record<string, string | string[] | undefined>;
  ip?: string;
  socket?: { remoteAddress?: string };
};

function header(req: ReqLike | undefined, name: string): string | undefined {
  const v = req?.headers?.[name];
  return Array.isArray(v) ? v[0] : v;
}

/** Strip IPv6-mapped IPv4 ("::ffff:10.0.0.1" → "10.0.0.1") for comparison. */
function normalize(ip: string): string {
  return ip.trim().replace(/^::ffff:/i, '');
}

/**
 * Is this peer our own reverse proxy? Loopback, link-local, and the RFC1918 /
 * unique-local ranges Docker and LAN proxies live in. A public peer is a direct
 * client and its forwarding headers are worthless.
 */
function isTrustedProxy(peer: string): boolean {
  const ip = normalize(peer);
  if (!ip) return false;
  if (ip === '127.0.0.1' || ip === '::1' || ip.startsWith('127.')) return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(ip) || /^fe80:/i.test(ip)) return true;
  return false;
}

export function clientIp(req?: ReqLike, fallback = ''): string {
  const peer = normalize(req?.socket?.remoteAddress ?? req?.ip ?? '');

  // Direct connection → headers are attacker-controlled, use the socket.
  if (peer && !isTrustedProxy(peer)) return peer;

  const real = header(req, 'x-real-ip')?.trim();
  if (real) return normalize(real);

  const chain = (header(req, 'x-forwarded-for') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const nearest = chain[chain.length - 1];
  if (nearest) return normalize(nearest);

  return peer || fallback;
}
