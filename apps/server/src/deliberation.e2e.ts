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
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import gradesPlugin from '@eduscola/plugin-grades';
import programsPlugin from '@eduscola/plugin-programs';
import modulesPlugin from '@eduscola/plugin-modules';
import deliberationPlugin from '@eduscola/plugin-deliberation';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Deliberation end-to-end suite (iteam-parity Phase 16).
 *
 * KNOWN-VALUES arithmetic: grade categories (cc/exam/rattrapage) × the
 * program's grade formula, rattrapage replacing the exam component when
 * better, decisions + mentions, PV snapshot + validation, and module debts.
 * Also asserts the grades plugin's new category column round-trips.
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the deliberation e2e');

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
  const plugins = [studentsPlugin, teachersPlugin, coursesPlugin, classesPlugin, gradesPlugin, programsPlugin, modulesPlugin, deliberationPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of [
      'deliberation__deliberation',
      'grades__grade',
      'classes__class_student',
      'classes__class',
      'courses__course',
      'modules__module',
      'students__student',
      'teachers__teacher',
      'programs__program',
    ]) {
      await db.tenantQuery(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of ['deliberation.deliberation.saved', 'deliberation.pv.validated']) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const token = (tenantId: string, role?: string) =>
    jwt.sign({ userId: `e2e-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId, ...(role ? { role } : {}) }, secret, {
      algorithm: 'HS256',
      expiresIn: 3600,
    });
  const acme = token('acme', 'Admin');
  const acmeStudentRole = token('acme', 'Student');

  const PORT = Number(process.env.E2E_DELIBERATION_PORT ?? 4126);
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

  // ---- fixtures ------------------------------------------------------------
  // Program with a 50/50 formula (assert it round-trips), a module, a course in
  // that module, a class, two enrolled students in the program.
  const program = (await send('POST', '/programs', acme, { name: 'Info', code: 'INF', gradeFormula: 'CC_50_EX_50' })).body.program;
  const mod = (await send('POST', '/modules', acme, { programId: program.id, name: 'Maths UE', code: 'UE1', semester: 1 })).body.module;
  const teacher = (await send('POST', '/teachers', acme, { name: 'Dr Grade', email: 'drgrade@acme.test' })).body.teacher;
  const course = (await send('POST', '/courses', acme, { name: 'Analyse', code: 'AN1', credits: 6, teacherId: teacher.id, programId: program.id, moduleId: mod.id })).body.course;
  const cls = (await send('POST', '/classes', acme, {
    name: 'INF-A',
    courseId: course.id,
    teacherId: teacher.id,
    capacity: 30,
    room: 'B-101',
    startDate: '2026-09-01',
    endDate: '2027-06-30',
  })).body.class;
  const ada = (await send('POST', '/students', acme, { name: 'Ada Lovelace', email: 'ada@acme.test', programId: program.id })).body.student;
  const alan = (await send('POST', '/students', acme, { name: 'Alan Turing', email: 'alan@acme.test', programId: program.id })).body.student;
  await send('POST', `/classes/${cls.id}/students`, acme, { studentId: ada.id });
  await send('POST', `/classes/${cls.id}/students`, acme, { studentId: alan.id });

  // ==========================================================================
  banner('1. Grade category column (additive) round-trips');
  const g1 = await send('POST', '/grades', acme, { classId: cls.id, studentId: ada.id, value: 16, category: 'cc', coefficient: 1 });
  check('create grade with category=cc', g1.ok && g1.body.grade.category === 'cc');
  check('category defaults to cc when omitted', (await send('POST', '/grades', acme, { classId: cls.id, studentId: alan.id, value: 6 })).body.grade.category === 'cc');
  check('program gradeFormula round-trips', program.gradeFormula === 'CC_50_EX_50');

  // Remaining known-value grades:
  // Ada:  cc 16 (already), exam 12          → 50/50 ⇒ (16+12)/2 = 14 → admis, Bien
  // Alan: cc 6 (already), exam 4, ratt 9    → exam component max(4,9)=9 ⇒ (6+9)/2 = 7.5 → ajourné
  await send('POST', '/grades', acme, { classId: cls.id, studentId: ada.id, value: 12, category: 'exam' });
  await send('POST', '/grades', acme, { classId: cls.id, studentId: alan.id, value: 4, category: 'exam' });
  await send('POST', '/grades', acme, { classId: cls.id, studentId: alan.id, value: 9, category: 'rattrapage' });

  // ==========================================================================
  banner('2. Compute — exact arithmetic, decisions, mentions');
  const computed = (await send('POST', '/deliberation/compute', acme, { classId: cls.id })).body.deliberation;
  const adaRes = computed.results.find((r: any) => String(r.studentId) === String(ada.id));
  const alanRes = computed.results.find((r: any) => String(r.studentId) === String(alan.id));
  check('class name resolved', computed.className === 'INF-A');
  check('Ada: cc=16, exam=12, final=14 (CC_50_EX_50)', adaRes.ccAverage === 16 && adaRes.examAverage === 12 && adaRes.finalAverage === 14);
  check('Ada: decision admis, mention Bien', adaRes.decision === 'admis' && adaRes.mention === 'Bien');
  check('Alan: rattrapage 9 replaces exam 4 → final 7.5', alanRes.rattrapageAverage === 9 && alanRes.finalAverage === 7.5);
  check('Alan: decision ajourné, no mention', alanRes.decision === 'ajourne' && alanRes.mention === null);
  check('summary: 2 students, 1 admis, 1 ajourné', computed.summary.total === 2 && computed.summary.admis === 1 && computed.summary.ajourne === 1);
  check('class average = (14 + 7.5) / 2 = 10.75', computed.summary.classAverage === 10.75);
  check('unknown class → 404', (await send('POST', '/deliberation/compute', acme, { classId: '999999' })).status === 404);

  // ==========================================================================
  banner('3. Save PV snapshot + validate');
  const savedRes = await send('POST', '/deliberation/save', acme, { classId: cls.id });
  const saved = savedRes.body.deliberation;
  check('save stores the snapshot with the same results', savedRes.ok && saved.data.summary.classAverage === 10.75 && saved.pvValidated === false);
  const listed = (await send('GET', `/deliberation?classId=${cls.id}`, acme)).body.deliberations as any[];
  check('list returns the saved PV', listed.length === 1 && listed[0].id === saved.id);
  const validated = await send('POST', `/deliberation/${saved.id}/validate-pv`, acme);
  check('validate-pv flips the flag', validated.ok && validated.body.deliberation.pvValidated === true);
  // Snapshot stability: change a grade AFTER saving — the stored PV must not move.
  await send('POST', '/grades', acme, { classId: cls.id, studentId: ada.id, value: 0, category: 'exam' });
  const after = (await send('GET', `/deliberation?classId=${cls.id}`, acme)).body.deliberations[0];
  check('stored PV is a stable snapshot (grade changes do not alter it)', after.data.summary.classAverage === 10.75);

  // ==========================================================================
  banner('4. Module debts');
  const debts = (await send('GET', '/deliberation/module-debts', acme)).body.debts as any[];
  // Alan's grades in the module: 6, 4, 9 and Ada now has 16, 12, 0 → Ada avg 9.33 (<10) too.
  const alanDebt = debts.find((d) => String(d.studentId) === String(alan.id));
  check('Alan has a module debt in Maths UE', !!alanDebt && alanDebt.moduleName === 'Maths UE' && alanDebt.average < 10);
  check('debts include per-module averages < 10 only', debts.every((d) => d.average < 10));

  // ==========================================================================
  banner('5. RBAC + auth');
  check('non-admin role → 403', (await send('POST', '/deliberation/compute', acmeStudentRole, { classId: cls.id })).status === 403);
  check('no token → 401', (await send('GET', '/deliberation')).status === 401);

  // ==========================================================================
  banner('6. Events emitted on the backbone');
  const gotSaved = await waitFor(() => events.some((e) => e.type === 'deliberation.deliberation.saved' && e.tenantId === 'acme'));
  check('saved + pv.validated published', gotSaved && events.some((e) => e.type === 'deliberation.pv.validated'));

  // ==========================================================================
  banner('Deliberation plugin — E2E');
  const allPass = Object.values(results).every(Boolean);
  console.log(allPass ? '\nALL CHECKS PASSED ✅' : '\nSOME CHECKS FAILED ❌');
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
