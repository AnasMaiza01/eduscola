import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { HttpException } from '@nestjs/common';
import { UsersController } from '../users/users.controller';
import { TenantResolver } from '../tenancy/tenant-resolver.service';
import { AuthController } from './auth.controller';
import { SsoController } from './sso.controller';

/**
 * One account per school (feedback iteam-sante #57): the same address may have an
 * account in every school, and no school can read, change or learn about another's.
 */

const EMAIL = 'amal@example.test';
const OWNER = { userId: 'admin-a', email: 'admin@a.test', tenantId: 'school_a', role: 'Admin' };

type Account = {
  id: string; email: string; tenant_id: string; password_hash: string; role: string | null; google_id?: string | null;
  is_suspended?: boolean; is_super_admin?: boolean; mfa_enabled?: boolean; email_verified: boolean; full_name?: string | null;
};

/** A password "hash" is `h:<password>` here: what matters is WHICH account's is read or written. */
function setup() {
  const accounts: Account[] = [
    { id: 'amal-a', email: EMAIL, tenant_id: 'school_a', password_hash: 'h:pass-a', role: 'Teacher', email_verified: true },
    { id: 'amal-b', email: EMAIL, tenant_id: 'school_b', password_hash: 'h:pass-b', role: 'Admin', email_verified: true },
    { id: 'only-b', email: 'only@b.test', tenant_id: 'school_b', password_hash: 'h:pass-only', role: 'Admin', email_verified: true },
  ];
  const resets: unknown[][] = [];
  const bumped: string[] = [];
  const find = (email: string, tenantId: string) => accounts.find((a) => a.email === email && a.tenant_id === tenantId) ?? null;
  const core = {
    getAccount: async (email: string, tenantId: string) => find(email, tenantId),
    listAccountsByEmail: async (email: string) => accounts.filter((a) => a.email === email),
    getUserById: async (id: string) => accounts.find((a) => a.id === id) ?? null,
    getUserForTenant: async (id: string, tenantId: string) => accounts.find((a) => a.id === id && a.tenant_id === tenantId) ?? null,
    getUserBySso: async (_p: string, sub: string, tenantId: string | null) =>
      accounts.find((a) => a.google_id === sub && (!tenantId || a.tenant_id === tenantId)) ?? null,
    setSsoId: async (id: string, _p: string, sub: string) => { accounts.find((a) => a.id === id)!.google_id = sub; },
    getTenant: async (id: string) => (['school_a', 'school_b', 'school_c'].includes(id) ? { id, name: `Name of ${id}` } : null),
    insertUser: async (id: string, email: string, password_hash: string, tenant_id: string) => {
      accounts.push({ id, email, password_hash, tenant_id, role: null, email_verified: true });
    },
    updateUserPassword: async (id: string, hash: string) => { accounts.find((a) => a.id === id)!.password_hash = hash; },
    getRoleByName: async () => ({ id: 'r1' }),
    listRoles: async () => [{ id: '7f0f5c5e-2f6c-4a0e-9d7b-0d5f4b1f9a11', name: 'Teacher' }],
    assignRole: async (_t: string, id: string) => { accounts.find((a) => a.id === id)!.role = 'Teacher'; },
    assignRoleByName: async (_t: string, id: string, role: string) => { accounts.find((a) => a.id === id)!.role = role; },
    requestPasswordReset: async (...args: unknown[]) => { resets.push(args); return { issued: true }; },
    sendMail: async () => true,
  };
  const passwords = {
    verifyPassword: async (hash: string, plain: string) => hash === `h:${plain}`,
    hashPassword: async (plain: string) => `h:${plain}`,
    verifySsoState: (state: string) => JSON.parse(state),
    issueMfaChallenge: (id: string, school: string) => `${id}@${school}`,
  };
  const blacklist = { bumpUser: (id: string) => bumped.push(id) };
  const sessions = { buildToken: (u: Account) => `token:${u.id}:${u.tenant_id}` };
  const auth = new AuthController(
    passwords as any, core as any, blacklist as any, { throttle: () => false } as any, {} as any, sessions as any,
    new TenantResolver(), {} as any,
  );
  const users = new UsersController(
    core as any, { get: () => ({ tenantId: 'school_a', userId: OWNER.userId }) } as any, passwords as any, blacklist as any, sessions as any, {} as any,
  );
  return { accounts, core, resets, bumped, auth, users, passwords, sessions, hashOf: (id: string) => accounts.find((a) => a.id === id)?.password_hash };
}

const at = (school?: string) => ({ headers: school ? { 'x-tenant-code': school } : {} }) as any;
const status = (code: number) => (err: unknown) => err instanceof HttpException && err.getStatus() === code;

test("each school's sign-in opens that school's account, with that account's password", async () => {
  const { auth } = setup();
  const a = (await auth.login({ email: EMAIL, password: 'pass-a' }, at('school_a'))) as any;
  assert.equal(a.token, 'token:amal-a:school_a');
  assert.equal(a.user.role, 'Teacher');
  const b = (await auth.login({ email: EMAIL, password: 'pass-b' }, at('school_b'))) as any;
  assert.equal(b.token, 'token:amal-b:school_b');
  assert.equal(b.user.role, 'Admin');
});

test("another school's password opens nothing, and the refusal does not tell the account exists elsewhere", async () => {
  const { auth } = setup();
  const refusal = async (email: string, password: string, school: string) => {
    try { await auth.login({ email, password }, at(school)); } catch (e) { return [(e as HttpException).getStatus(), (e as Error).message]; }
    return assert.fail('signed in');
  };
  const wrongPassword = await refusal(EMAIL, 'pass-b', 'school_a');
  const elsewhereOnly = await refusal('only@b.test', 'pass-only', 'school_a');
  const unknown = await refusal('nobody@example.test', 'x', 'school_a');
  assert.deepEqual(wrongPassword, [401, 'Wrong username or password']);
  assert.deepEqual(elsewhereOnly, wrongPassword);
  assert.deepEqual(unknown, wrongPassword);
});

test('on the main site, the password decides which account opens', async () => {
  const { auth } = setup();
  assert.equal(((await auth.login({ email: EMAIL, password: 'pass-b' }, at())) as any).token, 'token:amal-b:school_b');
  await assert.rejects(auth.login({ email: EMAIL, password: 'nope' }, at()), status(401));
});

test("an Admin's password reset changes only the account of their own school", async () => {
  const { auth, hashOf, bumped } = setup();
  await auth.adminResetPassword({ user: OWNER } as any, { email: EMAIL, newPassword: 'New!pass-123' });
  assert.equal(hashOf('amal-a'), 'h:New!pass-123');
  assert.equal(hashOf('amal-b'), 'h:pass-b');
  assert.deepEqual(bumped, ['amal-a']);
  await assert.rejects(auth.adminResetPassword({ user: OWNER } as any, { email: 'only@b.test', newPassword: 'New!pass-123' }), status(404));
  assert.equal(hashOf('only-b'), 'h:pass-only');
});

test('giving a login to an address known elsewhere creates a separate account here', async () => {
  const { auth, accounts, hashOf } = setup();
  const res = (await auth.adminSetPassword({ user: OWNER } as any, { email: 'only@b.test', newPassword: 'New!pass-123', role: 'Student' })) as any;
  assert.equal(res.created, true);
  assert.equal('linked' in res, false);
  const here = accounts.find((a) => a.email === 'only@b.test' && a.tenant_id === 'school_a');
  assert.equal(here?.role, 'Student');
  assert.equal(here?.password_hash, 'h:New!pass-123');
  assert.equal(hashOf('only-b'), 'h:pass-only');
});

test('an Admin creates a user whose address has an account in another school; a duplicate here is refused', async () => {
  const { users, accounts } = setup();
  const roleId = '7f0f5c5e-2f6c-4a0e-9d7b-0d5f4b1f9a11';
  const res = await users.create({ email: 'only@b.test', password: 'New!pass-123', roleId });
  assert.notEqual(res.user?.id, 'only-b');
  assert.equal(accounts.filter((a) => a.email === 'only@b.test').length, 2);
  await assert.rejects(users.create({ email: EMAIL, password: 'New!pass-123', roleId }), status(409));
});

test("an Admin cannot suspend another school's account, even by its id", async () => {
  const { users } = setup();
  await assert.rejects(users.suspend('amal-b', {}), status(404));
  await assert.rejects(users.unsuspend('amal-b'), status(404));
});

test("a forgotten password concerns the school asked from; the main site sends one link per school", async () => {
  const { auth, resets } = setup();
  assert.deepEqual(await auth.forgotPassword(at('school_a'), { email: EMAIL }), { ok: true });
  assert.deepEqual(resets.map((r) => [r[0], r[3]]), [['amal-a', 'school_a']]);
  resets.length = 0;
  assert.deepEqual(await auth.forgotPassword(at('school_a'), { email: 'only@b.test' }), { ok: true });
  assert.deepEqual(resets, []);
  assert.deepEqual(await auth.forgotPassword(at(), { email: EMAIL }), { ok: true });
  assert.deepEqual(resets.map((r) => [r[0], r[3]]), [['amal-a', 'school_a'], ['amal-b', 'school_b']]);
});

test('Google sign-in started in a school opens the account of that school', async () => {
  const { core, passwords, sessions, accounts } = setup();
  const sso = new SsoController(
    { isProvider: () => true, config: () => ({}), exchangeCode: async () => ({ email: EMAIL, sub: 'g-1' }) } as any,
    core as any, passwords as any, sessions as any,
  );
  for (const [school, id] of [['school_b', 'amal-b'], ['school_a', 'amal-a']]) {
    let token = '';
    const res = { cookie: (_n: string, v: string) => { token = v; }, redirect: () => undefined };
    const state = JSON.stringify({ provider: 'google', tenant: school });
    await sso.callback('google', 'code', state, undefined as any, { headers: {} } as any, res as any);
    assert.equal(token, `token:${id}:${school}`);
    assert.equal(accounts.find((a) => a.id === id)?.google_id, 'g-1');
  }
});
