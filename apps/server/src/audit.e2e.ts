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
  EventBus,
  Database,
} from '@eduscola/core';
import { eventSubscriptionSubject, EventEnvelope } from '@eduscola/contracts';
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import auditPlugin from '@eduscola/plugin-audit';
import * as jwt from 'jsonwebtoken';
import { v4 as uuid } from 'uuid';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { AuthService } from '../../gateway/src/auth/auth.service';

/* eslint-disable no-console */
/**
 * Audit & error logs end-to-end suite (iteam-parity Phase 16).
 *
 * The gateway AuditInterceptor records every successful mutating request
 * (fire-and-forget); this suite drives real HTTP writes and asserts the trail,
 * filters, stats, error reporting (any user) vs admin-only listing/cleanup,
 * tenant isolation and auth.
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
async function waitFor(pred: () => Promise<boolean> | boolean, timeoutMs = 5000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await pred()) return true;
    await new Promise((r) => setTimeout(r, 60));
  }
  return false;
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the audit e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const bus = app.get(EventBus);
  const db = app.get(Database);
  const auth = app.get(AuthService);

  await migrations.runControlPlane();
  for (const [id, name] of [
    ['acme', 'Acme Institute'],
    ['globex', 'Globex Academy'],
  ] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }
  const plugins = [studentsPlugin, teachersPlugin, auditPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['audit__error_log', 'audit__log', 'students__student', 'teachers__teacher']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  // Super admin for the control-plane /admin/audit filter checks.
  const SUPER_EMAIL = 'audit-super@platform.test';
  await db.controlQuery(`DELETE FROM users WHERE email = ANY($1)`, [[SUPER_EMAIL]]);
  const superId = uuid();
  await repo.insertUser(superId, SUPER_EMAIL, await auth.hashPassword('SuperOwnerPassword-1'), 'acme');
  await repo.setSuperAdmin(superId, true);
  await db.controlQuery(`UPDATE users SET email_verified=true WHERE id=$1`, [superId]);

  const events: EventEnvelope[] = [];
  await bus.subscribe(eventSubscriptionSubject('audit.error.reported', 1), async (env) => {
    events.push(env);
  });

  const token = (tenantId: string, role?: string, email = `${tenantId}@e2e.test`) =>
    jwt.sign({ userId: `e2e-${email}`, email, tenantId, ...(role ? { role } : {}) }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const admin = token('acme', 'Admin');
  const plain = token('acme', 'Student', 'student@acme.test');
  const globexAdmin = token('globex', 'Admin');
  const superToken = jwt.sign(
    { userId: superId, email: SUPER_EMAIL, tenantId: 'acme', role: 'Admin', isSuperAdmin: true },
    secret,
    { algorithm: 'HS256', expiresIn: 3600 },
  );

  const PORT = Number(process.env.E2E_AUDIT_PORT ?? 4128);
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
  banner('1. Interceptor records mutating requests (fire-and-forget)');
  const created = await send('POST', '/students', admin, { gender: 'F', name: 'Traced Student', email: 'traced@acme.test' });
  check('the traced request itself succeeds', created.ok);
  const teacher = (await send('POST', '/teachers', admin, { name: 'Traced Teacher', email: 'ttraced@acme.test' })).body.teacher;
  await send('PATCH', `/teachers/${teacher.id}`, admin, { name: 'Traced Teacher 2' });

  const recorded = await waitFor(async () => {
    const { logs } = (await send('GET', '/audit', admin)).body;
    return Array.isArray(logs) && logs.some((l: any) => l.entityType === 'students' && l.action === 'create');
  });
  check('audit log recorded for the create', recorded);
  const { logs } = (await send('GET', '/audit', admin)).body;
  const createLog = (logs as any[]).find((l) => l.entityType === 'students' && l.action === 'create');
  check('log carries the acting user email', createLog?.userEmail === 'acme@e2e.test');
  check('log details include method + path', createLog?.details?.method === 'POST' && createLog?.details?.path === '/students');
  const updLog = (logs as any[]).find((l) => l.entityType === 'teachers' && l.action === 'update');
  check('update recorded with entityId', !!updLog && String(updLog.entityId) === String(teacher.id));

  // GET requests must NOT be recorded.
  await send('GET', '/students', admin);
  const afterGet = (await send('GET', '/audit', admin)).body.logs as any[];
  check('GET requests are not recorded', afterGet.every((l: any) => l.details?.method !== 'GET'));

  // ==========================================================================
  banner('2. Filters + stats');
  const filtered = (await send('GET', '/audit?action=create&entityType=students', admin)).body;
  check('filter by action + entityType', (filtered.logs as any[]).every((l: any) => l.action === 'create' && l.entityType === 'students') && filtered.total >= 1);
  const stats = (await send('GET', '/audit/stats', admin)).body.stats;
  check('stats aggregate by action', stats.total >= 2 && stats.byAction.create >= 1 && stats.byAction.update >= 1);

  // Technical/system rows (e.g. page translations → POST /i18n/translate is
  // caught by the interceptor as entity_type 'i18n') must be HIDDEN from the
  // audit UI by default but still STORED. The filter is server-side: default
  // excludeTechnical=true, opt out with ?excludeTechnical=false.
  // (The /i18n/translate endpoint that used to produce such rows is gone; legacy
  // rows of that shape still exist in real tenants, so one is stored directly.)
  await db.tenantQueryForTenant('acme', `INSERT INTO audit__log (user_email, action, entity_type, entity_id, details) VALUES ($1, 'create', 'i18n', 'translate', '{}'::jsonb)`, ['e2e-admin@acme.test']);
  check('the translate endpoint no longer exists', (await send('POST', '/i18n/translate', admin, { texts: ['Save'], target: 'en' })).status === 404);
  const techStored = await waitFor(async () => {
    const { logs } = (await send('GET', '/audit?excludeTechnical=false', admin)).body;
    return Array.isArray(logs) && logs.some((l: any) => l.entityType === 'i18n' && l.entityId === 'translate');
  });
  check('translation write reaches the audit store', techStored);

  const defaultList = (await send('GET', '/audit', admin)).body;
  const defaultLogs = defaultList.logs as any[];
  check('default list hides i18n/translate rows', !defaultLogs.some((l: any) => l.entityType === 'i18n'));
  check('default list still shows user actions (students create)', defaultLogs.some((l: any) => l.entityType === 'students' && l.action === 'create'));
  const rawRows = await db.tenantQueryForTenant<{ n: number }>('acme', `SELECT count(*)::int AS n FROM audit__log WHERE entity_type = 'i18n'`);
  check('technical rows remain stored in the DB', rawRows[0]?.n === 1);
  const allList = (await send('GET', '/audit?excludeTechnical=false', admin)).body;
  check('excludeTechnical=false reveals the translation row', (allList.logs as any[]).some((l: any) => l.entityType === 'i18n' && l.entityId === 'translate'));
  const techStats = (await send('GET', '/audit/stats?excludeTechnical=false', admin)).body.stats;
  const defStats = (await send('GET', '/audit/stats', admin)).body.stats;
  check('stats exclude technical rows by default', defStats.total < techStats.total);
  check('stats count the technical action when shown', (techStats.byAction.create ?? 0) > (defStats.byAction.create ?? 0));

  // ==========================================================================
  banner('3. Error reporting');
  const reported = await send('POST', '/errors', plain, { message: 'TypeError: x is undefined', stack: 'at foo()', url: '/dashboard', severity: 'error' });
  check('any authed user can report an error', reported.ok);
  await send('POST', '/errors', admin, { message: 'slow response', severity: 'warning' });
  const errList = (await send('GET', '/errors', admin)).body;
  check('admin lists errors with reporter email', errList.total === 2 && (errList.errors as any[]).some((e: any) => e.userEmail === 'student@acme.test'));
  const errStats = (await send('GET', '/errors/stats', admin)).body.stats;
  check('error stats by severity + last24h', errStats.error === 1 && errStats.warning === 1 && errStats.last24h === 2);
  const cleaned = (await send('DELETE', '/errors/cleanup?olderThanDays=30', admin)).body.deleted;
  check('cleanup removes nothing recent', cleaned === 0);

  // ==========================================================================
  banner('4. RBAC + isolation + auth');
  check('non-admin cannot list audit logs → 403', (await send('GET', '/audit', plain)).status === 403);
  check('non-admin cannot list errors → 403', (await send('GET', '/errors', plain)).status === 403);
  const globexLogs = (await send('GET', '/audit', globexAdmin)).body;
  check('globex sees no acme audit logs', globexLogs.total === 0);
  check('no token → 401', (await send('GET', '/audit')).status === 401);

  // ==========================================================================
  banner('5. Event emitted for error reports');
  check('audit.error.reported published', await waitFor(() => events.some((e) => e.type === 'audit.error.reported' && e.tenantId === 'acme')));

  // ==========================================================================
  banner('6. Control-plane /admin/audit hides technical rows by default');
  await repo.insertSuperAdminAudit({ actorEmail: SUPER_EMAIL, action: 'tenant.create', targetType: 'tenant', targetId: 'faketenant-1' });
  await repo.insertSuperAdminAudit({ actorEmail: SUPER_EMAIL, action: 'translate', targetType: 'i18n', targetId: 'translate' });
  const def = await send('GET', '/admin/audit', superToken);
  check('super admin list → 200', def.ok);
  check('default hides the technical (translate/i18n) row', !(def.body.entries ?? []).some((e: any) => e.action === 'translate'));
  check('default still shows the user action (tenant.create)', (def.body.entries ?? []).some((e: any) => e.action === 'tenant.create'));
  const all = await send('GET', '/admin/audit?excludeTechnical=false', superToken);
  check('excludeTechnical=false reveals the technical row', (all.body.entries ?? []).some((e: any) => e.action === 'translate'));
  const rawSuper = await db.controlQuery<{ n: number }>(`SELECT count(*)::int AS n FROM super_admin_audit WHERE action = 'translate'`);
  check('control-plane technical rows remain stored', rawSuper[0]?.n === 1);
  check('non-super-admin /admin/audit → 403', (await send('GET', '/admin/audit', admin)).status === 403);

  banner('Audit plugin — E2E');
  const allPass = Object.values(results).every(Boolean);
  console.log(allPass ? '\nALL CHECKS PASSED ✅' : '\nSOME CHECKS FAILED ❌');
  // Leave no trace: remove the fake super-admin rows + the throwaway user so the
  // shared dev DB's audit trail stays honest.
  await db.controlQuery(`DELETE FROM super_admin_audit WHERE actor_email = $1`, [SUPER_EMAIL]);
  await db.controlQuery(`DELETE FROM users WHERE email = $1`, [SUPER_EMAIL]);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
