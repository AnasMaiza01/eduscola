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
 * One account per school (0062, feedback iteam-sante #57) end-to-end suite.
 *
 * The same address may have an account in every school. They are separate: password,
 * name, role, suspension. What this suite pins down:
 *
 *  - creating a school, a user or a login for an address known elsewhere makes a NEW
 *    account here and changes nothing about the other one;
 *  - sign-in on a school's address opens that school's account only, and the refusal
 *    never tells that the address exists somewhere else;
 *  - an Admin's password reset and suspension reach only their own school's account;
 *  - the database itself refuses an account shared by two schools.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const A = 'membta'; // the owner's first school
const B = 'membtb'; // a second school the same owner creates
const C = 'membtc'; // a third school, of an unrelated person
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
    check('the new account is Admin of it', first.role === 'Admin');
    check('and is a member of it', await repo.isMember(first.userId, A));

    // ======================================================================
    banner('2. The SAME email creating a second school gets a separate account there');
    const OTHER_PASSWORD = 'Oth3r!school-pass';
    const second = await provisioning.createTenantWithAdmin({
      tenantName: 'Beta College', tenantCode: B, email: OWNER, passwordHash: await auth.hashPassword(OTHER_PASSWORD),
      userId: crypto.randomUUID(), userFullName: 'Someone Else',
    });
    check('the second school is created (no "already exists" error)', second.tenantId === B);
    check('with its OWN account', second.userId !== first.userId && second.role === 'Admin');
    const inA = await repo.getAccount(OWNER, A);
    const inB = await repo.getAccount(OWNER, B);
    check('the first account keeps its password and name',
      inA?.id === first.userId && inA?.full_name === 'Owner One' && (await auth.verifyPassword(inA!.password_hash, PASSWORD)));
    check('the second has its own password and name',
      inB?.id === second.userId && inB?.full_name === 'Someone Else' && (await auth.verifyPassword(inB!.password_hash, OTHER_PASSWORD)));

    // ======================================================================
    banner("3. Sign-in opens the school's own account");
    await provisioning.createTenantWithAdmin({
      tenantName: 'Gamma Institute', tenantCode: C, email: SOLO, passwordHash: hash, userId: crypto.randomUUID(),
    });
    const onA = await login(OWNER, PASSWORD, A);
    check('on the first school', onA.ok && claims(onA.body.token).tenantId === A && claims(onA.body.token).userId === first.userId);
    const onB = await login(OWNER, OTHER_PASSWORD, B);
    check('on the second school, with its own password', onB.ok && claims(onB.body.token).tenantId === B && claims(onB.body.token).userId === second.userId);
    const crossed = await login(OWNER, PASSWORD, B);
    check("the first school's password does not open the second → 401", crossed.status === 401 && !crossed.body.token);
    const onC = await login(OWNER, PASSWORD, C);
    const nobody = await login('nobody@memb.test', PASSWORD, C);
    check('a school where they have no account answers like an unknown address',
      onC.status === 401 && nobody.status === 401 && onC.body.message === nobody.body.message);
    const apex = await login(OWNER, OTHER_PASSWORD);
    check('on the main site, the password decides which account opens', apex.ok && claims(apex.body.token).tenantId === B);
    const tokenA = onA.body.token as string;

    // ======================================================================
    banner('4. An Admin creates a user whose address is known in another school');
    const teacherRole = await repo.getRoleByName(A, 'Teacher');
    const created = await send('POST', '/users', tokenA, { email: SOLO, password: 'Solo!in-alpha1', roleId: teacherRole!.id });
    check('POST /users → 201', created.status === 201 && created.body.user?.role === 'Teacher');
    const soloA = await repo.getAccount(SOLO, A);
    const soloC = await repo.getAccount(SOLO, C);
    check('it is a separate account', Boolean(soloA) && Boolean(soloC) && soloA!.id !== soloC!.id);
    check('the other school\'s account is untouched', soloC?.role === 'Admin' && (await auth.verifyPassword(soloC!.password_hash, PASSWORD)));
    check('they sign in to each school with its own password', (await login(SOLO, 'Solo!in-alpha1', A)).ok && (await login(SOLO, PASSWORD, C)).ok);
    const dupe = await send('POST', '/users', tokenA, { email: SOLO, password: PASSWORD, roleId: teacherRole!.id });
    check('a second account for the address in the SAME school → 409', dupe.status === 409 && dupe.body.code === 'already_member');

    // ======================================================================
    banner('5. Password reset and suspension stay inside the school');
    const reset = await send('POST', '/auth/admin/reset-password', tokenA, { email: SOLO, newPassword: 'Reset!by-alpha1' });
    check('an Admin resets the account of their school → 200', reset.status === 200 && (await login(SOLO, 'Reset!by-alpha1', A)).ok);
    check('…which opens nothing in the other school', (await login(SOLO, 'Reset!by-alpha1', C)).status === 401 && (await login(SOLO, PASSWORD, C)).ok);
    check('suspending the account of their school → 2xx', (await send('POST', `/users/${soloA!.id}/suspend`, tokenA, {})).ok);
    check('…locks this school only', (await login(SOLO, 'Reset!by-alpha1', A)).status === 403 && (await login(SOLO, PASSWORD, C)).ok);
    check("another school's account cannot be suspended by its id → 404", (await send('POST', `/users/${soloC!.id}/suspend`, tokenA, {})).status === 404);
    await send('POST', `/users/${soloA!.id}/unsuspend`, tokenA);

    // ======================================================================
    banner('6. The ways into another school are gone');
    check('POST /auth/switch-school → 404', (await send('POST', '/auth/switch-school', tokenA, { tenantCode: B })).status === 404);
    check('GET /auth/memberships → 404', (await send('GET', '/auth/memberships', tokenA)).status === 404);
    check('POST /users/members → 404', (await send('POST', '/users/members', tokenA, { email: SOLO, roleId: teacherRole!.id })).status === 404);
    const crossHost = await fetch(`${BASE}/auth/me`, { headers: { Authorization: `Bearer ${tokenA}`, 'X-Tenant-Code': B } });
    check("a session of one school is refused at another's address → 403", crossHost.status === 403);

    // ======================================================================
    banner('7. The database holds the rule');
    const refused = async (sql: string, params: unknown[]) => db.controlQuery(sql, params).then(() => false, () => true);
    check('an account cannot belong to two schools',
      await refused('INSERT INTO user_tenants(user_id, tenant_id) VALUES ($1, $2)', [soloC!.id, B]));
    check('an address has one account per school',
      await refused('INSERT INTO users(id, email, password_hash, tenant_id) VALUES ($1, $2, $3, $4)', [crypto.randomUUID(), SOLO, 'x', C]));
    const orphans = await db.controlQuery<{ c: number }>(
      `SELECT count(*)::int AS c FROM users u
        WHERE u.tenant_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM user_tenants m WHERE m.user_id = u.id AND m.tenant_id = u.tenant_id)`,
    );
    check('every account is a member of its school', (orphans[0]?.c ?? -1) === 0);
    check("a school's user count counts its accounts", (await repo.countUsersInTenant(A)) === 2);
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
