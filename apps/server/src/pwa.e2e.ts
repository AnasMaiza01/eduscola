import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PlatformModule, loadDotenv, MigrationRunner, ProvisioningService, ControlPlaneRepo, PluginRuntime, Database } from '@eduscola/core';
import notificationsPlugin from '@eduscola/plugin-notifications';
import { loadSharp } from '@eduscola/core/branding/app-icons';
import { generateVapidKeys } from '@eduscola/core/push/webpush';
import { EventBus } from '@eduscola/bus';
import { createDecipheriv, createECDH, createHmac, createPublicKey, randomBytes, randomUUID } from 'crypto';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { APP_ICON_FILES, APP_ICON_KINDS, deriveAppInitials, deriveAppShortName } from '@eduscola/contracts';

/* eslint-disable no-console */
/**
 * Installable app (PWA) e2e — the per-tenant web app manifest and its icons.
 *
 * Covers the two PUBLIC routes a phone reads with no session
 * (GET /tenants/manifest.webmanifest, GET /tenants/app-icon/:file), the
 * no-logo fallback, regeneration when the logo changes, the caching contract
 * (versioned URL immutable, bare URL short-lived, manifest never cached), and
 * tenant isolation.
 *
 * `sharp` may legitimately be ABSENT on the host (it is installed with a planned
 * deploy — dev and prod share node_modules). The suite passes either way and
 * says which mode it ran in: with sharp it asserts real PNGs of the right size;
 * without, that every icon request falls back to the static EduScola icon so the
 * app stays installable.
 *
 * X-Tenant-Code stands in for the subdomain, as in tenant-branding.e2e.ts.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
const check = (c: string, ok: boolean) => { results[c] = ok; console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${c}`); };
const banner = (t: string) => console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));

/** A 1x1 transparent PNG — the smallest valid image data URI. */
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
/** A vector logo, the common upload. */
const SVG =
  'data:image/svg+xml;base64,' +
  Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="120"><rect width="300" height="120" fill="#13304E"/><circle cx="60" cy="60" r="40" fill="#A0414F"/></svg>').toString('base64');
/** A square vector mark, the kind of favicon a home screen wants. */
const SQUARE_SVG =
  'data:image/svg+xml;base64,' +
  Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="12" fill="#1C64A8"/><path d="M32 10 L52 20 V36 C52 46 42 54 32 56 C22 54 12 46 12 36 V20 Z" fill="#FFFFFF"/></svg>').toString('base64');
/** Passes the upload validation (an image data URI) but is not decodable. */
const BROKEN = 'data:image/png;base64,' + Buffer.from('this is not a png at all').toString('base64');

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Width/height from a PNG's IHDR chunk, or null when the bytes are not a PNG. */
function pngSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

// ── the browser's half of Web Push, for the round-trip checks ────────────────
const b64u = (b: Buffer) => b.toString('base64url');
const hm = (k: Buffer, d: Buffer) => createHmac('sha256', k).update(d).digest();
/** A browser's push subscription: its key pair, its auth secret, and how it decrypts (RFC 8291). */
function fakeBrowser(endpoint: string) {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    endpoint,
    json: { endpoint, keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(auth) } },
    decrypt(body: Buffer): string {
      const salt = body.subarray(0, 16);
      const idLen = body[20];
      const asPublic = body.subarray(21, 21 + idLen);
      const data = body.subarray(21 + idLen);
      const shared = ecdh.computeSecret(asPublic);
      const ikm = hm(hm(auth, shared), Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), asPublic, Buffer.from([1])]));
      const prk = hm(salt, ikm);
      const cek = hm(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])])).subarray(0, 16);
      const nonce = hm(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])])).subarray(0, 12);
      const d = createDecipheriv('aes-128-gcm', cek, nonce);
      d.setAuthTag(data.subarray(data.length - 16));
      const plain = Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]);
      return plain.subarray(0, plain.lastIndexOf(2)).toString('utf8'); // strip the 0x02 delimiter
    },
  };
}

/** Stand-in for the push services: nothing in this suite leaves the machine. */
const pushed: Array<{ url: string; headers: Record<string, string>; body: Buffer }> = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const url = typeof input === 'string' ? input : String(input?.url ?? input);
  if (!url.startsWith('https://fcm.googleapis.com/')) return realFetch(input, init);
  pushed.push({ url, headers: Object.fromEntries(Object.entries(init?.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)])), body: Buffer.from(init?.body ?? '') });
  return new Response(null, { status: url.includes('/gone-') ? 410 : 201 });
}) as typeof fetch;

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  // A throwaway sender identity for this run (the dev stack's own keys, if any, are not used).
  const vapid = generateVapidKeys();
  process.env.VAPID_PUBLIC_KEY = vapid.publicKey;
  process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
  process.env.VAPID_SUBJECT = 'mailto:push-e2e@example.invalid';
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  await migrations.runControlPlane();
  for (const [id, name] of [['acme', 'Acme Institute'], ['globex', 'Globex College']] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }

  const token = (tenantId: string) =>
    jwt.sign({ userId: `u-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId, role: 'Admin' }, secret, {
      algorithm: 'HS256',
      expiresIn: 3600,
    });

  const PORT = Number(process.env.E2E_PWA_PORT ?? 4131);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const asTenant = (code: string) => ({ 'X-Tenant-Code': code });
  const raw = async (path: string, headers: Record<string, string> = {}) => {
    const r = await fetch(`${B}${path}`, { headers, redirect: 'manual' });
    return { status: r.status, headers: r.headers, bytes: Buffer.from(await r.arrayBuffer()) };
  };
  const manifestOf = async (headers: Record<string, string> = {}) => {
    const r = await raw('/tenants/manifest.webmanifest', headers);
    let body: any = {};
    try { body = JSON.parse(r.bytes.toString('utf8')); } catch { /* asserted below */ }
    return { ...r, body };
  };
  const put = async (t: string, patch: unknown) =>
    (await fetch(`${B}/branding`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token(t)}` },
      body: JSON.stringify(patch),
    })).status;
  /** The `v` the manifest stamps on a tenant's icon URLs. */
  const versionOf = (m: any): string => /\?v=([0-9a-f]+)$/.exec(String(m.icons?.[0]?.src ?? ''))?.[1] ?? '';

  // Remember what the shared dev tenants were wearing, and put it back afterwards.
  const before: Record<string, { logoUrl: string | null; faviconUrl: string | null; primaryColor: string | null }> = {};
  for (const t of ['acme', 'globex']) {
    const row = await repo.getTenant(t);
    before[t] = { logoUrl: row?.logo_url ?? null, faviconUrl: row?.favicon_url ?? null, primaryColor: row?.primary_color ?? null };
    await put(t, { logoUrl: null, faviconUrl: null, primaryColor: null });
  }

  const hasSharp = loadSharp() !== null;
  console.log(`\nicon generation: ${hasSharp ? 'sharp is installed → asserting generated PNGs' : 'sharp is NOT installed → asserting the static fallback'}`);

  try {
    // ========================================================================
    banner('1. Manifest of a school — public, resolved from the host');
    const acmeRow = await repo.getTenant('acme');
    const acmeName = acmeRow?.name ?? '';
    const m = await manifestOf(asTenant('acme'));
    check('manifest → 200 with NO Authorization header', m.status === 200);
    check('served as application/manifest+json', (m.headers.get('content-type') ?? '').startsWith('application/manifest+json'));
    check('never long-cached (no-cache)', /no-cache/.test(m.headers.get('cache-control') ?? ''));
    check('name is the school name', !!acmeName && m.body.name === acmeName);
    check('short_name is derived and fits a home screen', m.body.short_name === deriveAppShortName(acmeName) && [...String(m.body.short_name)].length <= 12);
    check('display: standalone', m.body.display === 'standalone');
    check('id / start_url / scope are the origin root', m.body.id === '/' && m.body.start_url === '/dashboard?source=pwa' && m.body.scope === '/');
    check('theme_color falls back to the default palette', m.body.theme_color === '#078359');
    check('background_color is set', /^#[0-9A-F]{6}$/i.test(String(m.body.background_color)));
    const icons: Array<{ src: string; sizes: string; type: string; purpose: string }> = m.body.icons ?? [];
    const has = (sizes: string, purpose: string) => icons.some((i) => i.sizes === sizes && i.purpose === purpose && i.type === 'image/png');
    check('icons: 192 + 512 "any"', has('192x192', 'any') && has('512x512', 'any'));
    check('icons: 192 + 512 "maskable"', has('192x192', 'maskable') && has('512x512', 'maskable'));
    check('the Apple icon is not a manifest icon', icons.length === 4);
    const v1 = versionOf(m.body);
    check('icon URLs are relative to the manifest and versioned', icons.every((i) => /^app-icon\/[a-z0-9-]+\.png\?v=[0-9a-f]{16}$/.test(i.src)) && !!v1);
    check('does NOT leak the tenant id', !JSON.stringify(m.body).includes('"tenantId"'));

    // ========================================================================
    banner('2. No school on the host → the platform\'s own app, never an error');
    const apex = await manifestOf();
    check('no tenant → 200', apex.status === 200);
    check('no tenant → EduScola manifest', apex.body.name === 'EduScola' && apex.body.short_name === 'EduScola');
    check('no tenant → static bundle icons', (apex.body.icons ?? []).length === 4 && apex.body.icons.every((i: any) => /^\/pwa\/[a-z0-9-]+\.png$/.test(i.src)));
    const unknown = await manifestOf(asTenant('nosuchtenant'));
    check('unknown tenant → EduScola manifest (still installable)', unknown.status === 200 && unknown.body.name === 'EduScola');
    const apexIcon = await raw('/tenants/app-icon/icon-192.png');
    check('no tenant → icon redirects to the static EduScola icon', apexIcon.status === 302 && apexIcon.headers.get('location') === '/pwa/icon-192.png');

    // ========================================================================
    banner('3. Icons of a school with NO logo — the initials fallback');
    check('initials derive from the name', /^[\p{L}\p{N}]{1,2}$/u.test(deriveAppInitials(acmeName)));
    for (const kind of APP_ICON_KINDS) {
      const r = await raw(`/tenants/app-icon/${kind}.png?v=${v1}`, asTenant('acme'));
      if (hasSharp) {
        const size = pngSize(r.bytes);
        check(`${kind}: 200 image/png`, r.status === 200 && r.headers.get('content-type') === 'image/png');
        check(`${kind}: a real ${APP_ICON_FILES[kind].size}px PNG`, size?.width === APP_ICON_FILES[kind].size && size?.height === APP_ICON_FILES[kind].size);
        check(`${kind}: versioned URL is immutable`, (r.headers.get('cache-control') ?? '').includes('immutable'));
      } else {
        check(`${kind}: falls back to the static icon`, r.status === 302 && r.headers.get('location') === `/pwa/${kind}.png`);
        check(`${kind}: the fallback is not cached for long`, r.headers.get('cache-control') === 'public, max-age=300');
      }
    }
    check('unknown icon name → 404', (await raw('/tenants/app-icon/icon-1024.png', asTenant('acme'))).status === 404);
    check('non-png name → 404', (await raw('/tenants/app-icon/icon-192.svg', asTenant('acme'))).status === 404);

    if (hasSharp) {
      const bare = await raw('/tenants/app-icon/apple-touch-icon.png', asTenant('acme'));
      check('bare URL (index.html link) → 200, cached one hour only', bare.status === 200 && bare.headers.get('cache-control') === 'public, max-age=3600');
      const etag = bare.headers.get('etag') ?? '';
      check('carries an ETag', etag.length > 4);
      const again = await raw('/tenants/app-icon/apple-touch-icon.png', { ...asTenant('acme'), 'If-None-Match': etag });
      check('If-None-Match → 304, no body', again.status === 304 && again.bytes.length === 0);
      check('a stale ?v is not immutable', !((await raw('/tenants/app-icon/icon-192.png?v=0000000000000000', asTenant('acme'))).headers.get('cache-control') ?? '').includes('immutable'));
      const stored = await repo.getAppIcon('acme', 'icon-512');
      check('generated set is stored for the current version', stored?.version === v1 && pngSize(stored.png)?.width === 512);
    }

    // ========================================================================
    banner('4. Uploading a logo changes the icons');
    const tileBefore = hasSharp ? (await raw(`/tenants/app-icon/icon-512.png?v=${v1}`, asTenant('acme'))).bytes : Buffer.alloc(0);
    check('PUT /branding (svg logo + colour) → 200', (await put('acme', { logoUrl: SVG, primaryColor: '#1A56DB' })) === 200);
    const m2 = await manifestOf(asTenant('acme'));
    const v2 = versionOf(m2.body);
    check('manifest theme_color follows the brand colour', m2.body.theme_color === '#1A56DB');
    check('icon version changed with the logo', !!v2 && v2 !== v1);
    if (hasSharp) {
      const logoIcon = await raw(`/tenants/app-icon/icon-512.png?v=${v2}`, asTenant('acme'));
      check('logo icon → 200, 512px PNG', logoIcon.status === 200 && pngSize(logoIcon.bytes)?.width === 512);
      check('logo icon differs from the initials tile', !logoIcon.bytes.equals(tileBefore));
      check('the OLD versioned URL is no longer immutable', !((await raw(`/tenants/app-icon/icon-512.png?v=${v1}`, asTenant('acme'))).headers.get('cache-control') ?? '').includes('immutable'));
      const mask = await raw(`/tenants/app-icon/maskable-512.png?v=${v2}`, asTenant('acme'));
      check('maskable differs from "any" (padded on a solid tile)', mask.status === 200 && !mask.bytes.equals(logoIcon.bytes));
      check('raster logo also yields an icon', (await put('acme', { logoUrl: PNG })) === 200 && (await raw('/tenants/app-icon/icon-192.png', asTenant('acme'))).status === 200);
      check('an undecodable logo still yields an icon (initials tile)', (await put('acme', { logoUrl: BROKEN })) === 200 && pngSize((await raw('/tenants/app-icon/icon-192.png', asTenant('acme'))).bytes)?.width === 192);
      await put('acme', { logoUrl: SVG });

      // A wide logo shrinks to a sliver in a square tile: a large square favicon is used instead.
      const wideLogoIcon = (await raw('/tenants/app-icon/icon-512.png', asTenant('acme'))).bytes;
      check('a tiny favicon (1px) is NOT used: the logo still draws the icon', (await put('acme', { faviconUrl: PNG })) === 200 && (await raw('/tenants/app-icon/icon-512.png', asTenant('acme'))).bytes.equals(wideLogoIcon));
      check('a wide favicon is NOT used either', (await put('acme', { faviconUrl: SVG })) === 200 && (await raw('/tenants/app-icon/icon-512.png', asTenant('acme'))).bytes.equals(wideLogoIcon));
      const withSquare = await put('acme', { faviconUrl: SQUARE_SVG });
      const vSquare = versionOf((await manifestOf(asTenant('acme'))).body);
      const squareIcon = await raw(`/tenants/app-icon/icon-512.png?v=${vSquare}`, asTenant('acme'));
      check('a square favicon changes the icon version', withSquare === 200 && !!vSquare && vSquare !== v2);
      check('a square favicon draws the icon instead of the wide logo', squareIcon.status === 200 && pngSize(squareIcon.bytes)?.width === 512 && !squareIcon.bytes.equals(wideLogoIcon));
      check('an undecodable favicon falls back to the logo', (await put('acme', { faviconUrl: BROKEN })) === 200 && (await raw('/tenants/app-icon/icon-512.png', asTenant('acme'))).bytes.equals(wideLogoIcon));
      await put('acme', { faviconUrl: null });
    }

    // ========================================================================
    banner('5. Tenant isolation — one school\'s app never shows on another\'s host');
    const g = await manifestOf(asTenant('globex'));
    const globexRow = await repo.getTenant('globex');
    check('globex manifest carries its own name', !!globexRow?.name && g.body.name === globexRow.name && g.body.name !== acmeName);
    check('globex did NOT inherit acme\'s colour', g.body.theme_color === '#078359');
    const m3 = await manifestOf(asTenant('acme'));
    check('globex icon version differs from acme\'s', !!versionOf(g.body) && versionOf(g.body) !== versionOf(m3.body));
    if (hasSharp) {
      const a = await raw(`/tenants/app-icon/icon-512.png?v=${versionOf(m3.body)}`, asTenant('acme'));
      const b = await raw(`/tenants/app-icon/icon-512.png?v=${versionOf(g.body)}`, asTenant('globex'));
      check('globex icon is not acme\'s icon', b.status === 200 && !b.bytes.equals(a.bytes));
      check('acme\'s version on globex\'s host is just a stale URL, not acme\'s icon', (await raw(`/tenants/app-icon/icon-512.png?v=${versionOf(m3.body)}`, asTenant('globex'))).bytes.equals(b.bytes));
    }

    // ========================================================================
    banner('6. Clearing the logo goes back to the initials tile');
    check('clear logo → 200', (await put('acme', { logoUrl: null, primaryColor: null })) === 200);
    const m4 = await manifestOf(asTenant('acme'));
    check('version returns to the no-logo fingerprint', versionOf(m4.body) === v1);
    check('theme_color returns to the default', m4.body.theme_color === '#078359');

    // ========================================================================
    banner('7. Manifest — identity fields and the caching contract');
    const pm = await manifestOf(asTenant('acme'));
    check('manifest carries description, lang, display_override', typeof pm.body.description === 'string' && pm.body.description.includes(acmeName) && pm.body.lang === 'fr' && pm.body.display_override?.[0] === 'standalone');
    check('shortcuts stay inside the scope', Array.isArray(pm.body.shortcuts) && pm.body.shortcuts.length > 0 && pm.body.shortcuts.every((x: any) => String(x.url).startsWith('/dashboard')));
    check('manifest is private + revalidated (no shared cache may keep it)', /private/.test(pm.headers.get('cache-control') ?? '') && /no-cache/.test(pm.headers.get('cache-control') ?? ''));
    check('manifest varies on the host', /host/i.test(pm.headers.get('vary') ?? ''));
    const unknownHost = await manifestOf(asTenant('no-such-school-xyz'));
    check('unknown host → EduScola manifest, never another school\'s', unknownHost.status === 200 && unknownHost.body.name === 'EduScola');
    const spoof = await manifestOf({ ...asTenant('globex') });
    check('a manifest never mixes schools', spoof.body.name !== acmeName);

    // ========================================================================
    banner('8. Push — a member manages only their own devices');
    const db = (repo as unknown as { db: { controlQuery: (sql: string, p: unknown[]) => Promise<any[]> } }).db;
    const wipe = () => db.controlQuery(`DELETE FROM users WHERE email LIKE $1`, ['%@pwa-e2e.test']);
    await wipe();
    const mk = async (name: string, tenantId: string) => {
      const id = randomUUID();
      const email = `${name}@pwa-e2e.test`;
      await repo.insertUser(id, email, 'x', tenantId);
      const tok = jwt.sign({ userId: id, email, tenantId, role: null }, secret, { algorithm: 'HS256', expiresIn: 3600 });
      return { id, email, tenantId, tok };
    };
    const alice = await mk('alice', 'acme');
    const bob = await mk('bob', 'acme');
    const carol = await mk('carol', 'globex');
    type U = typeof alice;
    const api = async (u: U | null, method: string, path: string, body?: unknown, tokenOverride?: string) => {
      const r = await fetch(`${B}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile Safari/537.36', ...(u || tokenOverride ? { Authorization: `Bearer ${tokenOverride ?? u!.tok}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      let json: any = null;
      try { json = await r.json(); } catch { /* 204 */ }
      return { status: r.status, json };
    };
    const devicesOf = async (u: U, endpoint?: string) => ((await api(u, 'GET', `/push/devices${endpoint ? `?endpoint=${encodeURIComponent(endpoint)}` : ''}`)).json?.devices ?? []) as any[];

    try {
      check('push routes need a session', (await api(null, 'GET', '/push/config')).status === 401 && (await api(null, 'POST', '/push/subscriptions', {})).status === 401);
      const cfg = await api(alice, 'GET', '/push/config');
      check('config returns the public key only', cfg.json?.enabled === true && cfg.json?.publicKey === vapid.publicKey && !JSON.stringify(cfg.json).includes(vapid.privateKey));

      const aliceDev = fakeBrowser(`https://fcm.googleapis.com/fcm/send/alice-${randomUUID()}`);
      const evil = fakeBrowser('https://attacker.example/collect');
      check('an endpoint outside the known push services is refused (no SSRF)', (await api(alice, 'POST', '/push/subscriptions', evil.json)).status === 400);
      check('plain http, a lookalike host and a private address are refused',
        (await api(alice, 'POST', '/push/subscriptions', { ...aliceDev.json, endpoint: 'http://fcm.googleapis.com/fcm/send/x' })).status === 400 &&
        (await api(alice, 'POST', '/push/subscriptions', { ...aliceDev.json, endpoint: 'https://fcm.googleapis.com.attacker.example/x' })).status === 400 &&
        (await api(alice, 'POST', '/push/subscriptions', { ...aliceDev.json, endpoint: 'https://127.0.0.1/x' })).status === 400);
      check('malformed keys are refused', (await api(alice, 'POST', '/push/subscriptions', { endpoint: aliceDev.endpoint, keys: { p256dh: 'nope', auth: '!' } })).status === 400);

      // Claims in the BODY must count for nothing: the session decides who and where.
      check('subscribe → 204', (await api(alice, 'POST', '/push/subscriptions', { ...aliceDev.json, tenantId: 'globex', userId: carol.id })).status === 204);
      const mine = await devicesOf(alice, aliceDev.endpoint);
      check('alice sees her device, flagged as this one, with a readable label', mine.length === 1 && mine[0].current === true && mine[0].label === 'Chrome · Android');
      check('the device list never exposes keys or the endpoint', !JSON.stringify(mine).includes(aliceDev.json.keys.auth) && !JSON.stringify(mine).includes('fcm.googleapis.com'));
      check('a tenantId/userId in the body did not move the row', (await devicesOf(carol)).length === 0 && (await devicesOf(bob)).length === 0);
      check('subscribing twice is idempotent', (await api(alice, 'POST', '/push/subscriptions', aliceDev.json)).status === 204 && (await devicesOf(alice)).length === 1);

      check('bob cannot remove alice\'s device by endpoint', (await api(bob, 'DELETE', '/push/subscriptions', { endpoint: aliceDev.endpoint })).json?.removed === 0);
      check('bob cannot remove alice\'s device by id', (await api(bob, 'DELETE', `/push/subscriptions?id=${mine[0].id}`, {})).json?.removed === 0);
      check('carol (another school) cannot remove it either', (await api(carol, 'DELETE', `/push/subscriptions?id=${mine[0].id}`, {})).json?.removed === 0 && (await devicesOf(alice)).length === 1);

      // A session naming a school the account does not belong to gets nothing.
      const forged = jwt.sign({ userId: alice.id, email: alice.email, tenantId: 'globex', role: null }, secret, { algorithm: 'HS256', expiresIn: 3600 });
      const forgedSub = await api(null, 'POST', '/push/subscriptions', fakeBrowser(`https://fcm.googleapis.com/fcm/send/forged-${randomUUID()}`).json, forged);
      check('a session for a school the account is not a member of cannot subscribe', forgedSub.status >= 400);
      const globexRows = await db.controlQuery(`SELECT 1 FROM push_subscriptions WHERE tenant_id = 'globex' AND user_id = $1`, [alice.id]);
      check('…and no row was written for it', globexRows.length === 0);

      // ======================================================================
      banner('9. Push — delivery: encrypted, signed, generic');
      pushed.length = 0;
      const test = await api(alice, 'POST', '/push/test');
      check('"send me a test" reaches her one device', test.json?.sent === 1 && pushed.length === 1 && pushed[0].url === aliceDev.endpoint);
      const req1 = pushed[0];
      check('request is aes128gcm with a TTL', req1?.headers['content-encoding'] === 'aes128gcm' && Number(req1?.headers.ttl) > 0);
      const m9 = /^vapid t=([^,]+), k=(.+)$/.exec(req1?.headers.authorization ?? '');
      let claims: any = null;
      try {
        const pub = Buffer.from(vapid.publicKey, 'base64url');
        const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) } });
        claims = jwt.verify(m9?.[1] ?? '', key, { algorithms: ['ES256'] });
      } catch { /* asserted below */ }
      check('VAPID token verifies with the public key and names the push service + a contact', m9?.[2] === vapid.publicKey && claims?.aud === 'https://fcm.googleapis.com' && String(claims?.sub).startsWith('mailto:') && claims?.exp > Date.now() / 1000);
      let plain: any = null;
      try { plain = JSON.parse(aliceDev.decrypt(req1.body)); } catch { /* asserted below */ }
      check('the browser can decrypt it (RFC 8291 round trip)', plain?.title === acmeName && plain?.url === '/dashboard' && plain?.tag === 'test');
      check('the ciphertext does not contain the plaintext', !req1.body.toString('latin1').includes(acmeName));
      let foreign = 'decrypted';
      try { fakeBrowser(aliceDev.endpoint).decrypt(req1.body); } catch { foreign = 'refused'; }
      check('another key pair cannot decrypt it', foreign === 'refused');

      // A real notification, through the existing notifications plugin (already
      // enabled on a provisioned school; made sure of here, as notifications.e2e does).
      const runtime = app.get(PluginRuntime);
      await runtime.register(notificationsPlugin);
      await repo.grantEntitlement('acme', notificationsPlugin.manifest.entitlement);
      await runtime.enableForTenant('acme', notificationsPlugin.manifest.id);
      const carolDev = fakeBrowser(`https://fcm.googleapis.com/fcm/send/carol-${randomUUID()}`);
      const bobDev = fakeBrowser(`https://fcm.googleapis.com/fcm/send/bob-${randomUUID()}`);
      await api(carol, 'POST', '/push/subscriptions', carolDev.json);
      await api(bob, 'POST', '/push/subscriptions', bobDev.json);
      pushed.length = 0;
      const SECRET_TITLE = 'Note de rattrapage: 03/20';
      const created = await app.get(EventBus).request({
        targetPlugin: 'notifications', operation: 'create', version: 1, tenantId: 'acme', source: 'gateway',
        payload: { userEmail: alice.email, kind: 'results.published', title: SECRET_TITLE, message: 'Mathématiques — ajourné', link: '/dashboard/grades' },
      } as any);
      if (!created.ok) console.log(`   (notifications.create answered: ${created.error?.message})`);
      check('the notifications plugin accepted the notification', created.ok === true);
      for (let i = 0; i < 60 && pushed.length === 0; i++) await new Promise((r) => setTimeout(r, 250));
      await new Promise((r) => setTimeout(r, 500));
      check('an in-app notification becomes ONE push, to its recipient only', pushed.length === 1 && pushed[0]?.url === aliceDev.endpoint);
      let np: any = null;
      try { np = JSON.parse(aliceDev.decrypt(pushed[0].body)); } catch { /* asserted below */ }
      check('the push carries the school and the page to open', np?.title === acmeName && np?.url === '/dashboard/grades');
      check('the push does NOT carry the notification\'s title or text', !!np && !JSON.stringify(np).includes('rattrapage') && !JSON.stringify(np).includes('ajourn') && np.body === undefined);
      check('bob (same school) and carol (other school) received nothing', !pushed.some((p) => p.url === bobDev.endpoint || p.url === carolDev.endpoint));

      // ======================================================================
      banner('10. Push — expired devices, account change on one browser');
      const goneDev = fakeBrowser(`https://fcm.googleapis.com/fcm/send/gone-${randomUUID()}`);
      await api(bob, 'POST', '/push/subscriptions', goneDev.json);
      check('bob has two devices', (await devicesOf(bob)).length === 2);
      const t2 = await api(bob, 'POST', '/push/test');
      const left = await devicesOf(bob);
      check('a device the push service reports gone (410) is deleted, the other is kept', t2.json?.sent === 1 && left.length === 1);
      check('…and the live one is stamped as delivered', !!left[0]?.lastSuccessAt);

      // The same browser (same endpoint), now used by bob: the row changes owner.
      check('bob subscribes from alice\'s browser → 204', (await api(bob, 'POST', '/push/subscriptions', aliceDev.json)).status === 204);
      check('alice no longer receives on that browser', (await devicesOf(alice)).length === 0);
      pushed.length = 0;
      check('her test now reaches nothing', (await api(alice, 'POST', '/push/test')).json?.sent === 0 && pushed.length === 0);

      check('unsubscribe by endpoint removes it', (await api(bob, 'DELETE', '/push/subscriptions', { endpoint: aliceDev.endpoint })).json?.removed === 1);
      // Leaving the school removes the member's devices' reach.
      await db.controlQuery(`DELETE FROM user_tenants WHERE user_id = $1 AND tenant_id = 'acme'`, [bob.id]);
      pushed.length = 0;
      await app.get(EventBus).request({
        targetPlugin: 'notifications', operation: 'create', version: 1, tenantId: 'acme', source: 'gateway',
        payload: { userEmail: bob.email, kind: 'announcement', title: 'x', message: '', link: null },
      } as any);
      await new Promise((r) => setTimeout(r, 4000));
      check('someone who left the school receives nothing, even with a row left behind', pushed.length === 0);
      await db.controlQuery(`DELETE FROM users WHERE id = $1`, [carol.id]);
      check('deleting an account deletes its devices', (await db.controlQuery(`SELECT 1 FROM push_subscriptions WHERE user_id = $1`, [carol.id])).length === 0);
    } finally {
      await wipe();
      await app.get(Database).tenantQueryForTenant('acme', `DELETE FROM notifications__notification WHERE user_email LIKE $1`, ['%@pwa-e2e.test']).catch(() => undefined);
    }
  } finally {
    // ALWAYS leave the shared dev tenants wearing what they wore before.
    for (const t of ['acme', 'globex']) await put(t, { logoUrl: before[t].logoUrl, faviconUrl: before[t].faviconUrl, primaryColor: before[t].primaryColor });
  }

  banner('Installable app (PWA) — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ PWA MANIFEST + ICONS + PUSH E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
