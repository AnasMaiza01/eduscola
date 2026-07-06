import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  PlatformModule,
  loadDotenv,
  MigrationRunner,
  ProvisioningService,
  ControlPlaneRepo,
  PluginRuntime,
  Database,
} from '@eduscola/core';
import students from '@eduscola/plugin-students';
import { v4 as uuid } from 'uuid';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { AuthService } from '../../gateway/src/auth/auth.service';

/* eslint-disable no-console */
/**
 * Authentication end-to-end suite (Phase 3, Step 6 — updated for the microservices split).
 *
 * The gateway and core are now separate services that talk only over the bus. To
 * exercise the whole system in ONE test process we co-host both — GatewayModule
 * (HTTP/auth) + PlatformModule (DB/plugins/control-plane RPC) — in a single Nest
 * app, so they share one in-memory bus (the exact bridge that runs over NATS in
 * production). Every auth lookup the gateway makes goes over that RPC bridge.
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

const NEW_EMAIL = 'e2e-teacher@acme.test';
const NEW_PASSWORD = 's3cret-pw';

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the auth e2e');

  // Co-host both services in one process/injector → one shared in-memory bus.
  const app = await NestFactory.create(TestBackendModule, { logger: false });

  // --- bootstrap the platform (core side) ------------------------------------
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  if (!(await repo.getTenant('acme'))) await provisioning.provisionTenant('acme', 'Acme Institute');

  // Deterministic + re-runnable: remove any leftover test user from a prior run.
  await db.controlQuery('DELETE FROM users WHERE email=$1', [NEW_EMAIL]);

  // Seed the demo admin (idempotent) so admin/admin login works.
  if (!(await repo.getUserByEmail('admin'))) {
    const hash = await app.get(AuthService).hashPassword('admin');
    await repo.insertUser(uuid(), 'admin', hash, 'acme');
  }

  // Register + enable the Students plugin so /students is live over the bus.
  await runtime.register(students);
  for (const t of await repo.listTenants()) {
    await repo.grantEntitlement(t.id, students.manifest.entitlement);
    await runtime.enableForTenant(t.id, students.manifest.id);
  }

  const PORT = Number(process.env.E2E_AUTH_PORT ?? 4097);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;

  // --- tiny HTTP helpers -----------------------------------------------------
  const post = (path: string, body: unknown, token?: string) =>
    fetch(`${B}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  const get = (path: string, token?: string) =>
    fetch(`${B}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const seg = (t: string) => t.split('.').length; // a real JWT has 3 segments

  // ==========================================================================
  banner('1. POST /auth/register (self-service organization creation)');
  const AUTH_ORG = 'authtestorg';
  await provisioning.deprovisionTenant(AUTH_ORG).catch(() => undefined); // clean a prior run
  const reg = await post('/auth/register', { email: NEW_EMAIL, password: NEW_PASSWORD, tenantName: 'Auth Test Org', tenantCode: AUTH_ORG });
  const regBody = (await reg.json()) as { token?: string; user?: { tenantId?: string; role?: string } };
  check('register creates a new org + Admin (2xx + JWT + role Admin)', reg.ok && seg(regBody.token ?? '') === 3 && regBody.user?.tenantId === AUTH_ORG && regBody.user?.role === 'Admin');

  const dupCode = await post('/auth/register', { email: 'other@auth.test', password: NEW_PASSWORD, tenantName: 'Dup', tenantCode: AUTH_ORG });
  check('register duplicate org code → 409', dupCode.status === 409);

  const missing = await post('/auth/register', { email: 'x@acme.test', password: 'p' });
  check('register missing fields → 400', missing.status === 400);

  const badCode = await post('/auth/register', { email: 'x2@acme.test', password: 'password1', tenantName: 'Bad', tenantCode: 'Bad Code!' });
  check('register invalid tenant code → 400', badCode.status === 400);

  // ==========================================================================
  banner('2. POST /auth/login');
  const adminLogin = await post('/auth/login', { username: 'admin', password: 'admin' });
  const adminBody = (await adminLogin.json()) as { token?: string };
  const adminToken = adminBody.token ?? '';
  check('login admin/admin → 2xx + JWT', adminLogin.ok && seg(adminToken) === 3);

  const userLogin = await post('/auth/login', { email: NEW_EMAIL, password: NEW_PASSWORD });
  const userBody = (await userLogin.json()) as { token?: string };
  const userToken = userBody.token ?? '';
  check('login new user → 2xx + JWT', userLogin.ok && seg(userToken) === 3);

  const wrongPw = await post('/auth/login', { email: NEW_EMAIL, password: 'nope' });
  check('login wrong password → 401', wrongPw.status === 401);

  const noUser = await post('/auth/login', { email: 'ghost@acme.test', password: 'whatever' });
  check('login non-existent user → 401', noUser.status === 401);

  // ==========================================================================
  banner('3. GET /auth/me');
  const meRes = await get('/auth/me', adminToken);
  const meBody = (await meRes.json()) as { userId?: string; email?: string; tenantId?: string };
  check(
    'me with valid token → 200 + {userId,email,tenantId}',
    meRes.status === 200 && meBody.email === 'admin' && meBody.tenantId === 'acme' && !!meBody.userId,
  );

  const meNoToken = await get('/auth/me');
  check('me without token → 401', meNoToken.status === 401);

  const forged = `${adminToken.slice(0, -1)}X`; // tamper the signature
  check('me with forged token → 401', (await get('/auth/me', forged)).status === 401);

  const expired = jwt.sign({ userId: 'u', email: 'admin', tenantId: 'acme' }, secret, {
    algorithm: 'HS256',
    expiresIn: -10, // already expired
  });
  check('me with expired token → 401', (await get('/auth/me', expired)).status === 401);

  const wrongSecret = jwt.sign({ userId: 'u', email: 'admin', tenantId: 'acme' }, 'not-the-real-secret', {
    algorithm: 'HS256',
    expiresIn: 3600,
  });
  check('me with wrong-secret signature → 401', (await get('/auth/me', wrongSecret)).status === 401);

  // ==========================================================================
  banner('4. GET /students respects the AuthGuard');
  const studentsOk = await get('/students', adminToken);
  const studentsBody = (await studentsOk.json()) as { students?: unknown[] };
  check('students with valid token → 200 + list', studentsOk.status === 200 && Array.isArray(studentsBody.students));
  check('students with invalid token → 401', (await get('/students', forged)).status === 401);
  check('students without token → 401', (await get('/students')).status === 401);

  // ==========================================================================
  banner('Auth E2E — Phase 3 verification');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ AUTH E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  // Clean up the org we created (cascades its users) so the suite is re-runnable.
  await provisioning.deprovisionTenant('authtestorg').catch(() => undefined);
  await db.controlQuery('DELETE FROM users WHERE email=$1', [NEW_EMAIL]);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
