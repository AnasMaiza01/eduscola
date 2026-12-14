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
import { GatewayModule } from '../../gateway/src/gateway.module';
import { AuthService } from '../../gateway/src/auth/auth.service';

/* eslint-disable no-console */
/**
 * School memberships (0036) end-to-end suite — "one person, several schools".
 *
 * Identity stays global (one account per email) while MEMBERSHIP becomes a set,
 * so the same human can own a second school or be enrolled in one. What this
 * suite pins down:
 *
 *  - provisioning a school for an email that already has an account ENROLS it
 *    instead of refusing, and never touches that person's password or profile;
 *  - a role is PER SCHOOL — Admin here, Teacher there, from the same login;
 *  - sign-in resolves the school from the subdomain and fails CLOSED for a
 *    school the account does not belong to;
 *  - switching schools re-scopes the session, re-checking membership and the
 *    destination's suspension state;
 *  - a password stays one global credential. An Admin MAY reset it for a member
 *    of their school even when the account is homed elsewhere (iteam-sante #47).
 *    set-password on someone who is not a member still enrols them and leaves
 *    the password untouched;
 *  - the migration's backfill left every pre-existing account a member of its
 *    own school.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const A = 'membta'; // the owner's home school
const B = 'membtb'; // a second school the same owner creates
const C = 'membtc'; // a third school, home of an unrelated account
const OWNER = 'owner@memb.test';
const SOLO = 'solo@memb.test';
const PASSWORD = 'Memb3rship!pass';

const results: Record<string, boolean> = {};
function check(criterion: string, ok: boolean) {
  results[criterion] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${criterion}`);
}
function banner(t: string) {
  console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
}
/** Read the tenant + role a token was minted for, without trusting the caller. */
function claims(token: string): { tenantId?: string; role?: string; userId?: string } {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
  } catch {
    return {};
  }
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  if (!process.env.AUTH_SECRET) throw new Error('AUTH_SECRET must be set to run the memberships e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const db = app.get(Database);
  const auth = app.get(AuthService);

  await migrations.runControlPlane();

  const cleanup = async () => {
    for (const t of [A, B, C]) await provisioning.deprovisionTenant(t).catch(() => undefined);
    for (const em of [OWNER, SOLO]) await db.controlQuery('DELETE FROM users WHERE email=$1', [em]);
  };
  await cleanup();

  const PORT = Number(process.env.E2E_MEMBERSHIPS_PORT ?? 4152);
  await app.listen(PORT);
  const BASE = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, tok?: string, body?: unknown) => {
    const r = await fetch(`${BASE}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };
  const login = (email: string, password: string, tenantCode?: string) =>
    send('POST', '/auth/login', undefined, { email, password, ...(tenantCode ? { tenantCode } : {}) });

  try {
    const hash = await auth.hashPassword(PASSWORD);

    // ======================================================================
    banner('1. A school for a brand-new email creates the account');
    const first = await provisioning.createTenantWithAdmin({
      tenantName: 'Alpha Academy', tenantCode: A, email: OWNER, passwordHash: hash, userId: crypto.randomUUID(),
      userFullName: 'Owner One',
    });
    check('creating the first school reports attachedExisting=false', first.attachedExisting === false);
    check('the new account is Admin of it', first.role === 'Admin');
    check('and is a member of it', await repo.isMember(first.userId, A));

    // ======================================================================
    banner('2. The SAME email creating a second school is enrolled, not refused');
    const second = await provisioning.createTenantWithAdmin({
      tenantName: 'Beta College', tenantCode: B, email: OWNER, passwordHash: await auth.hashPassword('ignored-pw'),
      userId: crypto.randomUUID(), userFullName: 'Someone Else',
    });
    check('the second school is created (no "already exists" error)', second.tenantId === B);
    check('it reports attachedExisting=true', second.attachedExisting === true);
    check('and reuses the SAME account id (no duplicate identity)', second.userId === first.userId);
    check('the owner is Admin of the second school too', second.role === 'Admin');

    const owner = await repo.getUserByEmail(OWNER);
    check('the account keeps its ORIGINAL password (the second one was ignored)',
      Boolean(owner) && (await auth.verifyPassword(owner!.password_hash, PASSWORD)));
    check("the account keeps its ORIGINAL profile (the second school's name was ignored)",
      owner?.full_name === 'Owner One');
    check('home school is still the FIRST one', owner?.tenant_id === A);

    // ======================================================================
    banner('3. Sign-in resolves the school, and fails closed for the others');
    await provisioning.createTenantWithAdmin({
      tenantName: 'Gamma Institute', tenantCode: C, email: SOLO, passwordHash: hash, userId: crypto.randomUUID(),
    });

    const apex = await login(OWNER, PASSWORD);
    check('login with no school named → the HOME school', apex.ok && claims(apex.body.token).tenantId === A);
    const onB = await login(OWNER, PASSWORD, B);
    check('login naming the second school → a session for THAT school', onB.ok && claims(onB.body.token).tenantId === B);
    check('…carrying the role held there', claims(onB.body.token).role === 'Admin');
    const onC = await login(OWNER, PASSWORD, C);
    check('login naming a school they do NOT belong to → 403', onC.status === 403);
    check('…and mints no token', !onC.body.token);
    check('a wrong password is still 401, whichever school is named', (await login(OWNER, 'wrong', B)).status === 401);

    const tokenA = apex.body.token as string;
    const tokenB = onB.body.token as string;

    // ======================================================================
    banner('4. GET /auth/memberships lists the caller\'s schools');
    const mem = await send('GET', '/auth/memberships', tokenA);
    const rows = (mem.body.memberships ?? []) as any[];
    check('both schools are listed', mem.ok && rows.length === 2);
    check('the home school is flagged, and only it', rows.filter((m) => m.isHome).length === 1 && rows.find((m) => m.isHome)?.tenantId === A);
    check('each carries its school name', rows.some((m) => m.name === 'Beta College'));
    check('both are available (neither suspended nor deleted)', rows.every((m) => m.available === true));
    check('the response says which school the session is currently in', mem.body.current === A);

    // ======================================================================
    banner('5. Switching schools re-scopes the session');
    const sw = await send('POST', '/auth/switch-school', tokenA, { tenantCode: B });
    check('switch to a school we belong to → 200', sw.status === 200);
    check('…returns a token for that school', claims(sw.body.token).tenantId === B);
    check('…for the same account', claims(sw.body.token).userId === first.userId);
    check('switch to a school we do NOT belong to → 403', (await send('POST', '/auth/switch-school', tokenA, { tenantCode: C })).status === 403);
    check('switch to an unknown school → 4xx, never a token', (await send('POST', '/auth/switch-school', tokenA, { tenantCode: 'nosuchschool' })).status >= 400);
    check('switching needs a session (anonymous → 401)', (await send('POST', '/auth/switch-school', undefined, { tenantCode: B })).status === 401);

    // ======================================================================
    banner('6. An Admin enrols an EXISTING account in their school');
    const teacherRole = await repo.getRoleByName(A, 'Teacher');
    const attach = await send('POST', '/users/members', tokenA, { email: SOLO, roleId: teacherRole!.id });
    check('POST /users/members → 201', attach.status === 201);
    check('…with the role granted HERE', attach.body.user?.role === 'Teacher');
    check('…marked as a guest (their account lives at another school)', attach.body.user?.isGuest === true);
    check('…and reported as a new member, not a no-op', attach.body.alreadyMember === false);

    const listed = ((await send('GET', '/users', tokenA)).body.users ?? []) as any[];
    check('they now appear in this school\'s user list', listed.some((u) => u.email === SOLO));
    check('the school\'s own Admin is NOT flagged as a guest', listed.find((u) => u.email === OWNER)?.isGuest === false);

    const soloRow = await repo.getUserByEmail(SOLO);
    check('their role in their OWN school is untouched', soloRow?.role === 'Admin');
    check('their home school is untouched', soloRow?.tenant_id === C);

    const soloOnA = await login(SOLO, PASSWORD, A);
    check('they can now sign in to the school they were added to', soloOnA.ok && claims(soloOnA.body.token).tenantId === A);
    check('…as a Teacher there', claims(soloOnA.body.token).role === 'Teacher');
    const soloOnC = await login(SOLO, PASSWORD, C);
    check('…while the same login is still Admin at their own school', claims(soloOnC.body.token).role === 'Admin');

    // ======================================================================
    banner('7. Creating a user with a taken email points at enrolment');
    const dupe = await send('POST', '/users', tokenB, { email: SOLO, password: PASSWORD, roleId: (await repo.getRoleByName(B, 'Teacher'))!.id });
    check('POST /users with an existing email → 409', dupe.status === 409);
    check('…and the message points at "Add an existing account"', /existing account/i.test(String(dupe.body.message)));
    check('…and carries the code the form uses to offer the enrolment (feedback #50)', dupe.body.code === 'account_exists');
    const dupeHere = await send('POST', '/users', tokenA, { email: SOLO, password: PASSWORD, roleId: teacherRole!.id });
    check('…or says they are already a member, when they are', dupeHere.status === 409 && /already a member/i.test(String(dupeHere.body.message)));

    // ======================================================================
    banner('8. An Admin may reset a member whose account lives at another school');
    const resetGuest = await send('POST', '/auth/admin/reset-password', tokenA, { email: SOLO, newPassword: 'GuestReset!chosen1' });
    check('reset-password on a member added from another school → 200 (iteam-sante #47)', resetGuest.status === 200);
    check('…the new password signs them into the school that set it', (await login(SOLO, 'GuestReset!chosen1', A)).ok);
    check('…and into their home school (one password)', (await login(SOLO, 'GuestReset!chosen1', C)).ok);
    check('…the previous password no longer works', (await login(SOLO, PASSWORD, C)).status === 401);
    const restored = await send('POST', '/auth/admin/reset-password', tokenA, { email: SOLO, newPassword: PASSWORD });
    check('restoring the original password → 200', restored.status === 200 && (await login(SOLO, PASSWORD, A)).ok);

    banner('8b. set-password still enrols a known email without touching the password');
    const steal = await send('POST', '/auth/admin/set-password', tokenA, {
      email: SOLO, newPassword: 'Attacker!chosen1', role: 'Student',
    });
    check("set-password on a guest (account lives elsewhere) is NOT refused → 200 (feedback lerno #2)", steal.status === 200);
    check('…it reports the account as linked, nothing created', steal.body.linked === true && steal.body.created === false);
    const stolen = await repo.getUserByEmail(SOLO);
    check('…and the password is genuinely unchanged', await auth.verifyPassword(stolen!.password_hash, PASSWORD));
    check('…and the role they already hold HERE is not changed (Teacher, not the Student asked for)', (await repo.getUserForTenant(soloRow!.id, A))?.role === 'Teacher');

    // ======================================================================
    banner('9. Un-enrolment removes the membership, not the account');
    const soloId = soloRow!.id;
    check('DELETE /users/:id/membership → 204', (await send('DELETE', `/users/${soloId}/membership`, tokenA)).status === 204);
    check('they can no longer sign in to that school → 403', (await login(SOLO, PASSWORD, A)).status === 403);
    check('their account still exists', Boolean(await repo.getUserByEmail(SOLO)));
    check('…and they can still sign in to their own school', (await login(SOLO, PASSWORD, C)).ok);
    check('removing a non-member → 404', (await send('DELETE', `/users/${soloId}/membership`, tokenA)).status === 404);
    check('an Admin cannot remove THEMSELVES from the school → 400', (await send('DELETE', `/users/${first.userId}/membership`, tokenA)).status === 400);
    const outsider = await send('POST', '/auth/admin/reset-password', tokenA, { email: SOLO, newPassword: 'Nope!chosen99' });
    check('reset-password for someone who is not a member here → 403', outsider.status === 403);
    check('…and their password is unchanged', await auth.verifyPassword((await repo.getUserByEmail(SOLO))!.password_hash, PASSWORD));

    let lastSchoolRefused = false;
    await repo.removeMembership(soloId, C).catch(() => { lastSchoolRefused = true; });
    check('removing an account\'s ONLY school is refused (it could never sign in again)', lastSchoolRefused);

    // ======================================================================
    banner('9b. A known email from another school is ENROLLED by set-password, not refused');
    const enrol = await send('POST', '/auth/admin/set-password', tokenA, { email: SOLO, newPassword: 'Attacker!chosen2', role: 'Student' });
    check('set-password for a known email that is not a member here → 200, linked', enrol.status === 200 && enrol.body.linked === true);
    check('…they are now a member of this school, with the requested role', (await repo.getUserForTenant(soloId, A))?.role === 'Student');
    const enrolled = await repo.getUserByEmail(SOLO);
    check('…their password is the one they already had', await auth.verifyPassword(enrolled!.password_hash, PASSWORD));
    check('…their home school is untouched', enrolled?.tenant_id === C);
    const soloStudent = await login(SOLO, PASSWORD, A);
    check('…and they sign in here with their EXISTING password, as a Student', soloStudent.ok && claims(soloStudent.body.token).role === 'Student');
    check('…while the attacker-chosen password does not work anywhere', (await login(SOLO, 'Attacker!chosen2', A)).status === 401);
    await repo.removeMembership(soloId, A); // leave school A with its one real member for section 12

    // ======================================================================
    banner('10. A suspended school is listed but cannot be entered');
    await repo.suspendTenant(B, 'e2e');
    const memSuspended = ((await send('GET', '/auth/memberships', tokenA)).body.memberships ?? []) as any[];
    check('a suspended school is still listed…', memSuspended.some((m) => m.tenantId === B));
    check('…but marked unavailable', memSuspended.find((m) => m.tenantId === B)?.available === false);
    check('switching into it → 403', (await send('POST', '/auth/switch-school', tokenA, { tenantCode: B })).status === 403);
    check('signing into it → 403', (await login(OWNER, PASSWORD, B)).status === 403);
    await repo.unsuspendTenant(B);
    check('unsuspending restores the switch', (await send('POST', '/auth/switch-school', tokenA, { tenantCode: B })).status === 200);

    // ======================================================================
    banner('11. A host/token mismatch can always be reconciled');
    /**
     * The SPA reaches the gateway on the APEX origin, so a sign-in started at
     * {code}.<domain> arrives with no subdomain and X-Tenant-Code is what names
     * the school on every later call. When it disagrees with the token, the
     * subdomain guard answers 403 — and the two endpoints that FIX that must be
     * exempt, or the cure is refused by the disease.
     */
    const onHost = async (method: string, path: string, tok: string, host: string, body?: unknown) => {
      const r = await fetch(`${BASE}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}`, 'X-Tenant-Code': host },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
    };
    const MISMATCH = /does not belong to this tenant subdomain/i;

    const ordinary = await onHost('GET', '/auth/me', tokenA, B);
    check('an ordinary call with a token for another school → 403', ordinary.status === 403);
    check('…with the subdomain-mismatch message', MISMATCH.test(String(ordinary.body.message)));

    const memOnOtherHost = await onHost('GET', '/auth/memberships', tokenA, B);
    check('GET /auth/memberships survives the mismatch (it asks about the ACCOUNT)', memOnOtherHost.status === 200);
    const swOnOtherHost = await onHost('POST', '/auth/switch-school', tokenA, B, { tenantCode: B });
    check('POST /auth/switch-school survives the mismatch (it is the way OUT of it)', swOnOtherHost.status === 200);
    check('…and hands back a token for the school we asked for', claims(swOnOtherHost.body.token).tenantId === B);
    const escapeToC = await onHost('POST', '/auth/switch-school', tokenA, C, { tenantCode: C });
    check('the exemption grants nothing: a non-member is still refused → 403', escapeToC.status === 403);
    check('…and it is a membership refusal, not the subdomain guard', !MISMATCH.test(String(escapeToC.body.message)));

    // ======================================================================
    banner('12. The 0036 backfill left no account without a school');
    const orphans = await db.controlQuery<{ c: number }>(
      `SELECT count(*)::int AS c FROM users u
        WHERE u.tenant_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM user_tenants m WHERE m.user_id = u.id AND m.tenant_id = u.tenant_id)`,
    );
    check('every account with a home school is a member of it', (orphans[0]?.c ?? -1) === 0);
    const seatCount = await repo.countUsersInTenant(A);
    check('a school\'s user count counts members', seatCount === 1);
  } finally {
    await cleanup();
  }

  banner('MEMBERSHIPS — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  const passed = Object.values(results).filter(Boolean).length;
  console.log(`\n${allPass ? '✅ MEMBERSHIPS E2E VERIFIED' : '❌ SOME CHECKS FAILED'} (${passed}/${Object.keys(results).length})\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
