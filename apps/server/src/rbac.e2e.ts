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
 * RBAC end-to-end suite.
 *
 * Roles live in the control plane (tenant-scoped). We co-host GatewayModule +
 * PlatformModule so the gateway's role RPC calls cross the in-memory bus (the
 * same bridge that runs over NATS in prod). Covers: default-role seeding, CRUD +
 * uniqueness (409), default-role + in-use delete protection (409), role
 * assignment + the role landing in the JWT, Admin-only access (403), tenant
 * isolation, and auth (401).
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
/** Decode a JWT payload (no verification needed — we just read the claims). */
function claims(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString('utf8'));
}

const TEACHER_EMAIL = 'e2e-rbac-teacher@acme.test';

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the rbac e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const db = app.get(Database);
  const auth = app.get(AuthService);

  await migrations.runControlPlane();
  for (const [id, name] of [
    ['acme', 'Acme Institute'],
    ['globex', 'Globex Academy'],
  ] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
    await repo.seedDefaultRoles(id); // idempotent; existing tenants predate the migration
  }

  // Clean any leftovers from a prior run: the test teacher + any custom roles.
  await db.controlQuery('DELETE FROM users WHERE email=$1', [TEACHER_EMAIL]);
  await db.controlQuery(`DELETE FROM roles WHERE is_default=false AND tenant_id IN ('acme','globex')`);

  // Seed the demo admin (admin/admin) in acme with the Admin role.
  if (!(await repo.getUserByEmail('admin'))) {
    await repo.insertUser(uuid(), 'admin', await auth.hashPassword('admin'), 'acme');
  }
  const adminRow = (await repo.getUserByEmail('admin'))!;
  await repo.assignRoleByName('acme', adminRow.id, 'Admin');

  const PORT = Number(process.env.E2E_RBAC_PORT ?? 4087);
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
  // A minted token for a synthetic globex admin (RolesGuard trusts the signed role claim).
  const mint = (tenantId: string, role: string | null) =>
    jwt.sign({ userId: `e2e-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId, role }, secret, {
      algorithm: 'HS256',
      expiresIn: 3600,
    });
  const globexAdmin = mint('globex', 'Admin');

  // ==========================================================================
  banner('1. Real admin login carries role "Admin" in the JWT');
  const adminLogin = await send('POST', '/auth/login', undefined, { username: 'admin', password: 'admin' });
  const adminToken = adminLogin.body.token ?? '';
  check('login admin/admin → 2xx', adminLogin.ok && !!adminToken);
  check('login response user.role === "Admin"', adminLogin.body.user?.role === 'Admin');
  check('decoded JWT claim role === "Admin"', claims(adminToken).role === 'Admin');
  check('GET /auth/me returns role "Admin"', (await send('GET', '/auth/me', adminToken)).body.role === 'Admin');

  // ==========================================================================
  banner('2. Default roles seeded for acme');
  const acmeRoles = (await send('GET', '/roles', adminToken)).body.roles as any[];
  const names = acmeRoles.map((r) => r.name).sort();
  const DEFAULTS = ['Admin', 'Manager', 'Teacher', 'Parent', 'Student'];
  check('the 5 default roles exist (incl. Parent)', DEFAULTS.every((n) => names.includes(n)));
  check('all 5 defaults are flagged isDefault', DEFAULTS.every((n) => acmeRoles.find((r) => r.name === n)?.isDefault === true));
  const teacherRole = acmeRoles.find((r) => r.name === 'Teacher');
  const parentRole = acmeRoles.find((r) => r.name === 'Parent');
  const adminRole = acmeRoles.find((r) => r.name === 'Admin');
  const managerRole = acmeRoles.find((r) => r.name === 'Manager');

  // View/write presets: Admin stays unrestricted (null); Manager/Teacher/Parent
  // get sensible view/write grants where write ⊆ view. Manager is an
  // operational finance/HR role (full CRUD on students/teachers/payments/cash/
  // admissions/internships, read-only on classes), NOT a second Admin.
  check('Admin role is unrestricted (permissions null)', adminRole?.permissions === null);
  check('Manager preset can VIEW+WRITE students', managerRole?.permissions?.view?.includes('students') === true && managerRole?.permissions?.write?.includes('students') === true);
  check('Manager preset can VIEW but not WRITE classes (read-only)', managerRole?.permissions?.view?.includes('classes') === true && managerRole?.permissions?.write?.includes('classes') === false);
  check('Manager preset cannot VIEW grades', managerRole?.permissions?.view?.includes('grades') === false);
  check('Manager write ⊆ view', (managerRole?.permissions?.write ?? []).every((f: string) => managerRole.permissions.view.includes(f)));
  check('Teacher preset can VIEW students', teacherRole?.permissions?.view?.includes('students') === true);
  check('Teacher preset can WRITE grades', teacherRole?.permissions?.write?.includes('grades') === true);
  check('Teacher preset is read-only on students (no write)', teacherRole?.permissions?.write?.includes('students') === false);
  check('Teacher write ⊆ view', (teacherRole?.permissions?.write ?? []).every((f: string) => teacherRole.permissions.view.includes(f)));
  check('Parent preset can VIEW grades but not write them', parentRole?.permissions?.view?.includes('grades') === true && parentRole?.permissions?.write?.includes('grades') === false);

  // ==========================================================================
  banner('3. Create / uniqueness / update');
  const created = await send('POST', '/roles', adminToken, { name: 'Department Head', description: 'Runs a department' });
  const deptId = created.body.role?.id ?? '';
  check('create custom role → 2xx + not isDefault', created.ok && !!deptId && created.body.role.isDefault === false);
  check('duplicate role name → 409', (await send('POST', '/roles', adminToken, { name: 'Department Head' })).status === 409);
  const upd = await send('PATCH', `/roles/${deptId}`, adminToken, { description: 'Leads a department' });
  check('update role → 200 + patched description', upd.ok && upd.body.role.description === 'Leads a department');
  check('role created without permissions is unrestricted (null)', created.body.role?.permissions === null);
  // Grants in the create request itself: no unrestricted window before a PATCH.
  const withGrants = await send('POST', '/roles', adminToken, {
    name: 'Secretary', permissions: { view: ['students', 'classes'], write: ['students', 'payments'] },
  });
  const wg = withGrants.body.role?.permissions;
  check('create role WITH permissions → 2xx + stored restricted', withGrants.ok && wg != null);
  check('create: view list stored', ['students', 'classes'].every((f) => wg?.view?.includes(f)));
  check('create: write list stored', wg?.write?.length === 2 && wg.write.includes('students') && wg.write.includes('payments'));
  check('create: write implies view (payments added to view)', wg?.view?.includes('payments') === true);
  const empty = await send('POST', '/roles', adminToken, { name: 'No Access Yet', permissions: { view: [], write: [] } });
  check('create role with an EMPTY grant list → restricted, not unrestricted', empty.ok && empty.body.role?.permissions?.view?.length === 0);
  check('create role with a malformed permissions value → 400', (await send('POST', '/roles', adminToken, { name: 'Bad', permissions: { view: 'students' } })).status === 400);
  await send('DELETE', `/roles/${withGrants.body.role?.id}`, adminToken);
  await send('DELETE', `/roles/${empty.body.role?.id}`, adminToken);

  // ==========================================================================
  banner('4. Delete protection');
  check('delete a DEFAULT role → 409', (await send('DELETE', `/roles/${adminRole.id}`, adminToken)).status === 409);

  // ==========================================================================
  banner('5. Assign role to a user + role lands in the JWT on login');
  // Seed a role-less user directly in acme (registration now creates a NEW org, so
  // it's no longer the way to add a user to an existing tenant).
  const teacherUserId = uuid();
  await repo.insertUser(teacherUserId, TEACHER_EMAIL, await auth.hashPassword('pw12345'), 'acme');
  const seeded = await repo.getUserById(teacherUserId);
  check('seeded a role-less user in acme', !!seeded && seeded.role === null);
  const assign = await send('PATCH', `/users/${teacherUserId}/role`, adminToken, { roleId: teacherRole.id });
  check('assign Teacher role → 204', assign.status === 204);
  const teacherLogin = await send('POST', '/auth/login', undefined, { email: TEACHER_EMAIL, password: 'pw12345' });
  const teacherToken = teacherLogin.body.token ?? '';
  check('after assignment, login JWT role === "Teacher"', claims(teacherToken).role === 'Teacher');
  check('Teacher role now reports userCount ≥ 1', ((await send('GET', '/roles', adminToken)).body.roles as any[]).find((r) => r.name === 'Teacher')?.userCount >= 1);

  // ==========================================================================
  banner('5b. View/write enforcement (FeatureGuard by HTTP method)');
  // The Teacher preset grants VIEW on students but not WRITE. `students` is a
  // starter feature so it's tier-unlocked for every tenant — this isolates the
  // ROLE check from the tier check. NOTE: this control-plane harness mounts no
  // business plugins, so an ALLOWED read passes both guards and then 500s at the
  // bus ("no responder"). We therefore assert allowed-view = "not 403" (it got
  // past the role gate) and denied-write = 403 (rejected AT the gate, pre-bus).
  const myFeat = await send('GET', '/auth/my-features', teacherToken);
  check('GET /auth/my-features → { permissions: { view, write } }', Array.isArray(myFeat.body?.permissions?.view) && Array.isArray(myFeat.body?.permissions?.write));
  check('Teacher VIEW students is allowed by role (GET not 403)', (await send('GET', '/students', teacherToken)).status !== 403);
  check('Teacher is BLOCKED from writing students (POST /students) → 403', (await send('POST', '/students', teacherToken, { gender: 'F', name: 'X', email: 'x@x.io' })).status === 403);

  // A custom role with an EMPTY view list is denied even the read — 403 AT the
  // role gate (students is tier-unlocked, so this is purely the role decision).
  await send('PATCH', `/roles/${deptId}`, adminToken, { permissions: { view: [], write: [] } });
  await send('PATCH', `/users/${teacherUserId}/role`, adminToken, { roleId: deptId });
  const roToken = (await send('POST', '/auth/login', undefined, { email: TEACHER_EMAIL, password: 'pw12345' })).body.token ?? '';
  check('empty-view role is BLOCKED from viewing students (GET /students) → 403', (await send('GET', '/students', roToken)).status === 403);
  // Restore the teacher onto the Teacher role for the sections below.
  await send('PATCH', `/users/${teacherUserId}/role`, adminToken, { roleId: teacherRole.id });

  // ==========================================================================
  banner('5c. Portal TAB permissions (handler + controller @Feature merged)');
  // Each portal tab is its own feature key, so an Admin can hide e.g. Payments
  // from the Student role while leaving Grades visible. The tab route requires
  // BOTH `student-portal` and `portal.student.<tab>` — FeatureGuard merges the
  // controller- and handler-level requirements rather than overriding.
  // Same harness caveat as 5b: allowed == "not 403" (no portal plugins mounted).
  // The role is re-PATCHed per case below; creating it bare (unrestricted) is fine here.
  const tabRole = await send('POST', '/roles', adminToken, { name: 'Tab Limited' });
  const tabRoleId = tabRole.body?.role?.id ?? '';
  const asTabRole = async (view: string[]): Promise<string> => {
    await send('PATCH', `/roles/${tabRoleId}`, adminToken, { permissions: { view, write: [] } });
    await send('PATCH', `/users/${teacherUserId}/role`, adminToken, { roleId: tabRoleId });
    return (await send('POST', '/auth/login', undefined, { email: TEACHER_EMAIL, password: 'pw12345' })).body.token ?? '';
  };

  // All three portals, same contract: one granted tab reachable, two ungranted
  // tabs 403, and revoking the PORTAL key shuts even the granted tab.
  const PORTALS = [
    { portal: 'student', granted: ['grades', '/portal/student/grades'], denied: [['payments', '/portal/student/payments'], ['documents', '/portal/student/documents']] },
    { portal: 'teacher', granted: ['classes', '/portal/teacher/classes'], denied: [['honoraires', '/portal/teacher/honoraires'], ['sessions', '/portal/teacher/sessions']] },
    { portal: 'parent', granted: ['documents', '/portal/parent/documents'], denied: [['payments', '/portal/parent/child/x/payments'], ['grades', '/portal/parent/child/x/grades']] },
  ] as const;

  for (const { portal, granted, denied } of PORTALS) {
    const portalKey = `${portal}-portal`;
    const grantedKey = `portal.${portal}.${granted[0]}`;
    const tok = await asTabRole([portalKey, grantedKey]);
    check(`[${portal}] granted tab (${grantedKey}) passes the role gate`, (await send('GET', granted[1], tok)).status !== 403);
    for (const [tab, path] of denied) {
      check(`[${portal}] ungranted tab (portal.${portal}.${tab}) → 403`, (await send('GET', path, tok)).status === 403);
    }
    // Revoking the PORTAL key must shut every tab, even a granted one — proving the
    // controller-level requirement is still enforced (merge, not override).
    const noPortal = await asTabRole([grantedKey]);
    check(`[${portal}] revoking ${portalKey} shuts a granted tab too → 403`, (await send('GET', granted[1], noPortal)).status === 403);
  }
  // Restore the teacher onto the Teacher role and drop the scratch role.
  await send('PATCH', `/users/${teacherUserId}/role`, adminToken, { roleId: teacherRole.id });
  await send('DELETE', `/roles/${tabRoleId}`, adminToken);

  // ==========================================================================
  banner('6. Delete rejected while users are assigned');
  // Move the teacher onto the custom role, then deleting it must 409.
  await send('PATCH', `/users/${teacherUserId}/role`, adminToken, { roleId: deptId });
  check('delete role with users assigned → 409', (await send('DELETE', `/roles/${deptId}`, adminToken)).status === 409);
  // Un-assign, then the delete succeeds (204).
  await send('PATCH', `/users/${teacherUserId}/role`, adminToken, { roleId: null });
  check('after un-assigning, delete role → 204', (await send('DELETE', `/roles/${deptId}`, adminToken)).status === 204);

  // ==========================================================================
  banner('7. Admin-only access (RolesGuard → 403)');
  check('non-admin (Teacher) GET /roles → 403', (await send('GET', '/roles', teacherToken)).status === 403);
  check('non-admin POST /roles → 403', (await send('POST', '/roles', teacherToken, { name: 'Nope' })).status === 403);
  check('non-admin PATCH /users/:id/role → 403', (await send('PATCH', `/users/${teacherUserId}/role`, teacherToken, { roleId: teacherRole.id })).status === 403);

  // ==========================================================================
  banner('8. Tenant isolation');
  const gxRole = await send('POST', '/roles', globexAdmin, { name: 'Globex Only' });
  check('globex admin can create a role in globex', gxRole.ok);
  const acmeNames = ((await send('GET', '/roles', adminToken)).body.roles as any[]).map((r) => r.name);
  const gxNames = ((await send('GET', '/roles', globexAdmin)).body.roles as any[]).map((r) => r.name);
  check('acme cannot see globex roles', !acmeNames.includes('Globex Only') && gxNames.includes('Globex Only'));

  // ==========================================================================
  banner('9. Authentication (401)');
  check('GET /roles without token → 401', (await send('GET', '/roles')).status === 401);
  check('GET /roles with forged token → 401', (await send('GET', '/roles', `${adminToken}TAMPER`)).status === 401);
  const expired = jwt.sign({ userId: 'u', email: 'admin', tenantId: 'acme', role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: -10 });
  check('GET /roles with expired token → 401', (await send('GET', '/roles', expired)).status === 401);

  // ==========================================================================
  banner('RBAC — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ RBAC E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  // Clean up so the suite is fully re-runnable.
  await db.controlQuery('DELETE FROM users WHERE email=$1', [TEACHER_EMAIL]);
  await db.controlQuery(`DELETE FROM roles WHERE is_default=false AND tenant_id IN ('acme','globex')`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
