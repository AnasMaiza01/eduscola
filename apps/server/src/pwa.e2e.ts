import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PlatformModule, loadDotenv, MigrationRunner, ProvisioningService, ControlPlaneRepo } from '@eduscola/core';
import { loadSharp } from '@eduscola/core/branding/app-icons';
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
/** Passes the upload validation (an image data URI) but is not decodable. */
const BROKEN = 'data:image/png;base64,' + Buffer.from('this is not a png at all').toString('base64');

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Width/height from a PNG's IHDR chunk, or null when the bytes are not a PNG. */
function pngSize(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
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
  const before: Record<string, { logoUrl: string | null; primaryColor: string | null }> = {};
  for (const t of ['acme', 'globex']) {
    const row = await repo.getTenant(t);
    before[t] = { logoUrl: row?.logo_url ?? null, primaryColor: row?.primary_color ?? null };
    await put(t, { logoUrl: null, primaryColor: null });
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
    check('never long-cached (no-cache)', m.headers.get('cache-control') === 'no-cache');
    check('name is the school name', !!acmeName && m.body.name === acmeName);
    check('short_name is derived and fits a home screen', m.body.short_name === deriveAppShortName(acmeName) && [...String(m.body.short_name)].length <= 12);
    check('display: standalone', m.body.display === 'standalone');
    check('id / start_url / scope are the origin root', m.body.id === '/' && m.body.start_url === '/' && m.body.scope === '/');
    check('theme_color falls back to the default palette', m.body.theme_color === '#4F46E5');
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
    }

    // ========================================================================
    banner('5. Tenant isolation — one school\'s app never shows on another\'s host');
    const g = await manifestOf(asTenant('globex'));
    const globexRow = await repo.getTenant('globex');
    check('globex manifest carries its own name', !!globexRow?.name && g.body.name === globexRow.name && g.body.name !== acmeName);
    check('globex did NOT inherit acme\'s colour', g.body.theme_color === '#4F46E5');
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
    check('theme_color returns to the default', m4.body.theme_color === '#4F46E5');
  } finally {
    // ALWAYS leave the shared dev tenants wearing what they wore before.
    for (const t of ['acme', 'globex']) await put(t, { logoUrl: before[t].logoUrl, primaryColor: before[t].primaryColor });
  }

  banner('Installable app (PWA) — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ PWA MANIFEST + ICONS E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
