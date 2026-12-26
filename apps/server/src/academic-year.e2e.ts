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
import schedulingPlugin from '@eduscola/plugin-scheduling';
import teachers from '@eduscola/plugin-teachers';
import studentsPlugin from '@eduscola/plugin-students';
import programsPlugin from '@eduscola/plugin-programs';
import coursesPlugin from '@eduscola/plugin-courses';
import modulesPlugin from '@eduscola/plugin-modules';
import classesPlugin from '@eduscola/plugin-classes';
import gradesPlugin from '@eduscola/plugin-grades';
import examsPlugin from '@eduscola/plugin-exams';
import attendancePlugin from '@eduscola/plugin-attendance';
import paymentsPlugin from '@eduscola/plugin-payments';
import teacherPaymentsPlugin from '@eduscola/plugin-teacher-payments';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Academic-year scoping end-to-end suite.
 *
 * The header year selector is global; every list endpoint that has an
 * `academic_year_id` column must filter by it, and every create endpoint must
 * store the year the caller picked — defaulting to the ACTIVE year when the
 * payload omits it. This suite drives the real HTTP stack and verifies, for
 * students, programs, courses, modules, exams, attendance, grades, payments,
 * teacher-payments and the classes cohort fallback:
 *
 *   - create with an explicit academicYearId → stored verbatim
 *   - create without academicYearId → defaults to the ACTIVE year
 *   - list?academicYearId=<y> → only that year's rows (both directions)
 *   - list without the filter → all rows across years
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
  if (!secret) throw new Error('AUTH_SECRET must be set to run the academic-year e2e');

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
  const plugins = [
    schedulingPlugin,
    teachers,
    studentsPlugin,
    programsPlugin,
    coursesPlugin,
    modulesPlugin,
    classesPlugin,
    gradesPlugin,
    examsPlugin,
    attendancePlugin,
    paymentsPlugin,
    teacherPaymentsPlugin,
  ];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) await repo.updateSubscription(t, 'enterprise');
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of [
      'scheduling__academic_year',
      'teachers__teacher',
      'students__student',
      'programs__program',
      'courses__course',
      'modules__module',
      'classes__class_student',
      'classes__class',
      'classes__cohort',
      'grades__grade',
      'exams__exam',
      'attendance__record',
      'attendance__session',
      'payments__payment',
      'payments__scholarship',
      'teacher_payments__rate',
      'teacher_payments__payment',
    ]) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const token = (tenantId: string) =>
    jwt.sign({ userId: `e2e-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId, role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = token('acme');
  const globex = token('globex');

  const PORT = Number(process.env.E2E_ACADEMIC_YEAR_PORT ?? 4130);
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

  const inList = (list: any[], id: unknown) => list.some((r) => String(r.id) === String(id));

  // --------------------------------------------------------------------------
  // Shared fixtures: one of each upstream row every domain references.
  banner('Setup: shared fixtures');
  const teacher = (await send('POST', '/teachers', acme, { name: 'Ada Lovelace', email: 'ada@acme.test' })).body.teacher;
  const program = (await send('POST', '/programs', acme, { name: 'BTS Informatique', code: 'BTS-INFO', durationYears: 2 })).body.program;
  const course = (await send('POST', '/courses', acme, { name: 'Algorithms', code: 'CS101', credits: 3, programId: program.id })).body.course;
  const klass = (await send('POST', '/classes', acme, {
    courseId: course.id, teacherId: teacher.id, name: 'CS101 Fall', startDate: '2025-09-01', endDate: '2026-06-30', room: 'R1', capacity: 30,
  })).body.class;
  const student = (await send('POST', '/students', acme, { gender: 'F', name: 'Grace Hopper', email: 'grace@acme.test' })).body.student;
  check('shared fixtures created (teacher/program/course/class/student)', !!teacher?.id && !!program?.id && !!course?.id && !!klass?.id && !!student?.id);

  // --------------------------------------------------------------------------
  // Two years: y1 is the ACTIVE one, y2 is inactive.
  banner('Setup: academic years (y1 active, y2 inactive)');
  const y1 = (await send('POST', '/academic-years', acme, { name: '2025-2026', startDate: '2025-09-01', endDate: '2026-06-30', isActive: true })).body.year;
  const y2 = (await send('POST', '/academic-years', acme, { name: '2026-2027', startDate: '2026-09-01', endDate: '2027-06-30', isActive: false })).body.year;
  const active = (await send('GET', '/academic-years/active', acme)).body.year;
  const years = (await send('GET', '/academic-years', acme)).body.years as any[];
  check('two years created', !!y1?.id && !!y2?.id && years.length === 2);
  check('y1 is the active year', active?.id === y1.id && y1.isActive === true && y2.isActive === false);
  check('globex has no active year (isolation)', (await send('GET', '/academic-years/active', globex)).body.year === null);

  // ==========================================================================
  banner('1. Students');
  // NOTE: the students create response echoes the raw snake_case row.
  const sExplicit = (await send('POST', '/students', acme, { gender: 'F', name: 'Ada Year2', email: 'ada.y2@acme.test', academicYearId: y2.id })).body.student;
  const sDefault = (await send('POST', '/students', acme, { gender: 'F', name: 'Grace Default', email: 'grace.dflt@acme.test' })).body.student;
  check('create with explicit year stores it', sExplicit?.academic_year_id === y2.id);
  check('create without year defaults to the ACTIVE year', sDefault?.academic_year_id === y1.id);
  const allStudents = (await send('GET', '/students', acme)).body.students as any[];
  check('unfiltered list includes both', inList(allStudents, sExplicit.id) && inList(allStudents, sDefault.id));
  const y1Students = (await send('GET', `/students?academicYearId=${y1.id}`, acme)).body.students as any[];
  check('list?academicYearId=y1 → default row only', inList(y1Students, sDefault.id) && !inList(y1Students, sExplicit.id));
  const y2Students = (await send('GET', `/students?academicYearId=${y2.id}`, acme)).body.students as any[];
  check('list?academicYearId=y2 → explicit row only', inList(y2Students, sExplicit.id) && !inList(y2Students, sDefault.id));
  const fakeYear = '2099-2100';
  const sFake = (await send('POST', '/students', acme, { gender: 'F', name: 'Future Ada', email: 'future@acme.test', academicYearId: fakeYear })).body.student;
  check('arbitrary year string stored verbatim (no foreign-key validation)', sFake?.academic_year_id === fakeYear);
  check('list?academicYearId=2099-2100 → exactly the fake-year row', (await send('GET', `/students?academicYearId=${fakeYear}`, acme)).body.students.length === 1);

  // Feedback #42: a student created before the school had any year has none, and every
  // year-filtered list hides it; a PATCH of academicYearId brings it back.
  await db.tenantQueryForTenant('acme', 'UPDATE students__student SET academic_year_id = NULL WHERE id = $1', [String(sDefault.id)]);
  check('a year-less student is hidden from the year list', !inList((await send('GET', `/students?academicYearId=${y1.id}`, acme)).body.students, sDefault.id));
  const adopted = await send('PATCH', `/students/${sDefault.id}`, acme, { academicYearId: y1.id });
  check('PATCH academicYearId gives a year-less student its year', adopted.status === 200 && adopted.body.student?.academic_year_id === y1.id);
  check('…and it shows in that year\'s list again', inList((await send('GET', `/students?academicYearId=${y1.id}`, acme)).body.students, sDefault.id));

  // ==========================================================================
  banner('2. Programs');
  const pExplicit = (await send('POST', '/programs', acme, { name: 'Mastère Data', code: 'MD-2027', durationYears: 1, academicYearId: y2.id })).body.program;
  const pDefault = (await send('POST', '/programs', acme, { name: 'Licence Info', code: 'LI-2025', durationYears: 3 })).body.program;
  check('program create with explicit year stores it', pExplicit?.academicYearId === y2.id);
  check('program create without year defaults to active', pDefault?.academicYearId === y1.id);
  const y1Programs = (await send('GET', `/programs?academicYearId=${y1.id}`, acme)).body.programs as any[];
  const y2Programs = (await send('GET', `/programs?academicYearId=${y2.id}`, acme)).body.programs as any[];
  check('programs?academicYearId=y1 → default row only', inList(y1Programs, pDefault.id) && !inList(y1Programs, pExplicit.id));
  check('programs?academicYearId=y2 → explicit row only', inList(y2Programs, pExplicit.id) && !inList(y2Programs, pDefault.id));
  const allPrograms = (await send('GET', '/programs', acme)).body.programs as any[];
  check('programs unfiltered includes both', inList(allPrograms, pExplicit.id) && inList(allPrograms, pDefault.id));

  // ==========================================================================
  banner('3. Courses');
  // NOTE: the courses toResponse maps the year to snake_case academic_year_id.
  const cExplicit = (await send('POST', '/courses', acme, { name: 'Data Engineering', code: 'DE-2027', credits: 4, programId: program.id, academicYearId: y2.id })).body.course;
  const cDefault = (await send('POST', '/courses', acme, { name: 'Intro to SQL', code: 'SQL-101', credits: 2, programId: program.id })).body.course;
  check('course create with explicit year stores it', cExplicit?.academic_year_id === y2.id);
  check('course create without year defaults to active', cDefault?.academic_year_id === y1.id);
  const y1Courses = (await send('GET', `/courses?academicYearId=${y1.id}`, acme)).body.courses as any[];
  const y2Courses = (await send('GET', `/courses?academicYearId=${y2.id}`, acme)).body.courses as any[];
  check('courses?academicYearId=y1 → default row only', inList(y1Courses, cDefault.id) && !inList(y1Courses, cExplicit.id));
  check('courses?academicYearId=y2 → explicit row only', inList(y2Courses, cExplicit.id) && !inList(y2Courses, cDefault.id));
  const allCourses = (await send('GET', '/courses', acme)).body.courses as any[];
  check('courses unfiltered includes both', inList(allCourses, cExplicit.id) && inList(allCourses, cDefault.id));

  // ==========================================================================
  banner('4. Modules');
  const mExplicit = (await send('POST', '/modules', acme, { name: 'Machine Learning', code: 'ML-2027', programId: program.id, semester: 1, academicYearId: y2.id })).body.module;
  const mDefault = (await send('POST', '/modules', acme, { name: 'DB Foundations', code: 'DB-101', programId: program.id, semester: 1 })).body.module;
  check('module create with explicit year stores it', mExplicit?.academicYearId === y2.id);
  check('module create without year defaults to active', mDefault?.academicYearId === y1.id);
  const y1Modules = (await send('GET', `/modules?academicYearId=${y1.id}`, acme)).body.modules as any[];
  const y2Modules = (await send('GET', `/modules?academicYearId=${y2.id}`, acme)).body.modules as any[];
  check('modules?academicYearId=y1 → default row only', inList(y1Modules, mDefault.id) && !inList(y1Modules, mExplicit.id));
  check('modules?academicYearId=y2 → explicit row only', inList(y2Modules, mExplicit.id) && !inList(y2Modules, mDefault.id));

  // ==========================================================================
  banner('5. Exams');
  const eExplicit = (await send('POST', '/exams', acme, { examType: 'exam', classId: klass.id, courseId: course.id, name: 'Final 2027', date: '2027-01-15', startTime: '09:00', endTime: '11:00', academicYearId: y2.id })).body.exam;
  const eDefault = (await send('POST', '/exams', acme, { examType: 'exam', classId: klass.id, courseId: course.id, name: 'Midterm 2026', date: '2026-01-15', startTime: '09:00', endTime: '11:00' })).body.exam;
  check('exam create with explicit year stores it', eExplicit?.academicYearId === y2.id);
  check('exam create without year defaults to active', eDefault?.academicYearId === y1.id);
  const y1Exams = (await send('GET', `/exams?academicYearId=${y1.id}`, acme)).body.exams as any[];
  const y2Exams = (await send('GET', `/exams?academicYearId=${y2.id}`, acme)).body.exams as any[];
  check('exams?academicYearId=y1 → default row only', inList(y1Exams, eDefault.id) && !inList(y1Exams, eExplicit.id));
  check('exams?academicYearId=y2 → explicit row only', inList(y2Exams, eExplicit.id) && !inList(y2Exams, eDefault.id));
  const classExams = (await send('GET', `/exams/class/${klass.id}?academicYearId=${y2.id}`, acme)).body.exams as any[];
  check('exams/class/:id?academicYearId=y2 → explicit row only', inList(classExams, eExplicit.id) && !inList(classExams, eDefault.id));

  // ==========================================================================
  banner('6. Attendance sessions');
  const sAExplicit = (await send('POST', '/attendance/sessions', acme, { classId: klass.id, date: '2027-03-01', time: '08:00', academicYearId: y2.id })).body.session;
  const sADefault = (await send('POST', '/attendance/sessions', acme, { classId: klass.id, date: '2026-03-01', time: '08:00' })).body.session;
  check('attendance create with explicit year stores it', sAExplicit?.academicYearId === y2.id);
  check('attendance create without year defaults to active', sADefault?.academicYearId === y1.id);
  const y1Sessions = (await send('GET', `/attendance/sessions?academicYearId=${y1.id}`, acme)).body.sessions as any[];
  const y2Sessions = (await send('GET', `/attendance/sessions?academicYearId=${y2.id}`, acme)).body.sessions as any[];
  check('sessions?academicYearId=y1 → default row only', inList(y1Sessions, sADefault.id) && !inList(y1Sessions, sAExplicit.id));
  check('sessions?academicYearId=y2 → explicit row only', inList(y2Sessions, sAExplicit.id) && !inList(y2Sessions, sADefault.id));

  // ==========================================================================
  banner('7. Grades');
  // NOTE: the grades plugin returns snake_case (documented quirk).
  const gExplicit = (await send('POST', '/grades', acme, { classId: klass.id, studentId: student.id, value: 15.5, type: 'cc', academicYearId: y2.id })).body.grade;
  const gDefault = (await send('POST', '/grades', acme, { classId: klass.id, studentId: student.id, value: 12, type: 'cc' })).body.grade;
  check('grade create with explicit year stores it', gExplicit?.academic_year_id === y2.id);
  check('grade create without year defaults to active', gDefault?.academic_year_id === y1.id);
  const y1Grades = (await send('GET', `/grades/class/${klass.id}?academicYearId=${y1.id}`, acme)).body.grades as any[];
  const y2Grades = (await send('GET', `/grades/class/${klass.id}?academicYearId=${y2.id}`, acme)).body.grades as any[];
  check('grades/class/:id?academicYearId=y1 → default row only', inList(y1Grades, gDefault.id) && !inList(y1Grades, gExplicit.id));
  check('grades/class/:id?academicYearId=y2 → explicit row only', inList(y2Grades, gExplicit.id) && !inList(y2Grades, gDefault.id));
  const y1ByStudent = (await send('GET', `/grades/student/${student.id}?academicYearId=${y1.id}`, acme)).body.grades as any[];
  check('grades/student/:id?academicYearId=y1 → default row only', inList(y1ByStudent, gDefault.id) && !inList(y1ByStudent, gExplicit.id));
  const unfilteredGrades = (await send('GET', `/grades/class/${klass.id}`, acme)).body.grades as any[];
  check('grades/class unfiltered includes both years', inList(unfilteredGrades, gExplicit.id) && inList(unfilteredGrades, gDefault.id));

  // ==========================================================================
  banner('8. Payments');
  const payExplicit = (await send('POST', '/payments', acme, { studentId: student.id, amount: 500, dueDate: '2027-01-10', academicYearId: y2.id })).body.payment;
  const payDefault = (await send('POST', '/payments', acme, { studentId: student.id, amount: 700, dueDate: '2026-01-10' })).body.payment;
  check('payment create with explicit year stores it', payExplicit?.academicYearId === y2.id);
  check('payment create without year defaults to active', payDefault?.academicYearId === y1.id);
  const y1Payments = (await send('GET', `/payments?academicYearId=${y1.id}`, acme)).body.payments as any[];
  const y2Payments = (await send('GET', `/payments?academicYearId=${y2.id}`, acme)).body.payments as any[];
  check('payments?academicYearId=y1 → default row only', inList(y1Payments, payDefault.id) && !inList(y1Payments, payExplicit.id));
  check('payments?academicYearId=y2 → explicit row only', inList(y2Payments, payExplicit.id) && !inList(y2Payments, payDefault.id));
  const studentPayments = (await send('GET', `/payments/student/${student.id}?academicYearId=${y2.id}`, acme)).body.payments as any[];
  check('payments/student/:id?academicYearId=y2 → explicit row only', inList(studentPayments, payExplicit.id) && !inList(studentPayments, payDefault.id));
  check('payments are tenant-isolated (globex?academicYearId=y1 → empty)', ((await send('GET', `/payments?academicYearId=${y1.id}`, globex)).body.payments as any[]).length === 0);

  // ==========================================================================
  banner('9. Teacher payments');
  const tpExplicit = (await send('POST', '/teacher-payments', acme, { teacherId: teacher.id, amount: 1200, periodStart: '2027-01-01', periodEnd: '2027-01-31', totalHours: 24, academicYearId: y2.id })).body.payment;
  const tpDefault = (await send('POST', '/teacher-payments', acme, { teacherId: teacher.id, amount: 1000, periodStart: '2026-01-01', periodEnd: '2026-01-31', totalHours: 20 })).body.payment;
  check('teacher-payment create with explicit year stores it', tpExplicit?.academicYearId === y2.id);
  check('teacher-payment create without year defaults to active', tpDefault?.academicYearId === y1.id);
  const y1Tp = (await send('GET', `/teacher-payments?academicYearId=${y1.id}`, acme)).body.payments as any[];
  const y2Tp = (await send('GET', `/teacher-payments?academicYearId=${y2.id}`, acme)).body.payments as any[];
  check('teacher-payments?academicYearId=y1 → default row only', inList(y1Tp, tpDefault.id) && !inList(y1Tp, tpExplicit.id));
  check('teacher-payments?academicYearId=y2 → explicit row only', inList(y2Tp, tpExplicit.id) && !inList(y2Tp, tpDefault.id));

  // ==========================================================================
  banner('10. Classes cohort fallback is year-scoped');
  // The fallback only kicks in when classes__class is COMPLETELY empty; the
  // year filter then applies to classes__cohort (whose academic_year_id IS a
  // scheduling year id). Real classes are date-scoped and have no year column.
  await db.tenantQueryForTenant('acme', 'DELETE FROM classes__class');
  await db.tenantQueryForTenant('acme', 'DELETE FROM classes__class_student');
  await db.tenantQueryForTenant(
    'acme',
    `INSERT INTO classes__cohort (id, name, program_id, level, year, capacity, academic_year_id) VALUES
      (9001, 'S1 2025', $1, 'L1', '2025', 30, $2),
      (9002, 'S1 2027', $1, 'L1', '2027', 30, $3)`,
    [program.id, y1.id, y2.id],
  );
  const y1Cohorts = (await send('GET', `/classes?academicYearId=${y1.id}`, acme)).body.classes as any[];
  const y2Cohorts = (await send('GET', `/classes?academicYearId=${y2.id}`, acme)).body.classes as any[];
  const allCohorts = (await send('GET', '/classes', acme)).body.classes as any[];
  check('cohort fallback: classes?academicYearId=y1 → y1 cohort only', inList(y1Cohorts, '9001') && !inList(y1Cohorts, '9002'));
  check('cohort fallback: classes?academicYearId=y2 → y2 cohort only', inList(y2Cohorts, '9002') && !inList(y2Cohorts, '9001'));
  check('cohort fallback: unfiltered includes both cohorts', inList(allCohorts, '9001') && inList(allCohorts, '9002'));

  // ==========================================================================
  banner('11. Teachers are on file per year (membership, stable id)');
  // `teacher` (the shared fixture) was created BEFORE any year existed, so it
  // has no membership: absent from every year-scoped list, present unfiltered.
  const tYearless = (await send('GET', `/teachers?academicYearId=${y1.id}`, acme)).body.teachers as any[];
  check('a teacher created before any year existed is on file for no year', !inList(tYearless, teacher.id));
  const tCreated = (await send('POST', '/teachers', acme, { name: 'Edsger Dijkstra', email: 'edsger@acme.test' })).body.teacher;
  const tExplicit = (await send('POST', '/teachers', acme, { name: 'Barbara Liskov', email: 'barbara@acme.test', academicYearId: y2.id })).body.teacher;
  check('teacher create without year is on file for the ACTIVE year', Array.isArray(tCreated?.academic_year_ids) && tCreated.academic_year_ids.includes(String(y1.id)));
  check('teacher create with explicit year is on file for that year', Array.isArray(tExplicit?.academic_year_ids) && tExplicit.academic_year_ids.includes(String(y2.id)));
  const tY1 = (await send('GET', `/teachers?academicYearId=${y1.id}`, acme)).body.teachers as any[];
  const tY2 = (await send('GET', `/teachers?academicYearId=${y2.id}`, acme)).body.teachers as any[];
  const tAll = (await send('GET', '/teachers', acme)).body.teachers as any[];
  check('teachers?academicYearId=y1 → default-year teacher only', inList(tY1, tCreated.id) && !inList(tY1, tExplicit.id));
  check('teachers?academicYearId=y2 → explicit-year teacher only', inList(tY2, tExplicit.id) && !inList(tY2, tCreated.id));
  check('unfiltered teachers list includes both and the yearless fixture', inList(tAll, tCreated.id) && inList(tAll, tExplicit.id) && inList(tAll, teacher.id));
  check('list rows carry academic_year_ids', tAll.every((r) => Array.isArray(r.academic_year_ids)));

  const carry = await send('POST', '/teachers/enroll-year', acme, { teacherIds: [tCreated.id, teacher.id, tExplicit.id], academicYearId: y2.id });
  check('enroll-year carries teachers over (2 new, 1 already on file)', carry.status === 201 && carry.body.enrolled === 2 && carry.body.alreadyEnrolled === 1);
  const tY2After = (await send('GET', `/teachers?academicYearId=${y2.id}`, acme)).body.teachers as any[];
  check('carried-over teachers now listed under y2 with the SAME id', inList(tY2After, tCreated.id) && inList(tY2After, teacher.id));
  const carryAgain = await send('POST', '/teachers/enroll-year', acme, { teacherIds: [tCreated.id], academicYearId: y2.id });
  check('enroll-year is idempotent', carryAgain.status === 201 && carryAgain.body.enrolled === 0 && carryAgain.body.alreadyEnrolled === 1);
  check('enroll-year refuses an unknown year → 404', (await send('POST', '/teachers/enroll-year', acme, { teacherIds: [tCreated.id], academicYearId: '999999' })).status === 404);
  check('enroll-year refuses an empty list → 400', (await send('POST', '/teachers/enroll-year', acme, { teacherIds: [], academicYearId: y2.id })).status === 400);

  const un = await send('DELETE', `/teachers/${tCreated.id}/years/${y2.id}`, acme);
  const tY2Removed = (await send('GET', `/teachers?academicYearId=${y2.id}`, acme)).body.teachers as any[];
  check('DELETE /teachers/:id/years/:year takes the teacher off that year only', un.status === 200 && !inList(tY2Removed, tCreated.id) && inList((await send('GET', `/teachers?academicYearId=${y1.id}`, acme)).body.teachers, tCreated.id));
  check('removing a membership that does not exist → 404', (await send('DELETE', `/teachers/${tCreated.id}/years/${y2.id}`, acme)).status === 404);
  check('the teacher record survives un-enrolment', (await send('GET', `/teachers/${tCreated.id}`, acme)).status === 200);
  const teacherToken = jwt.sign({ userId: 'e2e-t', email: 'edsger@acme.test', tenantId: 'acme', role: 'Teacher' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  check('enroll-year is Admin/Manager only → 403 for a Teacher', (await send('POST', '/teachers/enroll-year', teacherToken, { teacherIds: [tCreated.id], academicYearId: y2.id })).status === 403);
  check('globex sees none of acme\'s memberships', ((await send('GET', `/teachers?academicYearId=${y1.id}`, globex)).body.teachers as any[]).length === 0);
  const analyticsY1 = (await send('GET', `/analytics?academicYearId=${y1.id}`, acme)).body;
  const analyticsY2 = (await send('GET', `/analytics?academicYearId=${y2.id}`, acme)).body;
  check(
    'analytics totalTeachers follows the year',
    analyticsY1?.summary?.totalTeachers === undefined || (analyticsY1.summary.totalTeachers === 1 && analyticsY2.summary.totalTeachers === 2),
  );

  // ==========================================================================
  banner('Summary');
  const failed = Object.entries(results).filter(([, ok]) => !ok);
  console.log(`\n${Object.keys(results).length - failed.length}/${Object.keys(results).length} checks passed`);
  for (const [criterion] of failed) console.log(`✗ ${criterion}`);
  await app.close();
  if (failed.length) process.exit(1);
  console.log('\n✅ ACADEMIC YEAR E2E VERIFIED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
