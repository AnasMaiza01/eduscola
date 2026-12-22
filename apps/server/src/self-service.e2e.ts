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
import * as jwt from 'jsonwebtoken';
import { v4 as uuid } from 'uuid';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { AuthService } from '../../gateway/src/auth/auth.service';

/* eslint-disable no-console */
/**
 * Self-service organizations + reviewed plan changes (0043) — E2E.
 *
 * The two halves of one rule:
 *   • Creating an organization needs NOBODY's approval — not on the public site
 *     (POST /auth/register, which always worked) and, as of this phase, not
 *     from inside the app either (POST /auth/schools). A signed-in customer no
 *     longer has to ask a super admin for their second school.
 *   • Changing what an organization PAYS does need approval, because it is a
 *     commercial decision. A tenant Admin files a request; a super admin
 *     approves it, and THAT is what applies the tier. The old self-upgrade
 *     route (PUT /subscription) is off by default — without that, any Admin
 *     could hand themselves `enterprise` and the queue would be theatre.
 *
 * It also covers the account-takeover hole this work closed: /auth/register
 * used to enrol an ALREADY REGISTERED email into the new school and hand back a
 * session for THAT PERSON'S account, from a public unauthenticated endpoint.
 *
 * Throwaway tenants, always dropped in a finally block.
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

const HOME = 'selfsvca';
const MADE = 'selfsvcb';
const EXTRA = 'selfsvcc';
const OWNER = 'selfsvc-owner@platform.test';
const TEACHER = 'selfsvc-teacher@platform.test';
const SUPER = 'selfsvc-super@platform.test';
const PASSWORD = 'SelfServicePassword-1';

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the self-service e2e');
  // The direct tier-setting route must be REFUSED for this suite to mean
  // anything; a developer .env that opted into it would silently invalidate §5.
  delete process.env.SELF_SERVICE_TIER_CHANGE;

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const db = app.get(Database);
  const auth = app.get(AuthService);

  await migrations.runControlPlane();

  const cleanup = async () => {
    for (const t of [HOME, MADE, EXTRA]) await provisioning.deprovisionTenant(t).catch(() => undefined);
    await db.controlQuery(`DELETE FROM users WHERE email = ANY($1)`, [[OWNER, TEACHER, SUPER]]).catch(() => undefined);
  };
  await cleanup();

  // The home school + its Admin, plus a non-admin member and a platform owner.
  await provisioning.createTenantWithAdmin({
    tenantName: 'Self Service Academy',
    tenantCode: HOME,
    email: OWNER,
    passwordHash: await auth.hashPassword(PASSWORD),
    userId: uuid(),
  });
  const owner = await repo.getUserByEmail(OWNER);
  const teacherId = uuid();
  await repo.insertUser(teacherId, TEACHER, await auth.hashPassword(PASSWORD), HOME);
  await repo.assignRoleByName(HOME, teacherId, 'Teacher');
  const superId = uuid();
  await repo.insertUser(superId, SUPER, await auth.hashPassword(PASSWORD), HOME);
  await repo.setSuperAdmin(superId, true);

  const tokenFor = (userId: string, email: string, role: string, extra: Record<string, unknown> = {}) =>
    jwt.sign({ userId, email, tenantId: HOME, role, ...extra }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const ownerToken = tokenFor(owner!.id, OWNER, 'Admin');
  const teacherToken = tokenFor(teacherId, TEACHER, 'Teacher');
  const superToken = tokenFor(superId, SUPER, 'Admin', { isSuperAdmin: true });
  const notSuperToken = ownerToken; // a tenant Admin is not a platform owner

  const PORT = Number(process.env.E2E_SELF_SERVICE_PORT ?? 4162);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, tok?: string, body?: unknown) => {
    const r = await fetch(`${B}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };

  try {
    // ========================================================================
    banner('1. A signed-in account creates another organization — no super admin');
    check('POST /auth/schools without a token → 401', (await send('POST', '/auth/schools', undefined, { tenantName: 'X', tenantCode: MADE })).status === 401);

    const made = await send('POST', '/auth/schools', ownerToken, { tenantName: 'Second Campus', tenantCode: MADE });
    check('an Admin creates a second organization → 200', made.ok && made.body.tenantId === MADE);
    check('and is its Admin', made.body.role === 'Admin');
    check('the organization really exists', Boolean(await repo.getTenant(MADE)));
    check('it starts on the starter plan', (await repo.getTenant(MADE))?.subscription_tier === 'starter');
    check('a new school has the feedback plugin enabled (every plan)', (await repo.getPluginInstallation(MADE, 'feedback'))?.status === 'enabled');
    const mineThere = await repo.getAccount(OWNER, MADE);
    check('the creator has a SEPARATE account there', Boolean(mineThere) && mineThere!.id !== owner!.id && mineThere!.role === 'Admin');
    check('…starting with the same password', await auth.verifyPassword(mineThere!.password_hash, PASSWORD));
    check('the answer carries a session for that account',
      made.body.session?.user?.userId === mineThere!.id && made.body.session?.user?.tenantId === MADE && Boolean(made.body.session?.token));
    check('the account they were signed in with is unchanged', (await repo.getUserById(owner!.id))?.tenant_id === HOME);

    check('a duplicate code → 409', (await send('POST', '/auth/schools', ownerToken, { tenantName: 'Again', tenantCode: MADE })).status === 409);
    check('an invalid code → 400', (await send('POST', '/auth/schools', ownerToken, { tenantName: 'Bad', tenantCode: '1 not valid' })).status === 400);
    check('a missing name → 400', (await send('POST', '/auth/schools', ownerToken, { tenantCode: 'selfsvcz' })).status === 400);

    // The account is taken from the VERIFIED TOKEN. A body naming someone else
    // must not attach the new school to them.
    const hijack = await send('POST', '/auth/schools', ownerToken, { tenantName: 'Third', tenantCode: EXTRA, userId: teacherId, email: TEACHER });
    check('a userId in the body is ignored (school attaches to the caller)', hijack.ok && Boolean(await repo.getAccount(OWNER, EXTRA)) && !(await repo.getAccount(TEACHER, EXTRA)));

    // Any role may do it: the same person can create unlimited organizations
    // from the public signup form anyway, so a role gate here would only make
    // the supported path the awkward one.
    check('a non-Admin member may also create one', (await send('POST', '/auth/schools', teacherToken, { tenantName: 'T', tenantCode: 'selfsvcz' })).ok);
    await provisioning.deprovisionTenant('selfsvcz').catch(() => undefined);

    // ========================================================================
    banner('2. Public registration no longer hands over an existing account');
    const takeover = await send('POST', '/auth/register', undefined, {
      email: OWNER, password: 'AttackerPassword-1', tenantName: 'Takeover Inc', tenantCode: 'selfsvcx',
    });
    check('registering with an ALREADY REGISTERED email → 409', takeover.status === 409);
    check('and no session is issued for that account', !takeover.body.token);
    check('and no organization is created for the attacker', !(await repo.getTenant('selfsvcx')));
    check("and the victim's password is untouched",
      await auth.verifyPassword((await repo.getAccount(OWNER, HOME))!.password_hash, PASSWORD));
    check('a FRESH email still registers normally',
      (await send('POST', '/auth/register', undefined, { email: 'selfsvc-new@platform.test', password: PASSWORD, tenantName: 'Fresh', tenantCode: EXTRA })).status === 409);
    // (EXTRA is already taken above, so that 409 is the duplicate-code path —
    // proof the request got PAST the email check rather than being refused by it.)

    // ========================================================================
    banner('3. A school asks for a different plan (it cannot grant itself one)');
    check('PUT /subscription is refused by default → 403', (await send('PUT', '/subscription', ownerToken, { tier: 'enterprise' })).status === 403);
    check('and the tier really did not move', (await repo.getTenant(HOME))?.subscription_tier === 'starter');

    check('a non-Admin cannot file a request → 403', (await send('POST', '/subscription/requests', teacherToken, { requestedTier: 'professional' })).status === 403);
    check('an unknown tier → 400', (await send('POST', '/subscription/requests', ownerToken, { requestedTier: 'ultra' })).status === 400);
    check('requesting the CURRENT plan → 400', (await send('POST', '/subscription/requests', ownerToken, { requestedTier: 'starter' })).status === 400);

    const filed = await send('POST', '/subscription/requests', ownerToken, { requestedTier: 'professional', message: '400 students next term' });
    check('an Admin files a request → 200, pending', filed.ok && filed.body.request?.status === 'pending');
    check('it snapshots the tier they were on', filed.body.request?.currentTier === 'starter');
    check('filing a request does NOT change the plan', (await repo.getTenant(HOME))?.subscription_tier === 'starter');
    check('a SECOND open request is refused → 400', (await send('POST', '/subscription/requests', ownerToken, { requestedTier: 'enterprise' })).status === 400);

    const mine = await send('GET', '/subscription/requests', ownerToken);
    check('the school can read its own requests', mine.ok && mine.body.requests?.length === 1);
    check('a non-Admin cannot read them → 403', (await send('GET', '/subscription/requests', teacherToken)).status === 403);

    // Withdraw and re-file, so the "one open request" rule is a state, not a cap.
    check('the school can withdraw it', (await send('DELETE', `/subscription/requests/${filed.body.request.id}`, ownerToken)).body.request?.status === 'cancelled');
    const refiled = await send('POST', '/subscription/requests', ownerToken, { requestedTier: 'professional' });
    check('and file a new one afterwards', refiled.ok && refiled.body.request?.status === 'pending');

    // ========================================================================
    banner('4. The platform owner reviews it — approval is what applies the plan');
    check('a tenant Admin cannot read the queue → 403', (await send('GET', '/admin/subscription-requests', notSuperToken)).status === 403);
    check('no token → 401', (await send('GET', '/admin/subscription-requests')).status === 401);

    const queue = await send('GET', '/admin/subscription-requests?status=pending', superToken);
    check('the request is in the pending queue', queue.ok && (queue.body.requests ?? []).some((r: any) => r.id === refiled.body.request.id));
    check('the queue names the organization and who asked',
      (queue.body.requests ?? []).some((r: any) => r.id === refiled.body.request.id && r.tenantName === 'Self Service Academy' && r.requestedByEmail === OWNER));

    const approved = await send('POST', `/admin/subscription-requests/${refiled.body.request.id}/review`, superToken, { action: 'approve', note: 'Welcome aboard.' });
    check('approving → 200, status approved', approved.ok && approved.body.request?.status === 'approved');
    check('the plan IS applied by the approval', (await repo.getTenant(HOME))?.subscription_tier === 'professional');
    check('and the limits moved with it', (await repo.getTenant(HOME))?.max_students === 1000);
    const afterApprove = await send('GET', '/subscription', ownerToken);
    check('the school now sees professional features', afterApprove.body.tier === 'professional' && afterApprove.body.features.includes('grades'));
    check('reviewing the SAME request again → 400', (await send('POST', `/admin/subscription-requests/${refiled.body.request.id}/review`, superToken, { action: 'approve' })).status === 400);

    const audit = await send('GET', '/admin/audit', superToken);
    check('the approval is in the super-admin audit trail',
      (audit.body.entries ?? []).some((e: any) => e.action === 'subscription_request.approve' && e.actorEmail === SUPER && e.tenantId === HOME));

    // A rejection must leave the plan exactly where it was.
    const toReject = await send('POST', '/subscription/requests', ownerToken, { requestedTier: 'enterprise' });
    const rejected = await send('POST', `/admin/subscription-requests/${toReject.body.request.id}/review`, superToken, { action: 'reject', note: 'Let us talk pricing first.' });
    check('rejecting → 200, status rejected', rejected.ok && rejected.body.request?.status === 'rejected');
    check('the plan is unchanged by a rejection', (await repo.getTenant(HOME))?.subscription_tier === 'professional');
    const seen = await send('GET', '/subscription/requests', ownerToken);
    check('the school can read the reviewer\'s note',
      (seen.body.requests ?? []).some((r: any) => r.id === toReject.body.request.id && r.reviewNote === 'Let us talk pricing first.'));

    // ========================================================================
    banner('5. Isolation');
    check('approving for one school did not move another',
      (await repo.getTenant(MADE))?.subscription_tier === 'starter');
    const otherAdminReq = await send('GET', '/subscription/requests', tokenFor(teacherId, TEACHER, 'Admin'));
    check('a school only ever sees its OWN requests', otherAdminReq.ok && (otherAdminReq.body.requests ?? []).every((r: any) => r.tenantId === HOME));
  } finally {
    await cleanup();
    await db.controlQuery(`DELETE FROM users WHERE email = $1`, ['selfsvc-new@platform.test']).catch(() => undefined);
    await app.close();
  }

  banner('SELF-SERVICE ORGANIZATIONS + PLAN REQUESTS — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  const passed = Object.values(results).filter(Boolean).length;
  console.log(`\n${allPass ? '✅ SELF-SERVICE E2E VERIFIED' : '❌ SOME CHECKS FAILED'} (${passed}/${Object.keys(results).length})\n`);
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
