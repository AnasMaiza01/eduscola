import 'reflect-metadata';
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
import * as speakeasy from 'speakeasy';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Phase 2 advanced-security E2E: MFA (TOTP + recovery), mandatory-MFA grace
 * enforcement, httpOnly-cookie login, device/session binding, and session
 * invalidation. Runs through the real gateway+core bus bridge; toggles each
 * feature's env around its block to prove it is opt-in and non-breaking.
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
const totp = (secret: string) => speakeasy.totp({ secret, encoding: 'base32' });

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  if (!process.env.AUTH_SECRET) throw new Error('AUTH_SECRET must be set');
  for (const k of ['MFA_ENFORCED', 'DEVICE_FINGERPRINTING_ENABLED', 'EMAIL_VERIFICATION_ENFORCED', 'ENCRYPTION_AT_REST'])
    delete process.env[k];

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const provisioning = app.get(ProvisioningService);
  const db = app.get(Database);
  await migrations.runControlPlane();

  const PORT = Number(process.env.E2E_SECADV_PORT ?? 4101);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const post = (path: string, body: unknown, headers: Record<string, string> = {}, token?: string) =>
    fetch(`${B}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: JSON.stringify(body),
    });
  const get = (path: string, headers: Record<string, string> = {}, token?: string) =>
    fetch(`${B}${path}`, { headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers } });
  const setCookieToken = (res: Response): string | null => {
    const all = (res.headers as any).getSetCookie?.() ?? [res.headers.get('set-cookie')];
    for (const c of all) {
      const m = c && /(?:^|[;,\s])token=([^;]+)/.exec(c);
      if (m && m[1]) return m[1];
    }
    return null;
  };
  // Register a throwaway org and return its auto-login token + user email/pw.
  const PW = 'sadv-pw-123';
  const makeOrg = async (code: string, email: string) => {
    await provisioning.deprovisionTenant(code).catch(() => undefined);
    await db.controlQuery('DELETE FROM users WHERE email=$1', [email]);
    const r = await post('/auth/register', { email, password: PW, tenantName: code, tenantCode: code });
    const body = (await r.json()) as { token?: string; user?: { userId?: string } };
    return { token: body.token ?? '', userId: body.user?.userId ?? '' };
  };

  const ORG1 = 'secadv1';
  const ORG2 = 'secadv2';
  const E1 = 'sadv1@sec.test';
  const E2 = 'sadv2@sec.test';

  // ==========================================================================
  banner('1. MFA setup → verify → recovery codes');
  const u1 = await makeOrg(ORG1, E1);
  const setup = await post('/auth/mfa/setup', {}, {}, u1.token);
  const setupBody = (await setup.json()) as { qrDataUrl?: string; secret?: string };
  check('setup returns a QR data URL + secret', setup.ok && !!setupBody.secret && !!setupBody.qrDataUrl?.startsWith('data:image'));
  const secret = setupBody.secret as string;
  const badVerify = await post('/auth/mfa/verify', { otp: '000000' }, {}, u1.token);
  check('verify with wrong OTP → 401', badVerify.status === 401);
  const okVerify = await post('/auth/mfa/verify', { otp: totp(secret) }, {}, u1.token);
  const verifyBody = (await okVerify.json()) as { enabled?: boolean; recoveryCodes?: string[] };
  check('verify with correct OTP → enabled + 10 recovery codes', okVerify.ok && verifyBody.enabled === true && verifyBody.recoveryCodes?.length === 10);
  const recoveryCodes = verifyBody.recoveryCodes ?? [];

  // ==========================================================================
  banner('2. Two-step login (password → OTP) + recovery login');
  const login1 = await post('/auth/login', { email: E1, password: PW });
  const login1Body = (await login1.json()) as { mfaRequired?: boolean; mfaToken?: string; token?: string };
  check('login on an MFA account → mfaRequired + mfaToken (no session yet)', login1Body.mfaRequired === true && !!login1Body.mfaToken && !login1Body.token);
  const badOtp = await post('/auth/mfa/login', { mfaToken: login1Body.mfaToken, otp: '000000' });
  check('mfa/login wrong OTP → 401', badOtp.status === 401);
  const goodOtp = await post('/auth/mfa/login', { mfaToken: login1Body.mfaToken, otp: totp(secret) });
  const goodOtpBody = (await goodOtp.json()) as { token?: string };
  check('mfa/login correct OTP → session token', goodOtp.ok && (goodOtpBody.token ?? '').split('.').length === 3);

  const login2 = await post('/auth/login', { email: E1, password: PW });
  const mfaToken2 = ((await login2.json()) as { mfaToken?: string }).mfaToken;
  const rec = await post('/auth/mfa/recovery', { mfaToken: mfaToken2, code: recoveryCodes[0] });
  check('recovery code logs in → session token', rec.ok && !!((await rec.json()) as { token?: string }).token);
  const login3 = await post('/auth/login', { email: E1, password: PW });
  const mfaToken3 = ((await login3.json()) as { mfaToken?: string }).mfaToken;
  const recReuse = await post('/auth/mfa/recovery', { mfaToken: mfaToken3, code: recoveryCodes[0] });
  check('reusing a spent recovery code → 401', recReuse.status === 401);

  // ==========================================================================
  banner('3. httpOnly cookie login (no Authorization header)');
  const cookieToken = setCookieToken(goodOtp);
  check('login set a `token` cookie', !!cookieToken);
  const meViaCookie = await get('/auth/me', { Cookie: `token=${cookieToken}` });
  check('GET /auth/me authenticates via the cookie alone', meViaCookie.status === 200);

  // ==========================================================================
  banner('4. Device / session binding (opt-in)');
  process.env.DEVICE_FINGERPRINTING_ENABLED = 'true';
  const u2 = await makeOrg(ORG2, E2); // register issues an fp-bound token (default UA)
  const bindLogin = await post('/auth/login', { email: E2, password: PW }, { 'User-Agent': 'DeviceA/1.0' });
  const boundToken = ((await bindLogin.json()) as { token?: string }).token ?? '';
  const sameUa = await get('/auth/me', { 'User-Agent': 'DeviceA/1.0' }, boundToken);
  check('same device (User-Agent) → 200', sameUa.status === 200);
  const otherUa = await get('/auth/me', { 'User-Agent': 'AttackerUA/9' }, boundToken);
  check('different device (User-Agent mismatch) → 401', otherUa.status === 401);
  delete process.env.DEVICE_FINGERPRINTING_ENABLED;

  // ==========================================================================
  banner('5. Session invalidation on password change (log out everywhere)');
  const sessA = ((await (await post('/auth/login', { email: E2, password: PW })).json()) as { token?: string }).token ?? '';
  const sessB = ((await (await post('/auth/login', { email: E2, password: PW })).json()) as { token?: string }).token ?? '';
  check('two live sessions before change', (await get('/auth/me', {}, sessA)).status === 200 && (await get('/auth/me', {}, sessB)).status === 200);
  const changed = await post('/auth/change-password', { currentPassword: PW, newPassword: 'sadv-NEW-pw-456' }, {}, sessB);
  check('change-password → 200', changed.status === 200);
  check('OTHER session is invalidated after password change → 401', (await get('/auth/me', {}, sessA)).status === 401);

  // ==========================================================================
  banner('6. Logout clears the cookie + revokes the token');
  const freshLogin = await post('/auth/login', { email: E2, password: 'sadv-NEW-pw-456' });
  const freshToken = ((await freshLogin.json()) as { token?: string }).token ?? '';
  const logoutRes = await post('/auth/logout', {}, {}, freshToken);
  const cleared = (logoutRes.headers as any).getSetCookie?.().join(';') ?? logoutRes.headers.get('set-cookie') ?? '';
  check('logout emits a cookie-clearing Set-Cookie', /token=;|token=\s*;|Expires=Thu, 01 Jan 1970/i.test(cleared) || /Max-Age=0/i.test(cleared));
  check('token is revoked after logout → 401', (await get('/auth/me', {}, freshToken)).status === 401);

  // ==========================================================================
  banner('7. Mandatory-MFA enforcement (grace period)');
  process.env.MFA_ENFORCED = 'true';
  // Fresh account, grace = 7 days → still inside grace → allowed.
  process.env.MFA_GRACE_PERIOD_DAYS = '7';
  const graceUser = await makeOrg('secadv3', 'sadv3@sec.test');
  check('MFA-less account WITHIN grace → protected route 200', (await get('/auth/my-features', {}, graceUser.token)).status === 200);
  // Fresh account whose grace deadline is already in the past (-1 day) → blocked.
  process.env.MFA_GRACE_PERIOD_DAYS = '-1';
  const lapsedUser = await makeOrg('secadv4', 'sadv4@sec.test');
  const blocked = await get('/auth/my-features', {}, lapsedUser.token);
  check('MFA-less account PAST grace → 403 MFA_SETUP_REQUIRED', blocked.status === 403 && ((await blocked.json()) as { code?: string }).code === 'MFA_SETUP_REQUIRED');
  check('setup route stays reachable past grace', (await post('/auth/mfa/setup', {}, {}, lapsedUser.token)).status === 200);
  delete process.env.MFA_ENFORCED;
  delete process.env.MFA_GRACE_PERIOD_DAYS;

  // ==========================================================================
  banner('Advanced-security E2E — summary');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ ADVANCED-SECURITY E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  for (const org of [ORG1, ORG2, 'secadv3', 'secadv4']) await provisioning.deprovisionTenant(org).catch(() => undefined);
  for (const em of [E1, E2, 'sadv3@sec.test', 'sadv4@sec.test']) await db.controlQuery('DELETE FROM users WHERE email=$1', [em]);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
