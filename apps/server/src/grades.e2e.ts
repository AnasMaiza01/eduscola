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
import { computeGradeAverages, eventSubscriptionSubject, EventEnvelope, normalizeModuleRegime, parseCcRegimeFormula } from '@eduscola/contracts';
import students from '@eduscola/plugin-students';
import teachers from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import gradesPlugin from '@eduscola/plugin-grades';
import programsPlugin from '@eduscola/plugin-programs';
import modulesPlugin from '@eduscola/plugin-modules';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Grades end-to-end suite (Phase 5).
 *
 * The deepest cross-module resolution: each grade resolves its class name AND
 * course name (via Classes → Courses), its student name, and its teacher name —
 * all over the bus. Also exercises bulk entry, by-class / by-student lookups,
 * tenant isolation, and auth, over the real HTTP path.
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the grades e2e');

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
  const plugins = [students, teachers, coursesPlugin, classesPlugin, gradesPlugin, programsPlugin, modulesPlugin];
  for (const p of plugins) await runtime.register(p);
  // Subscription: these suites exercise Professional/Enterprise features — upgrade the tenants.
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of ['grades__grade', 'classes__class_student', 'classes__class', 'courses__course', 'teachers__teacher', 'students__student']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const events: EventEnvelope[] = [];
  for (const type of ['grades.grade.created', 'grades.grade.updated', 'grades.grade.deleted']) {
    await bus.subscribe(eventSubscriptionSubject(type, 1), async (env) => {
      events.push(env);
    });
  }

  const token = (tenantId: string) =>
    jwt.sign({ userId: `e2e-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId }, secret, {
      algorithm: 'HS256',
      expiresIn: 3600,
    });
  const acme = token('acme');
  const globex = token('globex');

  const PORT = Number(process.env.E2E_GRADES_PORT ?? 4093);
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

  // --- prerequisites in acme -------------------------------------------------
  const teacher = (await send('POST', '/teachers', acme, { name: 'Ada Lovelace', email: 'ada@acme.test' })).body.teacher;
  const course = (await send('POST', '/courses', acme, { name: 'Algorithms', code: 'CS101', credits: 3 })).body.course;
  const klass = (await send('POST', '/classes', acme, {
    courseId: course.id,
    teacherId: teacher.id,
    name: 'CS101 Fall',
    startDate: '2026-09-01',
    endDate: '2026-12-15',
    room: 'A-101',
    capacity: 40,
  })).body.class;
  const stu: any[] = [];
  for (let i = 1; i <= 5; i++) {
    stu.push((await send('POST', '/students', acme, { gender: 'F', name: `Stu ${i}`, email: `s${i}@acme.test` })).body.student);
  }

  // ==========================================================================
  banner('0. Averages — a missing mark counts as 0 (feedback #550)');
  {
    const w = { cc: 30, tp: 0, ds: 0, exam: 70 };
    const lone = computeGradeAverages([{ value: 10, coefficient: 1, category: 'cc' }], w);
    check('a lone CC of 10 under CC 30 % / Examen 70 % → Moyenne SP 3 (not 10)', lone.principale === 3 && lone.final === 3);
    const both = computeGradeAverages([{ value: 10, coefficient: 1, category: 'cc' }, { value: 15, coefficient: 1, category: 'exam' }], w);
    check('CC 10 + exam 15 → 13.5 (the formula, unchanged)', both.principale === 13.5);
    const retake = computeGradeAverages([{ value: 10, coefficient: 1, category: 'cc' }, { value: 12, coefficient: 1, category: 'rattrapage' }], w);
    check('no exam but a retake of 12 → SP 3, finale 11.4 (the retake fills the exam)', retake.principale === 3 && Math.abs((retake.final ?? 0) - 11.4) < 1e-9);
    const none = computeGradeAverages([], w);
    check('no mark at all → null (ungraded, not 0)', none.principale === null && none.final === null);
    const dsOnly = computeGradeAverages([{ value: 12, coefficient: 1, category: 'ds' }], w);
    check('a mark only in an unweighted component → null', dsOnly.principale === null);
  }

  banner('0b. Contrôle Continu subject — CC + DS, weighted by its written rule (feedback #549)');
  {
    const ing = parseCcRegimeFormula('=50%Note1 + 50%Note2');
    const lmd = parseCcRegimeFormula('=20%Note CC+80%Notes Evaluations ecrits');
    check('"=50%Note1 + 50%Note2" → CC 50 / DS 50', ing?.cc === 50 && ing?.ds === 50);
    check('"=20%Note CC+80%Notes Evaluations ecrits" → CC 20 / DS 80', lmd?.cc === 20 && lmd?.ds === 80);
    check('an unreadable rule → null (caller falls back to 50/50)', parseCcRegimeFormula('moyenne des notes') === null && parseCcRegimeFormula('=50%A + 30%B') === null);
    const w = { cc: 20, tp: 0, ds: 80, exam: 0 };
    const both = computeGradeAverages([{ value: 14, coefficient: 1, category: 'cc' }, { value: 10, coefficient: 1, category: 'ds' }], w);
    check('CC 14 + DS 10 under CC 20 / DS 80 → 10.8', Math.abs((both.final ?? 0) - 10.8) < 1e-9 && both.final === both.principale);
    const ccOnly = computeGradeAverages([{ value: 14, coefficient: 1, category: 'cc' }], w);
    check('CC 14 alone (DS missing = 0) → 2.8', Math.abs((ccOnly.final ?? 0) - 2.8) < 1e-9);
  }

  banner('1. CRUD + deep cross-module resolution (acme)');
  const created = await send('POST', '/grades', acme, {
    classId: klass.id,
    studentId: stu[0].id,
    value: 15.5,
    type: 'exam',
    coefficient: 2,
    teacherId: teacher.id,
  });
  const grade = created.body.grade;
  const gid = grade?.id ?? '';
  check('create → 2xx, value+coefficient are numbers', created.ok && grade.value === 15.5 && typeof grade.value === 'number' && grade.coefficient === 2);
  check(
    'create resolved class_name, course_name, student_name, teacher_name over the bus',
    grade.class_name === 'CS101 Fall' && grade.course_name === 'Algorithms' && grade.student_name === 'Stu 1' && grade.teacher_name === 'Ada Lovelace',
  );

  const listed = (await send('GET', '/grades', acme)).body.grades as any[];
  check('list includes the grade (fully resolved)', listed.some((g) => g.id === gid && g.student_name === 'Stu 1'));

  const got = await send('GET', `/grades/${gid}`, acme);
  check('getById → 200 + resolved grade', got.status === 200 && got.body.grade.course_name === 'Algorithms');

  const upd = await send('PATCH', `/grades/${gid}`, acme, { value: 18 });
  check('update value → reflected, names still resolved', upd.ok && upd.body.grade.value === 18 && upd.body.grade.student_name === 'Stu 1');

  check('delete → 2xx', (await send('DELETE', `/grades/${gid}`, acme)).ok);
  check('getById after delete → 404', (await send('GET', `/grades/${gid}`, acme)).status === 404);

  // ==========================================================================
  banner('2. Bulk create (5 grades for a class at once)');
  const bulk = await send('POST', '/grades/bulk', acme, {
    classId: klass.id,
    type: 'CC',
    teacherId: teacher.id,
    grades: stu.map((s, i) => ({ studentId: s.id, value: 10 + i, coefficient: 1 })),
  });
  check('bulk → count 5 + resolved grades returned', bulk.ok && bulk.body.count === 5 && (bulk.body.grades as any[]).length === 5 && bulk.body.grades[0].class_name === 'CS101 Fall');

  // ==========================================================================
  banner('3. getByClass / getByStudent');
  const byClass = (await send('GET', `/grades/class/${klass.id}`, acme)).body.grades as any[];
  check('getByClass returns all 5 class grades, fully resolved', byClass.length === 5 && byClass.every((g) => g.course_name === 'Algorithms'));
  const byStudent = (await send('GET', `/grades/student/${stu[0].id}`, acme)).body.grades as any[];
  check('getByStudent returns that student\'s grade(s)', byStudent.length === 1 && byStudent[0].student_name === 'Stu 1');

  // A class takes many subjects: bulk entry names the SUBJECT graded (#439).
  const dbCourse = (await send('POST', '/courses', acme, { name: 'Databases', code: 'CS202', credits: 3 })).body.course;
  const perSubject = await send('POST', '/grades/bulk', acme, {
    classId: klass.id, courseId: String(dbCourse.id), type: 'exam', grades: [{ studentId: stu[0].id, value: 14 }],
  });
  const subjectGrade = (perSubject.body.grades as any[] | undefined)?.[0];
  check('bulk with courseId stores THAT subject, not the class course', perSubject.ok && String(subjectGrade?.course_id) === String(dbCourse.id));
  check('…and reads its name back from the grade\'s own subject', subjectGrade?.course_name === 'Databases');
  check('bulk WITHOUT courseId still falls back to the class course', byClass.every((g) => String(g.course_id) === String(course.id)));
  await send('DELETE', `/grades/${subjectGrade?.id}`, acme); // keep the later counts intact

  // ==========================================================================
  banner('4. Tenant isolation (acme ↔ globex)');
  const gTeacher = (await send('POST', '/teachers', globex, { name: 'Grace', email: 'grace@globex.test' })).body.teacher;
  const gCourse = (await send('POST', '/courses', globex, { name: 'GX', code: 'G1', credits: 1 })).body.course;
  const gClass = (await send('POST', '/classes', globex, {
    courseId: gCourse.id,
    teacherId: gTeacher.id,
    name: 'GX Class',
    startDate: '2026-09-01',
    endDate: '2026-12-15',
    room: 'G-1',
    capacity: 10,
  })).body.class;
  const gStudent = (await send('POST', '/students', globex, { gender: 'F', name: 'Globex Stu', email: 'gs@globex.test' })).body.student;
  // 19, not 99 — grades are 0-20 (gradeValueSchema); this check is about
  // cross-tenant isolation, not the value itself.
  await send('POST', '/grades', globex, { classId: gClass.id, studentId: gStudent.id, value: 19 });
  const acmeGradeCount = ((await send('GET', '/grades', acme)).body.grades as any[]).length;
  const globexGrades = (await send('GET', '/grades', globex)).body.grades as any[];
  check(
    'each tenant sees only its own grades',
    acmeGradeCount === 5 && globexGrades.length === 1 && globexGrades[0].value === 19 && !globexGrades.some((g) => g.student_name === 'Stu 1'),
  );
  const acmeDb = Number((await db.tenantQueryForTenant<{ c: string }>('acme', 'SELECT count(*)::int AS c FROM grades__grade'))[0]?.c);
  const globexDb = Number((await db.tenantQueryForTenant<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM grades__grade'))[0]?.c);
  check('row counts isolated per schema (t_acme=7 incl. 2 soft-deleted, t_globex=1)', acmeDb === 7 && globexDb === 1);

  // ==========================================================================
  banner('5. Authentication (AuthGuard on every /grades route)');
  check('GET /grades without token → 401', (await send('GET', '/grades')).status === 401);
  check('POST /grades/bulk without token → 401', (await send('POST', '/grades/bulk', undefined, { classId: klass.id, grades: [] })).status === 401);
  check('GET /grades/class/:id with forged token → 401', (await send('GET', `/grades/class/${klass.id}`, `${acme}TAMPER`)).status === 401);

  // ==========================================================================
  banner('6. Events emitted on the backbone');
  const gotCreated = await waitFor(() => events.filter((e) => e.type === 'grades.grade.created' && e.tenantId === 'acme').length >= 6);
  check(
    'grade.created (×6: 1 single + 5 bulk), updated, deleted all published',
    gotCreated && events.some((e) => e.type === 'grades.grade.updated') && events.some((e) => e.type === 'grades.grade.deleted'),
  );

  // ==========================================================================
  banner('7. iteam fidelity — new grade fields + list filters');
  const rich = await send('POST', '/grades', acme, {
    classId: klass.id,
    studentId: stu[2].id,
    value: 13,
    category: 'cc',
    semester: 'S1',
    ccDetails: { ds1: 12, ds2: 14 },
    teacherId: teacher.id,
  });
  check(
    'create with category/semester/ccDetails → fields echoed back (course_id denormalized)',
    rich.ok && rich.body.grade.category === 'cc' && rich.body.grade.semester === 'S1' && rich.body.grade.course_id === course.id && rich.body.grade.cc_details?.ds1 === 12,
  );
  const byCategory = (await send('GET', '/grades?category=cc&classId=' + klass.id, acme)).body.grades as any[];
  check('list filter category=cc + classId → only cc grades of that class', byCategory.every((g) => g.category === 'cc' && String(g.class_id) === String(klass.id)));
  const bySemester = (await send('GET', '/grades?semester=S1', acme)).body.grades as any[];
  check('list filter semester=S1 → only S1 grades', bySemester.length > 0 && bySemester.every((g) => g.semester === 'S1'));
  const updRich = await send('PATCH', `/grades/${rich.body.grade.id}`, acme, { validated: true, examAbsent: true, examAbsenceReason: 'sick' });
  check('update validated + exam absence flags', updRich.ok && updRich.body.grade.validated === true && updRich.body.grade.exam_absent === true && updRich.body.grade.exam_absence_reason === 'sick');

  // ==========================================================================
  banner('8. Averages — weighted formula + rattrapage replacement');
  const mathTeacher = (await send('POST', '/teachers', acme, { name: 'Évariste Galois', email: 'galois@acme.test' })).body.teacher;
  const analysis = (await send('POST', '/courses', acme, { name: 'Analysis', code: 'MA101', credits: 6 })).body.course;
  const mathClass = (await send('POST', '/classes', acme, {
    courseId: analysis.id,
    teacherId: mathTeacher.id,
    name: 'MA101 Analysis',
    startDate: '2026-09-01',
    endDate: '2026-12-15',
    room: 'A-201',
    capacity: 40,
  })).body.class;
  // Enrollment is separate from grading — the class-average roster comes from
  // the classes plugin, so both students must be ENROLLED to appear.
  await send('POST', `/classes/${mathClass.id}/students`, acme, { studentId: stu[1].id });
  await send('POST', `/classes/${mathClass.id}/students`, acme, { studentId: stu[2].id });
  // stu[1]: CC 12 + 16 (mean 14), exam 8 → final (CC_40_EX_60) = 0.4·14 + 0.6·8 = 10.4.
  await send('POST', '/grades', acme, { classId: mathClass.id, studentId: stu[1].id, value: 12, category: 'cc', semester: 'S1' });
  await send('POST', '/grades', acme, { classId: mathClass.id, studentId: stu[1].id, value: 16, category: 'cc', semester: 'S1' });
  await send('POST', '/grades', acme, { classId: mathClass.id, studentId: stu[1].id, value: 8, category: 'exam', coefficient: 2, semester: 'S1' });
  const av1 = (await send('POST', '/grades/averages/student', acme, { studentId: stu[1].id, semester: 'S1' })).body.averages;
  const mathRow = (av1?.perClass ?? []).find((r: any) => String(r.classId) === String(mathClass.id));
  check('averages: cc=14, exam=8, final=10.4 (CC_40_EX_60)', mathRow && mathRow.ccAverage === 14 && mathRow.examAverage === 8 && mathRow.finalAverage === 10.4 && mathRow.formula === 'CC_40_EX_60');
  check('averages: semester filter returns a semesterAverage', av1?.semesterAverage === 10.4);
  // Rattrapage 14 (> exam 8) replaces the exam component → final 14.
  await send('POST', '/grades', acme, { classId: mathClass.id, studentId: stu[1].id, value: 14, category: 'rattrapage', semester: 'S2' });
  const av2 = (await send('POST', '/grades/averages/student', acme, { studentId: stu[1].id })).body.averages;
  const mathRow2 = (av2?.perClass ?? []).find((r: any) => String(r.classId) === String(mathClass.id));
  check('rattrapage 14 replaces exam 8 when better → final 14', mathRow2 && mathRow2.rattrapageAverage === 14 && mathRow2.examAverage === 8 && mathRow2.finalAverage === 14);
  const clsAvg = (await send('POST', `/grades/class/${mathClass.id}/averages`, acme, {})).body.classAverage;
  check(
    'class average: roster-driven, ungraded student null, mean of non-null finals = 14',
    clsAvg?.students?.length === 2 &&
      clsAvg?.students?.some((s: any) => String(s.studentId) === String(stu[2].id) && s.finalAverage === null) &&
      clsAvg?.classAverage === 14,
  );

  // The complete subject sheet behind Saisie des notes and its printout (feedback #526): the
  // Moyenne SP is the formula before the retake, the Moyenne finale after it.
  const sheet = (await send('GET', `/grades/subject-sheet?classId=${mathClass.id}&courseId=${analysis.id}`, acme)).body.sheet;
  const sheetRow = (sheet?.students ?? []).find((r: any) => String(r.studentId) === String(stu[1].id));
  check('subject sheet: Moyenne SP 10.4, rattrapage 14, Moyenne finale 14', sheetRow?.principale === 10.4 && sheetRow?.rattrapage === 14 && sheetRow?.final === 14);
  const otherYear = (await send('GET', `/grades/subject-sheet?classId=${mathClass.id}&courseId=${analysis.id}&academicYearId=999999999`, acme)).body.sheet;
  check('subject sheet honours academicYearId (no marks in an unrelated year)', (otherYear?.students ?? []).every((r: any) => r.principale === null && r.final === null));
  const pdfRes = await fetch(`${B}/documents/pdf/class-grade-sheet?classId=${mathClass.id}&courseId=${analysis.id}&academicYearId=999999999`, { headers: { Authorization: `Bearer ${acme}` } });
  check('class-grade-sheet PDF accepts academicYearId → 200 application/pdf', pdfRes.status === 200 && (pdfRes.headers.get('content-type') ?? '').includes('application/pdf'));

  // ==========================================================================
  banner('8b. Projet subject — one mark that counts 100 % (projet semestriel / annuel)');
  {
    check("régime 'P' / 'projet' → 'P'; 'MX/CC/P' stays unrecognised", normalizeModuleRegime('P') === 'P' && normalizeModuleRegime('Projet') === 'P' && normalizeModuleRegime('MX/CC/P') === null);
    const tag = Date.now().toString(36);
    const program = (await send('POST', '/programs', acme, { name: 'Projet E2E', code: `PRJ-${tag}`, gradeFormula: 'CC_10_DS_30_EX_60' })).body.program;
    const mod = (await send('POST', '/modules', acme, { programId: String(program.id), name: 'Projet semestriel', code: `PRJ-M-${tag}`, semester: 1, regime: 'P' })).body.module;
    const projCourse = (await send('POST', '/courses', acme, { name: 'Projet semestriel', code: `PRJ-C-${tag}`, credits: 4, moduleId: String(mod.id) })).body.course;
    const projClass = (await send('POST', '/classes', acme, {
      courseId: projCourse.id, teacherId: mathTeacher.id, name: 'Projet E2E', startDate: '2026-09-01', endDate: '2026-12-15', room: 'A-301', capacity: 40,
    })).body.class;
    await send('POST', `/classes/${projClass.id}/students`, acme, { studentId: stu[3].id });
    await send('POST', `/classes/${projClass.id}/students`, acme, { studentId: stu[4].id });
    // stu[3]: project 15, plus a stray DS 4 and retake 2 that a Projet subject must ignore.
    await send('POST', '/grades', acme, { classId: projClass.id, studentId: stu[3].id, value: 15, category: 'project' });
    await send('POST', '/grades', acme, { classId: projClass.id, studentId: stu[3].id, value: 4, category: 'ds' });
    await send('POST', '/grades', acme, { classId: projClass.id, studentId: stu[3].id, value: 2, category: 'rattrapage' });
    const ps = (await send('GET', `/grades/subject-sheet?classId=${projClass.id}&courseId=${projCourse.id}`, acme)).body.sheet;
    const row3 = (ps?.students ?? []).find((r: any) => String(r.studentId) === String(stu[3].id));
    const row4 = (ps?.students ?? []).find((r: any) => String(r.studentId) === String(stu[4].id));
    check("subject sheet: regime 'P', weights 100 % on the one mark (the filière's Mixte formula is not used)", ps?.regime === 'P' && ps?.weights?.cc === 100 && ps?.weights?.ds === 0 && ps?.weights?.exam === 0);
    check('project 15 → Moyenne 15 (DS and retake ignored)', row3?.final === 15 && row3?.principale === 15);
    check('no project mark → null (ungraded, not 0)', row4 && row4.final === null);
    const projPdf = await fetch(`${B}/documents/pdf/class-grade-sheet?classId=${projClass.id}&courseId=${projCourse.id}`, { headers: { Authorization: `Bearer ${acme}` } });
    check('Projet class-grade-sheet PDF → 200 application/pdf', projPdf.status === 200 && (projPdf.headers.get('content-type') ?? '').includes('application/pdf'));
    check('a Projet subject refuses a formula → 400', (await send('PATCH', `/modules/${mod.id}`, acme, { gradeFormula: 'CC_40_EX_60' })).status === 400);
    await send('DELETE', `/modules/${mod.id}`, acme);
    await send('DELETE', `/programs/${program.id}`, acme);
  }

  // ==========================================================================
  banner('8c. PV mark — a jury PV\'s subject average carried over as-is (iTeam PV import)');
  {
    const tag = Date.now().toString(36);
    const program = (await send('POST', '/programs', acme, { name: 'PV E2E', code: `PV-${tag}`, gradeFormula: 'CC_10_DS_30_EX_60' })).body.program;
    const mod = (await send('POST', '/modules', acme, { programId: String(program.id), name: 'Analyse PV', code: `PV-M-${tag}`, semester: 1, regime: 'MX' })).body.module;
    const pvCourse = (await send('POST', '/courses', acme, { name: 'Analyse PV', code: `PV-C-${tag}`, credits: 4, moduleId: String(mod.id) })).body.course;
    const pvClass = (await send('POST', '/classes', acme, {
      courseId: pvCourse.id, teacherId: mathTeacher.id, name: 'PV E2E', startDate: '2026-09-01', endDate: '2026-12-15', room: 'A-302', capacity: 40,
    })).body.class;
    await send('POST', `/classes/${pvClass.id}/students`, acme, { studentId: stu[3].id });
    await send('POST', `/classes/${pvClass.id}/students`, acme, { studentId: stu[4].id });
    const bulk = await send('POST', '/grades/bulk', acme, { classId: pvClass.id, courseId: String(pvCourse.id), category: 'final', semester: 'S1', grades: [{ studentId: stu[3].id, value: 13.47 }] });
    check("bulk entry accepts category 'final'", bulk.ok && bulk.body.count === 1 && bulk.body.grades?.[0]?.category === 'final');
    // A stray exam mark must not move the jury's average.
    await send('POST', '/grades', acme, { classId: pvClass.id, courseId: String(pvCourse.id), studentId: stu[3].id, value: 2, category: 'exam' });
    const pv = (await send('GET', `/grades/subject-sheet?classId=${pvClass.id}&courseId=${pvCourse.id}`, acme)).body.sheet;
    const row3 = (pv?.students ?? []).find((r: any) => String(r.studentId) === String(stu[3].id));
    const row4 = (pv?.students ?? []).find((r: any) => String(r.studentId) === String(stu[4].id));
    check('PV mark 13.47 → Moyenne SP = Moyenne finale = 13.47 under a Mixte formula', row3?.principale === 13.47 && row3?.final === 13.47);
    check('no PV mark → null (ungraded)', row4 && row4.final === null);
    // A retake PV's average is recorded as the retake mark: the main-session average stays, the better one is final.
    const pvOnly = { value: 4.8, coefficient: 1, category: 'final' };
    const w603010 = { cc: 10, tp: 0, ds: 30, exam: 60 };
    const better = computeGradeAverages([pvOnly, { value: 13.2, coefficient: 1, category: 'rattrapage' }], w603010);
    check('PV mark 4.8 + retake 13.2 → Moyenne SP 4.8, Moyenne finale 13.2', better.principale === 4.8 && better.final === 13.2 && better.rattrapage === 13.2);
    const worse = computeGradeAverages([{ ...pvOnly, value: 9 }, { value: 7, coefficient: 1, category: 'rattrapage' }], w603010);
    check('PV mark 9 + a lower retake 7 → both averages stay 9', worse.principale === 9 && worse.final === 9);
    // The printed relevé's grid (feedback #700): one student's marks subject by subject, the same
    // figures as their row of the subject sheet, with where the subject sits in the programme.
    const marksRes = await bus.request({
      targetPlugin: 'grades', operation: 'getStudentSubjectMarks', version: 1, tenantId: 'acme', source: 'gateway', correlationId: `e2e-marks-${Date.now()}`,
      payload: { studentId: String(stu[3].id), classIds: [String(pvClass.id)] },
    });
    const marks = ((marksRes.payload as any)?.subjects ?? []) as any[];
    check(
      'student subject marks: one line for the class\'s subject, the subject sheet\'s own figures',
      marksRes.ok && marks.length === 1 && marks[0].courseName === 'Analyse PV' && marks[0].principale === 13.47 && marks[0].final === 13.47 && marks[0].exam === 2,
    );
    check('student subject marks: semester and module code come from the subject\'s module', marks[0]?.semester === 'S1' && marks[0]?.moduleCode === `PV-M-${tag}`);
    const noMarks = await bus.request({
      targetPlugin: 'grades', operation: 'getStudentSubjectMarks', version: 1, tenantId: 'acme', source: 'gateway', correlationId: `e2e-marks-${Date.now()}`,
      payload: { studentId: String(stu[4].id), classIds: [String(pvClass.id)] },
    });
    check('student subject marks: a student with no mark in those classes → no line', noMarks.ok && ((noMarks.payload as any)?.subjects ?? []).length === 0);
    await send('DELETE', `/modules/${mod.id}`, acme);
    await send('DELETE', `/programs/${program.id}`, acme);
  }

  // ==========================================================================
  banner('9. Publication — student-facing visibility gate');
  const pubBefore = (await send('GET', `/grades/publication?classId=${mathClass.id}`, acme)).body.publications as any[];
  check('publication before publish → published false', pubBefore?.[0]?.published === false);
  const pub = await send('POST', '/grades/publish', acme, { classId: mathClass.id, published: true });
  check('publish → published true + publishedAt set', pub.ok && pub.body.publication.published === true && !!pub.body.publication.publishedAt);
  // klass is NOT published, mathClass IS — publishedOnly must drop the former.
  const pubGrades = (await send('GET', `/grades/student/${stu[1].id}?publishedOnly=true`, acme)).body.grades as any[];
  check('getByStudent publishedOnly → only published class grades', pubGrades.length > 0 && pubGrades.every((g: any) => String(g.class_id) === String(mathClass.id)));
  const unpub = await send('POST', '/grades/publish', acme, { classId: mathClass.id, published: false });
  check('unpublish → published false + publishedAt cleared', unpub.ok && unpub.body.publication.published === false && unpub.body.publication.publishedAt === null);
  const pubGradesAfter = (await send('GET', `/grades/student/${stu[1].id}?publishedOnly=true`, acme)).body.grades as any[];
  check('publishedOnly after unpublish → empty for that student', pubGradesAfter.every((g: any) => String(g.class_id) !== String(mathClass.id)));

  // ==========================================================================
  banner('Grades plugin — Phase 5 E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ GRADES E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
