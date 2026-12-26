import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PlatformModule, loadDotenv, MigrationRunner, ProvisioningService, ControlPlaneRepo, PluginRuntime, Database } from '@eduscola/core';
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import gradesPlugin from '@eduscola/plugin-grades';
import examsPlugin from '@eduscola/plugin-exams';
import attendancePlugin from '@eduscola/plugin-attendance';
import schedulingPlugin from '@eduscola/plugin-scheduling';
import paymentsPlugin from '@eduscola/plugin-payments';
import teacherPaymentsPlugin from '@eduscola/plugin-teacher-payments';
import notificationsPlugin from '@eduscola/plugin-notifications';
import parentsPlugin from '@eduscola/plugin-parents';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Portal dashboard summaries suite.
 *
 * The aggregated /portal/{teacher,student,parent}/dashboard endpoints — the
 * "at-a-glance" data the role dashboards render:
 *  1. Teacher: today's sessions + upcoming slots + honoraires + notifications
 *  2. Student: upcoming exams, attendance rate, fees + balance + notifications
 *  3. Parent: one progress card per child + notifications
 *  4. Tenant isolation, feature gating (enterprise), auth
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

/**
 * "Today" in the DATABASE's timezone, not UTC (see payments.e2e.ts for why —
 * attendance sessions are matched against CURRENT_DATE in Postgres).
 */
const today = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the portal-dashboards e2e');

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
    studentsPlugin, teachersPlugin, coursesPlugin, classesPlugin, gradesPlugin, examsPlugin,
    attendancePlugin, schedulingPlugin, paymentsPlugin, teacherPaymentsPlugin, notificationsPlugin, parentsPlugin,
  ];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) {
    await repo.updateSubscription(t, 'enterprise'); // portals are enterprise-gated
    for (const p of plugins) {
      await repo.grantEntitlement(t, p.manifest.entitlement);
      await runtime.enableForTenant(t, p.manifest.id);
    }
    for (const tbl of [
      'notifications__notification', 'teacher_payments__payment', 'payments__payment',
      'scheduling__timetable_slot', 'attendance__record', 'attendance__session', 'exams__exam',
      'grades__grade', 'classes__class_student', 'classes__class', 'courses__course',
      'students__student', 'teachers__teacher', 'parents__student_parent', 'parents__parent',
    ]) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const token = (tenantId: string, email: string, role?: string) =>
    jwt.sign({ userId: `u-${email}`, email, tenantId, ...(role ? { role } : {}) }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acmeAdmin = token('acme', 'admin@acme.test', 'Admin');
  const globexAdmin = token('globex', 'admin@globex.test', 'Admin');
  const adaToken = token('acme', 'ada@acme.test', 'Teacher');
  const samToken = token('acme', 'sam@acme.test', 'Student');
  const patToken = token('acme', 'pat@acme.test', 'Parent');
  const ginaToken = token('globex', 'gina@globex.test', 'Student');

  const PORT = Number(process.env.E2E_PORTAL_DASHBOARDS_PORT ?? 4125);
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

  // Fixtures (acme): Ada teaches CS101 A (Sam enrolled), a grade (published),
  // a future exam, today's session + a slot, a student payment and a teacher payment.
  const ada = (await send('POST', '/teachers', acmeAdmin, { name: 'Ada', email: 'ada@acme.test' })).body.teacher;
  const course = (await send('POST', '/courses', acmeAdmin, { name: 'Algorithms', code: 'CS101', credits: 3 })).body.course;
  const cls = (await send('POST', '/classes', acmeAdmin, { courseId: course.id, teacherId: ada.id, name: 'CS101 A', startDate: '2026-09-01', endDate: '2026-12-15', room: 'R1', capacity: 30 })).body.class;
  const sam = (await send('POST', '/students', acmeAdmin, { gender: 'F', name: 'Sam Student', email: 'sam@acme.test' })).body.student;
  await send('POST', `/classes/${cls.id}/students`, acmeAdmin, { studentId: sam.id });
  await send('POST', '/grades/bulk', acmeAdmin, { classId: cls.id, type: 'quiz', grades: [{ studentId: sam.id, value: 17 }] });
  await send('POST', '/grades/publish', acmeAdmin, { classId: cls.id, published: true });
  await send('POST', '/exams', acmeAdmin, { examType: 'exam', classId: cls.id, name: 'Midterm', date: '2999-10-01', startTime: '09:00', endTime: '11:00' });
  await send('POST', '/timetable', acmeAdmin, { classId: cls.id, dayOfWeek: 1, startTime: '10:00', endTime: '12:00' });
  const session = (await send('POST', '/attendance/sessions', acmeAdmin, { classId: cls.id, date: today(), teacherId: ada.id })).body.session;
  await send('POST', `/attendance/sessions/${session.id}/mark`, acmeAdmin, { presentStudentIds: [sam.id] });
  await send('POST', '/payments', acmeAdmin, { studentId: sam.id, amount: 250, dueDate: '2026-10-01' });
  await send('POST', '/teacher-payments', acmeAdmin, {
    teacherId: ada.id, amount: 900, periodStart: '2026-01-01', periodEnd: '2026-01-31', totalHours: 20, description: 'January', paymentMethod: 'bank_transfer', ratePerHour: 45,
  });
  await send('POST', '/parents', acmeAdmin, { name: 'Pat Parent', email: 'pat@acme.test', phone: '+216 20 000 000', studentIds: [String(sam.id)] });

  // Fixtures (globex) — isolation: a parallel school with its own student.
  const gTeacher = (await send('POST', '/teachers', globexAdmin, { name: 'Grace', email: 'grace@globex.test' })).body.teacher;
  const gCourse = (await send('POST', '/courses', globexAdmin, { name: 'Globex', code: 'G1', credits: 2 })).body.course;
  const gCls = (await send('POST', '/classes', globexAdmin, { courseId: gCourse.id, teacherId: gTeacher.id, name: 'G Class', startDate: '2026-09-01', endDate: '2026-12-15', room: 'G1', capacity: 20 })).body.class;
  const gina = (await send('POST', '/students', globexAdmin, { gender: 'F', name: 'Gina', email: 'gina@globex.test' })).body.student;
  await send('POST', `/classes/${gCls.id}/students`, globexAdmin, { studentId: gina.id });
  await send('POST', '/payments', globexAdmin, { studentId: gina.id, amount: 999, dueDate: '2026-10-01' });

  // ==========================================================================
  banner('1. Teacher dashboard (aggregated)');
  const td = await send('GET', '/portal/teacher/dashboard', adaToken);
  check('teacher dashboard → 2xx with the teacher resolved', td.ok && td.body.teacher?.email === 'ada@acme.test');
  check('teacher dashboard → classesCount/studentsCount from the roster', td.body.classesCount === 1 && td.body.studentsCount === 1);
  check('teacher dashboard → today\'s sessions (1)', Array.isArray(td.body.todaySessions) && td.body.todaySessions.length === 1);
  check('teacher dashboard → upcoming slots (1)', Array.isArray(td.body.upcomingSlots) && td.body.upcomingSlots.length === 1);
  check('teacher dashboard → honoraires summary from teacher-payments', td.body.honoraires?.totalUnpaid === 900 && td.body.honoraires?.pendingCount === 1);
  check('teacher dashboard → notifications (unpaid teacher payment → alert)', Array.isArray(td.body.notifications) && td.body.unreadNotifications >= 1);

  // ==========================================================================
  banner('2. Student dashboard (aggregated)');
  const sd = await send('GET', '/portal/student/dashboard', samToken);
  check('student dashboard → 2xx with the student resolved', sd.ok && sd.body.student?.email === 'sam@acme.test');
  check('student dashboard → one upcoming exam', Array.isArray(sd.body.upcomingEvents) && sd.body.upcomingEvents.length === 1 && sd.body.upcomingEvents[0].kind === 'exam');
  check('student dashboard → published grade counted', sd.body.gradesCount === 1);
  check('student dashboard → attendance rate 100% (present)', sd.body.attendanceRate === 100);
  check('student dashboard → fees + balance', sd.body.pendingPaymentsCount === 1 && sd.body.balance === 250);
  check('student dashboard → payment.due notification fired by the hook', sd.body.unreadNotifications >= 1 && sd.body.notifications.some((n: { kind: string }) => n.kind === 'payment.due'));

  // ==========================================================================
  banner('3. Parent dashboard (per-child progress)');
  const pd = await send('GET', '/portal/parent/dashboard', patToken);
  check('parent dashboard → 2xx with the parent resolved', pd.ok && pd.body.parent?.email === 'pat@acme.test');
  check('parent dashboard → one child card', Array.isArray(pd.body.children) && pd.body.children.length === 1);
  const child = pd.body.children?.[0];
  check('child card aggregates grades/attendance/fees', child?.gradesCount === 1 && child?.attendanceRate === 100 && child?.pendingPaymentsCount === 1 && child?.balance === 250);
  check('parent dashboard → notifications present', Array.isArray(pd.body.notifications));

  // ==========================================================================
  banner('4. Tenant isolation (acme ↔ globex)');
  const gd = await send('GET', '/portal/student/dashboard', ginaToken);
  check('globex student dashboard is isolated', gd.ok && gd.body.student?.email === 'gina@globex.test' && gd.body.pendingPaymentsCount === 1 && gd.body.balance === 999);
  check('acme dashboard never carries globex amounts', sd.body.balance === 250);
  const gRows = Number((await db.tenantQueryForTenant<{ c: string }>('globex', 'SELECT count(*)::int AS c FROM payments__payment'))[0]?.c);
  check('globex schema holds its own payment rows', gRows === 1);

  // ==========================================================================
  banner('5. Feature gating + auth');
  check('dashboard without token → 401', (await send('GET', '/portal/student/dashboard')).status === 401);
  check('unknown email → 404', (await send('GET', '/portal/student/dashboard', token('acme', 'nobody@acme.test', 'Student'))).status === 404);
  await repo.updateSubscription('acme', 'professional'); // portals are enterprise-only
  check('professional tier → dashboard 403', (await send('GET', '/portal/student/dashboard', samToken)).status === 403);
  await repo.updateSubscription('acme', 'enterprise'); // restore for other suites
  check('restored to enterprise → dashboard 200 again', (await send('GET', '/portal/student/dashboard', samToken)).ok);

  // ==========================================================================
  banner('Portal dashboards — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ PORTAL DASHBOARDS E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
