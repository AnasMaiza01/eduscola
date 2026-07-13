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
import internshipsPlugin from '@eduscola/plugin-internships';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Internships end-to-end suite (iteam-parity Phase 16).
 *
 * CRUD + bus validation of the REQUIRED studentId ref + optional teacher ref +
 * name resolution + report submission + evaluation (grade/20 + validated →
 * status completed) + getByStudent/getByTeacher + portal self-views + stats +
 * tenant isolation + auth + events.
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the internships e2e');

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
  const plugins = [studentsPlugin, teachersPlugin, internshipsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['internships__internship', 'students__student', 'teachers__teacher']) {
      await db.tenantQuery(t, `DELETE FROM ${tbl}`);
    }
  }
  // Portal self-views are enterprise features — already unlocked by the tier upgrade above.

  const events: EventEnvelope[] = [];
  for (const type of [
    'internships.internship.created',
    'internships.internship.evaluated',
    'internships.report.submitted',
  ]) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const token = (tenantId: string, email = `${tenantId}@e2e.test`) =>
    jwt.sign({ userId: `e2e-${email}`, email, tenantId }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = token('acme');
  const globex = token('globex');

  const PORT = Number(process.env.E2E_INTERNSHIPS_PORT ?? 4123);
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

  const ada = (await send('POST', '/students', acme, { name: 'Ada Lovelace', email: 'ada@acme.test' })).body.student;
  const mentor = (await send('POST', '/teachers', acme, { name: 'Mentor One', email: 'mentor@acme.test' })).body.teacher;

  // ==========================================================================
  banner('1. Create + bus-validated refs + name resolution');
  const created = await send('POST', '/internships', acme, {
    studentId: ada.id,
    supervisorTeacherId: mentor.id,
    company: 'TechCorp',
    subject: 'Web platform revamp',
    startDate: '2026-06-01',
    endDate: '2026-08-31',
    compensation: 600,
  });
  const stage = created.body.internship;
  check('create → 2xx + resolved names', created.ok && stage?.studentName === 'Ada Lovelace' && stage?.supervisorTeacherName === 'Mentor One');
  check('create defaults: planned, no report, not validated', stage.status === 'planned' && stage.reportSubmitted === false && stage.validated === false);
  check('unknown studentId → 404', (await send('POST', '/internships', acme, { studentId: '999999', company: 'X', subject: 'Y', startDate: '2026-06-01', endDate: '2026-07-01' })).status === 404);
  check('unknown teacherId → 404', (await send('POST', '/internships', acme, { studentId: ada.id, supervisorTeacherId: '999999', company: 'X', subject: 'Y', startDate: '2026-06-01', endDate: '2026-07-01' })).status === 404);
  check('endDate before startDate → 400', (await send('POST', '/internships', acme, { studentId: ada.id, company: 'X', subject: 'Y', startDate: '2026-08-01', endDate: '2026-07-01' })).status === 400);

  // ==========================================================================
  banner('2. Read + update + delete');
  check('getById → 200', (await send('GET', `/internships/${stage.id}`, acme)).status === 200);
  const upd = await send('PATCH', `/internships/${stage.id}`, acme, { status: 'in-progress', compensation: 700 });
  check('update patches status + compensation', upd.ok && upd.body.internship.status === 'in-progress' && upd.body.internship.compensation === 700);
  check('update with bad range → 400', (await send('PATCH', `/internships/${stage.id}`, acme, { endDate: '2026-01-01' })).status === 400);
  const tmp = (await send('POST', '/internships', acme, { studentId: ada.id, company: 'DeleteMe', subject: 'tmp', startDate: '2026-06-01', endDate: '2026-06-30' })).body.internship;
  check('delete → 2xx then 404', (await send('DELETE', `/internships/${tmp.id}`, acme)).ok && (await send('GET', `/internships/${tmp.id}`, acme)).status === 404);

  // ==========================================================================
  banner('3. Report + evaluation lifecycle');
  const rep = await send('POST', `/internships/${stage.id}/submit-report`, acme);
  check('submit-report sets reportSubmitted', rep.ok && rep.body.internship.reportSubmitted === true);
  const ev = await send('POST', `/internships/${stage.id}/evaluate`, acme, { evaluationGrade: 16.5, validated: true });
  check('evaluate stores grade + validated + completes', ev.ok && ev.body.internship.evaluationGrade === 16.5 && ev.body.internship.validated === true && ev.body.internship.status === 'completed');
  check('evaluate grade > 20 → 400', (await send('POST', `/internships/${stage.id}/evaluate`, acme, { evaluationGrade: 25 })).status === 400);

  // ==========================================================================
  banner('4. getByStudent / getByTeacher + stats');
  const byStudent = (await send('GET', `/internships/student/${ada.id}`, acme)).body.internships as any[];
  const byTeacher = (await send('GET', `/internships/teacher/${mentor.id}`, acme)).body.internships as any[];
  check('getByStudent returns her internships', byStudent.length === 1 && byStudent[0].id === stage.id);
  check('getByTeacher returns supervised internships', byTeacher.length === 1 && byTeacher[0].id === stage.id);
  const stats = (await send('GET', '/internships/stats', acme)).body.stats;
  check('stats: total=1, completed=1, validated=1', stats.total === 1 && stats.byStatus.completed === 1 && stats.validated === 1);

  // ==========================================================================
  banner('5. Portal self-views (identity by JWT email)');
  const adaToken = token('acme', 'ada@acme.test');
  const mentorToken = token('acme', 'mentor@acme.test');
  const studentView = await send('GET', '/portal/student/internships', adaToken);
  check('student portal → own internships', studentView.status === 200 && (studentView.body.internships as any[]).some((i) => i.id === stage.id));
  const teacherView = await send('GET', '/portal/teacher/internships', mentorToken);
  check('teacher portal → supervised internships', teacherView.status === 200 && (teacherView.body.internships as any[]).some((i) => i.id === stage.id));

  // ==========================================================================
  banner('6. Tenant isolation');
  const gStudent = (await send('POST', '/students', globex, { name: 'Globex Kid', email: 'gk@globex.test' })).body.student;
  await send('POST', '/internships', globex, { studentId: gStudent.id, company: 'GlobexCo', subject: 'Ops', startDate: '2026-06-01', endDate: '2026-06-30' });
  const acmeAll = (await send('GET', '/internships', acme)).body.internships as any[];
  const globexAll = (await send('GET', '/internships', globex)).body.internships as any[];
  check('each tenant sees only its own internships', globexAll.length === 1 && !acmeAll.some((i) => i.company === 'GlobexCo'));
  // NB: BIGSERIAL restarts per schema, so globex's student can share acme's student id —
  // assert schema-level row counts instead of cross-tenant id lookups.
  const acmeDb = Number((await db.tenantQuery<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM internships__internship'))[0]?.c);
  const globexDb = Number((await db.tenantQuery<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM internships__internship'))[0]?.c);
  check('row counts isolated per schema (t_globex=1)', globexDb === 1 && acmeDb >= 1);

  // ==========================================================================
  banner('7. Authentication');
  check('GET /internships without token → 401', (await send('GET', '/internships')).status === 401);
  check('POST /internships with forged token → 401', (await send('POST', '/internships', `${acme}TAMPER`, {})).status === 401);

  // ==========================================================================
  banner('8. Events emitted on the backbone');
  const gotCreated = await waitFor(() => events.some((e) => e.type === 'internships.internship.created' && e.tenantId === 'acme'));
  check(
    'created + evaluated + report.submitted all published',
    gotCreated && events.some((e) => e.type === 'internships.internship.evaluated') && events.some((e) => e.type === 'internships.report.submitted'),
  );

  // ==========================================================================
  banner('Internships plugin — E2E');
  const allPass = Object.values(results).every(Boolean);
  console.log(allPass ? '\nALL CHECKS PASSED ✅' : '\nSOME CHECKS FAILED ❌');
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
