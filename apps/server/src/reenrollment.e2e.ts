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
import { levelNumber, shiftLevel } from '@eduscola/contracts';
import students from '@eduscola/plugin-students';
import teachers from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import programsPlugin from '@eduscola/plugin-programs';
import * as jwt from 'jsonwebtoken';
import { v4 as uuid } from 'uuid';
import { GatewayModule } from '../../gateway/src/gateway.module';

/**
 * Re-enrolment into the next level (Scolarité › Réinscriptions, feedback #677).
 *
 * Over the real HTTP path: the preview says where each student goes (class
 * level + 1 in the same filière, bounded by the programme's length, into the
 * ONE matching class of the target year), the batch route enrols exactly the
 * `ready` students, and the options (target filière, same level, a typed
 * level) change the plan as documented in contracts/reenrollment.ts.
 *
 * Runs on the shared `acme` tenant with its own marked rows (codes, names and
 * emails carrying RUN), removed in `finally`.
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the re-enrollment e2e');

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const bus = app.get(EventBus);
  const db = app.get(Database);

  await migrations.runControlPlane();
  if (!(await repo.getTenant('acme'))) await provisioning.provisionTenant('acme', 'Acme Institute');
  const plugins = [students, teachers, coursesPlugin, classesPlugin, programsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const p of plugins) {
    await repo.grantEntitlement('acme', p.manifest.entitlement);
    await runtime.enableForTenant('acme', p.manifest.id);
  }

  const RUN = `re${Date.now().toString(36)}`;
  // Real year ids are numeric (contracts/year-schema.ts isYearId); these two are far above any real one.
  const base = 900000 + Math.floor(Math.random() * 90000) * 2;
  const Y1 = String(base);
  const Y2 = String(base + 1);
  const studentIds: string[] = [];
  const classIds: string[] = [];
  const programIds: string[] = [];

  const rpc = async (targetPlugin: string, operation: string, payload: Record<string, unknown>) => {
    const res = await bus.request({ targetPlugin, operation, version: 1, tenantId: 'acme', source: 'e2e', correlationId: uuid(), payload });
    if (!res.ok) throw new Error(`${targetPlugin}.${operation}: ${res.error?.message}`);
    return res.payload as any;
  };
  const program = async (name: string, durationYears: number) => {
    const p = (await rpc('programs', 'create', { name: `${name} ${RUN}`, code: `${name}-${RUN}`, durationYears, academicYearId: Y1 })).program;
    programIds.push(String(p.id));
    return String(p.id);
  };
  const klass = async (name: string, programId: string, level: string, academicYearId: string) => {
    const c = (await rpc('classes', 'create', {
      name: `E2E ${RUN} ${name}`, capacity: 30, programId, level, academicYearId, startDate: '2026-09-01', endDate: '2027-06-30',
    })).class;
    classIds.push(String(c.id));
    return String(c.id);
  };
  const student = async (tag: string, fields: { programId: string | null; classId: string | null; year: string | null }) => {
    const s = (await rpc('students', 'create', { name: `Stu ${tag} ${RUN}`, email: `${tag}.${RUN}@reenroll.e2e.test`, academicYearId: Y1 })).student;
    const id = String(s.id);
    studentIds.push(id);
    await db.tenantQueryForTenant('acme', 'UPDATE students__student SET program_id = $2, class_id = $3, year = $4, status = $5 WHERE id = $1', [
      id, fields.programId, fields.classId, fields.year, 'registered',
    ]);
    return id;
  };

  const admin = jwt.sign({ userId: 'e2e-acme-admin', email: 'admin@acme.e2e.test', tenantId: 'acme', role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const teacherTok = jwt.sign({ userId: 'e2e-acme-teacher', email: 'teacher@acme.e2e.test', tenantId: 'acme', role: 'Teacher' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const PORT = Number(process.env.E2E_REENROLL_PORT ?? 4097);
  await app.listen(PORT);
  const send = async (method: string, path: string, tok: string, body?: unknown) => {
    const r = await fetch(`http://localhost:${PORT}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };

  try {
    banner('1. The level rule (contracts/reenrollment.ts)');
    check('next level keeps the school\'s format: L1→L2, 1A→2A, 1→2',
      shiftLevel('L1', 1) === 'L2' && shiftLevel('1A', 1) === '2A' && shiftLevel('1', 1) === '2');
    check('a label with no level number (an academic year "2024-2025", empty) has none',
      levelNumber('2024-2025') === null && levelNumber('') === null && levelNumber(null) === null);
    check('L2 and 2A are the same year number', levelNumber('L2') === 2 && levelNumber('2A') === 2);

    // --- fixtures ----------------------------------------------------------
    const ING = await program('ING', 3);
    const PREPA = await program('PREPA', 2);
    const GLSI = await program('GLSI', 3);
    const ing1 = await klass('ING 1A', ING, '1A', Y1);
    const ing3 = await klass('ING 3A', ING, '3A', Y1);
    const prepa2 = await klass('PREPA 2', PREPA, '2', Y1);
    const ing2Target = await klass('ING 2A', ING, '2A', Y2);
    await klass('GLSI 2A G1', GLSI, '2A', Y2);
    await klass('GLSI 2A G2', GLSI, '2A', Y2);

    const a = await student('a', { programId: ING, classId: ing1, year: null }); // ING 1A → ING 2A, one class
    const b = await student('b', { programId: ING, classId: ing3, year: null }); // ING 3A → final year
    const c = await student('c', { programId: ING, classId: null, year: '2' }); // no class, own level 2 → 3, no class yet
    const d = await student('d', { programId: ING, classId: null, year: '2024-2025' }); // nothing to step up from
    const e = await student('e', { programId: PREPA, classId: prepa2, year: null }); // PREPA 2 of 2 → final year

    banner('2. Preview: next level by default');
    const preview = await send('POST', '/students/re-enroll/preview', admin, { studentIds: [a, b, c, d, e], targetAcademicYearId: Y2 });
    const items = new Map<string, any>((preview.body.items ?? []).map((i: any) => [i.studentId, i]));
    const pa = items.get(a);
    check('preview → 200 with one item per student, in order', preview.ok && preview.body.items?.length === 5 && preview.body.items[0].studentId === a);
    check('ING 1A → ING 2A, placed in the one matching class of the target year',
      pa?.status === 'ready' && pa.from.level === '1A' && pa.to.level === '2A' && pa.to.programId === ING && pa.to.classId === ing2Target && pa.to.matchingClasses === 1 && pa.to.isRedoublant === false);
    check('the plan names the programme and the class on both sides',
      pa?.from.programName === `ING ${RUN}` && pa?.from.className === `E2E ${RUN} ING 1A` && pa?.to.className === `E2E ${RUN} ING 2A`);
    check('ING 3A of a 3-year programme → final year, not moved', items.get(b)?.status === 'final_year' && items.get(b)?.to === null);
    check('no class: the student\'s own level "2" is used → 3, no class to place in yet',
      items.get(c)?.status === 'ready' && items.get(c)?.to.level === '3' && items.get(c)?.to.classId === null && items.get(c)?.to.matchingClasses === 0);
    check('an academic-year label is not a level → unknown_level', items.get(d)?.status === 'unknown_level');
    check('PREPA 2 of a 2-year programme → final year', items.get(e)?.status === 'final_year');

    banner('3. Preview options: target filière, same level, typed level');
    const toGlsi = (await send('POST', '/students/re-enroll/preview', admin, { studentIds: [a], targetAcademicYearId: Y2, programId: GLSI })).body.items?.[0];
    check('a target filière (common core → specialisation) keeps the +1 rule: GLSI 2A',
      toGlsi?.status === 'ready' && toGlsi.to.programId === GLSI && toGlsi.to.level === '2A' && toGlsi.to.programName === `GLSI ${RUN}`);
    check('two GLSI 2A groups match → no class chosen, left for Affectation aux classes', toGlsi?.to.classId === null && toGlsi?.to.matchingClasses === 2);
    const same = (await send('POST', '/students/re-enroll/preview', admin, { studentIds: [a], targetAcademicYearId: Y2, levelMode: 'same' })).body.items?.[0];
    check('same level = repeating: ING 1A, flagged as repeating', same?.status === 'ready' && same.to.level === '1A' && same.to.isRedoublant === true);
    const typed = (await send('POST', '/students/re-enroll/preview', admin, { studentIds: [e], targetAcademicYearId: Y2, programId: ING, levelMode: 'custom', level: '1A' })).body.items?.[0];
    check('a typed level (preparatory cycle → engineering 1st year) is used as is, even from a final year',
      typed?.status === 'ready' && typed.to.programId === ING && typed.to.level === '1A' && typed.to.isRedoublant === false);
    const noLevel = await send('POST', '/students/re-enroll/preview', admin, { studentIds: [a], targetAcademicYearId: Y2, levelMode: 'custom' });
    check('custom without a level → 400', noLevel.status === 400);
    const empty = await send('POST', '/students/re-enroll/preview', admin, { studentIds: [], targetAcademicYearId: Y2 });
    check('no students → 400', empty.status === 400);
    const asTeacher = await send('POST', '/students/re-enroll/preview', teacherTok, { studentIds: [a], targetAcademicYearId: Y2 });
    check('a Teacher may not preview re-enrolments (Admin/Manager only)', asTeacher.status === 403);

    banner('4. Re-enrol: only the ready students move, at the planned level');
    const run = await send('POST', '/students/re-enroll', admin, { studentIds: [a, b, c, d], targetAcademicYearId: Y2 });
    if (!run.ok || run.body.failed) console.log('re-enroll response:', JSON.stringify(run.body));
    check('batch → 2 re-enrolled, 2 skipped with their reason, 0 failed',
      run.ok && run.body.succeeded === 2 && run.body.skipped === 2 && run.body.failed === 0
      && run.body.results.find((r: any) => r.id === b)?.skipped === 'final_year'
      && run.body.results.find((r: any) => r.id === d)?.skipped === 'unknown_level');
    const rows = await db.tenantQueryForTenant<{ id: string; previous_student_id: string; program_id: string; class_id: string | null; year: string | null; is_redoublant: boolean; academic_year_id: string }>(
      'acme',
      'SELECT id::text AS id, previous_student_id::text AS previous_student_id, program_id, class_id, year, is_redoublant, academic_year_id FROM students__student WHERE previous_student_id::text = ANY($1::text[])',
      [[a, b, c, d]],
    );
    for (const r of rows) studentIds.push(r.id);
    const newA = rows.find((r) => r.previous_student_id === a);
    const newC = rows.find((r) => r.previous_student_id === c);
    check('exactly two new rows, both in the target year', rows.length === 2 && rows.every((r) => r.academic_year_id === Y2));
    check('the new row of a: ING, level 2A, in the ING 2A class, not repeating',
      newA?.program_id === ING && newA?.year === '2A' && newA?.class_id === ing2Target && newA?.is_redoublant === false);
    check('the new row of c: level 3 and no class (none matches yet)', newC?.year === '3' && newC?.class_id === null);
    const roster = await db.tenantQueryForTenant<{ c: number }>('acme', 'SELECT count(*)::int AS c FROM classes__class_student WHERE class_id = $1 AND student_id::text = $2', [ing2Target, newA?.id ?? '']);
    check('the new row is on the ING 2A roster', roster[0]?.c === 1);
    const old = await db.tenantQueryForTenant<{ class_id: string | null; academic_year_id: string }>('acme', 'SELECT class_id, academic_year_id FROM students__student WHERE id::text = $1', [a]);
    check('last year\'s row keeps its class and year (history)', old[0]?.class_id === ing1 && old[0]?.academic_year_id === Y1);

    const again = await send('POST', '/students/re-enroll/preview', admin, { studentIds: [a], targetAcademicYearId: Y2 });
    check('after re-enrolment the student shows as already enrolled in that year', again.body.items?.[0]?.status === 'already_enrolled');
    const rerun = await send('POST', '/students/re-enroll', admin, { studentIds: [a], targetAcademicYearId: Y2 });
    check('re-running skips them instead of failing', rerun.ok && rerun.body.succeeded === 0 && rerun.body.skipped === 1 && rerun.body.failed === 0);
  } finally {
    // Remove only this run's rows (acme is shared by several suites).
    if (studentIds.length) {
      await db.tenantQueryForTenant('acme', 'DELETE FROM classes__class_student WHERE student_id::text = ANY($1::text[])', [studentIds]);
      await db.tenantQueryForTenant('acme', 'DELETE FROM students__enrollment WHERE student_id::text = ANY($1::text[])', [studentIds]);
      const persons = await db.tenantQueryForTenant<{ person_id: string | null }>('acme', 'SELECT person_id::text AS person_id FROM students__student WHERE id::text = ANY($1::text[])', [studentIds]);
      await db.tenantQueryForTenant('acme', 'DELETE FROM students__student WHERE id::text = ANY($1::text[])', [studentIds]);
      const personIds = persons.map((p) => p.person_id).filter((v): v is string => !!v);
      if (personIds.length) {
        await db.tenantQueryForTenant('acme', 'DELETE FROM students__person WHERE id::text = ANY($1::text[]) AND NOT EXISTS (SELECT 1 FROM students__student s WHERE s.person_id = students__person.id)', [personIds]);
      }
    }
    if (classIds.length) {
      await db.tenantQueryForTenant('acme', 'DELETE FROM classes__class_student WHERE class_id::text = ANY($1::text[])', [classIds]);
      await db.tenantQueryForTenant('acme', 'DELETE FROM classes__class WHERE id::text = ANY($1::text[])', [classIds]);
    }
    if (programIds.length) await db.tenantQueryForTenant('acme', 'DELETE FROM programs__program WHERE id::text = ANY($1::text[])', [programIds]);
  }

  banner('Re-enrollment into the next level — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ RE-ENROLLMENT E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
