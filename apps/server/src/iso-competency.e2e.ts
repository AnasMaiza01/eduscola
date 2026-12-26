import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PlatformModule, loadDotenv, MigrationRunner, ProvisioningService, ControlPlaneRepo, PluginRuntime, Database } from '@eduscola/core';
import teachersPlugin from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import studentsPlugin from '@eduscola/plugin-students';
import isoPlugin from '@eduscola/plugin-iso-competency';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/** ISO 21001 & Competency e2e — requirements, audits, competencies (+ mapping), student assessment. */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
const check = (c: string, ok: boolean) => { results[c] = ok; console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${c}`); };
const banner = (t: string) => console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  for (const [id, name] of [['acme', 'Acme'], ['globex', 'Globex']] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }
  const plugins = [teachersPlugin, coursesPlugin, studentsPlugin, isoPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) { await repo.grantEntitlement(t, p.manifest.entitlement); await runtime.enableForTenant(t, p.manifest.id); }
    await repo.updateSubscription(t, 'enterprise'); // ISO is @Feature('iso')
    for (const tbl of ['iso_competency__student_competency', 'iso_competency__course_competency', 'iso_competency__competency', 'iso_competency__audit', 'iso_competency__iso_requirement', 'courses__course', 'students__student', 'teachers__teacher']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const token = (tenantId: string) => jwt.sign({ userId: `u-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId, role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = token('acme');
  const globex = token('globex');

  const PORT = Number(process.env.E2E_ISO_PORT ?? 4107);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, tok?: string, body?: unknown) => {
    const r = await fetch(`${B}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };

  // ==========================================================================
  banner('1. ISO requirements — CRUD, status filter, evidence, compliance %');
  const created = await send('POST', '/iso/requirements', acme, { clause: '4.1', title: 'Understanding the organization', status: 'compliant', kpi: '100% mapped' });
  const req = created.body.requirement;
  check('create → 2xx, valid clause', created.status === 201 && req.clause === '4.1' && req.status === 'compliant');
  check('invalid clause format → 400', (await send('POST', '/iso/requirements', acme, { clause: 'four-one', title: 'x' })).status === 400);
  await send('POST', '/iso/requirements', acme, { clause: '4.2', title: 'Needs of interested parties', status: 'compliant' });
  await send('POST', '/iso/requirements', acme, { clause: '5.1', title: 'Leadership', status: 'non-compliant' });
  await send('POST', '/iso/requirements', acme, { clause: '5.2', title: 'Policy', status: 'draft' });
  check('getById → 200', (await send('GET', `/iso/requirements/${req.id}`, acme)).status === 200);
  const filtered = (await send('GET', '/iso/requirements?status=compliant', acme)).body.requirements as any[];
  check('status filter → only compliant (2)', filtered.length === 2 && filtered.every((r) => r.status === 'compliant'));
  const withEv = await send('POST', `/iso/requirements/${req.id}/evidence`, acme, { evidence: 'https://ex.test/policy.pdf' });
  check('addEvidence appends to the array', (withEv.body.requirement.evidence as any[]).includes('https://ex.test/policy.pdf'));
  const summary = (await send('GET', '/iso/compliance', acme)).body.summary;
  check('compliance summary: 4 total, 2 compliant, 1 non-compliant, 1 in-progress, 50%', summary.total === 4 && summary.compliant === 2 && summary.nonCompliant === 1 && summary.inProgress === 1 && summary.percentage === 50);
  check('delete requirement → 2xx', (await send('DELETE', `/iso/requirements/${req.id}`, acme)).ok);

  // ==========================================================================
  banner('2. Audits — CRUD + complete');
  const audit = (await send('POST', '/iso/audits', acme, { title: 'Q1 Internal Audit', date: '2026-03-01', scope: 'Teaching processes' })).body.audit;
  check('create audit → scheduled', audit.status === 'scheduled' && audit.scope === 'Teaching processes');
  const done = await send('POST', `/iso/audits/${audit.id}/complete`, acme, { findings: 'All conforming', correctiveActions: ['Update handbook'] });
  check('complete → status completed + findings + actions', done.body.audit.status === 'completed' && done.body.audit.findings === 'All conforming' && done.body.audit.correctiveActions.length === 1);
  check('audit list includes it', ((await send('GET', '/iso/audits', acme)).body.audits as any[]).some((a) => a.id === audit.id));
  check('delete audit → 2xx', (await send('DELETE', `/iso/audits/${audit.id}`, acme)).ok);

  // ==========================================================================
  banner('3. Competencies — CRUD, code uniqueness, map/unmap (course over bus)');
  const comp = (await send('POST', '/iso/competencies', acme, { code: 'COMP-1', name: 'Critical thinking', level: 'intermediate', category: 'Cognitive' })).body.competency;
  check('create competency → 2xx', comp.code === 'COMP-1' && comp.level === 'intermediate');
  check('duplicate code → 409', (await send('POST', '/iso/competencies', acme, { code: 'COMP-1', name: 'Dup' })).status === 409);
  const course = (await send('POST', '/courses', acme, { name: 'Algorithms', code: 'CS101', credits: 3 })).body.course;
  const mapped = await send('POST', `/iso/competencies/${comp.id}/map`, acme, { courseId: course.id, weight: 0.5 });
  check('map competency → course → 2xx', mapped.ok && mapped.body.mapped === true);
  check('map to non-existent course → 404 (validated over bus)', (await send('POST', `/iso/competencies/${comp.id}/map`, acme, { courseId: '999999' })).status === 404);
  const courses = (await send('GET', `/iso/competencies/${comp.id}/courses`, acme)).body.courses as any[];
  check('getCourses → resolved courseName over bus', courses.length === 1 && courses[0].courseName === 'Algorithms' && courses[0].weight === 0.5);
  check('competency list shows courseCount', ((await send('GET', '/iso/competencies', acme)).body.competencies as any[]).find((c) => c.id === comp.id)?.courseCount === 1);
  check('unmap → 2xx', (await send('DELETE', `/iso/competencies/${comp.id}/map/${course.id}`, acme)).ok);
  check('after unmap, getCourses empty', ((await send('GET', `/iso/competencies/${comp.id}/courses`, acme)).body.courses as any[]).length === 0);

  // ==========================================================================
  banner('4. Student competency assessment — UPSERT + resolved names');
  const student = (await send('POST', '/students', acme, { gender: 'F', name: 'Sam Student', email: 'sam@acme.test' })).body.student;
  const teacher = (await send('POST', '/teachers', acme, { name: 'Ada Assessor', email: 'ada@acme.test' })).body.teacher;
  const a1 = await send('POST', `/iso/students/${student.id}/assess`, acme, { competencyId: comp.id, level: 'beginner', assessedBy: teacher.id, notes: 'first pass' });
  check('assess → level set + assessedAt', a1.ok && a1.body.assessment.level === 'beginner' && !!a1.body.assessment.assessedAt);
  check('assess resolves student + competency + assessor names', a1.body.assessment.studentName === 'Sam Student' && a1.body.assessment.competencyName === 'Critical thinking' && a1.body.assessment.assessedBy === 'Ada Assessor');
  await send('POST', `/iso/students/${student.id}/assess`, acme, { competencyId: comp.id, level: 'advanced', assessedBy: teacher.id }); // re-assess
  const studentComps = (await send('GET', `/iso/students/${student.id}/competencies`, acme)).body.competencies as any[];
  check('re-assess UPSERTs (one row, level updated to advanced)', studentComps.length === 1 && studentComps[0].level === 'advanced');
  const compStudents = (await send('GET', `/iso/competencies/${comp.id}/students`, acme)).body.students as any[];
  check('getCompetencyStudents → the assessed student', compStudents.length === 1 && compStudents[0].studentName === 'Sam Student');

  // ==========================================================================
  banner('5. Tenant isolation + auth + feature gating');
  const gComp = (await send('POST', '/iso/competencies', globex, { code: 'COMP-1', name: 'GX Competency' })).body.competency; // same code, different tenant OK
  check('same competency code allowed in another tenant', !!gComp.id);
  check('acme cannot see globex competency', !((await send('GET', '/iso/competencies', acme)).body.competencies as any[]).some((c) => c.name === 'GX Competency'));
  check('acme requirements isolated from globex', ((await send('GET', '/iso/requirements', globex)).body.requirements as any[]).length === 0);
  check('no token → 401', (await send('GET', '/iso/requirements')).status === 401);
  await repo.updateSubscription('acme', 'starter'); // no iso feature
  check('non-enterprise tenant → 403 (feature gated)', (await send('GET', '/iso/requirements', acme)).status === 403);
  await repo.updateSubscription('acme', 'enterprise');

  banner('ISO & Competency — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ ISO & COMPETENCY E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
