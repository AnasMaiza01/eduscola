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
import { FEATURES_MAP } from '@eduscola/contracts';
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import gradesPlugin from '@eduscola/plugin-grades';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Subscription System end-to-end suite.
 *
 * Feature gating (starter blocked from grades → 403; professional → 200) + usage
 * limits (starter at max students → 409) + admin tier update (limits adjust) +
 * tenant isolation + auth + the FEATURES_MAP contract + demo-tenant default tier.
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

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the subscription e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  for (const [id, name] of [
    ['acme', 'Acme Institute'],
    ['globex', 'Globex Academy'],
  ] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }
  const plugins = [studentsPlugin, teachersPlugin, coursesPlugin, classesPlugin, gradesPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    await db.tenantQueryForTenant(t, `DELETE FROM students__student`);
    // Reset both tenants to the default starter tier for a clean run.
    await repo.updateSubscription(t, 'starter');
  }

  const adminToken = (tenantId: string) =>
    jwt.sign({ userId: `admin-${tenantId}`, email: `admin@${tenantId}.test`, tenantId, role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const memberToken = (tenantId: string) =>
    jwt.sign({ userId: `m-${tenantId}`, email: `m@${tenantId}.test`, tenantId, role: 'Teacher' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = adminToken('acme');
  const acmeMember = memberToken('acme');
  const globex = adminToken('globex');

  const PORT = Number(process.env.E2E_SUBSCRIPTION_PORT ?? 4100);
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

  // ==========================================================================
  banner('1. Default tier + FEATURES_MAP contract');
  const sub = await send('GET', '/subscription', acme);
  check('demo tenant (acme) defaults to starter', sub.ok && sub.body.tier === 'starter');
  check('starter subscription lists starter features + limits', sub.body.features.includes('students') && !sub.body.features.includes('grades') && sub.body.limits.maxStudents === 200 && sub.body.limits.maxTeachers === null && sub.body.limits.maxClasses === null);
  check('FEATURES_MAP: starter has students, not grades', FEATURES_MAP.starter.includes('students') && !FEATURES_MAP.starter.includes('grades'));
  // Starter includes the MINIMUM money surface (recording what a student paid)
  // but not payroll or the Caisse — a school that can enrol students but not
  // record their tuition would be pushed straight back to a spreadsheet.
  check(
    'FEATURES_MAP: starter has student-payments, NOT teacher-payments/cash',
    FEATURES_MAP.starter.includes('student-payments')
      && !FEATURES_MAP.starter.includes('teacher-payments')
      && !FEATURES_MAP.starter.includes('cash'),
  );
  check('FEATURES_MAP: professional adds grades, not teacher-payments', FEATURES_MAP.professional.includes('grades') && !FEATURES_MAP.professional.includes('teacher-payments'));
  check('FEATURES_MAP: enterprise adds teacher-payments + admissions + timetabling', ['teacher-payments', 'admissions', 'timetabling'].every((f) => FEATURES_MAP.enterprise.includes(f)));

  // ==========================================================================
  banner('2. Feature gating (starter blocked from grades)');
  check('starter tenant GET /grades/class/1 → 403', (await send('GET', '/grades/class/1', acme)).status === 403);
  const denied = await send('GET', '/grades/class/1', acme);
  check('403 carries an upgrade message', typeof denied.body.message === 'string' && denied.body.message.includes('Upgrade'));
  check('starter CAN access a starter feature (GET /students) → 200', (await send('GET', '/students', acme)).status === 200);

  // ==========================================================================
  banner('3. Usage limits (starter max students = 200)');
  // Seed 200 students directly, then the 201st create must be blocked.
  await db.tenantQueryForTenant('acme', `INSERT INTO students__student (name, email) SELECT 'S'||g, 'e'||g||'@acme.test' FROM generate_series(1,200) g`);
  const lim = await send('GET', '/subscription/limits', acme);
  check('checkLimits reports studentCount=200, not withinLimits headroom', lim.body.studentCount === 200 && lim.body.maxStudents === 200);
  check('creating the 201st student → 409 (upgrade)', (await send('POST', '/students', acme, { gender: 'F', name: 'Over', email: 'over@acme.test' })).status === 409);

  // ==========================================================================
  banner('4. Admin updates tier (limits adjust, feature unlocks)');
  // Direct tier-setting is OFF by default now (0043): a school asks the platform
  // team instead, so an Admin cannot hand itself a paid plan. Prove the refusal
  // first, then switch the flag on for the rest of this section — which exists
  // to test the TIER MACHINERY (limits, feature unlock, isolation), not the
  // approval policy. The request/approve path has its own suite.
  check(
    'PUT /subscription refused by default → 403',
    (await send('PUT', '/subscription', acme, { tier: 'professional' })).status === 403,
  );
  process.env.SELF_SERVICE_TIER_CHANGE = 'true';
  check('non-admin PUT /subscription → 403', (await send('PUT', '/subscription', acmeMember, { tier: 'professional' })).status === 403);
  const upgraded = await send('PUT', '/subscription', acme, { tier: 'professional' });
  check('admin PUT /subscription → 200, tier=professional', upgraded.ok && upgraded.body.tier === 'professional' && upgraded.body.limits.maxStudents === 1000);
  check('professional tenant CAN now access grades → 200', (await send('GET', '/grades/class/1', acme)).status === 200);
  check('201st student now allowed after upgrade (max 1000) → 2xx', (await send('POST', '/students', acme, { gender: 'F', name: 'Now OK', email: 'nowok@acme.test' })).ok);
  check('invalid tier → 400', (await send('PUT', '/subscription', acme, { tier: 'ultra' })).status === 400);

  // ==========================================================================
  banner('5. Tenant isolation (acme upgrade does not leak to globex)');
  const gsub = await send('GET', '/subscription', globex);
  check('globex still starter after acme upgraded', gsub.body.tier === 'starter');
  check('globex (starter) still blocked from grades → 403', (await send('GET', '/grades/class/1', globex)).status === 403);
  // Enterprise unlocks everything.
  await send('PUT', '/subscription', globex, { tier: 'enterprise' });
  const gEnt = await send('GET', '/subscription', globex);
  check('globex → enterprise: unlimited limits (null) + all features', gEnt.body.limits.maxStudents === null && gEnt.body.features.includes('ai') && gEnt.body.features.includes('teacher-payments'));

  // ==========================================================================
  banner('6. Authentication');
  check('GET /subscription without token → 401', (await send('GET', '/subscription')).status === 401);
  check('PUT /subscription without token → 401', (await send('PUT', '/subscription', undefined, { tier: 'professional' })).status === 401);

  // ==========================================================================
  banner('Subscription System — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ SUBSCRIPTION E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
