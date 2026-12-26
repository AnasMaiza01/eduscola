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
import programsPlugin from '@eduscola/plugin-programs';
import admissionsPlugin from '@eduscola/plugin-admissions';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Admissions end-to-end suite (Phase 7, Step 1).
 *
 * PUBLIC submission (no token → 201, duplicate → 409) + Admin CRUD (403 for
 * non-admin) + status transitions (valid chain / invalid → 400) + document
 * verification + convert-to-student (links applicant_id) + cross-module
 * programName resolution + tenant isolation + auth + events — over real HTTP.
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
async function waitFor(pred: () => boolean, timeoutMs = 5000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, 40));
  }
  return false;
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the admissions e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const bus = app.get(EventBus);
  const db = app.get(Database);

  await migrations.runControlPlane();
  for (const [id, name] of [
    ['acme', 'Acme Institute'],
    ['globex', 'Globex Academy'],
  ] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }
  const plugins = [studentsPlugin, programsPlugin, admissionsPlugin];
  for (const p of plugins) await runtime.register(p);
  // Subscription: these suites exercise Professional/Enterprise features — upgrade the tenants.
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['admissions__applicant', 'students__student', 'programs__program']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of ['admissions.applicant.created', 'admissions.applicant.updated', 'admissions.applicant.converted', 'admissions.document.verified']) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  // Admin token carries role=Admin (RolesGuard); a plain token has role=Student.
  const adminToken = (tenantId: string) =>
    jwt.sign({ userId: `admin-${tenantId}`, email: `admin@${tenantId}.test`, tenantId, role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const studentToken = (tenantId: string) =>
    jwt.sign({ userId: `stu-${tenantId}`, email: `stu@${tenantId}.test`, tenantId, role: 'Student' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = adminToken('acme');
  const acmeStudent = studentToken('acme');
  const globex = adminToken('globex');

  const PORT = Number(process.env.E2E_ADMISSIONS_PORT ?? 4097);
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

  const program = (await send('POST', '/programs', acme, { name: 'Computer Science', code: 'CS', durationYears: 3 })).body.program;

  // ==========================================================================
  banner('1. PUBLIC submission (no auth → 201) + programName resolution + duplicate 409');
  const pub = await send('POST', '/applicants/public', undefined, {
    tenantId: 'acme', firstName: 'Ada', lastName: 'Lovelace', email: 'ada@apply.test', phone: '+216 22 000 000',
    programId: program.id, preferredStartDate: '2026-09-01', notes: 'Excited to apply', documents: [{ name: 'Transcript', url: 'https://ex.test/t.pdf' }],
  });
  const applicant = pub.body.applicant;
  const aid = applicant?.id ?? '';
  check('public POST → 201 (no token)', pub.status === 201 && !!aid);
  check('defaults status=submitted, document status=pending', applicant.status === 'submitted' && applicant.documents[0].status === 'pending');
  check('programName resolved over the bus', applicant.programName === 'Computer Science');
  check('duplicate email → 409', (await send('POST', '/applicants/public', undefined, { tenantId: 'acme', firstName: 'A', lastName: 'B', email: 'ada@apply.test', programId: program.id })).status === 409);
  check('missing tenantId → 400', (await send('POST', '/applicants/public', undefined, { firstName: 'A', lastName: 'B', email: 'x@y.test', programId: program.id })).status === 400);

  // ==========================================================================
  banner('2. Admin-only access (403 for non-admin, 200 for admin)');
  check('GET /applicants as Admin → 200', (await send('GET', '/applicants', acme)).status === 200);
  check('GET /applicants as non-admin → 403', (await send('GET', '/applicants', acmeStudent)).status === 403);
  check('GET /applicants/stats as non-admin → 403', (await send('GET', '/applicants/stats', acmeStudent)).status === 403);
  const listed = (await send('GET', '/applicants', acme)).body;
  check('list returns { applicants, total }', Array.isArray(listed.applicants) && typeof listed.total === 'number' && listed.applicants.some((a: any) => a.id === aid));
  check('getById → 200', (await send('GET', `/applicants/${aid}`, acme)).status === 200);

  // ==========================================================================
  banner('3. Status transitions (valid chain + invalid → 400)');
  check('submitted → under_review (valid)', (await send('PATCH', `/applicants/${aid}`, acme, { status: 'under_review' })).body.applicant?.status === 'under_review');
  check('under_review → accepted (valid)', (await send('PATCH', `/applicants/${aid}`, acme, { status: 'accepted' })).body.applicant?.status === 'accepted');
  // A fresh applicant cannot jump submitted → accepted.
  const fresh = (await send('POST', '/applicants/public', undefined, { tenantId: 'acme', firstName: 'Bob', lastName: 'Stone', email: 'bob@apply.test', programId: program.id })).body.applicant;
  check('submitted → accepted (invalid skip) → 400', (await send('PATCH', `/applicants/${fresh.id}`, acme, { status: 'accepted' })).status === 400);

  // ==========================================================================
  banner('4. Document verification (pending → verified / rejected)');
  const verified = await send('POST', `/applicants/${aid}/verify-document`, acme, { documentName: 'Transcript', status: 'verified' });
  check('verify document → status verified', verified.ok && verified.body.applicant.documents.find((d: any) => d.name === 'Transcript')?.status === 'verified');
  check('unknown document → 404', (await send('POST', `/applicants/${aid}/verify-document`, acme, { documentName: 'Nope', status: 'verified' })).status === 404);

  // ==========================================================================
  banner('5. Convert accepted applicant → Student (linked via applicant_id)');
  const conv = await send('POST', `/applicants/${aid}/convert`, acme, {});
  check('convert accepted applicant → 2xx + student created', conv.ok && !!conv.body.student?.id);
  check('converted applicant response includes linked student id', String(conv.body.applicant?.studentId) === String(conv.body.student?.id));
  check('applicant detail retains converted student id', String((await send('GET', `/applicants/${aid}`, acme)).body.applicant?.studentId) === String(conv.body.student?.id));
  check('student links back via applicant_id', String(conv.body.student.applicant_id) === String(aid));
  check('student name/email carried from applicant', conv.body.student.name === 'Ada Lovelace' && conv.body.student.email === 'ada@apply.test');
  check('convert non-accepted applicant → 400', (await send('POST', `/applicants/${fresh.id}/convert`, acme, {})).status === 400);
  const students = (await send('GET', '/students', acme)).body.students as any[];
  check('converted student appears in Students list', students.some((s) => s.email === 'ada@apply.test'));

  // Feedback #468: an accepted applicant whose email already belongs to an active
  // student used to fail with the raw "students__student_email_active_key" error.
  const existingStudent = await send('POST', '/students', acme, { gender: 'F', name: 'Grace Hopper', email: 'grace@apply.test' });
  const existingId = existingStudent.body.student?.id;
  const returning = (await send('POST', '/applicants/public', undefined, { tenantId: 'acme', firstName: 'Grace', lastName: 'Hopper', email: 'grace@apply.test', programId: program.id })).body.applicant;
  await send('PATCH', `/applicants/${returning.id}`, acme, { status: 'under_review' });
  await send('PATCH', `/applicants/${returning.id}`, acme, { status: 'accepted' });
  const conv2 = await send('POST', `/applicants/${returning.id}/convert`, acme, {});
  check('convert when the email is already a student → 2xx, links the existing record', conv2.ok && String(conv2.body.student?.id) === String(existingId) && String(conv2.body.student?.applicant_id) === String(returning.id));
  check('convert reports alreadyStudent only when it linked an existing record', conv2.body.alreadyStudent === true && conv.body.alreadyStudent === false);
  const sameEmail = ((await send('GET', '/students', acme)).body.students as any[]).filter((s) => s.email === 'grace@apply.test');
  check('no duplicate student row created', sameEmail.length === 1);

  // ==========================================================================
  banner('6. Stats');
  const stats = (await send('GET', '/applicants/stats', acme)).body.stats;
  check('stats: total counts + byStatus + byProgram(programName resolved)', stats.total >= 2 && typeof stats.byStatus.accepted === 'number' && stats.byProgram.some((p: any) => p.programName === 'Computer Science'));

  // ==========================================================================
  banner('7. Tenant isolation (acme ↔ globex)');
  await send('POST', '/applicants/public', undefined, { tenantId: 'globex', firstName: 'Gina', lastName: 'Globex', email: 'gina@apply.test', programId: 'X' });
  const acmeAll = (await send('GET', '/applicants', acme)).body.applicants as any[];
  const globexAll = (await send('GET', '/applicants', globex)).body.applicants as any[];
  check('each tenant sees only its own applicants', globexAll.length === 1 && !acmeAll.some((a) => a.email === 'gina@apply.test'));
  const acmeDb = Number((await db.tenantQueryForTenant<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM admissions__applicant'))[0]?.c);
  const globexDb = Number((await db.tenantQueryForTenant<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM admissions__applicant'))[0]?.c);
  check('row counts isolated per schema (t_globex=1, t_acme>=2)', globexDb === 1 && acmeDb >= 2);

  // ==========================================================================
  banner('8. Authentication (admin routes protected, public route open)');
  check('GET /applicants without token → 401', (await send('GET', '/applicants')).status === 401);
  check('PATCH /applicants/:id without token → 401', (await send('PATCH', `/applicants/${aid}`, undefined, { status: 'rejected' })).status === 401);
  check('GET /applicants with forged token → 401', (await send('GET', '/applicants', `${acme}TAMPER`)).status === 401);
  check('POST /applicants/public with forged token still works → 201', (await send('POST', '/applicants/public', `${acme}TAMPER`, { tenantId: 'acme', firstName: 'C', lastName: 'D', email: 'cd@apply.test', programId: program.id })).status === 201);

  // ==========================================================================
  banner('9. Events emitted on the backbone');
  const gotCreated = await waitFor(() => events.some((e) => e.type === 'admissions.applicant.created' && e.tenantId === 'acme'));
  check(
    'applicant.created + updated + document.verified + converted all published',
    gotCreated &&
      events.some((e) => e.type === 'admissions.applicant.updated') &&
      events.some((e) => e.type === 'admissions.document.verified') &&
      events.some((e) => e.type === 'admissions.applicant.converted'),
  );

  // ==========================================================================
  banner('Admissions plugin — Phase 7 Step 1 E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ ADMISSIONS E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
