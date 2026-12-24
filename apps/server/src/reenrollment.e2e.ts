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
import { levelKey, levelNumber } from '@eduscola/contracts';
import students from '@eduscola/plugin-students';
import teachers from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import programsPlugin from '@eduscola/plugin-programs';
import * as jwt from 'jsonwebtoken';
import { v4 as uuid } from 'uuid';
import { GatewayModule } from '../../gateway/src/gateway.module';

/**
 * Re-enrolment at the CONFIGURED next level (Scolarité › Réinscriptions and
 * its level progression settings).
 *
 * Over the real HTTP path: the school configures where each level leads
 * (validated, all or nothing, one school never reaching another's), the
 * preview says where each student goes from those rules alone, the batch
 * route enrols exactly the `ready` students at what the preview showed, and
 * anything without a usable rule is blocked with its reason.
 *
 * Runs on the shared `acme` tenant with its own marked rows (codes, names and
 * emails carrying RUN), removed in `finally`. `globex` is the other school.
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
  if (!(await repo.getTenant('globex'))) await provisioning.provisionTenant('globex', 'Globex Academy');
  const plugins = [students, teachers, coursesPlugin, classesPlugin, programsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const tenant of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(tenant, p.manifest.entitlement);
      await runtime.enableForTenant(tenant, p.manifest.id);
    }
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
  const otherSchool = jwt.sign({ userId: 'e2e-globex-admin', email: 'admin@globex.e2e.test', tenantId: 'globex', role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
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
    banner('1. A level is identified by the school, not by its name');
    check('a label with no level number (an academic year "2024-2025", empty) is not a level',
      levelNumber('2024-2025') === null && levelNumber('') === null && levelNumber(null) === null);
    check('"1" and "1A" are different labels until the school says otherwise', levelKey('1') !== levelKey('1A') && levelKey(' 1a ') === levelKey('1A'));

    // --- fixtures ----------------------------------------------------------
    const ING = await program('ING', 3);
    const PREPA = await program('PREPA', 2);
    const GLSI = await program('GLSI', 3);
    const TMP = await program('TMP', 1);
    const ing1 = await klass('ING 1A', ING, '1A', Y1);
    const ing1bis = await klass('ING 1', ING, '1', Y1); // the same year, written another way
    const ing3 = await klass('ING 3A', ING, '3A', Y1);
    const prepa2 = await klass('PREPA 2', PREPA, '2', Y1);
    const ing2Target = await klass('ING 2A', ING, '2A', Y2);
    await klass('GLSI 2A G1', GLSI, '2A', Y2);
    await klass('GLSI 2A G2', GLSI, '2A', Y2);
    await klass('TMP T1', TMP, 'T1', Y2);

    const a = await student('a', { programId: ING, classId: ing1, year: null }); // ING 1A → ING 2A, one class
    const b = await student('b', { programId: ING, classId: ing3, year: null }); // ING 3A → end of curriculum
    const c = await student('c', { programId: ING, classId: null, year: '2' }); // own level "2": a label with no rule
    const d = await student('d', { programId: ING, classId: null, year: '2024-2025' }); // nothing to start from
    const e = await student('e', { programId: PREPA, classId: prepa2, year: null }); // PREPA 2 → ING 1A (another cycle)
    const f = await student('f', { programId: ING, classId: ing1bis, year: null }); // ING "1"

    const CONFIG = '/students/level-progressions';
    const mine = (list: any) => ((list.body.levels ?? []) as any[]).filter((l) => [ING, PREPA, GLSI, TMP].includes(l.programId));
    const find = (list: any[], programId: string, label: string) => list.find((l) => l.programId === programId && l.labels.includes(label));
    const ref = (programId: string, label: string) => ({ programId, label });

    banner('2. Configuration: who may, and what is refused');
    const first = await send('GET', CONFIG, admin);
    check('every class label is listed, not configured, and none has a level yet',
      first.ok && mine(first).length === 8 && mine(first).every((l) => l.id === null && l.status === 'unconfigured' && l.nextLevelId === null && l.end === false));
    check('a Teacher may neither read nor change the rules (Admin/Manager only)',
      (await send('GET', CONFIG, teacherTok)).status === 403
      && (await send('PUT', CONFIG, teacherTok, { rules: [{ source: ref(ING, '1A'), end: true }] })).status === 403
      && (await send('POST', `${CONFIG}/aliases`, teacherTok, { programId: ING, label: '1', levelId: '1' })).status === 403);
    check('without a session → 401', (await send('GET', CONFIG, 'nope')).status === 401);

    const saved = await send('PUT', CONFIG, admin, {
      rules: [
        { source: ref(ING, '1A'), target: ref(ING, '2A') },
        { source: ref(ING, '2A'), target: ref(ING, '3A') },
        { source: ref(ING, '3A'), end: true },
        { source: ref(PREPA, '2'), target: ref(ING, '1A') },
      ],
    });
    if (!saved.ok) console.log('save response:', JSON.stringify(saved.body));
    const conf = mine(await send('GET', CONFIG, admin));
    const l1A = find(conf, ING, '1A');
    const l2A = find(conf, ING, '2A');
    const l3A = find(conf, ING, '3A');
    check('four rules saved together: within a programme, to another cycle, and an end of curriculum',
      saved.ok && saved.body.saved === 4
      && l1A?.status === 'configured' && l1A.nextLevelId === l2A?.id
      && l2A?.nextLevelId === l3A?.id && l3A?.status === 'end' && l3A.end === true
      && find(conf, PREPA, '2')?.nextLevelId === l1A?.id);
    check('levels now have ids; labels without a rule still have none', !!l1A?.id && !!l2A?.id && find(conf, ING, '1')?.id === null && find(conf, GLSI, '2A')?.id === null);

    const refused = async (rules: unknown[]) => (await send('PUT', CONFIG, admin, { rules })).status;
    check('a level leading to itself → 400', (await refused([{ source: { levelId: l1A.id }, target: ref(ING, '1A') }])) === 400);
    check('a level that does not exist → 404; a label no class carries → 400; a programme that does not exist → 400',
      (await refused([{ source: { levelId: '999999999' }, end: true }])) === 404
      && (await refused([{ source: ref(ING, '9Z'), end: true }])) === 400
      && (await refused([{ source: ref('999999999', '1A'), end: true }])) === 400);
    check('end of curriculum AND a next level → 400; two rules for one level → 400',
      (await refused([{ source: { levelId: l3A.id }, end: true, target: { levelId: l1A.id } }])) === 400
      && (await refused([{ source: { levelId: l3A.id }, end: true }, { source: ref(ING, '3A'), target: { levelId: l1A.id } }])) === 400);
    const loop = await send('PUT', CONFIG, admin, { rules: [{ source: ref(GLSI, '2A'), end: true }, { source: { levelId: l3A.id }, target: { levelId: l1A.id } }] });
    const afterLoop = mine(await send('GET', CONFIG, admin));
    check('a loop (3A → 1A → 2A → 3A) → 400', loop.status === 400 && /lead back/.test(String(loop.body.message)));
    check('…and nothing of that request was kept (all or nothing)', find(afterLoop, GLSI, '2A')?.id === null && find(afterLoop, ING, '3A')?.end === true);

    banner('3. Another school');
    const foreign = await send('GET', CONFIG, otherSchool);
    check('the other school sees none of these levels', foreign.ok && mine(foreign).length === 0);
    check('…and cannot change one by its id (404) or by this school\'s programme (400)',
      (await send('PUT', CONFIG, otherSchool, { rules: [{ source: { levelId: l1A.id }, end: true }] })).status === 404
      && (await send('PUT', CONFIG, otherSchool, { rules: [{ source: ref(ING, '1A'), end: true }] })).status === 400
      && (await send('POST', `${CONFIG}/aliases`, otherSchool, { programId: ING, label: '1', levelId: l1A.id })).status === 404);
    check('the rule is untouched', find(mine(await send('GET', CONFIG, admin)), ING, '1A')?.status === 'configured');

    banner('4. Preview: the configured rule, nothing else');
    const preview = await send('POST', '/students/re-enroll/preview', admin, { studentIds: [a, b, c, d, e, f], targetAcademicYearId: Y2 });
    const items = new Map<string, any>((preview.body.items ?? []).map((i: any) => [i.studentId, i]));
    const pa = items.get(a);
    check('preview → 200 with one item per student, in order', preview.ok && preview.body.items?.length === 6 && preview.body.items[0].studentId === a);
    check('ING 1A → ING 2A, placed in the one matching class of the target year',
      pa?.status === 'ready' && pa.from.level === '1A' && pa.to.level === '2A' && pa.to.programId === ING && pa.to.classId === ing2Target && pa.to.matchingClasses === 1 && pa.to.isRedoublant === false);
    check('the plan names the programme and the class on both sides',
      pa?.from.programName === `ING ${RUN}` && pa?.from.className === `E2E ${RUN} ING 1A` && pa?.to.className === `E2E ${RUN} ING 2A`);
    check('ING 3A is the end of the curriculum → not moved', items.get(b)?.status === 'final_year' && items.get(b)?.to === null);
    check('own level "2" has no rule → missing_rule: "2" is not taken for "2A", and no +1 is guessed', items.get(c)?.status === 'missing_rule' && items.get(c)?.to === null);
    check('an academic-year label is not a level → unknown_level', items.get(d)?.status === 'unknown_level');
    check('PREPA 2 → ING 1A: another programme and cycle; no ING 1A class in the target year yet',
      items.get(e)?.status === 'ready' && items.get(e).to.programId === ING && items.get(e).to.level === '1A' && items.get(e).to.classId === null && items.get(e).to.matchingClasses === 0);
    check('the class labelled "1" has no rule of its own → missing_rule', items.get(f)?.status === 'missing_rule');

    banner('5. Aliases: the school says two labels are one level');
    check('a label can only name a level of its own programme → 400',
      (await send('POST', `${CONFIG}/aliases`, admin, { programId: PREPA, label: '2', levelId: l1A.id })).status === 400);
    const aliased = await send('POST', `${CONFIG}/aliases`, admin, { programId: ING, label: '1', levelId: l1A.id });
    const withAlias = find(mine(await send('GET', CONFIG, admin)), ING, '1A');
    check('"1" attached to the level of "1A": one level, two labels', aliased.ok && withAlias?.labels.join(',') === '1A,1' && mine(await send('GET', CONFIG, admin)).length === 7);
    const pf = (await send('POST', '/students/re-enroll/preview', admin, { studentIds: [f], targetAcademicYearId: Y2 })).body.items?.[0];
    check('the student of class "1" now follows the same rule: ING 2A', pf?.status === 'ready' && pf.to.level === '2A' && pf.to.classId === ing2Target);
    check('a label that has its own rule is not merged away → 400',
      (await send('POST', `${CONFIG}/aliases`, admin, { programId: ING, label: '2A', levelId: l1A.id })).status === 400);
    const detached = await send('POST', `${CONFIG}/aliases/remove`, admin, { programId: ING, label: '1' });
    check('detached again: "1" is unconfigured, and a level keeps its last label (400)',
      detached.ok && find(mine(await send('GET', CONFIG, admin)), ING, '1')?.id === null
      && (await send('POST', `${CONFIG}/aliases/remove`, admin, { programId: ING, label: '1A' })).status === 400);

    banner('6. Options: target filière (checked), repeating');
    const toGlsi = (await send('POST', '/students/re-enroll/preview', admin, { studentIds: [a], targetAcademicYearId: Y2, programId: GLSI })).body.items?.[0];
    check('common core → specialisation: GLSI has the configured level 2A → GLSI 2A',
      toGlsi?.status === 'ready' && toGlsi.to.programId === GLSI && toGlsi.to.level === '2A' && toGlsi.to.programName === `GLSI ${RUN}`);
    check('two GLSI 2A groups match → no class chosen, left for Affectation aux classes', toGlsi?.to.classId === null && toGlsi?.to.matchingClasses === 2);
    const toPrepa = (await send('POST', '/students/re-enroll/preview', admin, { studentIds: [a], targetAcademicYearId: Y2, programId: PREPA })).body.items?.[0];
    check('a target filière without the configured level → program_conflict, not moved', toPrepa?.status === 'program_conflict' && toPrepa.to === null);
    const noRule = (await send('POST', '/students/re-enroll/preview', admin, { studentIds: [c], targetAcademicYearId: Y2, programId: GLSI })).body.items?.[0];
    check('a target filière never stands in for a missing rule', noRule?.status === 'missing_rule');
    const same = (await send('POST', '/students/re-enroll/preview', admin, { studentIds: [a, b], targetAcademicYearId: Y2, levelMode: 'same' })).body.items;
    check('repeating: same level and programme, flagged, even at the end of the curriculum',
      same?.[0]?.status === 'ready' && same[0].to.level === '1A' && same[0].to.programId === ING && same[0].to.isRedoublant === true
      && same?.[1]?.status === 'ready' && same[1].to.level === '3A' && same[1].to.isRedoublant === true);
    const typed = await send('POST', '/students/re-enroll/preview', admin, { studentIds: [e], targetAcademicYearId: Y2, programId: ING, levelMode: 'custom', level: '1A' });
    check('a typed level is no longer accepted → 400', typed.status === 400);
    const empty = await send('POST', '/students/re-enroll/preview', admin, { studentIds: [], targetAcademicYearId: Y2 });
    check('no students → 400', empty.status === 400);
    const asTeacher = await send('POST', '/students/re-enroll/preview', teacherTok, { studentIds: [a], targetAcademicYearId: Y2 });
    check('a Teacher may not preview re-enrolments (Admin/Manager only)', asTeacher.status === 403);

    banner('7. Re-enrol: exactly what the preview showed');
    const before = new Map<string, any>(((await send('POST', '/students/re-enroll/preview', admin, { studentIds: [a, b, c, d, e], targetAcademicYearId: Y2 })).body.items ?? []).map((i: any) => [i.studentId, i]));
    const run = await send('POST', '/students/re-enroll', admin, { studentIds: [a, b, c, d, e], targetAcademicYearId: Y2 });
    if (!run.ok || run.body.failed) console.log('re-enroll response:', JSON.stringify(run.body));
    check('batch → 2 re-enrolled, 3 skipped with their reason, 0 failed',
      run.ok && run.body.succeeded === 2 && run.body.skipped === 3 && run.body.failed === 0
      && run.body.results.find((r: any) => r.id === b)?.skipped === 'final_year'
      && run.body.results.find((r: any) => r.id === c)?.skipped === 'missing_rule'
      && run.body.results.find((r: any) => r.id === d)?.skipped === 'unknown_level');
    const rows = await db.tenantQueryForTenant<{ id: string; previous_student_id: string; program_id: string; class_id: string | null; year: string | null; is_redoublant: boolean; academic_year_id: string }>(
      'acme',
      'SELECT id::text AS id, previous_student_id::text AS previous_student_id, program_id, class_id, year, is_redoublant, academic_year_id FROM students__student WHERE previous_student_id::text = ANY($1::text[])',
      [[a, b, c, d, e, f]],
    );
    for (const r of rows) studentIds.push(r.id);
    const newA = rows.find((r) => r.previous_student_id === a);
    const newE = rows.find((r) => r.previous_student_id === e);
    check('exactly two new rows, both in the target year', rows.length === 2 && rows.every((r) => r.academic_year_id === Y2));
    check('the new row of a: ING, level 2A, in the ING 2A class, not repeating',
      newA?.program_id === ING && newA?.year === '2A' && newA?.class_id === ing2Target && newA?.is_redoublant === false);
    check('the new row of e: moved to ING, level 1A, no class (none matches yet)', newE?.program_id === ING && newE?.year === '1A' && newE?.class_id === null);
    check('every new row is what the preview said: programme, level, class',
      rows.every((r) => {
        const to = before.get(r.previous_student_id)?.to;
        return !!to && r.program_id === to.programId && r.year === to.level && (r.class_id ?? null) === (to.classId ?? null) && r.is_redoublant === to.isRedoublant;
      }));
    const roster = await db.tenantQueryForTenant<{ c: number }>('acme', 'SELECT count(*)::int AS c FROM classes__class_student WHERE class_id = $1 AND student_id::text = $2', [ing2Target, newA?.id ?? '']);
    check('the new row is on the ING 2A roster', roster[0]?.c === 1);
    const old = await db.tenantQueryForTenant<{ class_id: string | null; academic_year_id: string }>('acme', 'SELECT class_id, academic_year_id FROM students__student WHERE id::text = $1', [a]);
    check('last year\'s row keeps its class and year (history)', old[0]?.class_id === ing1 && old[0]?.academic_year_id === Y1);

    const again = await send('POST', '/students/re-enroll/preview', admin, { studentIds: [a], targetAcademicYearId: Y2 });
    check('after re-enrolment the student shows as already enrolled in that year', again.body.items?.[0]?.status === 'already_enrolled');
    const rerun = await send('POST', '/students/re-enroll', admin, { studentIds: [a], targetAcademicYearId: Y2 });
    check('re-running skips them instead of failing: no second row', rerun.ok && rerun.body.succeeded === 0 && rerun.body.skipped === 1 && rerun.body.failed === 0);

    banner('8. A rule whose destination disappears');
    const moved = await send('PUT', CONFIG, admin, { rules: [{ source: { levelId: l3A.id }, target: ref(TMP, 'T1') }] });
    const viaTmp = (await send('POST', '/students/re-enroll/preview', admin, { studentIds: [b], targetAcademicYearId: Y2 })).body.items?.[0];
    check('ING 3A → TMP T1 while the programme exists', moved.ok && viaTmp?.status === 'ready' && viaTmp.to.programId === TMP && viaTmp.to.level === 'T1');
    await rpc('programs', 'delete', { id: TMP });
    const gone = (await send('POST', '/students/re-enroll/preview', admin, { studentIds: [b], targetAcademicYearId: Y2 })).body.items?.[0];
    const goneRun = await send('POST', '/students/re-enroll', admin, { studentIds: [b], targetAcademicYearId: Y2 });
    check('the programme is deleted → invalid_rule in the preview, and skipped by the run',
      gone?.status === 'invalid_rule' && gone.to === null && goneRun.body.succeeded === 0 && goneRun.body.results?.[0]?.skipped === 'invalid_rule');
    check('the settings show that rule as unavailable', find(mine(await send('GET', CONFIG, admin)), ING, '3A')?.status === 'unavailable');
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
    if (programIds.length) {
      await db.tenantQueryForTenant('acme', 'DELETE FROM students__level_alias WHERE program_id = ANY($1::text[])', [programIds]);
      await db.tenantQueryForTenant('acme', 'DELETE FROM students__level WHERE program_id = ANY($1::text[])', [programIds]);
      await db.tenantQueryForTenant('acme', 'DELETE FROM programs__program WHERE id::text = ANY($1::text[])', [programIds]);
    }
  }

  banner('Re-enrollment at the configured next level — E2E');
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
