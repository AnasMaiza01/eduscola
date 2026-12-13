import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  PlatformModule,
  loadDotenv,
  MigrationRunner,
  ProvisioningService,
  ControlPlaneRepo,
  PluginRuntime,
  Database,
} from '@eduscola/core';
import students from '@eduscola/plugin-students';
import * as speakeasy from 'speakeasy';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { AuthService } from '../../gateway/src/auth/auth.service';

/* eslint-disable no-console */
/**
 * SEC-01 regression suite: a single-purpose token is never a session.
 *
 * Password success on an MFA account only earns a 5-minute challenge token. It is
 * signed with the same secret as a session, so it must be refused everywhere
 * except POST /auth/mfa/login and /auth/mfa/recovery: otherwise a stolen password
 * alone gets past the second factor and can re-enrol the account's authenticator.
 *
 * Calls made with the challenge token send a VALID OTP where the route takes one,
 * so a 401 can only come from the token being refused, never from a wrong code.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
function check(criterion: string, ok: boolean) {
  results[criterion] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${criterion}`);
}
function banner(t: string) {
  console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
}
const totp = (secret: string) => speakeasy.totp({ secret, encoding: 'base32' });
/** A well-formed code that is outside the accepted window (±1 step) for this secret. */
const wrongTotp = (secret: string) => {
  const now = Math.floor(Date.now() / 1000);
  const near = [-60, -30, 0, 30, 60].map((d) => speakeasy.totp({ secret, encoding: 'base32', time: now + d }));
  return ['000000', '111111', '222222', '333333', '444444', '555555'].find((c) => !near.includes(c)) as string;
};

const ORG = 'mfascopeorg';
const EMAIL = 'mfa-scope@sec.test';
const PASSWORD = 'mfa-scope-pw-1';

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  if (!process.env.AUTH_SECRET) throw new Error('AUTH_SECRET must be set to run the mfa-scope e2e');
  // Not under test here, and each would change the statuses asserted below.
  for (const k of ['RATE_LIMIT', 'MFA_ENFORCED', 'DEVICE_FINGERPRINTING_ENABLED', 'EMAIL_VERIFICATION_ENFORCED', 'ADMIN_EMAIL_VERIFICATION_ENFORCED'])
    delete process.env[k];

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);
  await app.get(MigrationRunner).runControlPlane();

  const cleanup = async () => {
    await provisioning.deprovisionTenant(ORG).catch(() => undefined);
    await db.controlQuery('DELETE FROM users WHERE email=$1', [EMAIL]);
  };
  await cleanup(); // leftovers of an interrupted run

  const PORT = Number(process.env.E2E_AUTH_MFA_SCOPE_PORT ?? 4165);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const post = (path: string, body: unknown, token?: string) =>
    fetch(`${B}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  const get = (path: string, token?: string) =>
    fetch(`${B}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

  // ==========================================================================
  banner('1. First-time enrolment needs no OTP');
  const reg = await post('/auth/register', { email: EMAIL, password: PASSWORD, tenantName: 'MFA Scope Org', tenantCode: ORG });
  const enrolToken = ((await reg.json()) as { token?: string }).token ?? '';
  await runtime.register(students);
  await repo.grantEntitlement(ORG, students.manifest.entitlement);
  await runtime.enableForTenant(ORG, students.manifest.id);

  const setup = await post('/auth/mfa/setup', {}, enrolToken);
  const secret = ((await setup.json()) as { secret?: string }).secret ?? '';
  check('mfa/setup without MFA and without OTP → 200 + secret', setup.status === 200 && !!secret);
  const verify = await post('/auth/mfa/verify', { otp: totp(secret) }, enrolToken);
  check('mfa/verify with the first OTP → 200 (MFA enabled)', verify.status === 200);

  // ==========================================================================
  banner('2. Password alone earns only a challenge token');
  const login = await post('/auth/login', { email: EMAIL, password: PASSWORD });
  const loginBody = (await login.json()) as { mfaRequired?: boolean; mfaToken?: string; token?: string };
  const mfaToken = loginBody.mfaToken ?? '';
  check('login → mfaRequired + mfaToken, no session token', loginBody.mfaRequired === true && !!mfaToken && !loginBody.token);

  // ==========================================================================
  banner('3. The challenge token is not a session');
  check('GET /auth/me with mfaToken → 401', (await get('/auth/me', mfaToken)).status === 401);
  const meCookie = await fetch(`${B}/auth/me`, { headers: { Cookie: `token=${mfaToken}` } });
  check('GET /auth/me with mfaToken as the cookie → 401', meCookie.status === 401);
  check('POST /auth/mfa/setup with mfaToken → 401', (await post('/auth/mfa/setup', { otp: totp(secret) }, mfaToken)).status === 401);
  check('POST /auth/mfa/verify with mfaToken → 401', (await post('/auth/mfa/verify', { otp: totp(secret) }, mfaToken)).status === 401);
  check('GET /students (data route) with mfaToken → 401', (await get('/students', mfaToken)).status === 401);
  const auth = app.get(AuthService);
  check('verifyToken refuses the mfaToken itself', auth.verifyToken(mfaToken) === null);

  // ==========================================================================
  banner('4. The challenge token still completes the login');
  const mfaLogin = await post('/auth/mfa/login', { mfaToken, otp: totp(secret) });
  const session = ((await mfaLogin.json()) as { token?: string }).token ?? '';
  check('mfa/login with a valid TOTP → session token', mfaLogin.status === 200 && session.split('.').length === 3);
  check('GET /auth/me with the session token → 200', (await get('/auth/me', session)).status === 200);
  check('GET /students with the session token → 200', (await get('/students', session)).status === 200);

  // ==========================================================================
  banner('5. Re-enrolling an MFA account needs the current OTP');
  check('mfa/setup without an OTP → 400', (await post('/auth/mfa/setup', {}, session)).status === 400);
  check('mfa/setup with a wrong OTP → 401', (await post('/auth/mfa/setup', { otp: wrongTotp(secret) }, session)).status === 401);
  check('refused attempts left the secret unchanged', (await repo.getMfaSecret(auth.verifyToken(session)?.userId ?? '')) === secret);
  const reSetup = await post('/auth/mfa/setup', { otp: totp(secret) }, session);
  const newSecret = ((await reSetup.json()) as { secret?: string }).secret ?? '';
  check('mfa/setup with the current OTP → 200 + new secret', reSetup.status === 200 && !!newSecret && newSecret !== secret);

  // ==========================================================================
  banner('MFA token scope E2E — summary');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ MFA TOKEN SCOPE E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await cleanup();
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
