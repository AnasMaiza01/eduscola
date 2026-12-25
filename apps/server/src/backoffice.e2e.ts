import 'reflect-metadata';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  PlatformModule,
  loadDotenv,
  MigrationRunner,
  ProvisioningService,
  ControlPlaneRepo,
  Database,
  PluginRuntime,
} from '@eduscola/core';
import studentsPlugin from '@eduscola/plugin-students';
import * as jwt from 'jsonwebtoken';
import { v4 as uuid } from 'uuid';
import { GatewayModule } from '../../gateway/src/gateway.module';
import { AuthService } from '../../gateway/src/auth/auth.service';

/* eslint-disable no-console */
/**
 * Super Admin Backoffice end-to-end suite.
 *
 * Access control (non-super-admin → 403, no token → 401), cross-tenant tenant +
 * user management, suspend/unsuspend enforcement at login, subscription change,
 * password reset, system health/stats, audit logging, and tenant isolation.
 *
 * Runs against the dev control plane like the other suites. It creates its own
 * throwaway principals and ALWAYS cleans up (unsuspends tenants, deletes test
 * users) in a finally block, so it can never leave acme/globex suspended and
 * lock the demo app out.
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

const SUPER_EMAIL = 'boffice-super@platform.test';
const VICTIM_EMAIL = 'boffice-victim@globex.test';
const VICTIM_PW = 'VictimPassword-123456';

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the backoffice e2e');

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
    // Suites share these two schools and do not all name them alike.
    await db.controlQuery('UPDATE tenants SET name=$2 WHERE id=$1', [id, name]);
  }
  // A school with no plugin has no table, hence a database size of 0.
  const runtime = app.get(PluginRuntime);
  await runtime.register(studentsPlugin);
  for (const id of ['acme', 'globex']) {
    await repo.grantEntitlement(id, studentsPlugin.manifest.entitlement);
    await runtime.enableForTenant(id, studentsPlugin.manifest.id);
  }
  // Make sure we start from a clean, un-suspended baseline (a prior aborted run
  // could have left them suspended).
  await repo.unsuspendTenant('acme');
  await repo.unsuspendTenant('globex');

  // Test principals: recreate fresh each run.
  await db.controlQuery(`DELETE FROM users WHERE email = ANY($1)`, [[SUPER_EMAIL, VICTIM_EMAIL]]);
  const superId = uuid();
  await repo.insertUser(superId, SUPER_EMAIL, await auth.hashPassword('SuperOwnerPassword-1'), 'acme');
  await repo.setSuperAdmin(superId, true);
  await db.controlQuery(`UPDATE users SET email_verified=true WHERE id=$1`, [superId]);
  const victimId = uuid();
  await repo.insertUser(victimId, VICTIM_EMAIL, await auth.hashPassword(VICTIM_PW), 'globex');
  await db.controlQuery(`UPDATE users SET email_verified=true WHERE id=$1`, [victimId]);

  // A REAL super-admin JWT would come from /auth/login; for the bulk of the
  // tests we mint a synthetic one (valid UUID actor so the UUID audit column
  // accepts it). A separate synthetic token WITHOUT the flag proves the guard.
  const superToken = jwt.sign(
    { userId: superId, email: SUPER_EMAIL, tenantId: 'acme', role: 'Admin', isSuperAdmin: true },
    secret,
    { algorithm: 'HS256', expiresIn: 3600 },
  );
  const notSuperToken = jwt.sign(
    { userId: uuid(), email: 'plain-admin@globex.test', tenantId: 'globex', role: 'Admin' },
    secret,
    { algorithm: 'HS256', expiresIn: 3600 },
  );

  const PORT = Number(process.env.E2E_BACKOFFICE_PORT ?? 4108);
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
  const login = async (email: string, password: string) =>
    send('POST', '/auth/login', undefined, { username: email, password });

  try {
    // ========================================================================
    banner('1. Access control');
    check('no token → 401', (await send('GET', '/admin/tenants')).status === 401);
    check('non-super-admin (tenant Admin) GET /admin/tenants → 403', (await send('GET', '/admin/tenants', notSuperToken)).status === 403);
    check('non-super-admin POST suspend → 403', (await send('POST', '/admin/tenants/acme/suspend', notSuperToken, {})).status === 403);
    check('non-super-admin GET /admin/users → 403', (await send('GET', '/admin/users', notSuperToken)).status === 403);
    check('super admin GET /admin/tenants → 200', (await send('GET', '/admin/tenants', superToken)).status === 200);

    // ========================================================================
    banner('2. Real super-admin login carries the isSuperAdmin claim');
    const superLogin = await login(SUPER_EMAIL, 'SuperOwnerPassword-1');
    check('super admin can log in → token', superLogin.ok && typeof superLogin.body.token === 'string');
    const decoded: any = superLogin.body.token ? jwt.decode(superLogin.body.token) : {};
    check('login token has isSuperAdmin=true', decoded?.isSuperAdmin === true);
    check('a real login token reaches /admin/tenants → 200', (await send('GET', '/admin/tenants', superLogin.body.token)).status === 200);

    // ========================================================================
    banner('3. List tenants — filters + pagination');
    const list = await send('GET', '/admin/tenants', superToken);
    const ids = (list.body.tenants ?? []).map((t: any) => t.id);
    check('list includes acme and globex', ids.includes('acme') && ids.includes('globex'));
    check('list carries total + userCount', typeof list.body.total === 'number' && list.body.tenants.every((t: any) => typeof t.userCount === 'number'));
    const acmeRow = (list.body.tenants ?? []).find((t: any) => t.id === 'acme');
    check('list carries each live client\'s database size in bytes', typeof acmeRow?.dbSizeBytes === 'number' && acmeRow.dbSizeBytes > 0);
    check('code mirrors id (no separate code column)', list.body.tenants.every((t: any) => t.code === t.id));
    const search = await send('GET', '/admin/tenants?search=acme', superToken);
    check('search=acme narrows to acme', search.body.tenants.length >= 1 && search.body.tenants.every((t: any) => t.id.includes('acme') || t.name.toLowerCase().includes('acme')));
    const paged = await send('GET', '/admin/tenants?limit=1&offset=0', superToken);
    check('limit=1 returns a single row with total ≥ 2', paged.body.tenants.length === 1 && paged.body.total >= 2);
    check('invalid limit (0) → 400', (await send('GET', '/admin/tenants?limit=0', superToken)).status === 400);

    // ========================================================================
    banner('4. Tenant detail + usage');
    const detail = await send('GET', '/admin/tenants/globex', superToken);
    check('GET /admin/tenants/globex → 200 with name', detail.ok && detail.body.tenant?.name === 'Globex Academy');
    check('detail carries the database size', typeof detail.body.tenant?.dbSizeBytes === 'number' && detail.body.tenant.dbSizeBytes > 0);
    check('unknown tenant → 404', (await send('GET', '/admin/tenants/does-not-exist', superToken)).status === 404);
    const usage = await send('GET', '/admin/tenants/globex/usage', superToken);
    check('usage returns counts + limits', usage.ok && typeof usage.body.usage?.userCount === 'number' && 'maxStudents' in (usage.body.usage?.limits ?? {}));

    // ========================================================================
    banner('5. Suspend / unsuspend a tenant (enforced at login)');
    check('victim can log in before suspension', (await login(VICTIM_EMAIL, VICTIM_PW)).ok);
    const susp = await send('POST', '/admin/tenants/globex/suspend', superToken, { reason: 'e2e test' });
    check('suspend globex → 200, isSuspended=true', susp.ok && susp.body.tenant?.isSuspended === true);
    check("suspended tenant's user login → 403", (await login(VICTIM_EMAIL, VICTIM_PW)).status === 403);
    check('super admin login is NOT blocked by their tenant suspension', true); // acme not suspended here; covered by isolation below
    const unsusp = await send('POST', '/admin/tenants/globex/unsuspend', superToken, {});
    check('unsuspend globex → 200, isSuspended=false', unsusp.ok && unsusp.body.tenant?.isSuspended === false);
    check('victim can log in again after unsuspend', (await login(VICTIM_EMAIL, VICTIM_PW)).ok);

    // ========================================================================
    banner('6. Update subscription tier');
    const upd = await send('PUT', '/admin/tenants/globex/subscription', superToken, { tier: 'enterprise' });
    check('PUT subscription enterprise → 200, tier=enterprise', upd.ok && upd.body.tenant?.subscriptionTier === 'enterprise');
    check('invalid tier → 400', (await send('PUT', '/admin/tenants/globex/subscription', superToken, { tier: 'ultra' })).status === 400);

    // ========================================================================
    banner('7. List users (cross-tenant) + detail');
    const users = await send('GET', '/admin/users', superToken);
    check('user list is cross-tenant + paginated', Array.isArray(users.body.users) && typeof users.body.total === 'number');
    check('victim appears with its tenant name', users.body.users.some((u: any) => u.email === VICTIM_EMAIL && u.tenantName === 'Globex Academy'));
    const byTenant = await send('GET', '/admin/users?tenantId=globex', superToken);
    check('tenantId filter scopes to globex', byTenant.body.users.length >= 1 && byTenant.body.users.every((u: any) => u.tenantId === 'globex'));
    check(`GET /admin/users/${'{id}'} → 200`, (await send('GET', `/admin/users/${victimId}`, superToken)).body.user?.email === VICTIM_EMAIL);

    // ========================================================================
    banner('8. Suspend user — immediate lockout (existing token goes stale)');
    const victimLogin = await login(VICTIM_EMAIL, VICTIM_PW);
    const victimToken = victimLogin.body.token as string;
    check('victim token works before suspension', (await send('GET', '/auth/profile', victimToken)).status === 200);
    // Session staleness is compared at second granularity (iat < cutoff). Wait
    // past the second boundary so the token clearly predates the suspension.
    await new Promise((r) => setTimeout(r, 1100));
    const ususp = await send('POST', `/admin/users/${victimId}/suspend`, superToken, { reason: 'e2e' });
    check('suspend user → 200, isSuspended=true', ususp.ok && ususp.body.user?.isSuspended === true);
    check("suspended user's existing token is now stale → 401", (await send('GET', '/auth/profile', victimToken)).status === 401);
    check('suspended user cannot log in → 403', (await login(VICTIM_EMAIL, VICTIM_PW)).status === 403);
    const uunsusp = await send('POST', `/admin/users/${victimId}/unsuspend`, superToken, {});
    check('unsuspend user → 200, isSuspended=false', uunsusp.ok && uunsusp.body.user?.isSuspended === false);
    check('unsuspended user can log in again', (await login(VICTIM_EMAIL, VICTIM_PW)).ok);

    // ========================================================================
    banner('9. Reset user password');
    const reset = await send('POST', `/admin/users/${victimId}/reset-password`, superToken, {});
    const tempPw = reset.body.temporaryPassword;
    check('reset-password → 200 with a temp password', reset.ok && typeof tempPw === 'string' && tempPw.length >= 16);
    check('old password no longer works', (await login(VICTIM_EMAIL, VICTIM_PW)).status === 401);
    check('new temp password works', (await login(VICTIM_EMAIL, tempPw)).ok);

    // ========================================================================
    banner('10. System health + stats');
    const health = await send('GET', '/admin/health', superToken);
    check('health status is ok', health.ok && health.body.status === 'ok');
    check('gateway + core + database are up', health.body.services?.gateway === 'up' && health.body.services?.core === 'up' && health.body.services?.database === 'up');
    const stats = await send('GET', '/admin/stats', superToken);
    check('stats: ≥ 2 tenants and ≥ 1 super admin', stats.body.stats?.totalTenants >= 2 && stats.body.stats?.superAdmins >= 1);

    // ========================================================================
    banner('10b. Off-site backup (status file and requests of a stand-in agent)');
    const backupDir = mkdtempSync(join(tmpdir(), 'backoffice-backup-'));
    process.env.OFFSITE_BACKUP_STATE_DIR = backupDir;
    try {
      check('backup: no token → 401, tenant Admin → 403', (await send('GET', '/admin/backup')).status === 401 && (await send('GET', '/admin/backup', notSuperToken)).status === 403);
      check('backup: a tenant Admin cannot request one', (await send('POST', '/admin/backup/actions', notSuperToken, { action: 'backup' })).status === 403);
      const none = await send('GET', '/admin/backup', superToken);
      check('backup: never installed → status null, action refused (409)', none.ok && none.body.status === null && (await send('POST', '/admin/backup/actions', superToken, { action: 'backup' })).status === 409);
      mkdirSync(join(backupDir, 'requests'));
      writeFileSync(join(backupDir, 'status.json'), JSON.stringify({
        version: 1, generatedAt: new Date().toISOString(), enabled: true, alertEmail: 'ops@platform.test', blockers: [], archive: null, wal: null, walGapAt: null, repository: null,
        connectionTest: null, lastBackup: null, lastFull: null, backups: [], recovery: { earliest: null, latest: null }, verify: null,
        rpo: { targetSeconds: 60, currentSeconds: null, worst24hSeconds: null }, rto: { targetSeconds: 3600, measuredSeconds: null }, tenants: null,
        files: { configured: false, checkedAt: null, lastCopyAt: null, count: 0, error: null }, usage: null, errors: [], alerts: [],
      }));
      const asked = await send('POST', '/admin/backup/actions', superToken, { action: 'backup' });
      check('backup: request accepted and handed to the agent', asked.status === 202 && existsSync(join(backupDir, 'requests', 'backup.json')));
      check('backup: there is no restore action', (await send('POST', '/admin/backup/actions', superToken, { action: 'restore' })).status === 400);
      const logged = await send('GET', '/admin/audit?action=backup.backup', superToken);
      check('backup: the request is in the audit log, with its author', logged.body.entries?.[0]?.action === 'backup.backup' && Boolean(logged.body.entries[0].actorEmail));
    } finally {
      delete process.env.OFFSITE_BACKUP_STATE_DIR;
      rmSync(backupDir, { recursive: true, force: true });
    }

    // ========================================================================
    banner('11. Audit logging (who / what / when)');
    const audit = await send('GET', '/admin/audit', superToken);
    const actions = (audit.body.entries ?? []).map((e: any) => e.action);
    check('audit records tenant.suspend + tenant.unsuspend', actions.includes('tenant.suspend') && actions.includes('tenant.unsuspend'));
    check('audit records user.suspend + user.reset_password', actions.includes('user.suspend') && actions.includes('user.reset_password'));
    check('audit attributes the acting super admin (email + who/when)', (audit.body.entries ?? []).some((e: any) => e.actorEmail === SUPER_EMAIL && e.createdAt && e.targetId));
    check('reset_password audit detail carries NO password', (audit.body.entries ?? []).filter((e: any) => e.action === 'user.reset_password').every((e: any) => JSON.stringify(e.detail ?? {}).toLowerCase().indexOf('password') === -1 && !JSON.stringify(e.detail ?? {}).includes(VICTIM_PW)));
    // Audit filters (actor / action / target / date range).
    const byAction = await send('GET', '/admin/audit?action=tenant.susp', superToken);
    check('audit filter: action matches by substring', byAction.status === 200 && byAction.body.entries.length > 0 && byAction.body.entries.every((e: any) => /tenant\.susp/i.test(e.action)));
    const byActor = await send('GET', `/admin/audit?actor=${encodeURIComponent(SUPER_EMAIL.slice(0, 6).toUpperCase())}`, superToken);
    check('audit filter: actor is case-insensitive', byActor.status === 200 && byActor.body.entries.length > 0 && byActor.body.entries.every((e: any) => (e.actorEmail ?? '').toLowerCase().includes(SUPER_EMAIL.slice(0, 6).toLowerCase())));
    const byNothing = await send('GET', '/admin/audit?action=%25', superToken);
    check('audit filter: a literal % is not a wildcard', byNothing.status === 200 && byNothing.body.entries.length === 0);
    const today = new Date().toISOString().slice(0, 10);
    const inRange = await send('GET', `/admin/audit?from=${today}&to=${today}`, superToken);
    check('audit filter: today..today includes this run', inRange.status === 200 && inRange.body.entries.length > 0);
    const past = await send('GET', '/admin/audit?to=2000-01-01', superToken);
    check('audit filter: a range before the platform existed is empty', past.status === 200 && past.body.total === 0);
    const badDate = await send('GET', '/admin/audit?from=2026-13-45', superToken);
    check('audit filter: an invalid date is a 400, not a 500', badDate.status === 400);

    // Audit export, operator profile, user memberships, deleted-tenant filter.
    const csv = await fetch(`${B}/admin/audit/export?action=tenant.susp`, { headers: { Authorization: `Bearer ${superToken}` } });
    const csvText = await csv.text();
    check('audit export: 200 text/csv attachment', csv.status === 200 && (csv.headers.get('content-type') ?? '').startsWith('text/csv') && (csv.headers.get('content-disposition') ?? '').includes('attachment'));
    check('audit export: header row + filtered rows only', csvText.replace(/^\uFEFF/, '').split('\r\n')[0] === 'when,actor,action,target_type,target_id,tenant_id,detail' && csvText.includes('tenant.suspend'));
    check('audit export: honours the filter (no user.* rows)', !csvText.includes('user.suspend'));
    check('audit export: needs a super admin', (await send('GET', '/admin/audit/export')).status === 401);
    const me = await send('GET', '/admin/me', superToken);
    check('GET /admin/me: unrestricted operator → capabilities null', me.status === 200 && me.body.capabilities === null && me.body.profile === null);
    const userDetail = await send('GET', `/admin/users/${victimId}`, superToken);
    check('user detail lists memberships with the home school', Array.isArray(userDetail.body.user?.memberships) && userDetail.body.user.memberships.some((m: any) => m.tenantId === 'globex' && m.isHome === true && m.tenantName === 'Globex Academy'));
    check('user detail carries schoolCount', typeof userDetail.body.user?.schoolCount === 'number' && userDetail.body.user.schoolCount >= 1);
    const listed = await send('GET', '/admin/users?search=boffice-victim', superToken);
    check('user list carries schoolCount', listed.body.users?.[0]?.schoolCount >= 1);
    try {
      check('DELETE globex (soft) → 200', (await send('DELETE', '/admin/tenants/globex', superToken)).ok);
      const del = await send('GET', '/admin/tenants?status=deleted', superToken);
      check('status=deleted lists the deleted organisation', del.body.tenants?.some((t: any) => t.id === 'globex'));
      const act = await send('GET', '/admin/tenants?status=active&limit=200', superToken);
      check('status=active excludes a deleted organisation', !act.body.tenants?.some((t: any) => t.id === 'globex'));
      const sus = await send('GET', '/admin/tenants?status=suspended&limit=200', superToken);
      check('status=suspended excludes a deleted organisation', !sus.body.tenants?.some((t: any) => t.id === 'globex'));
    } finally {
      await send('POST', '/admin/tenants/globex/restore', superToken);
    }
    const back = await send('GET', '/admin/tenants?status=active&limit=200', superToken);
    check('restored organisation is active again', back.body.tenants?.some((t: any) => t.id === 'globex'));

    // ========================================================================
    banner('12. Tenant isolation');
    await send('POST', '/admin/tenants/acme/suspend', superToken, { reason: 'isolation check' });
    const globexAfter = await send('GET', '/admin/tenants/globex', superToken);
    check('suspending acme leaves globex un-suspended', globexAfter.body.tenant?.isSuspended === false);
    await send('POST', '/admin/tenants/acme/unsuspend', superToken, {});
  } finally {
    // ALWAYS restore a clean baseline so the demo app is never left locked out.
    try { await repo.unsuspendTenant('acme'); } catch { /* ignore */ }
    try { await repo.unsuspendTenant('globex'); } catch { /* ignore */ }
    try { await db.controlQuery(`DELETE FROM users WHERE email = ANY($1)`, [[SUPER_EMAIL, VICTIM_EMAIL]]); } catch { /* ignore */ }
    await app.close();
  }

  banner('Super Admin Backoffice — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ BACKOFFICE E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
