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
import paymentsPlugin from '@eduscola/plugin-payments';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/** Student Portal e2e — a student (matched by JWT email) sees only their own classes,
 *  schedule, grades, attendance, payments, exams. Isolation + auth + feature gating. */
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
  const plugins = [teachersPlugin, coursesPlugin, classesPlugin, studentsPlugin, gradesPlugin, examsPlugin, attendancePlugin, schedulingPlugin, paymentsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) { await repo.grantEntitlement(t, p.manifest.entitlement); await runtime.enableForTenant(t, p.manifest.id); }
    await repo.updateSubscription(t, 'enterprise');
    for (const tbl of ['payments__payment', 'scheduling__timetable_slot', 'attendance__record', 'attendance__session', 'exams__exam', 'grades__grade', 'classes__class_student', 'classes__class', 'courses__course', 'students__student', 'teachers__teacher']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const tokenFor = (tenantId: string, email: string, role = 'Student') =>
    jwt.sign({ userId: `u-${email}`, email, tenantId, role }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const setup = tokenFor('acme', 'admin@acme.test', 'Admin');
  const sam = tokenFor('acme', 'sam@acme.test');
  const gsetup = tokenFor('globex', 'admin@globex.test', 'Admin');
  const gina = tokenFor('globex', 'gina@globex.test');

  const PORT = Number(process.env.E2E_STUDENT_PORTAL_PORT ?? 4102);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, tok?: string, body?: unknown) => {
    const r = await fetch(`${B}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, ok: r.ok, body: (await r.json().catch(() => ({}))) as any };
  };

  // Fixtures (acme)
  const teacher = (await send('POST', '/teachers', setup, { name: 'Ada', email: 'ada@acme.test' })).body.teacher;
  const course = (await send('POST', '/courses', setup, { name: 'Algorithms', code: 'CS101', credits: 3 })).body.course;
  const classA = (await send('POST', '/classes', setup, { courseId: course.id, teacherId: teacher.id, name: 'CS101 A', startDate: '2026-09-01', endDate: '2026-12-15', room: 'R1', capacity: 30 })).body.class;
  await send('POST', '/classes', setup, { courseId: course.id, teacherId: teacher.id, name: 'CS101 B (not enrolled)', startDate: '2026-09-01', endDate: '2026-12-15', room: 'R2', capacity: 30 });
  const samS = (await send('POST', '/students', setup, { gender: 'F', name: 'Sam Student', email: 'sam@acme.test' })).body.student;
  await send('POST', `/classes/${classA.id}/students`, setup, { studentId: samS.id });
  await send('POST', '/grades/bulk', setup, { classId: classA.id, type: 'quiz', grades: [{ studentId: samS.id, value: 17 }] });
  await send('POST', '/exams', setup, { examType: 'exam', classId: classA.id, name: 'Midterm', date: '2026-10-01', startTime: '09:00', endTime: '11:00' });
  await send('POST', '/timetable', setup, { classId: classA.id, dayOfWeek: 1, startTime: '10:00', endTime: '12:00' });
  const session = (await send('POST', '/attendance/sessions', setup, { classId: classA.id, date: today(), teacherId: teacher.id })).body.session;
  await send('POST', `/attendance/sessions/${session.id}/mark`, setup, { presentStudentIds: [samS.id] });
  await send('POST', '/payments', setup, { studentId: samS.id, amount: 250, dueDate: '2026-10-01' });

  // Fixtures (globex) — isolation
  const gTeacher = (await send('POST', '/teachers', gsetup, { name: 'Grace', email: 'grace@globex.test' })).body.teacher;
  const gCourse = (await send('POST', '/courses', gsetup, { name: 'GX', code: 'G1', credits: 1 })).body.course;
  const gClass = (await send('POST', '/classes', gsetup, { courseId: gCourse.id, teacherId: gTeacher.id, name: 'GX Class', startDate: '2026-09-01', endDate: '2026-12-15', room: 'R', capacity: 20 })).body.class;
  const ginaS = (await send('POST', '/students', gsetup, { gender: 'F', name: 'Gina', email: 'gina@globex.test' })).body.student;
  await send('POST', `/classes/${gClass.id}/students`, gsetup, { studentId: ginaS.id });

  // ==========================================================================
  banner('1. Identity + scoped data (student Sam)');
  const me = await send('GET', '/portal/student/me', sam);
  check('me resolves the student by JWT email', me.ok && me.body.student.email === 'sam@acme.test');
  const classes = (await send('GET', '/portal/student/classes', sam)).body.classes as any[];
  check('classes → only enrolled classes (not the other class)', classes.length === 1 && classes[0].name === 'CS101 A');
  const schedule = (await send('GET', '/portal/student/schedule', sam)).body.slots as any[];
  check('schedule → slots for enrolled classes', schedule.length === 1 && schedule[0].dayOfWeek === 1);
  const grades = (await send('GET', '/portal/student/grades', sam)).body.grades as any[];
  check('grades → Sam\'s grades only', grades.length === 1 && grades[0].value === 17 && String(grades[0].student_id) === String(samS.id));
  const att = (await send('GET', '/portal/student/attendance', sam)).body.sessions as any[];
  check('attendance → sessions Sam is recorded in', att.length === 1);
  const pay = (await send('GET', '/portal/student/payments', sam)).body.payments as any[];
  check('payments → Sam\'s payments only', pay.length === 1 && pay[0].amount === 250);
  const exams = (await send('GET', '/portal/student/exams', sam)).body.exams as any[];
  check('exams → exams for enrolled classes', exams.length === 1 && exams[0].name === 'Midterm');

  // ==========================================================================
  banner('2. No-match + isolation');
  check('email with no student profile → 404', (await send('GET', '/portal/student/me', tokenFor('acme', 'nobody@acme.test'))).status === 404);
  const gClasses = (await send('GET', '/portal/student/classes', gina)).body.classes as any[];
  check('globex student sees only globex classes (isolation)', gClasses.length === 1 && gClasses[0].name === 'GX Class');

  // ==========================================================================
  banner('3. Auth + feature gating');
  check('no token → 401', (await send('GET', '/portal/student/classes')).status === 401);
  await repo.updateSubscription('acme', 'professional'); // no student-portal feature
  check('non-enterprise tenant → 403 (feature gated)', (await send('GET', '/portal/student/classes', sam)).status === 403);
  await repo.updateSubscription('acme', 'enterprise');

  banner('Student Portal — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ STUDENT PORTAL E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
