import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PlatformModule, loadDotenv, MigrationRunner, ProvisioningService, ControlPlaneRepo, Database, MailService, PluginRuntime } from '@eduscola/core';
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { AuthService } from '../../gateway/src/auth/auth.service';

/* eslint-disable no-console */
/**
 * "Log in as" (impersonation) end-to-end suite — an Admin opens a session AS a
 * student / teacher / parent of their own school, without a password, to see
 * exactly what that person sees. What this suite pins down:
 *
 *  - the minted token IS the target's (userId / email / role) so scoping and the
 *    portals resolve them, plus `impersonatorId` naming the Admin; it is short
 *    (IMPERSONATION_JWT_EXPIRY) and never carries the platform-owner flag;
 *  - the target may be named by id OR by e-mail, and must be a MEMBER of this
 *    school — an account at another school is a 404, never a session;
 *  - refused: Admin / Manager targets, platform owners, suspended accounts,
 *    yourself, an already-impersonated caller (no chaining), a non-Admin caller;
 *  - an impersonated session cannot reach the account-security endpoints
 *    (change-password, MFA, switch-school, create-school, admin password
 *    actions, /users) while ordinary reads keep working.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const A = 'impersa'; // the school under test
const B = 'impersb'; // an unrelated school (its members are NOT ours to open)
const ADMIN = 'admin@impers.test';
const MANAGER = 'manager@impers.test';
const TEACHER = 'teacher@impers.test';
const STUDENT = 'student@impers.test';
const PARENT = 'parent@impers.test';
const OTHER = 'other@impers.test'; // Student at B
const PASSWORD = 'Imp3rsonat!on-pass';
const NOACCT_STUDENT = 'noacct.student@impers.test'; // a record that never had a login (#434)
const NOACCT_TEACHER = 'noacct.teacher@impers.test';
const EMAILS = [ADMIN, MANAGER, TEACHER, STUDENT, PARENT, OTHER, NOACCT_STUDENT, NOACCT_TEACHER];

const results: Record<string, boolean> = {};
function check(criterion: string, ok: boolean) {
  results[criterion] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${criterion}`);
}
function banner(t: string) {
  console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
}
function claims(token: string): Record<string, any> {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
  } catch {
    return {};
  }
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  if (!process.env.AUTH_SECRET) throw new Error('AUTH_SECRET must be set to run the impersonation e2e');
  process.env.IMPERSONATION_JWT_EXPIRY = '900';

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const db = app.get(Database);
  const auth = app.get(AuthService);
  const mail = app.get(MailService);
  const runtime = app.get(PluginRuntime);

  await migrations.runControlPlane();

  const cleanup = async () => {
    for (const t of [A, B]) await provisioning.deprovisionTenant(t).catch(() => undefined);
    for (const em of EMAILS) await db.controlQuery('DELETE FROM users WHERE email=$1', [em]);
  };
  await cleanup();

  const PORT = Number(process.env.E2E_IMPERSONATION_PORT ?? 4164);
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
  const login = async (email: string, tenantCode: string) => {
    const r = await send('POST', '/auth/login', undefined, { email, password: PASSWORD, tenantCode });
    if (!r.ok) throw new Error(`login ${email}@${tenantCode} failed: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.token as string;
  };
  const impersonate = (tok: string, target: { userId?: string; email?: string; record?: { kind: string; id: string } }) => send('POST', '/users/impersonate', tok, target);

  try {
    const hash = await auth.hashPassword(PASSWORD);
    await provisioning.createTenantWithAdmin({
      tenantName: 'Impersonation School', tenantCode: A, email: ADMIN, passwordHash: hash, userId: crypto.randomUUID(), userFullName: 'The Admin',
    });
    await provisioning.createTenantWithAdmin({
      tenantName: 'Other School', tenantCode: B, email: 'x' + OTHER, passwordHash: hash, userId: crypto.randomUUID(),
    });
    EMAILS.push('x' + OTHER);

    // The record path (§5) reads student/teacher records over the bus.
    const plugins = [teachersPlugin, studentsPlugin];
    for (const p of plugins) await runtime.register(p).catch(() => undefined);
    for (const p of plugins) { await repo.grantEntitlement(A, p.manifest.entitlement); await runtime.enableForTenant(A, p.manifest.id); }

    const admin = await login(ADMIN, A);
    const roles = ((await send('GET', '/roles', admin)).body.roles ?? []) as Array<{ id: string; name: string }>;
    const roleId = (name: string) => {
      const r = roles.find((x) => x.name === name);
      if (!r) throw new Error(`role ${name} missing`);
      return r.id;
    };
    const mk = async (email: string, role: string, fullName: string) => {
      const r = await send('POST', '/users', admin, { email, password: PASSWORD, roleId: roleId(role), fullName });
      if (!r.ok) throw new Error(`create ${email} failed: ${r.status} ${JSON.stringify(r.body)}`);
      return r.body.user.id as string;
    };
    const managerId = await mk(MANAGER, 'Manager', 'The Manager');
    const teacherId = await mk(TEACHER, 'Teacher', 'The Teacher');
    const studentId = await mk(STUDENT, 'Student', 'The Student');
    const parentId = await mk(PARENT, 'Parent', 'The Parent');
    // A Student at the OTHER school, created there by its own Admin.
    const adminB = await login('x' + OTHER, B);
    const rolesB = ((await send('GET', '/roles', adminB)).body.roles ?? []) as Array<{ id: string; name: string }>;
    const otherR = await send('POST', '/users', adminB, { email: OTHER, password: PASSWORD, roleId: rolesB.find((r) => r.name === 'Student')!.id });
    const otherId = otherR.body.user?.id as string;
    check('fixtures: five accounts at A and one at B', Boolean(managerId && teacherId && studentId && parentId && otherId));

    // ======================================================================
    banner('1. An Admin opens a student session — the token is the student\'s');
    const asStudent = await impersonate(admin, { userId: studentId });
    check('POST /users/impersonate {userId} → 200', asStudent.status === 200);
    const sc = claims(asStudent.body.token ?? '');
    check('token userId/email/role are the STUDENT\'s', sc.userId === studentId && sc.email === STUDENT && sc.role === 'Student');
    check('token names the Admin as impersonator', sc.impersonatorEmail === ADMIN && sc.impersonatorId === claims(admin).userId);
    check('token expiry follows IMPERSONATION_JWT_EXPIRY (15 min here)', sc.exp - sc.iat === 900);
    check('token never carries isSuperAdmin', !sc.isSuperAdmin);
    check('response describes who is being viewed', asStudent.body.user?.email === STUDENT && asStudent.body.user?.fullName === 'The Student' && asStudent.body.user?.role === 'Student');
    const raw = await fetch(`${BASE}/users/impersonate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin}` }, body: JSON.stringify({ userId: studentId }),
    });
    check('no session cookie is set (the Admin\'s own stays intact)', raw.status === 200 && raw.headers.get('set-cookie') === null);
    const st = asStudent.body.token as string;
    const me = await send('GET', '/auth/me', st);
    check('GET /auth/me works and answers as the student', me.status === 200 && me.body.userId === studentId);

    // ======================================================================
    banner('2. Targets may be named by e-mail; teachers and parents work too');
    const asTeacher = await impersonate(admin, { email: TEACHER.toUpperCase() });
    check('by e-mail (case-insensitive) → 200 with the teacher\'s role', asTeacher.status === 200 && claims(asTeacher.body.token).role === 'Teacher');
    const asParent = await impersonate(admin, { userId: parentId });
    check('a parent account → 200', asParent.status === 200 && claims(asParent.body.token).role === 'Parent');

    // ======================================================================
    banner('3. Refusals');
    check('a Manager target → 403', (await impersonate(admin, { userId: managerId })).status === 403);
    check('an Admin target (yourself) → 400', (await impersonate(admin, { userId: claims(admin).userId })).status === 400);
    const asManager = await login(MANAGER, A);
    check('a Manager CALLER → 403 (Admin-only)', (await impersonate(asManager, { userId: studentId })).status === 403);
    const asTeacherLogin = await login(TEACHER, A);
    check('a Teacher caller → 403', (await impersonate(asTeacherLogin, { userId: studentId })).status === 403);
    check('an account at ANOTHER school, by id → 404', (await impersonate(admin, { userId: otherId })).status === 404);
    check('…and by e-mail → 404', (await impersonate(admin, { email: OTHER })).status === 404);
    check('an unknown e-mail → 404', (await impersonate(admin, { email: 'nobody@impers.test' })).status === 404);
    check('an empty body → 400', (await impersonate(admin, {})).status === 400);
    check('a malformed id → 400', (await impersonate(admin, { userId: 'not-a-uuid' })).status === 400);
    check('an impersonated session cannot impersonate again (no chaining) → 403', (await impersonate(st, { userId: teacherId })).status === 403);
    await send('POST', `/users/${parentId}/suspend`, admin, { reason: 'test' });
    check('a suspended target → 403', (await impersonate(admin, { userId: parentId })).status === 403);
    await repo.setSuperAdmin(teacherId, true);
    check('a platform-owner target → 403 whatever their school role', (await impersonate(admin, { userId: teacherId })).status === 403);
    await repo.setSuperAdmin(teacherId, false);

    // ======================================================================
    banner('4. The account-security doors are shut for an impersonated session');
    const shut: Array<[string, string, unknown]> = [
      ['POST', '/auth/change-password', { currentPassword: PASSWORD, newPassword: 'N3w-pass-word!' }],
      ['POST', '/auth/mfa/setup', undefined],
      ['POST', '/auth/switch-school', { tenantCode: A }],
      ['POST', '/auth/schools', { name: 'Nope', code: 'nope' }],
      ['POST', '/auth/admin/reset-password', { userId: teacherId }],
      ['GET', '/users', undefined],
      ['POST', '/users/impersonate', { userId: teacherId }],
    ];
    for (const [m, p, body] of shut) {
      const r = await send(m, p, st, body);
      check(`${m} ${p} → 403`, r.status === 403);
    }
    const stillOk = await send('GET', '/auth/my-features', st);
    check('ordinary reads keep working (GET /auth/my-features → 200)', stillOk.status === 200);
    const pw = await repo.getUserByEmail(STUDENT);
    check('the student\'s password is untouched', Boolean(pw) && (await auth.verifyPassword(pw!.password_hash, PASSWORD)));
    const back = await login(STUDENT, A);
    check('the student can still sign in normally afterwards', typeof back === 'string' && claims(back).userId === studentId);

    // ======================================================================
    banner('5. From a RECORD whose person never had a login (feedback #434)');
    const mailBefore = mail.sentLog.length;
    const sRec = await send('POST', '/students', admin, { name: 'No Account Student', email: NOACCT_STUDENT });
    const sId = String(sRec.body.student?.id ?? '');
    check('fixture: a student record with no account', sRec.ok && Boolean(sId) && !(await repo.getUserByEmail(NOACCT_STUDENT)));
    const fromRec = await impersonate(admin, { record: { kind: 'student', id: sId } });
    check('POST /users/impersonate {record} → 200 (account created on first use)', fromRec.status === 200);
    const rc = claims(fromRec.body.token ?? '');
    check('the session is the record\'s person, as a Student', rc.email === NOACCT_STUDENT && rc.role === 'Student' && rc.impersonatorEmail === ADMIN);
    const created = await repo.getUserByEmail(NOACCT_STUDENT);
    check('the account now exists, homed at this school, named after the record', created?.tenant_id === A && created?.full_name === 'No Account Student');
    check('nothing was e-mailed', !mail.sentLog.slice(mailBefore).some((m) => m.to === NOACCT_STUDENT));
    const again = await impersonate(admin, { record: { kind: 'student', id: sId } });
    check('a second use reuses the SAME account (no duplicate)', again.status === 200 && claims(again.body.token).userId === created?.id);
    const tRec = await send('POST', '/teachers', admin, { name: 'No Account Teacher', email: NOACCT_TEACHER });
    const tId = String(tRec.body.teacher?.id ?? '');
    const fromT = await impersonate(admin, { record: { kind: 'teacher', id: tId } });
    check('a teacher record → a Teacher account and session', fromT.status === 200 && claims(fromT.body.token).role === 'Teacher');
    check('an unknown record → 404', (await impersonate(admin, { record: { kind: 'student', id: '999999999' } })).status === 404);
    check('an unknown record kind → 400', (await impersonate(admin, { record: { kind: 'admin', id: sId } })).status === 400);
    const mgrRec = await send('POST', '/teachers', admin, { name: 'Manager As Teacher', email: MANAGER });
    const fromMgr = await impersonate(admin, { record: { kind: 'teacher', id: String(mgrRec.body.teacher?.id ?? '') } });
    check('a record whose e-mail is a Manager here is still refused (role never changed) → 403', fromMgr.status === 403);
    const asT = await login(TEACHER, A);
    check('a Teacher cannot use the record path either → 403', (await impersonate(asT, { record: { kind: 'student', id: sId } })).status === 403);
  } finally {
    await cleanup();
  }

  banner('IMPERSONATION — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  const passed = Object.values(results).filter(Boolean).length;
  console.log(`\n${allPass ? '✅ IMPERSONATION E2E VERIFIED' : '❌ SOME CHECKS FAILED'} (${passed}/${Object.keys(results).length})\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
