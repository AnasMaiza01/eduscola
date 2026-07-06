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
  check('the 4 default roles exist', ['Admin', 'Manager', 'Student', 'Teacher'].every((n) => names.includes(n)));
  check('all 4 defaults are flagged isDefault', ['Admin', 'Manager', 'Teacher', 'Student'].every((n) => acmeRoles.find((r) => r.name === n)?.isDefault === true));
  const teacherRole = acmeRoles.find((r) => r.name === 'Teacher');
  const adminRole = acmeRoles.find((r) => r.name === 'Admin');

  // ==========================================================================
  banner('3. Create / uniqueness / update');
  const created = await send('POST', '/roles', adminToken, { name: 'Department Head', description: 'Runs a department' });
  const deptId = created.body.role?.id ?? '';
  check('create custom role → 2xx + not isDefault', created.ok && !!deptId && created.body.role.isDefault === false);
  check('duplicate role name → 409', (await send('POST', '/roles', adminToken, { name: 'Department Head' })).status === 409);
  const upd = await send('PATCH', `/roles/${deptId}`, adminToken, { description: 'Leads a department' });
  check('update role → 200 + patched description', upd.ok && upd.body.role.description === 'Leads a department');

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
