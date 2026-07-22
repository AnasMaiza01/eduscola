import 'reflect-metadata';
// Admin-only email activation is ENFORCED for this suite; global (all-role)
// verification is OFF, so this suite also proves non-admins are NOT affected.
// Set BEFORE the app boots — the login gate + AuthGuard read the flags dynamically.
process.env.ADMIN_EMAIL_VERIFICATION_ENFORCED = 'true';
delete process.env.EMAIL_VERIFICATION_ENFORCED;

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
import { AuthService } from '../../gateway/src/auth/auth.service';

/* eslint-disable no-console */
/**
 * Admin email-activation E2E.
 *
 * A user holding the Admin role must verify their email before they can sign in
 * (ADMIN_EMAIL_VERIFICATION_ENFORCED), while Teachers/Students/Parents are NOT
 * required to (EMAIL_VERIFICATION_ENFORCED left off here). Exercises: creation of
 * a new Admin (registration) unverified + activation email, promotion of an
 * existing user to Admin triggering an activation email, the login 403→200 gate,
 * the guard defense-in-depth, non-admins unaffected, and the one-time backfill
 * that keeps pre-existing admins from being locked out.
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

const ORG = 'adminact';
const OWNER = 'owner@adminact.test'; // registers the org → Admin
const STUDENT = 'student@adminact.test'; // non-admin, must stay unaffected
const PROMOTE = 'promote@adminact.test'; // created non-admin, then promoted to Admin
const BACK_ADMIN = 'existing-admin@adminact.test'; // backfill target
const BACK_STUDENT = 'existing-student@adminact.test'; // backfill must NOT touch
const ALL_EMAILS = [OWNER, STUDENT, PROMOTE, BACK_ADMIN, BACK_STUDENT];
const PW = 's3cret-pw';

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  // .env must never flip these on for the suite; assert our intended state.
  process.env.ADMIN_EMAIL_VERIFICATION_ENFORCED = 'true';
  delete process.env.EMAIL_VERIFICATION_ENFORCED;
  if (!process.env.AUTH_SECRET) throw new Error('AUTH_SECRET must be set to run the admin-activation e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const db = app.get(Database);
  const mail = app.get(MailService);
  const auth = app.get(AuthService);

  await migrations.runControlPlane();
  const cleanup = async () => {
    await provisioning.deprovisionTenant(ORG).catch(() => undefined);
    for (const em of ALL_EMAILS) await db.controlQuery('DELETE FROM users WHERE email=$1', [em]);
  };
  await cleanup();

  const PORT = Number(process.env.E2E_ADMIN_ACT_PORT ?? 4141);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const post = (path: string, body: unknown, token?: string) =>
    fetch(`${B}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  const patch = (path: string, body: unknown, token?: string) =>
    fetch(`${B}${path}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  const get = (path: string, token?: string) =>
    fetch(`${B}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const seg = (t: string) => t.split('.').length;
  const verifiedOf = async (email: string) =>
    (await db.controlQuery<{ email_verified: boolean }>('SELECT email_verified FROM users WHERE email=$1', [email]))[0]
      ?.email_verified ?? null;
  const activationMailsTo = (email: string) =>
    mail.sentLog.filter((m) => m.to === email && m.subject.includes('Vérifiez votre adresse'));
  // Redeem a user's activation link the way the real /verify flow does.
  const activate = async (email: string) => {
    const u = await repo.getUserByEmail(email);
    await repo.setVerificationToken(u!.id, `tok-${email}`, new Date(Date.now() + 3_600_000));
    return post('/auth/verify', { token: `tok-${email}` });
  };

  // ==========================================================================
  banner('1. New Admin (registration) → created UNVERIFIED + activation email, no auto-login');
  const reg = await post('/auth/register', { email: OWNER, password: PW, tenantName: 'Admin Act', tenantCode: ORG });
  const regBody = (await reg.json()) as { token?: string; verificationRequired?: boolean };
  check('register → verificationRequired, no JWT', reg.ok && regBody.verificationRequired === true && !regBody.token);
  check('new admin email_verified = false', (await verifiedOf(OWNER)) === false);
  check('an activation email was sent to the new admin', activationMailsTo(OWNER).length >= 1);

  // ==========================================================================
  banner('2. Unverified admin cannot log in (403)');
  const loginUnverified = await post('/auth/login', { email: OWNER, password: PW });
  check('login as UNVERIFIED admin → 403', loginUnverified.status === 403);

  // ==========================================================================
  banner('3. Guard defense-in-depth — an unverified-admin token is refused on a protected route');
  const staleAdminToken = auth.issueToken({
    userId: (await repo.getUserByEmail(OWNER))!.id,
    email: OWNER,
    tenantId: ORG,
    role: 'Admin',
    emailVerified: false,
  });
  check('GET /users with unverified-admin token → 403', (await get('/users', staleAdminToken)).status === 403);

  // ==========================================================================
  banner('4. After verification, the admin can log in (200 + JWT)');
  const verify = await activate(OWNER);
  check('verify → result "verified"', verify.ok && ((await verify.json()) as { result?: string }).result === 'verified');
  check('admin now email_verified = true', (await verifiedOf(OWNER)) === true);
  const loginVerified = await post('/auth/login', { email: OWNER, password: PW });
  const adminBody = (await loginVerified.json()) as { token?: string };
  const adminToken = adminBody.token ?? '';
  check('login as VERIFIED admin → 200 + JWT', loginVerified.ok && seg(adminToken) === 3);

  // ==========================================================================
  banner('5. Non-admins are NOT affected — an unverified Student logs in fine');
  const setPw = await post('/auth/admin/set-password', { email: STUDENT, newPassword: PW, role: 'Student' }, adminToken);
  check('admin creates a Student login → 200', setPw.status === 200);
  check('Student created email_verified = false', (await verifiedOf(STUDENT)) === false);
  const studentLogin = await post('/auth/login', { email: STUDENT, password: PW });
  check('UNVERIFIED Student logs in → 200 (not enforced)', studentLogin.ok && seg(((await studentLogin.json()) as { token?: string }).token ?? '') === 3);

  // ==========================================================================
  banner('6. Promotion to Admin → activation email sent, and the promoted user is then gated');
  await post('/auth/admin/set-password', { email: PROMOTE, newPassword: PW, role: 'Teacher' }, adminToken);
  check('promoted-to-be user logs in as Teacher first → 200 (non-admin)', (await post('/auth/login', { email: PROMOTE, password: PW })).ok);
  const beforePromoteMails = activationMailsTo(PROMOTE).length;
  const adminRole = await repo.getRoleByName(ORG, 'Admin');
  const promoteId = (await repo.getUserByEmail(PROMOTE))!.id;
  const promote = await patch(`/users/${promoteId}/role`, { roleId: adminRole!.id }, adminToken);
  check('PATCH role → Admin → 204', promote.status === 204);
  check('promotion sent an activation email to the new admin', activationMailsTo(PROMOTE).length > beforePromoteMails);
  check('promoted admin (still unverified) can no longer log in → 403', (await post('/auth/login', { email: PROMOTE, password: PW })).status === 403);

  // ==========================================================================
  banner('7. Backfill — existing admins are flipped to verified, non-admins left alone');
  // Seed a pre-existing UNVERIFIED admin and student directly, then run the 0028
  // backfill statement (idempotent; the migration itself already ran at boot).
  const backAdminId = 'aaaaaaaa-0000-4000-8000-000000000001';
  const backStudentId = 'aaaaaaaa-0000-4000-8000-000000000002';
  await repo.insertUser(backAdminId, BACK_ADMIN, await auth.hashPassword(PW), ORG);
  await repo.assignRoleByName(ORG, backAdminId, 'Admin');
  await repo.insertUser(backStudentId, BACK_STUDENT, await auth.hashPassword(PW), ORG);
  await repo.assignRoleByName(ORG, backStudentId, 'Student');
  check('seeded existing admin starts unverified', (await verifiedOf(BACK_ADMIN)) === false);
  await db.controlQuery(
    `UPDATE users SET email_verified = true, email_verified_at = COALESCE(email_verified_at, now())
      WHERE email_verified = false AND role_id IN (SELECT id FROM roles WHERE name = 'Admin')`,
    [],
  );
  check('backfill verified the existing admin', (await verifiedOf(BACK_ADMIN)) === true);
  check('backfill did NOT touch the non-admin', (await verifiedOf(BACK_STUDENT)) === false);
  check('backfilled admin can now log in → 200', (await post('/auth/login', { email: BACK_ADMIN, password: PW })).ok);

  // ==========================================================================
  banner('Admin activation E2E — summary');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ ADMIN-ACTIVATION E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await cleanup();
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
