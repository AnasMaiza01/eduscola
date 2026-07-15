import 'reflect-metadata';
// Email verification is ENFORCED for this suite. Set BEFORE the app boots so the
// AuthGuard + login gate (which read the flag dynamically) see it on.
process.env.EMAIL_VERIFICATION_ENFORCED = 'true';

import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  PlatformModule,
  loadDotenv,
  MigrationRunner,
  ProvisioningService,
  ControlPlaneRepo,
  Database,
  MailService,
} from '@eduscola/core';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Email-verification end-to-end suite (Step 8).
 *
 * Co-hosts the gateway (HTTP/auth) + platform (DB/control-plane RPC) in one Nest
 * app sharing one in-memory bus — the same bridge that runs over NATS in prod —
 * so the verify/resend flow crosses the real RPC seam. Runs with verification
 * ENFORCED (set above) to exercise the login/guard gates.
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

const ORG1 = 'verifyorg';
const ORG2 = 'verifyorg2';
const U1 = 'owner1@verify.test';
const U2 = 'owner2@verify.test';
const PW = 's3cret-pw';

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  if (!process.env.AUTH_SECRET) throw new Error('AUTH_SECRET must be set to run the verification e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const db = app.get(Database);
  const mail = app.get(MailService);

  await migrations.runControlPlane();
  // Clean any leftovers from a prior run so the suite is deterministic.
  for (const org of [ORG1, ORG2]) await provisioning.deprovisionTenant(org).catch(() => undefined);
  for (const em of [U1, U2]) await db.controlQuery('DELETE FROM users WHERE email=$1', [em]);

  const PORT = Number(process.env.E2E_VERIFY_PORT ?? 4098);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const post = (path: string, body: unknown, token?: string) =>
    fetch(`${B}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  const seg = (t: string) => t.split('.').length;
  // Read the raw verification columns straight from the control plane.
  const tokenRow = (email: string) =>
    db.controlQuery<{ verification_token: string | null; email_verified: boolean }>(
      'SELECT verification_token, email_verified FROM users WHERE email=$1',
      [email],
    );
  const verifiedOf = async (email: string) => (await tokenRow(email))[0]?.email_verified ?? null;
  const mailsTo = (email: string) =>
    mail.sentLog.filter((m) => m.to === email && m.subject.includes('Vérifiez votre adresse'));

  // ==========================================================================
  banner('1. Register a new user → created UNVERIFIED, no auto-login');
  const reg1 = await post('/auth/register', { email: U1, password: PW, tenantName: 'Verify Org', tenantCode: ORG1 });
  const reg1Body = (await reg1.json()) as { token?: string; verificationRequired?: boolean; email?: string };
  check('register → 200 + verificationRequired (no JWT)', reg1.ok && reg1Body.verificationRequired === true && !reg1Body.token);
  check('new account email_verified = false', (await verifiedOf(U1)) === false);
  check('registration sent an activation email', mailsTo(U1).length >= 1);
  check('a verification token was issued', Boolean((await tokenRow(U1))[0]?.verification_token));

  // ==========================================================================
  banner('2. Resend verification → 200 + fresh email');
  const beforeResend = mailsTo(U1).length;
  const resend = await post('/auth/resend-verification', { email: U1 });
  check('resend → 200', resend.status === 200);
  check('resend sent another activation email', mailsTo(U1).length > beforeResend);

  // ==========================================================================
  banner('3. Verify with a VALID token → verified + token cleared');
  await repo.setVerificationToken((await repo.getUserByEmail(U1))!.id, 'tok-valid-1', new Date(Date.now() + 3_600_000));
  const okVerify = await post('/auth/verify', { token: 'tok-valid-1' });
  const okBody = (await okVerify.json()) as { result?: string; email?: string };
  check('verify valid → result "verified"', okVerify.ok && okBody.result === 'verified' && okBody.email === U1);
  const afterVerify = (await tokenRow(U1))[0];
  check('user now verified + token cleared', afterVerify?.email_verified === true && afterVerify?.verification_token === null);

  // ==========================================================================
  banner('4. Login gate — unverified 403, verified 200');
  // Register a SECOND org whose owner stays unverified.
  const reg2 = await post('/auth/register', { email: U2, password: PW, tenantName: 'Verify Org 2', tenantCode: ORG2 });
  check('second register → 200 + verificationRequired', reg2.ok && (await reg2.json() as { verificationRequired?: boolean }).verificationRequired === true);

  const loginUnverified = await post('/auth/login', { email: U2, password: PW });
  check('login with UNVERIFIED email → 403', loginUnverified.status === 403);

  const loginVerified = await post('/auth/login', { email: U1, password: PW });
  const loginBody = (await loginVerified.json()) as { token?: string };
  check('login with VERIFIED email → 200 + JWT', loginVerified.ok && seg(loginBody.token ?? '') === 3);

  // ==========================================================================
  banner('5. Verify with EXPIRED / INVALID tokens → error results');
  await repo.setVerificationToken((await repo.getUserByEmail(U2))!.id, 'tok-expired', new Date(Date.now() - 1000));
  const expired = await post('/auth/verify', { token: 'tok-expired' });
  check('verify expired token → result "expired"', expired.ok && ((await expired.json()) as { result?: string }).result === 'expired');
  check('expired token did NOT verify the user', (await verifiedOf(U2)) === false);

  const invalid = await post('/auth/verify', { token: 'no-such-token-xyz' });
  check('verify unknown token → result "invalid"', invalid.ok && ((await invalid.json()) as { result?: string }).result === 'invalid');

  // ==========================================================================
  banner('6. Tenant isolation — one tenant\'s token cannot verify another\'s user');
  // Give BOTH owners a distinct valid token (org1 owner re-issued, org2 owner fresh).
  await repo.setVerificationToken((await repo.getUserByEmail(U1))!.id, 'tok-A', new Date(Date.now() + 3_600_000));
  await repo.setVerificationToken((await repo.getUserByEmail(U2))!.id, 'tok-B', new Date(Date.now() + 3_600_000));
  // Redeeming org1's token must activate ONLY org1's owner, never org2's.
  const redeemA = await post('/auth/verify', { token: 'tok-A' });
  const redeemABody = (await redeemA.json()) as { result?: string; email?: string };
  check('redeeming ORG1 token verifies ORG1 owner only', redeemABody.result === 'verified' && redeemABody.email === U1);
  check("ORG2's user is untouched by ORG1's token", (await verifiedOf(U2)) === false);

  // ==========================================================================
  banner('Verification E2E — summary');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ VERIFICATION E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  // Cleanup (re-runnable).
  for (const org of [ORG1, ORG2]) await provisioning.deprovisionTenant(org).catch(() => undefined);
  for (const em of [U1, U2]) await db.controlQuery('DELETE FROM users WHERE email=$1', [em]);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
