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
  TenantCacheService,
} from '@eduscola/core';
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import * as XLSX from 'xlsx';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Bulk import end-to-end suite (iteam-parity Phase 16).
 *
 * CSV + XLSX parsing, header heuristics (entity + column-mapping suggestion,
 * French synonyms), execute with per-row failure reporting (duplicate emails,
 * invalid rows), Admin-only access, auth.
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the import e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  for (const [id, name] of [['acme', 'Acme Institute']] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }
  const plugins = [studentsPlugin, teachersPlugin];
  for (const p of plugins) await runtime.register(p);
  await repo.updateSubscription('acme', 'enterprise');
  for (const p of plugins) {
    await repo.grantEntitlement('acme', p.manifest.entitlement);
    await runtime.enableForTenant('acme', p.manifest.id);
  }
  for (const tbl of ['students__student', 'teachers__teacher']) {
    await db.tenantQueryForTenant('acme', `DELETE FROM ${tbl}`);
  }

  const token = (role?: string) =>
    jwt.sign({ userId: 'e2e-import', email: 'import@acme.test', tenantId: 'acme', ...(role ? { role } : {}) }, secret, {
      algorithm: 'HS256',
      expiresIn: 3600,
    });
  const admin = token('Admin');
  const plain = token('Student');

  const PORT = Number(process.env.E2E_IMPORT_PORT ?? 4129);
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
  banner('1. CSV analyze — headers, sample, entity suggestion');
  const csv = ['Nom,E-mail', 'Ada Lovelace,ada@import.test', 'Alan Turing,alan@import.test', 'Grace Hopper,ada@import.test', 'No Email,'].join('\n');
  const csvB64 = Buffer.from(csv).toString('base64');
  const analyzed = await send('POST', '/import/analyze', admin, { filename: 'students.csv', contentBase64: csvB64 });
  check('analyze → 2xx with headers + rowCount', analyzed.ok && analyzed.body.rowCount === 4 && analyzed.body.headers.includes('Nom'));
  check('French synonyms map Nom/E-mail to name/email', analyzed.body.suggestion?.mapping?.name === 'Nom' && analyzed.body.suggestion?.mapping?.email === 'E-mail');
  check('sample rows returned', Array.isArray(analyzed.body.sample) && analyzed.body.sample.length === 4);
  check('garbage base64 → 400', (await send('POST', '/import/analyze', admin, { filename: 'x.csv', contentBase64: '' })).status === 400);

  // ==========================================================================
  banner('2. Execute — per-row results');
  const executed = await send('POST', '/import/execute', admin, {
    filename: 'students.csv',
    contentBase64: csvB64,
    entityType: 'students',
    mapping: { name: 'Nom', email: 'E-mail' },
  });
  // NB: the students plugin enforces unique ACTIVE emails (migration
  // 0009_email_active_unique_index) — the duplicate-email row (Grace Hopper)
  // fails alongside the missing-email row.
  check('execute → 2 created, 2 failed (duplicate + missing email)', executed.ok && executed.body.created === 2 && executed.body.failed.length === 2);
  check('failures carry row numbers + reasons', (executed.body.failed as any[]).every((f) => f.row > 0 && typeof f.error === 'string'));
  check('duplicate-email failure is a friendly message, not a raw constraint name', (executed.body.failed as any[]).some((f) => f.row === 3 && /already exists|existe déjà/.test(f.error)));
  const inDb = Number((await db.tenantQueryForTenant<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM students__student'))[0]?.c);
  check('rows actually landed in the students table', inDb === 2);
  check('missing required mapping → 400', (await send('POST', '/import/execute', admin, { contentBase64: csvB64, entityType: 'students', mapping: { name: 'Nom' } })).status === 400);
  check('unknown entity → 400', (await send('POST', '/import/execute', admin, { contentBase64: csvB64, entityType: 'spaceships', mapping: {} })).status === 400);

  // ==========================================================================
  banner('3. XLSX path');
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([
    { Enseignant: 'Dr Import', Email: 'drimport@import.test' },
    { Enseignant: 'Dr Excel', Email: 'drexcel@import.test' },
  ]), 'Teachers');
  const xlsxB64 = Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
  const xa = await send('POST', '/import/analyze', admin, { filename: 'teachers.xlsx', contentBase64: xlsxB64 });
  check('xlsx analyze suggests teachers', xa.ok && xa.body.suggestion?.entityType === 'teachers');
  const xe = await send('POST', '/import/execute', admin, {
    filename: 'teachers.xlsx',
    contentBase64: xlsxB64,
    entityType: 'teachers',
    mapping: xa.body.suggestion.mapping,
  });
  check('xlsx execute creates both teachers', xe.ok && xe.body.created === 2 && xe.body.failed.length === 0);

  // ==========================================================================
  banner('4. RBAC + auth');
  check('non-admin → 403', (await send('POST', '/import/analyze', plain, { contentBase64: csvB64 })).status === 403);
  check('no token → 401', (await send('POST', '/import/analyze', undefined, { contentBase64: csvB64 })).status === 401);

  // ==========================================================================
  banner('5. Plan limits apply to imports (they used to be bypassed)');
  // acme holds 2 students and 2 teachers here. Cap the plan just above / at that.
  const cache = app.get(TenantCacheService);
  const setCaps = async (students: number | null, teachers: number | null) => {
    await db.controlQuery(`UPDATE tenants SET max_students = $1, max_teachers = $2 WHERE id = 'acme'`, [students, teachers]);
    cache.invalidateAll('acme');
  };
  try {
    await setCaps(3, 2);
    const capCsv = Buffer.from(['Nom,E-mail', 'Cap One,cap1@import.test', 'Cap Two,cap2@import.test', 'Cap Three,cap3@import.test'].join('\n')).toString('base64');
    const capped = await send('POST', '/import/execute', admin, { contentBase64: capCsv, entityType: 'students', mapping: { name: 'Nom', email: 'E-mail' } });
    check('students: only the 1 remaining seat is filled, the other 2 rows fail', capped.ok && capped.body.created === 1 && capped.body.failed.length === 2);
    check('the failure says to upgrade the subscription', (capped.body.failed as any[]).every((f) => /Upgrade your subscription to add more students/.test(f.error)));
    const afterCap = Number((await db.tenantQueryForTenant<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM students__student'))[0]?.c);
    check('the table holds exactly the plan maximum', afterCap === 3);
    const upCsv = Buffer.from(['Nom,E-mail', 'Ada L. Renamed,ada@import.test', 'Cap Four,cap4@import.test'].join('\n')).toString('base64');
    const upserted = await send('POST', '/import/execute', admin, { contentBase64: upCsv, entityType: 'students', mapping: { name: 'Nom', email: 'E-mail' }, mode: 'upsert', upsertKey: 'email' });
    check('at the cap an upsert still UPDATES existing rows, and refuses the new one', upserted.ok && upserted.body.updated === 1 && upserted.body.created === 0 && upserted.body.failed.length === 1);
    const tCsv = Buffer.from(['Enseignant,Email', 'Dr Over,drover@import.test'].join('\n')).toString('base64');
    const tCapped = await send('POST', '/import/execute', admin, { contentBase64: tCsv, entityType: 'teachers', mapping: { name: 'Enseignant', email: 'Email' } });
    check('teachers: at the cap nothing is created', tCapped.ok && tCapped.body.created === 0 && /more teachers/.test(String(tCapped.body.failed?.[0]?.error)));
    await setCaps(null, null);
    const free = await send('POST', '/import/execute', admin, { contentBase64: tCsv, entityType: 'teachers', mapping: { name: 'Enseignant', email: 'Email' } });
    check('an uncapped plan imports as before', free.ok && free.body.created === 1);
  } finally {
    // acme is the shared demo tenant: put its plan back exactly as the suite set it.
    await repo.updateSubscription('acme', 'enterprise');
    cache.invalidateAll('acme');
  }

  banner('Bulk import — E2E');
  const allPass = Object.values(results).every(Boolean);
  console.log(allPass ? '\nALL CHECKS PASSED ✅' : '\nSOME CHECKS FAILED ❌');
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
