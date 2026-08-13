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
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import lmsPlugin from '@eduscola/plugin-lms';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * LMS (Moodle) integration end-to-end suite (iteam-parity Phase 16) — the
 * UNCONFIGURED path (no MOODLE_URL): config reports unconfigured, mapping CRUD
 * + pending-user aggregation work fully, sync answers 400, RBAC + isolation +
 * auth. (The live web-service call path needs a real Moodle and is exercised
 * manually.)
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
  delete process.env.MOODLE_URL;
  delete process.env.MOODLE_WS_TOKEN;
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the lms e2e');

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
  const plugins = [studentsPlugin, teachersPlugin, lmsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['lms__user_mapping', 'students__student', 'teachers__teacher']) {
      await db.tenantQuery(t, `DELETE FROM ${tbl}`);
    }
  }

  const token = (tenantId: string, role?: string) =>
    jwt.sign({ userId: `e2e-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId, ...(role ? { role } : {}) }, secret, {
      algorithm: 'HS256',
      expiresIn: 3600,
    });
  const admin = token('acme', 'Admin');
  const plain = token('acme', 'Student');
  const globexAdmin = token('globex', 'Admin');

  const PORT = Number(process.env.E2E_LMS_PORT ?? 4132);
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
  banner('1. Unconfigured Moodle');
  const cfg = await send('GET', '/lms/config', plain);
  check('config → unconfigured (any authed user)', cfg.ok && cfg.body.configured === false);
  check('sync without config → 400', (await send('POST', '/lms/sync', admin)).status === 400);

  // ==========================================================================
  banner('2. Pending users aggregate over the bus');
  await send('POST', '/teachers', admin, { name: 'Moodle Teacher', email: 'mteach@acme.test' });
  await send('POST', '/students', admin, { name: 'Moodle Student', email: 'mstud@acme.test' });
  const pending1 = (await send('GET', '/lms/pending', admin)).body.pending as any[];
  check('pending lists unmapped teacher + student', pending1.some((p) => p.email === 'mteach@acme.test' && p.kind === 'teacher') && pending1.some((p) => p.email === 'mstud@acme.test' && p.kind === 'student'));

  // ==========================================================================
  banner('3. Mapping CRUD + sync state');
  const created = await send('POST', '/lms/mappings', admin, { localEmail: 'mteach@acme.test', role: 'teacher' });
  const mapping = created.body.mapping;
  check('upsert mapping → pending', created.ok && mapping.syncStatus === 'pending');
  // A prepared-but-not-yet-synced mapping stays a pendingUsers candidate — a
  // 'failed' one must too (so "Sync all" naturally retries it instead of the
  // user silently dropping out of the queue forever). Only 'synced' rows are
  // excluded, checked below after mark-synced.
  const pending2 = (await send('GET', '/lms/pending', admin)).body.pending as any[];
  check('a prepared (still-pending) mapping stays in pendingUsers', pending2.some((p) => p.email === 'mteach@acme.test'));

  const upsertAgain = await send('POST', '/lms/mappings', admin, { localEmail: 'mteach@acme.test', role: 'teacher', moodleUserId: '77', moodleUsername: 'mteach' });
  check('re-upsert with moodle ids keeps ONE row', upsertAgain.ok && String(upsertAgain.body.mapping.id) === String(mapping.id));

  const synced = await send('POST', `/lms/mappings/${mapping.id}/mark-synced`, admin, { moodleUserId: '77', moodleUsername: 'mteach' });
  check('mark-synced sets status + syncedAt', synced.ok && synced.body.mapping.syncStatus === 'synced' && !!synced.body.mapping.syncedAt);
  const pending3 = (await send('GET', '/lms/pending', admin)).body.pending as any[];
  check('a synced mapping disappears from pendingUsers', !pending3.some((p) => p.email === 'mteach@acme.test'));

  const listSynced = (await send('GET', '/lms/mappings?status=synced', admin)).body.mappings as any[];
  check('list filters by status', listSynced.length === 1 && listSynced[0].moodleUserId === '77');
  check('delete mapping', (await send('DELETE', `/lms/mappings/${mapping.id}`, admin)).ok);
  check('invalid role → 400', (await send('POST', '/lms/mappings', admin, { localEmail: 'x@y.z', role: 'alien' })).status === 400);

  // ==========================================================================
  banner('4. RBAC + isolation + auth');
  check('non-admin cannot list mappings → 403', (await send('GET', '/lms/mappings', plain)).status === 403);
  await send('POST', '/lms/mappings', globexAdmin, { localEmail: 'g@globex.test', role: 'student' });
  const acmeMappings = (await send('GET', '/lms/mappings', admin)).body.mappings as any[];
  check('mappings isolated per tenant', !acmeMappings.some((m) => m.localEmail === 'g@globex.test'));
  check('no token → 401', (await send('GET', '/lms/config')).status === 401);

  banner('LMS integration — E2E');
  const allPass = Object.values(results).every(Boolean);
  console.log(allPass ? '\nALL CHECKS PASSED ✅' : '\nSOME CHECKS FAILED ❌');
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
