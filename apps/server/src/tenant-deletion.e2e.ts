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
 * Tenant soft-delete end-to-end suite (backoffice "Delete organization", 0035).
 *
 * Covers the full lifecycle on a THROWAWAY tenant so acme/globex are never
 * touched: DELETE → members locked out (login + every API call) → list shows
 * deleted_pending with days remaining → restore inside the 15-day window →
 * delete again → window expires → restore answers 410 Gone → daily purge drops
 * the schema + row and leaves an audit trail naming the deleting super admin.
 *
 * Runs against the dev control plane like the other suites and ALWAYS cleans up
 * (deprovisions the throwaway tenant + deletes its users) in a finally block.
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

const SUPER_EMAIL = 'del-super@platform.test';
const THROWAWAY_TENANT = 'delto2';
const MEMBER_EMAIL = 'del-member@delto2.test';
const MEMBER_PW = 'MemberPassword-123456';

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the tenant-deletion e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const db = app.get(Database);
  const auth = app.get(AuthService);

  await migrations.runControlPlane();

  // Clean baseline: wipe any leftovers from a previous aborted run, then
  // provision the throwaway tenant + its member fresh.
  if (await repo.getTenant(THROWAWAY_TENANT)) await provisioning.deprovisionTenant(THROWAWAY_TENANT);
  await db.controlQuery(`DROP SCHEMA IF EXISTS t_${THROWAWAY_TENANT} CASCADE`);
  await db.controlQuery(`DELETE FROM users WHERE email = ANY($1)`, [[SUPER_EMAIL, MEMBER_EMAIL]]);

  const superId = uuid();
  await repo.insertUser(superId, SUPER_EMAIL, await auth.hashPassword('SuperOwnerPassword-1'), 'acme');
  await repo.setSuperAdmin(superId, true);
  await db.controlQuery(`UPDATE users SET email_verified=true WHERE id=$1`, [superId]);

  await provisioning.provisionTenant(THROWAWAY_TENANT, 'Delete Test Institute');
  const memberId = uuid();
  await repo.insertUser(memberId, MEMBER_EMAIL, await auth.hashPassword(MEMBER_PW), THROWAWAY_TENANT);
  await db.controlQuery(`UPDATE users SET email_verified=true WHERE id=$1`, [memberId]);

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
  const memberToken = jwt.sign(
    { userId: memberId, email: MEMBER_EMAIL, tenantId: THROWAWAY_TENANT, role: 'Student' },
    secret,
    { algorithm: 'HS256', expiresIn: 3600 },
  );

  const PORT = Number(process.env.E2E_TENANT_DELETION_PORT ?? 4109);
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
    banner('1. Access control on the delete routes');
    check('no token DELETE /admin/tenants/:id → 401', (await send('DELETE', `/admin/tenants/${THROWAWAY_TENANT}`)).status === 401);
    check('non-super-admin DELETE → 403', (await send('DELETE', `/admin/tenants/${THROWAWAY_TENANT}`, notSuperToken)).status === 403);
    check('member token reaches the app while live', (await send('GET', '/auth/profile', memberToken)).status === 200);
    check('member can log in while live', (await login(MEMBER_EMAIL, MEMBER_PW)).ok);

    // ========================================================================
    banner('2. Soft-delete opens the 15-day undo window');
    const del = await send('DELETE', `/admin/tenants/${THROWAWAY_TENANT}`, superToken);
    check('DELETE → 200 with id', del.ok && del.body.id === THROWAWAY_TENANT);
    check('DELETE returns deleted_at (ISO)', typeof del.body.deleted_at === 'string' && !Number.isNaN(Date.parse(del.body.deleted_at)));
    const windowMs =
      Date.parse(del.body.delete_expires_at) - Date.parse(del.body.deleted_at);
    check('delete_expires_at ≈ deleted_at + 15 days', !Number.isNaN(windowMs) && Math.abs(windowMs - 15 * 86_400_000) < 60_000);
    const list = await send('GET', '/admin/tenants', superToken);
    const row = (list.body.tenants ?? []).find((t: any) => t.id === THROWAWAY_TENANT);
    check('list status = deleted_pending', row?.status === 'deleted_pending');
    check('daysRemaining in 14..15', typeof row?.daysRemaining === 'number' && row.daysRemaining >= 14 && row.daysRemaining <= 15);
    check('deletedBy = the acting super admin', row?.deletedBy === superId);

    // ========================================================================
    banner('3. Members are locked out immediately');
    const login403 = await login(MEMBER_EMAIL, MEMBER_PW);
    check('member login → 403', login403.status === 403);
    check('login message is the exact spec string', login403.body?.message === 'This tenant has been deleted. Please contact your administrator.');
    const api403 = await send('GET', '/auth/profile', memberToken);
    check('existing member token now → 403 (API guard)', api403.status === 403);
    check('API guard message is the exact spec string', api403.body?.message === 'This tenant has been deleted. Please contact your administrator.');

    // ========================================================================
    banner('4. Restore inside the window');
    const restore = await send('POST', `/admin/tenants/${THROWAWAY_TENANT}/restore`, superToken);
    check('restore → 200 with restored_at', restore.ok && restore.body.id === THROWAWAY_TENANT && typeof restore.body.restored_at === 'string');
    const list2 = await send('GET', '/admin/tenants', superToken);
    const row2 = (list2.body.tenants ?? []).find((t: any) => t.id === THROWAWAY_TENANT);
    check('list status back to active', row2?.status === 'active');
    check('member login works again', (await login(MEMBER_EMAIL, MEMBER_PW)).ok);
    check('member token works again', (await send('GET', '/auth/profile', memberToken)).status === 200);

    // ========================================================================
    banner('5. Expired window → restore is 410 Gone, then the purge erases');
    await send('DELETE', `/admin/tenants/${THROWAWAY_TENANT}`, superToken);
    // Age the tenant past its window without waiting 15 days.
    await db.controlQuery(
      `UPDATE tenants SET delete_expires_at = now() - interval '1 minute' WHERE id=$1`,
      [THROWAWAY_TENANT],
    );
    check('restore after expiry → 410 Gone', (await send('POST', `/admin/tenants/${THROWAWAY_TENANT}/restore`, superToken)).status === 410);
    check('member login still refused after expiry', (await login(MEMBER_EMAIL, MEMBER_PW)).status === 403);

    await provisioning.purgeExpiredTenants();
    check('tenant row purged', (await repo.getTenant(THROWAWAY_TENANT)) === null);
    const schemaRows = await db.controlQuery<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_namespace WHERE nspname = $1`,
      [`t_${THROWAWAY_TENANT}`],
    );
    check('tenant schema dropped (DROP SCHEMA ... CASCADE)', schemaRows[0]?.n === 0);
    check('member user cascaded away', (await repo.getUserByEmail(MEMBER_EMAIL)) === null);

    // ========================================================================
    banner('6. Audit trail (who deleted, who restored, who purged)');
    const audit = await send('GET', '/admin/audit', superToken);
    const forTenant = (audit.body.entries ?? []).filter((e: any) => e.targetId === THROWAWAY_TENANT);
    check('audit records tenant.delete', forTenant.some((e: any) => e.action === 'tenant.delete'));
    check('audit records tenant.restore', forTenant.some((e: any) => e.action === 'tenant.restore'));
    check('audit records tenant.purge', forTenant.some((e: any) => e.action === 'tenant.purge'));
    const delEntry = forTenant.find((e: any) => e.action === 'tenant.delete');
    check('delete attributed to the super admin (email + detail)', delEntry?.actorEmail === SUPER_EMAIL && delEntry?.detail?.deleteExpiresAt);
    const purgeEntry = forTenant.find((e: any) => e.action === 'tenant.purge');
    check('purge names the tenant + the deleting admin', purgeEntry?.detail?.name === 'Delete Test Institute' && purgeEntry?.actorUserId === superId);
  } finally {
    // ALWAYS restore a clean state so the shared dev DB never accumulates
    // throwaway tenants or locks the demo app out.
    try { if (await repo.getTenant(THROWAWAY_TENANT)) await provisioning.deprovisionTenant(THROWAWAY_TENANT); } catch { /* ignore */ }
    try { await db.controlQuery(`DROP SCHEMA IF EXISTS t_${THROWAWAY_TENANT} CASCADE`); } catch { /* ignore */ }
    try { await db.controlQuery(`DELETE FROM users WHERE email = ANY($1)`, [[SUPER_EMAIL, MEMBER_EMAIL]]); } catch { /* ignore */ }
    await app.close();
  }

  banner('Tenant soft-delete — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ TENANT DELETION E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
