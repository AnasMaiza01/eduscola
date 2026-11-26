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
import documentsPlugin from '@eduscola/plugin-documents';
import * as XLSX from 'xlsx';
import { json } from 'express';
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

  const app = await NestFactory.create(TestBackendModule, { logger: false, bodyParser: false });
  // As the real gateway (main.ts): an archive chunk is ~4 MB of base64, over the default 100 kB parser.
  app.use(json({ limit: '5mb' }));
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  for (const [id, name] of [['acme', 'Acme Institute']] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }
  const plugins = [studentsPlugin, teachersPlugin, documentsPlugin];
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

  // ==========================================================================
  banner('6. File archive — store any file in chunks, list, download, delete');
  // acme is shared: only rows this suite uploaded are removed (uploaded_by = the suite's email).
  const cleanArchive = () => db.tenantQueryForTenant('acme', `DELETE FROM documents__archive_file WHERE uploaded_by = $1`, ['import@acme.test']);
  await cleanArchive();
  try {
    // 3 MB + 1 KB of non-text bytes: two chunks, the second short.
    const CHUNK = 3 * 1024 * 1024;
    const bytes = Buffer.alloc(CHUNK + 1024);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + 7) & 0xff;
    const name = 'Procès-verbal 2025.pdf';
    const started = await send('POST', '/import/archive', admin, { originalName: name, sizeBytes: bytes.length, mimeType: 'application/pdf', note: 'Jury 2025' });
    const fid = started.body.file?.id;
    check('start → file announced, not complete yet', started.ok && !!fid && started.body.file.complete === false && started.body.file.uploadedBy === 'import@acme.test');
    const before = await send('GET', '/import/archive', admin);
    check('an incomplete upload is not listed', before.ok && !(before.body.files as any[]).some((f) => f.id === fid));
    const c1 = await send('POST', `/import/archive/${fid}/chunk`, admin, { offset: 0, dataBase64: bytes.subarray(0, CHUNK).toString('base64') });
    check('first chunk stored', c1.ok && c1.body.file.receivedBytes === CHUNK && c1.body.file.complete === false);
    const resent = await send('POST', `/import/archive/${fid}/chunk`, admin, { offset: 0, dataBase64: bytes.subarray(0, 10).toString('base64') });
    check('a chunk at the wrong offset → 400 (never appended twice)', resent.status === 400);
    const c2 = await send('POST', `/import/archive/${fid}/chunk`, admin, { offset: CHUNK, dataBase64: bytes.subarray(CHUNK).toString('base64') });
    check('last chunk completes the file', c2.ok && c2.body.file.complete === true && c2.body.file.receivedBytes === bytes.length);
    const extra = await send('POST', `/import/archive/${fid}/chunk`, admin, { offset: bytes.length, dataBase64: Buffer.from('x').toString('base64') });
    check('a complete file takes no more bytes → 400', extra.status === 400);
    const listed = await send('GET', '/import/archive', admin);
    const row = (listed.body.files as any[]).find((f) => f.id === fid);
    check('listed with name, size and note, no bytes', !!row && row.originalName === name && row.sizeBytes === bytes.length && row.note === 'Jury 2025' && row.dataBase64 === undefined);
    check('list reports the total size', typeof listed.body.totalBytes === 'number' && listed.body.totalBytes >= bytes.length);
    const dl = await fetch(`${B}/import/archive/${fid}/download`, { headers: { Authorization: `Bearer ${admin}` } });
    const got = Buffer.from(await dl.arrayBuffer());
    check('download returns the exact bytes', dl.ok && got.equals(bytes));
    check('download is an octet-stream attachment with the UTF-8 name and nosniff',
      dl.headers.get('content-type') === 'application/octet-stream' &&
      dl.headers.get('x-content-type-options') === 'nosniff' &&
      dl.headers.get('content-disposition') === `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
    check('too large a file (over 100 MB) is refused at start → 400', (await send('POST', '/import/archive', admin, { originalName: 'big.zip', sizeBytes: 100 * 1024 * 1024 + 1 })).status === 400);
    // Feedback #533: the limit is 100 MB, no longer 25 MB.
    const big = await send('POST', '/import/archive', admin, { originalName: 'big.zip', sizeBytes: 100 * 1024 * 1024 });
    check('a 100 MB file may be started (#533)', big.ok && big.body.file?.complete === false);
    if (big.body.file?.id) await send('DELETE', `/import/archive/${big.body.file.id}`, admin);
    check('a path in the name is stripped', (await send('POST', '/import/archive', admin, { originalName: '../../etc/passwd', sizeBytes: 3 })).body.file?.originalName === 'passwd');
    check('non-admin → 403 on list, start and download',
      (await send('GET', '/import/archive', plain)).status === 403 &&
      (await send('POST', '/import/archive', plain, { originalName: 'a.txt', sizeBytes: 1 })).status === 403 &&
      (await fetch(`${B}/import/archive/${fid}/download`, { headers: { Authorization: `Bearer ${plain}` } })).status === 403);
    check('no token → 401', (await send('GET', '/import/archive')).status === 401);
    const del = await send('DELETE', `/import/archive/${fid}`, admin);
    check('delete → gone from the list, download 404', del.ok &&
      !((await send('GET', '/import/archive', admin)).body.files as any[]).some((f) => f.id === fid) &&
      (await fetch(`${B}/import/archive/${fid}/download`, { headers: { Authorization: `Bearer ${admin}` } })).status === 404);
    // Feedback #535: a delete is not permanent — the file waits in the trash, restorable, then is erased.
    const bin = await send('GET', '/import/archive?trash=1', admin);
    const binned = (bin.body.files as any[])?.find((f) => f.id === fid);
    check('#535: the deleted file is in the trash, with who and when', bin.ok && !!binned?.deletedAt && binned?.deletedBy === 'import@acme.test');
    check('#535: a second delete of a trashed file → 404', (await send('DELETE', `/import/archive/${fid}`, admin)).status === 404);
    check('#535: a non-admin cannot read the trash or restore → 403',
      (await send('GET', '/import/archive?trash=1', plain)).status === 403 && (await send('POST', `/import/archive/${fid}/restore`, plain)).status === 403);
    const restored = await send('POST', `/import/archive/${fid}/restore`, admin);
    const dl2 = await fetch(`${B}/import/archive/${fid}/download`, { headers: { Authorization: `Bearer ${admin}` } });
    check('#535: restore puts it back in the library with the same bytes', restored.ok &&
      ((await send('GET', '/import/archive', admin)).body.files as any[]).some((f) => f.id === fid && f.deletedAt === null) &&
      Buffer.from(await dl2.arrayBuffer()).equals(bytes));
    check('#535: restoring a file not in the trash → 404', (await send('POST', `/import/archive/${fid}/restore`, admin)).status === 404);
    await send('DELETE', `/import/archive/${fid}`, admin);
    await db.tenantQueryForTenant('acme', `UPDATE documents__archive_file SET deleted_at = now() - interval '31 days' WHERE id = $1`, [fid]);
    check('#535: after 30 days in the trash the file is erased',
      !((await send('GET', '/import/archive?trash=1', admin)).body.files as any[]).some((f) => f.id === fid) &&
      (await db.tenantQueryForTenant<{ n: number }>('acme', `SELECT count(*)::int AS n FROM documents__archive_file WHERE id = $1`, [fid]))[0]?.n === 0);
  } finally {
    await cleanArchive();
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
