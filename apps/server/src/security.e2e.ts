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
import {
  encryptField,
  decryptField,
  isEncrypted,
  blindIndex,
  validatePassword,
} from '@eduscola/contracts';
import { v4 as uuid } from 'uuid';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { AuthService } from '../../gateway/src/auth/auth.service';

/* eslint-disable no-console */
/**
 * Paranoid-mode security E2E. Exercises the application-layer controls end to
 * end through the real gateway+core bus bridge: field encryption at rest, the
 * password policy, token revocation (logout), hardened headers, rate limiting,
 * and the Origin/CSRF guard. Each feature toggles its own env around its block
 * so the controls prove they are genuinely opt-in and non-breaking.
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

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  if (!process.env.AUTH_SECRET) throw new Error('AUTH_SECRET must be set to run the security e2e');
  // Ensure a clean, default (non-breaking) posture at boot.
  for (const k of ['ENCRYPTION_AT_REST', 'PASSWORD_POLICY', 'RATE_LIMIT', 'CSRF_ORIGIN_CHECK']) delete process.env[k];

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const db = app.get(Database);

  await migrations.runControlPlane();
  if (!(await repo.getTenant('acme'))) await provisioning.provisionTenant('acme', 'Acme Institute');
  if (!(await repo.getUserByEmail('admin'))) {
    const hash = await app.get(AuthService).hashPassword('admin');
    await repo.insertUser(uuid(), 'admin', hash, 'acme');
  }

  const PORT = Number(process.env.E2E_SECURITY_PORT ?? 4099);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const post = (path: string, body: unknown, headers: Record<string, string> = {}, token?: string) =>
    fetch(`${B}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: JSON.stringify(body),
    });
  const get = (path: string, token?: string) =>
    fetch(`${B}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

  // ==========================================================================
  banner('1. Field encryption at rest — envelope round-trip + safety');
  process.env.ENCRYPTION_AT_REST = 'true';
  process.env.DATA_ENCRYPTION_KEY = 'a'.repeat(64); // 32-byte hex key (test only)
  const secret = 'Jane Doe — SSN 123';
  const ct = encryptField(secret) as string;
  check('ciphertext is an enc:v1 envelope, not the plaintext', isEncrypted(ct) && ct !== secret && !ct.includes(secret));
  check('decrypt round-trips exactly', decryptField(ct) === secret);
  check('legacy plaintext passes through decrypt unchanged', decryptField('plain legacy value') === 'plain legacy value');
  check('null passes through both ways', encryptField(null) === null && decryptField(undefined) === undefined);
  const bi1 = blindIndex('User@Example.com');
  const bi2 = blindIndex('  user@example.com ');
  check('blind index is deterministic + case/space-insensitive', !!bi1 && bi1 === bi2);
  check('blind index is not reversible to plaintext', !!bi1 && !bi1!.includes('example'));
  // Tamper detection: flip a byte in the ciphertext body → auth tag fails.
  let tamperCaught = false;
  try {
    const bad = ct.slice(0, -2) + (ct.endsWith('A') ? 'B' : 'A');
    decryptField(bad);
  } catch {
    tamperCaught = true;
  }
  check('tampered ciphertext is rejected (GCM auth)', tamperCaught);
  // Disabled → passthrough.
  delete process.env.ENCRYPTION_AT_REST;
  check('with flag OFF, encryptField is a no-op passthrough', encryptField(secret) === secret);

  // ==========================================================================
  banner('2. Field encryption applied to control-plane PII (full_name)');
  process.env.ENCRYPTION_AT_REST = 'true';
  const ORG = 'sec_enc_org';
  const EMAIL = 'enc-owner@sec.test';
  await provisioning.deprovisionTenant(ORG).catch(() => undefined);
  await db.controlQuery('DELETE FROM users WHERE email=$1', [EMAIL]);
  const reg = await post('/auth/register', {
    email: EMAIL,
    password: 'sec-pw-123',
    tenantName: 'Enc Org',
    tenantCode: ORG,
    userFullName: 'Aisha El-Amrani',
  });
  const owner = await repo.getUserByEmail(EMAIL);
  const rawName = (await db.controlQuery<{ full_name: string | null }>(
    'SELECT full_name FROM users WHERE id=$1',
    [owner!.id],
  ))[0]?.full_name;
  check('register ok', reg.ok);
  check('full_name is stored ENCRYPTED in the DB', isEncrypted(rawName));
  check('full_name decrypts back to the original', decryptField(rawName) === 'Aisha El-Amrani');
  await provisioning.deprovisionTenant(ORG).catch(() => undefined);
  await db.controlQuery('DELETE FROM users WHERE email=$1', [EMAIL]);
  delete process.env.ENCRYPTION_AT_REST;

  // ==========================================================================
  banner('3. Password policy');
  delete process.env.PASSWORD_POLICY;
  check('default policy accepts 8+ chars with a letter and a number', validatePassword('abc12345').ok);
  check('default policy rejects under 8 characters', !validatePassword('abc1234').ok);
  check('default policy rejects letters-only (no digit)', !validatePassword('abcdefgh').ok);
  check('default policy rejects digits-only (no letter)', !validatePassword('12345678').ok);
  check('default policy does not require upper/lower/special/uncommon', validatePassword('password1').ok);
  const weakDefaultReg = await post('/auth/register', { email: 'weakdefault@sec.test', password: 'abcdefgh', tenantName: 'W2', tenantCode: 'sec_weak_default_org' });
  check('register with letters-only password under default policy → 400', weakDefaultReg.status === 400);
  process.env.PASSWORD_POLICY = 'strict';
  check('strict rejects a short/simple password', !validatePassword('short1').ok);
  check('strict rejects a common password', !validatePassword('password').ok);
  check('strict accepts a 16+ mixed password', validatePassword('Str0ng!Passw0rd#2026').ok);
  const weakReg = await post('/auth/register', { email: 'weak@sec.test', password: 'weakpass', tenantName: 'W', tenantCode: 'sec_weak_org' });
  check('register with weak password under strict policy → 400', weakReg.status === 400);
  delete process.env.PASSWORD_POLICY;

  // ==========================================================================
  banner('4. Token revocation (logout invalidates the JWT immediately)');
  const login = await post('/auth/login', { username: 'admin', password: 'admin' });
  const token = ((await login.json()) as { token?: string }).token ?? '';
  check('login → token', token.split('.').length === 3);
  check('me with token → 200 (before logout)', (await get('/auth/me', token)).status === 200);
  const logout = await post('/auth/logout', {}, {}, token);
  check('logout → 200', logout.status === 200);
  check('SAME token after logout → 401 (revoked)', (await get('/auth/me', token)).status === 401);

  // ==========================================================================
  banner('5. Hardened response headers');
  const h = (await get('/health')).headers;
  check('X-Frame-Options: DENY', h.get('x-frame-options') === 'DENY');
  check('X-Content-Type-Options: nosniff', h.get('x-content-type-options') === 'nosniff');
  check('Referrer-Policy set', !!h.get('referrer-policy'));
  check('Permissions-Policy set', !!h.get('permissions-policy'));

  // ==========================================================================
  banner('6. Rate limiting (opt-in) on the auth surface');
  process.env.RATE_LIMIT = 'true';
  process.env.RATE_LIMIT_LOGIN = '5';
  let got429 = false;
  for (let i = 0; i < 7; i++) {
    const r = await post('/auth/login', { username: 'nobody', password: 'x' });
    if (r.status === 429) got429 = true;
  }
  check('auth endpoint returns 429 past the limit', got429);

  // Signed-in traffic is counted PER USER (one office NAT used to share one
  // 100/min budget), with a per-IP ceiling; a bad token gets the anon bucket.
  process.env.RATE_LIMIT_AUTH = '5';
  process.env.RATE_LIMIT_AUTH_IP = '30'; // the in-process app makes a few background calls of its own
  process.env.RATE_LIMIT_ANON = '3';
  const authSvc = app.get(AuthService);
  const tokFor = (userId: string) => authSvc.issueToken({ userId, email: `${userId}@rl.test`, tenantId: 'acme', role: 'Teacher' });
  const burst = async (tok: string, n: number) => {
    let first429 = -1;
        for (let i = 0; i < n; i++) { const c = (await get('/auth/me', tok)).status; if (c === 429 && first429 < 0) first429 = i; }
    return first429;
  };
  const u1 = tokFor(crypto.randomUUID());
  const u2 = tokFor(crypto.randomUUID());
  check('a signed-in user is limited at their OWN budget (6th call → 429)', (await burst(u1, 6)) === 5);
  check('a second user on the SAME IP still has a full budget', (await burst(u2, 5)) === -1);
  let capped = false;
  for (let k = 0; k < 8 && !capped; k++) capped = (await burst(tokFor(crypto.randomUUID()), 5)) >= 0;
  check('the per-IP ceiling still caps everyone together', capped);
  process.env.RATE_LIMIT_AUTH_IP = '100000'; // isolate the anon bucket from the ceiling just spent
  const forgedAt = await burst(u1.slice(0, -4) + 'AAAA', 6);
  check('a forged token gets the small ANON bucket, not a fresh user budget', forgedAt >= 0 && forgedAt <= 3);
  delete process.env.RATE_LIMIT_AUTH;
  delete process.env.RATE_LIMIT_AUTH_IP;
  delete process.env.RATE_LIMIT_ANON;
  delete process.env.RATE_LIMIT;
  delete process.env.RATE_LIMIT_LOGIN;

  // ==========================================================================
  banner('7. Origin/CSRF guard (opt-in) on mutating requests');
  process.env.CSRF_ORIGIN_CHECK = 'true';
  process.env.CSRF_ALLOWED_ORIGINS = 'https://app.eduscola.com';
  const crossOrigin = await post('/auth/login', { username: 'admin', password: 'admin' }, { Origin: 'https://evil.example' });
  check('cross-origin mutating request → 403', crossOrigin.status === 403);
  const allowedOrigin = await post('/auth/login', { username: 'admin', password: 'admin' }, { Origin: 'https://app.eduscola.com' });
  check('allow-listed origin is NOT blocked', allowedOrigin.status !== 403);
  const noOrigin = await post('/auth/login', { username: 'admin', password: 'admin' });
  check('no-Origin API client is NOT blocked (non-strict default)', noOrigin.status !== 403);
  delete process.env.CSRF_ORIGIN_CHECK;
  delete process.env.CSRF_ALLOWED_ORIGINS;

  // ==========================================================================
  banner('Security E2E — summary');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ SECURITY E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
