import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PlatformModule, loadDotenv, MigrationRunner, ProvisioningService, ControlPlaneRepo, PluginRuntime, Database } from '@eduscola/core';
import teachersPlugin from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import studentsPlugin from '@eduscola/plugin-students';
import gradesPlugin from '@eduscola/plugin-grades';
import examsPlugin from '@eduscola/plugin-exams';
import attendancePlugin from '@eduscola/plugin-attendance';
import schedulingPlugin from '@eduscola/plugin-scheduling';
import teacherPaymentsPlugin from '@eduscola/plugin-teacher-payments';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/** Teacher Portal e2e — a teacher (matched by JWT email) sees only their own classes,
 *  students, schedule, exams, grades, honoraires. Isolation + auth + feature gating. */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
const check = (c: string, ok: boolean) => { results[c] = ok; console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${c}`); };
const banner = (t: string) => console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
const today = () => new Date().toISOString().slice(0, 10);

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
  const plugins = [teachersPlugin, coursesPlugin, classesPlugin, studentsPlugin, gradesPlugin, examsPlugin, attendancePlugin, schedulingPlugin, teacherPaymentsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) { await repo.grantEntitlement(t, p.manifest.entitlement); await runtime.enableForTenant(t, p.manifest.id); }
    await repo.updateSubscription(t, 'enterprise'); // portals are enterprise-gated
    for (const tbl of ['teacher_payments__payment', 'teacher_payments__rate', 'scheduling__timetable_slot', 'attendance__record', 'attendance__session', 'exams__exam', 'grades__grade', 'classes__class_student', 'classes__class', 'courses__course', 'students__student', 'teachers__teacher']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const tokenFor = (tenantId: string, email: string, role = 'Teacher') =>
    jwt.sign({ userId: `u-${email}`, email, tenantId, role }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const setup = tokenFor('acme', 'admin@acme.test', 'Admin');
  const ada = tokenFor('acme', 'ada@acme.test');
  const gsetup = tokenFor('globex', 'admin@globex.test', 'Admin');
  const grace = tokenFor('globex', 'grace@globex.test');

  const PORT = Number(process.env.E2E_TEACHER_PORTAL_PORT ?? 4101);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, tok?: string, body?: unknown) => {
    const r = await fetch(`${B}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };

  // Fixtures (acme)
  const adaT = (await send('POST', '/teachers', setup, { name: 'Ada Lovelace', email: 'ada@acme.test' })).body.teacher;
  const bobT = (await send('POST', '/teachers', setup, { name: 'Bob Stone', email: 'bob@acme.test' })).body.teacher;
  const course = (await send('POST', '/courses', setup, { name: 'Algorithms', code: 'CS101', credits: 3 })).body.course;
  const classA = (await send('POST', '/classes', setup, { courseId: course.id, teacherId: adaT.id, name: 'CS101 A', startDate: '2026-09-01', endDate: '2026-12-15', room: 'R1', capacity: 30 })).body.class;
  await send('POST', '/classes', setup, { courseId: course.id, teacherId: bobT.id, name: 'CS101 B (Bob)', startDate: '2026-09-01', endDate: '2026-12-15', room: 'R2', capacity: 30 });
  const sam = (await send('POST', '/students', setup, { gender: 'F', name: 'Sam Student', email: 'sam@acme.test' })).body.student;
  await send('POST', `/classes/${classA.id}/students`, setup, { studentId: sam.id });
  await send('POST', '/grades/bulk', setup, { classId: classA.id, type: 'quiz', grades: [{ studentId: sam.id, value: 15 }] });
  await send('POST', '/exams', setup, { examType: 'exam', classId: classA.id, name: 'Midterm', date: '2026-10-01', startTime: '09:00', endTime: '11:00' });
  await send('POST', '/timetable', setup, { classId: classA.id, dayOfWeek: 0, startTime: '08:00', endTime: '10:00' });
  await send('POST', '/attendance/sessions', setup, { classId: classA.id, date: today(), teacherId: adaT.id });
  await send('PUT', '/teacher-payments/rates', setup, { teacherId: adaT.id, ratePerHour: 50, effectiveDate: '2020-01-01' });
  await send('POST', '/teacher-payments', setup, { teacherId: adaT.id, amount: 500, periodStart: '2026-09-01', periodEnd: '2026-09-30', totalHours: 10 });

  // Fixtures (globex) — isolation
  const graceT = (await send('POST', '/teachers', gsetup, { name: 'Grace', email: 'grace@globex.test' })).body.teacher;
  const gCourse = (await send('POST', '/courses', gsetup, { name: 'GX', code: 'G1', credits: 1 })).body.course;
  await send('POST', '/classes', gsetup, { courseId: gCourse.id, teacherId: graceT.id, name: 'GX Class', startDate: '2026-09-01', endDate: '2026-12-15', room: 'R', capacity: 20 });

  // ==========================================================================
  banner('1. Identity + scoped data (teacher Ada)');
  const me = await send('GET', '/portal/teacher/me', ada);
  check('me resolves the teacher by JWT email', me.ok && me.body.teacher.email === 'ada@acme.test');
  const classes = (await send('GET', '/portal/teacher/classes', ada)).body.classes as any[];
  check('classes → only Ada-taught classes (not Bob\'s)', classes.length === 1 && classes[0].name === 'CS101 A');
  const students = (await send('GET', '/portal/teacher/students', ada)).body.students as any[];
  check('students → enrolled student across Ada\'s classes', students.some((s) => String(s.id) === String(sam.id)));
  const schedule = (await send('GET', '/portal/teacher/schedule', ada)).body.slots as any[];
  check('schedule → Ada\'s timetable slot', schedule.length === 1 && schedule[0].dayOfWeek === 0);
  const exams = (await send('GET', '/portal/teacher/exams', ada)).body.exams as any[];
  check('exams → exams for Ada\'s classes', exams.length === 1 && exams[0].name === 'Midterm');
  const grades = (await send('GET', '/portal/teacher/grades', ada)).body.grades as any[];
  check('grades → grades for Ada\'s classes', grades.length === 1 && grades[0].value === 15);
  const todaySess = (await send('GET', '/portal/teacher/attendance/today', ada)).body.sessions as any[];
  check('attendance/today → today\'s session for Ada\'s class', todaySess.length === 1 && String(todaySess[0].classId) === String(classA.id));
  const hon = (await send('GET', '/portal/teacher/honoraires', ada)).body;
  check('honoraires → payments + summary for Ada', (hon.payments as any[]).length === 1 && hon.summary && typeof hon.summary.totalUnpaid === 'number');

  // ==========================================================================
  banner('2. No-match + isolation');
  check('email with no teacher profile → 404', (await send('GET', '/portal/teacher/me', tokenFor('acme', 'nobody@acme.test'))).status === 404);
  const gClasses = (await send('GET', '/portal/teacher/classes', grace)).body.classes as any[];
  check('globex teacher sees only globex classes (isolation)', gClasses.length === 1 && gClasses[0].name === 'GX Class');

  // ==========================================================================
  banner('3. Auth + feature gating');
  check('no token → 401', (await send('GET', '/portal/teacher/classes')).status === 401);
  check('forged token → 401', (await send('GET', '/portal/teacher/classes', `${ada}X`)).status === 401);
  await repo.updateSubscription('acme', 'professional'); // no teacher-portal feature
  check('non-enterprise tenant → 403 (feature gated)', (await send('GET', '/portal/teacher/classes', ada)).status === 403);
  await repo.updateSubscription('acme', 'enterprise');

  banner('Teacher Portal — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ TEACHER PORTAL E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
