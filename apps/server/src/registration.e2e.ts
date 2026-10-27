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
import coursesPlugin from '@eduscola/plugin-courses';
import * as jwt from 'jsonwebtoken';
import { v4 as uuid } from 'uuid';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { AuthService } from '../../gateway/src/auth/auth.service';

/* eslint-disable no-console */
/**
 * Self-service registration end-to-end suite.
 *
 * Registration now creates a NEW organization + its first Admin in one call. We
 * co-host GatewayModule + PlatformModule so the register RPC crosses the in-memory
 * bus (the bridge that runs over NATS in prod). Covers: full provisioning
 * (tenant row + schema + plugin tables + seeded roles + Admin user), the
 * enhanced registration fields (organization profile + personal details +
 * timestamped consent), back-compat of the minimal pre-wizard payload,
 * duplicate code (409), invalid input (400), login + admin access for the new
 * user, tenant isolation, and atomic ROLLBACK on a mid-flow failure.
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
function claims(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString('utf8'));
}

const NEW_EMAIL = 'founder@newschool.test';
const NEW_PASSWORD = 'password123';
const NEW_CODE = 'newschool';
const ROLLBACK_CODE = 'rollbackco';
const ROLLBACK_EMAIL = 'rollback@newschool.test';
// The pre-wizard payload ({email,password,tenantName,tenantCode}) must keep
// working unchanged — every new registration field is optional by design.
const MINIMAL_CODE = 'minimalco';
const MINIMAL_EMAIL = 'minimal@newschool.test';

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the registration e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);
  const auth = app.get(AuthService);

  await migrations.runControlPlane();
  // A pre-existing tenant (acme) with a couple of plugins, for the isolation test.
  if (!(await repo.getTenant('acme'))) await provisioning.provisionTenant('acme', 'Acme Institute');
  await repo.seedDefaultRoles('acme');
  for (const p of [students, coursesPlugin]) await runtime.register(p);
  for (const p of [students, coursesPlugin]) {
    await repo.grantEntitlement('acme', p.manifest.entitlement);
    await runtime.enableForTenant('acme', p.manifest.id);
  }
  // Seed the acme admin (used as the rollback trigger — a duplicate user id).
  if (!(await repo.getUserByEmail('admin'))) {
    await repo.insertUser(uuid(), 'admin', await auth.hashPassword('admin'), 'acme');
  }
  const adminRow = (await repo.getUserByEmail('admin'))!;

  // Clean any leftovers from a prior run.
  for (const code of [NEW_CODE, ROLLBACK_CODE, MINIMAL_CODE]) await provisioning.deprovisionTenant(code).catch(() => undefined);
  await db.controlQuery('DELETE FROM users WHERE email = ANY($1)', [[NEW_EMAIL, ROLLBACK_EMAIL, MINIMAL_EMAIL]]);
  await db.tenantQuery('acme', 'DELETE FROM students__student').catch(() => undefined);

  const PORT = Number(process.env.E2E_REGISTRATION_PORT ?? 4086);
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
  const schemaExists = async (schema: string) =>
    (await db.controlQuery(`SELECT 1 FROM information_schema.schemata WHERE schema_name = $1`, [schema])).length > 0;
  const acmeToken = jwt.sign({ userId: adminRow.id, email: 'admin', tenantId: 'acme', role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 3600 });

  // ==========================================================================
  banner('1. Successful registration provisions the whole organization');
  const reg = await send('POST', '/auth/register', undefined, {
    email: NEW_EMAIL,
    password: NEW_PASSWORD,
    tenantName: 'New School',
    tenantCode: NEW_CODE,
    userFullName: 'Jane Founder',
    timezone: 'America/New_York',
    // Enhanced registration (the 3-step wizard) sends these too.
    phone: '+1 555 0100',
    orgType: 'university',
    country: 'US',
    language: 'en',
    contactPerson: 'Jane Founder',
    acceptTerms: true,
    acceptPrivacy: true,
  });
  const newToken = reg.body.token ?? '';
  check('register → 2xx + JWT + user is Admin of the new org', reg.ok && !!newToken && reg.body.user?.tenantId === NEW_CODE && reg.body.user?.role === 'Admin');
  check('decoded JWT carries tenantId + role Admin', claims(newToken).tenantId === NEW_CODE && claims(newToken).role === 'Admin');
  check('tenant row created in control plane', (await repo.getTenant(NEW_CODE)) !== null);
  check('dedicated schema t_newschool created', await schemaExists(`t_${NEW_CODE}`));
  check('plugin tables migrated into the new schema', (await db.controlQuery(`SELECT to_regclass('t_${NEW_CODE}.students__student') AS reg`))[0].reg !== null);
  const newRoles = await repo.listRoles(NEW_CODE);
  check('4 default roles seeded for the new org', ['Admin', 'Manager', 'Teacher', 'Student'].every((n) => newRoles.some((r) => r.name === n)));
  const founder = await repo.getUserByEmail(NEW_EMAIL);
  check('admin user created + assigned Admin role', !!founder && founder.tenant_id === NEW_CODE && founder.role === 'Admin');
  check('org timezone persisted', (await db.controlQuery<{ timezone: string }>(`SELECT timezone FROM tenants WHERE id=$1`, [NEW_CODE]))[0]?.timezone === 'America/New_York');
  check('user full name persisted', (await db.controlQuery<{ full_name: string }>(`SELECT full_name FROM users WHERE email=$1`, [NEW_EMAIL]))[0]?.full_name === 'Jane Founder');

  // ==========================================================================
  banner('1b. Enhanced registration fields persisted (wizard payload)');
  const orgRow = (
    await db.controlQuery<{ org_type: string; country: string; language: string; contact_person: string }>(
      `SELECT org_type, country, language, contact_person FROM tenants WHERE id=$1`,
      [NEW_CODE],
    )
  )[0];
  check('org type persisted', orgRow?.org_type === 'university');
  check('country persisted (ISO alpha-2)', orgRow?.country === 'US');
  check('language persisted', orgRow?.language === 'en');
  check('contact person persisted', orgRow?.contact_person === 'Jane Founder');
  const personRow = (
    await db.controlQuery<{ phone: string; terms_accepted_at: string | null; privacy_accepted_at: string | null }>(
      `SELECT phone, terms_accepted_at, privacy_accepted_at FROM users WHERE email=$1`,
      [NEW_EMAIL],
    )
  )[0];
  check('phone persisted', personRow?.phone === '+1 555 0100');
  check('terms consent timestamped', personRow?.terms_accepted_at !== null);
  check('privacy consent timestamped', personRow?.privacy_accepted_at !== null);
  // Signup asks for no role: creating an org makes you its Admin, full stop.
  check('signup is unconditionally Admin', founder?.role === 'Admin');

  // ==========================================================================
  banner('1c. Back-compat: the minimal payload still registers');
  const minimal = await send('POST', '/auth/register', undefined, {
    email: MINIMAL_EMAIL,
    password: NEW_PASSWORD,
    tenantName: 'Minimal Co',
    tenantCode: MINIMAL_CODE,
  });
  check('minimal {email,password,tenantName,tenantCode} → 2xx', minimal.ok && minimal.body.user?.role === 'Admin');
  const minimalOrg = (
    await db.controlQuery<{ org_type: string | null; country: string | null; timezone: string }>(
      `SELECT org_type, country, timezone FROM tenants WHERE id=$1`,
      [MINIMAL_CODE],
    )
  )[0];
  // NULL means "never asked" — no invented answers for fields the caller omitted.
  check('omitted org fields stay NULL', minimalOrg?.org_type === null && minimalOrg?.country === null);
  check('timezone still defaults when omitted', !!minimalOrg?.timezone);
  const minimalUser = (
    await db.controlQuery<{ phone: string | null; terms_accepted_at: string | null }>(
      `SELECT phone, terms_accepted_at FROM users WHERE email=$1`,
      [MINIMAL_EMAIL],
    )
  )[0];
  check('omitted personal fields stay NULL', minimalUser?.phone === null && minimalUser?.terms_accepted_at === null);

  // ==========================================================================
  banner('1d. Enhanced fields are validated, and consent cannot be faked');
  // Each attempt gets its OWN code + email: an attempt that legitimately
  // SUCCEEDS provisions an org, and reusing one code would make every later
  // attempt 409 — passing the !==400 checks for entirely the wrong reason.
  let probe = 0;
  const attempt = async (patch: Record<string, unknown>) => {
    probe += 1;
    return (
      await send('POST', '/auth/register', undefined, {
        email: `x${probe}@enh.test`,
        password: NEW_PASSWORD,
        tenantName: 'Enh',
        tenantCode: `enhco${probe}`,
        ...patch,
      })
    ).status;
  };
  check('invalid country → 400', (await attempt({ country: 'ZZ' })) === 400);
  check('non-ISO country → 400', (await attempt({ country: 'United States' })) === 400);
  check('invalid org type → 400', (await attempt({ orgType: 'hogwarts' })) === 400);
  check('invalid language → 400', (await attempt({ language: 'kl' })) === 400);
  // z.literal(true): consent may be omitted, but a refusal must never be
  // recorded as an acceptance.
  check('acceptTerms:false → 400 (a refusal is not an acceptance)', (await attempt({ acceptTerms: false })) === 400);
  check('acceptPrivacy:false → 400', (await attempt({ acceptPrivacy: false })) === 400);
  const created = (s: number) => s === 200 || s === 201;
  check('lowercase country accepted (normalized to alpha-2)', created(await attempt({ country: 'fr' })));
  // Signup takes no role input. An unknown key (a stale client still sending
  // the removed field) is stripped by zod — accepted, but never honoured.
  const stale = probe + 1;
  check('unknown role field ignored, not honoured', created(await attempt({ rolePreference: 'Student' })));
  check(
    'a client-sent role cannot downgrade the granted role',
    (await repo.getUserByEmail(`x${stale}@enh.test`))?.role === 'Admin',
  );
  for (let i = 1; i <= probe; i++) {
    await provisioning.deprovisionTenant(`enhco${i}`).catch(() => undefined);
    await db.controlQuery('DELETE FROM users WHERE email=$1', [`x${i}@enh.test`]);
  }

  // ==========================================================================
  banner('2. Duplicate code + invalid input');
  check('duplicate org code → 409', (await send('POST', '/auth/register', undefined, { email: 'x@dup.test', password: NEW_PASSWORD, tenantName: 'Dup', tenantCode: NEW_CODE })).status === 409);
  check('missing fields → 400', (await send('POST', '/auth/register', undefined, { email: 'x@dup.test' })).status === 400);
  check('invalid tenant code → 400', (await send('POST', '/auth/register', undefined, { email: 'x@dup.test', password: NEW_PASSWORD, tenantName: 'Bad', tenantCode: '1 bad code' })).status === 400);
  check('short password → 400', (await send('POST', '/auth/register', undefined, { email: 'x@dup.test', password: 'short', tenantName: 'Short', tenantCode: 'shortpwco' })).status === 400);

  // ==========================================================================
  banner('2b. A school code is typed in its HYPHEN form (lerno-academy), stored as the internal id');
  const HYPH_EMAIL = 'founder@hyph.test';
  const hyph = await send('POST', '/auth/register', undefined, { email: HYPH_EMAIL, password: NEW_PASSWORD, tenantName: 'Hyph', tenantCode: 'Hyph-Co' });
  check('register with a hyphenated, mixed-case code → 2xx', hyph.ok);
  check('…the school is stored under the internal id (hyph_co)', (await db.controlQuery('SELECT id FROM tenants WHERE id=$1', ['hyph_co'])).length === 1);
  check('…and the session is for that school', claims(hyph.body.token ?? '')?.tenantId === 'hyph_co');
  check('the same code in its underscore form is the SAME school → 409', (await send('POST', '/auth/register', undefined, { email: 'y@hyph.test', password: NEW_PASSWORD, tenantName: 'Hyph2', tenantCode: 'hyph_co' })).status === 409);
  check('a code ending in a hyphen → 400 (not a valid hostname)', (await send('POST', '/auth/register', undefined, { email: 'z@hyph.test', password: NEW_PASSWORD, tenantName: 'Hyph3', tenantCode: 'hyphbad-' })).status === 400);
  check('a code with spaces → 400', (await send('POST', '/auth/register', undefined, { email: 'z@hyph.test', password: NEW_PASSWORD, tenantName: 'Hyph3', tenantCode: 'hyph bad' })).status === 400);
  await provisioning.deprovisionTenant('hyph_co').catch(() => undefined);
  await db.controlQuery('DELETE FROM users WHERE email = ANY($1)', [[HYPH_EMAIL, 'y@hyph.test', 'z@hyph.test']]);

  // Registration from a TENANT context is refused — creating a new organisation
  // is an apex-only action, never offered on an institution's own sign-in page.
  // The X-Tenant-Code header (what a tenant subdomain's SPA sends) makes the
  // gateway 403 the request. The apex sends no such header, so signup still works.
  const fromTenant = await fetch(`${B}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Tenant-Code': 'acme' },
    body: JSON.stringify({ email: 'x@tenant.test', password: NEW_PASSWORD, tenantName: 'Nope', tenantCode: 'nopeco' }),
  });
  check('register from a tenant subdomain (X-Tenant-Code) → 403', fromTenant.status === 403);

  // ==========================================================================
  banner('3. The new admin can log in and reach admin-only routes');
  const login = await send('POST', '/auth/login', undefined, { email: NEW_EMAIL, password: NEW_PASSWORD });
  check('login with new credentials → 2xx + role Admin', login.ok && claims(login.body.token ?? '').role === 'Admin');
  check('new admin can GET /roles (Admin-only) → 200', (await send('GET', '/roles', login.body.token)).status === 200);

  // ==========================================================================
  banner('4. Tenant isolation (new org vs acme)');
  await send('POST', '/students', newToken, { name: 'NS Student', email: 'ns@newschool.test' });
  await send('POST', '/students', acmeToken, { name: 'Acme Student', email: 'as@acme.test' });
  const nsStudents = ((await send('GET', '/students', newToken)).body.students as any[]).map((s) => s.name);
  const acmeStudents = ((await send('GET', '/students', acmeToken)).body.students as any[]).map((s) => s.name);
  check('new org sees only its own student', nsStudents.includes('NS Student') && !nsStudents.includes('Acme Student'));
  check('acme cannot see the new org\'s student', acmeStudents.includes('Acme Student') && !acmeStudents.includes('NS Student'));

  // ==========================================================================
  banner('5. Atomic rollback on mid-flow failure (no partial state)');
  // Force a failure AFTER provisioning by reusing an existing user id (PK clash on
  // insertUser). The whole tenant must be rolled back.
  let threw = false;
  try {
    await provisioning.createTenantWithAdmin({
      tenantName: 'Rollback Co',
      tenantCode: ROLLBACK_CODE,
      email: ROLLBACK_EMAIL,
      passwordHash: await auth.hashPassword('password123'),
      userId: adminRow.id, // duplicate primary key → throws after the schema is provisioned
    });
  } catch {
    threw = true;
  }
  check('mid-flow failure throws', threw);
  check('rollback: tenant row removed', (await repo.getTenant(ROLLBACK_CODE)) === null);
  check('rollback: schema dropped', !(await schemaExists(`t_${ROLLBACK_CODE}`)));
  check('rollback: no leaked user', (await repo.getUserByEmail(ROLLBACK_EMAIL)) === null);
  check('rollback: existing acme admin untouched', (await repo.getUserById(adminRow.id))?.tenant_id === 'acme');

  // ==========================================================================
  banner('Self-service registration — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ REGISTRATION E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  // Clean up so the suite is fully re-runnable.
  for (const code of [NEW_CODE, ROLLBACK_CODE, MINIMAL_CODE, 'enhco']) await provisioning.deprovisionTenant(code).catch(() => undefined);
  await db.controlQuery('DELETE FROM users WHERE email = ANY($1)', [[NEW_EMAIL, ROLLBACK_EMAIL, MINIMAL_EMAIL, 'x@enh.test']]);
  await db.tenantQuery('acme', 'DELETE FROM students__student').catch(() => undefined);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
