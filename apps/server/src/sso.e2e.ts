import 'reflect-metadata';
import { createServer, Server } from 'http';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  PlatformModule,
  loadDotenv,
  MigrationRunner,
  ProvisioningService,
  ControlPlaneRepo,
  Database,
} from '@eduscola/core';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Phase 3 SSO E2E — Google/Microsoft OAuth2 against a LOCAL MOCK provider (no
 * real API calls). The mock's /token + /userinfo URLs are injected via env, so
 * the whole flow (start → callback → link/create → session handoff) is exercised
 * end-to-end. Also covers auto-create, link-by-email, MFA-after-SSO, and the
 * not-configured 404.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
function check(c: string, ok: boolean) {
  results[c] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${c}`);
}
function banner(t: string) {
  console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  if (!process.env.AUTH_SECRET) throw new Error('AUTH_SECRET must be set');
  for (const k of ['MFA_ENFORCED', 'DEVICE_FINGERPRINTING_ENABLED', 'EMAIL_VERIFICATION_ENFORCED']) delete process.env[k];

  // --- mock OAuth provider ---------------------------------------------------
  let mockProfile: { email: string; sub: string; name?: string } = { email: 'x@x.test', sub: 'x' };
  const MOCK_PORT = Number(process.env.E2E_SSO_MOCK_PORT ?? 4113);
  const mock: Server = createServer((req, res) => {
    if (req.url?.startsWith('/token')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ access_token: 'mock-access-token', token_type: 'Bearer' }));
    } else if (req.url?.startsWith('/userinfo')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(mockProfile));
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((r) => mock.listen(MOCK_PORT, r));
  const MOCK = `http://localhost:${MOCK_PORT}`;

  // Configure ONLY Google (Microsoft left unconfigured → 404 test).
  process.env.GOOGLE_CLIENT_ID = 'test-client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
  process.env.GOOGLE_AUTH_URL = `${MOCK}/authorize`;
  process.env.GOOGLE_TOKEN_URL = `${MOCK}/token`;
  process.env.GOOGLE_USERINFO_URL = `${MOCK}/userinfo`;
  process.env.SSO_WEB_BASE = 'http://web.test';
  process.env.SSO_DEFAULT_ROLE = 'Student';
  delete process.env.MICROSOFT_CLIENT_ID;
  /**
   * This suite asserts the PLAIN web base (`http://web.test/dashboard#session=`).
   * SsoController.tenantWebBase redirects to `<tenant>.<PUBLIC_DOMAIN>` instead
   * whenever PUBLIC_DOMAIN is set — and it IS set in a real .env (deploy.sh
   * appends it), which loadDotenv pulls in. Set it EMPTY (not delete): loadDotenv
   * only fills keys that are `undefined`, so a deleted var gets re-populated by the
   * next load during module init, whereas an empty-but-defined value survives and
   * tenantWebBase treats '' as "not configured". Without this the suite fails on
   * any host configured for subdomain routing, which is every deployed one.
   * Subdomain redirection has its own coverage: `npm run e2e:subdomain`.
   */
  process.env.PUBLIC_DOMAIN = '';

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const provisioning = app.get(ProvisioningService);
  const repo = app.get(ControlPlaneRepo);
  const db = app.get(Database);
  await migrations.runControlPlane();
  if (!(await repo.getTenant('acme'))) await provisioning.provisionTenant('acme', 'Acme Institute');

  const PORT = Number(process.env.E2E_SSO_PORT ?? 4112);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const getNoFollow = (path: string) => fetch(`${B}${path}`, { redirect: 'manual' });
  const loc = (res: Response) => res.headers.get('location') ?? '';
  const sessionFromHash = (location: string): { token?: string; user?: { userId?: string } } | null => {
    const m = /#session=([^&]+)/.exec(location);
    if (!m) return null;
    try {
      return JSON.parse(decodeURIComponent(m[1]));
    } catch {
      return null;
    }
  };
  const cleanupEmails = ['newsso@sso.test', 'linkme@sso.test'];
  const cleanupOrgs = ['ssolink'];
  for (const em of cleanupEmails) await db.controlQuery('DELETE FROM users WHERE email=$1', [em]);
  for (const org of cleanupOrgs) await provisioning.deprovisionTenant(org).catch(() => undefined);

  // ==========================================================================
  banner('1. Not-configured provider → 404');
  check('GET /auth/sso/microsoft (unconfigured) → 404', (await getNoFollow('/auth/sso/microsoft')).status === 404);
  check('GET /auth/sso/github (unknown) → 404', (await getNoFollow('/auth/sso/github')).status === 404);

  // ==========================================================================
  banner('2. Start flow → redirect to provider with state');
  const start = await getNoFollow('/auth/sso/google?tenant=acme');
  const startLoc = loc(start);
  check('start → 302 to the provider authorize URL', start.status === 302 && startLoc.startsWith(`${MOCK}/authorize`));
  check('authorize URL carries client_id + redirect_uri + state', /client_id=test-client-id/.test(startLoc) && /redirect_uri=/.test(startLoc) && /state=/.test(startLoc));
  const state = new URL(startLoc).searchParams.get('state') ?? '';

  // ==========================================================================
  banner('3. Callback auto-creates an account + hands off a session');
  mockProfile = { email: 'newsso@sso.test', sub: 'google-sub-1', name: 'New SSO User' };
  const cb1 = await getNoFollow(`/auth/sso/google/callback?code=abc123&state=${encodeURIComponent(state)}`);
  const cb1Loc = loc(cb1);
  check('callback → 302 to web /dashboard#session=', cb1.status === 302 && cb1Loc.startsWith('http://web.test/dashboard#session='));
  const sess1 = sessionFromHash(cb1Loc);
  check('session handoff carries a JWT + user', !!sess1?.token && (sess1?.token ?? '').split('.').length === 3 && !!sess1?.user?.userId);
  const created = await repo.getUserByEmail('newsso@sso.test');
  check('account auto-created in the tenant, email pre-verified', !!created && created.tenant_id === 'acme' && created.email_verified === true);
  const bySso = await repo.getUserBySso('google', 'google-sub-1');
  check('account is linked by google_id', !!bySso && bySso.id === created?.id);
  check('a Set-Cookie session cookie is also issued', /(?:^|[;,\s])token=/.test((cb1.headers as any).getSetCookie?.().join(';') ?? cb1.headers.get('set-cookie') ?? ''));

  // ==========================================================================
  banner('4. Callback LINKS to an existing account by email');
  // Pre-create a normal account, then sign in with SSO using the same email.
  const reg = await fetch(`${B}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'linkme@sso.test', password: 'linkpw-123', tenantName: 'ssolink', tenantCode: 'ssolink' }),
  });
  const preId = ((await reg.json()) as { user?: { userId?: string } }).user?.userId ?? '';
  // One account per school: the flow must start from the school that holds the account.
  const linkState = new URL(loc(await getNoFollow('/auth/sso/google?tenant=ssolink'))).searchParams.get('state') ?? '';
  mockProfile = { email: 'linkme@sso.test', sub: 'google-sub-2' };
  const cb2 = await getNoFollow(`/auth/sso/google/callback?code=abc&state=${encodeURIComponent(linkState)}`);
  const sess2 = sessionFromHash(loc(cb2));
  check('SSO on an existing email logs into THAT account', sess2?.user?.userId === preId && !!preId);
  const linked = await repo.getUserBySso('google', 'google-sub-2');
  check('the existing account got the google_id linked', linked?.id === preId);

  // ==========================================================================
  banner('5. MFA-enabled account → SSO requires the OTP step');
  await repo.setMfaSecret(preId, 'JBSWY3DPEHPK3PXP');
  await repo.enableMfa(preId, []);
  const cb3 = await getNoFollow(`/auth/sso/google/callback?code=abc&state=${encodeURIComponent(linkState)}`);
  const cb3Loc = loc(cb3);
  check('MFA account → 302 to /login#sso_mfa= (no session yet)', cb3.status === 302 && cb3Loc.startsWith('http://web.test/login#sso_mfa=') && !sessionFromHash(cb3Loc));

  // ==========================================================================
  banner('6. Tampered / missing state is rejected');
  const badState = await getNoFollow('/auth/sso/google/callback?code=abc&state=not-a-real-state');
  check('invalid state → redirect to #sso_error=invalid_state', loc(badState).includes('sso_error=invalid_state'));

  // ==========================================================================
  banner('SSO E2E — summary');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ SSO E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  for (const org of ['ssolink']) await provisioning.deprovisionTenant(org).catch(() => undefined);
  for (const em of cleanupEmails) await db.controlQuery('DELETE FROM users WHERE email=$1', [em]);
  mock.close();
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
