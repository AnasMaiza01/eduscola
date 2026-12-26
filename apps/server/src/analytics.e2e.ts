import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PlatformModule, loadDotenv, MigrationRunner, ProvisioningService, ControlPlaneRepo, PluginRuntime, Database } from '@eduscola/core';
import teachersPlugin from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import studentsPlugin from '@eduscola/plugin-students';
import gradesPlugin from '@eduscola/plugin-grades';
import attendancePlugin from '@eduscola/plugin-attendance';
import paymentsPlugin from '@eduscola/plugin-payments';
import analyticsPlugin from '@eduscola/plugin-analytics';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/** Analytics e2e — summary counts, grade distribution, attendance rate, finance, CSV export, isolation, auth, gating. */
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
  const plugins = [teachersPlugin, coursesPlugin, classesPlugin, studentsPlugin, gradesPlugin, attendancePlugin, paymentsPlugin, analyticsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of ['acme', 'globex']) {
    for (const p of plugins) { await repo.grantEntitlement(t, p.manifest.entitlement); await runtime.enableForTenant(t, p.manifest.id); }
    await repo.updateSubscription(t, 'enterprise'); // analytics is @Feature('ai')
    for (const tbl of ['payments__payment', 'attendance__record', 'attendance__session', 'grades__grade', 'classes__class_student', 'classes__class', 'courses__course', 'students__student', 'teachers__teacher']) {
      await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
    }
  }

  const token = (tenantId: string) => jwt.sign({ userId: `u-${tenantId}`, email: `${tenantId}@e2e.test`, tenantId, role: 'Admin' }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const acme = token('acme');
  const globex = token('globex');

  const PORT = Number(process.env.E2E_ANALYTICS_PORT ?? 4105);
  await app.listen(PORT);
  const B = `http://localhost:${PORT}`;
  const send = async (method: string, path: string, tok?: string, body?: unknown) => {
    const r = await fetch(`${B}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const ct = r.headers.get('content-type') ?? '';
    const bodyOut = ct.includes('application/json') ? await r.json().catch(() => ({})) : await r.text();
    return { status: r.status, ok: r.ok, ct, body: bodyOut as any };
  };

  // Fixtures (acme): 2 teachers, 1 course, 1 class, 2 students, 2 grades (A + F), attendance (2 present/1 absent), 2 payments (1 paid, 1 overdue).
  const t1 = (await send('POST', '/teachers', acme, { name: 'Ada', email: 'ada@acme.test' })).body.teacher;
  await send('POST', '/teachers', acme, { name: 'Bob', email: 'bob@acme.test' });
  const course = (await send('POST', '/courses', acme, { name: 'Algorithms', code: 'CS101', credits: 3 })).body.course;
  const cls = (await send('POST', '/classes', acme, { courseId: course.id, teacherId: t1.id, name: 'CS101 A', startDate: '2026-09-01', endDate: '2026-12-15', room: 'R1', capacity: 30 })).body.class;
  const s1 = (await send('POST', '/students', acme, { gender: 'F', name: 'Alan', email: 'alan@acme.test' })).body.student;
  const s2 = (await send('POST', '/students', acme, { gender: 'F', name: 'Grace', email: 'grace@acme.test' })).body.student;
  await send('POST', `/classes/${cls.id}/students`, acme, { studentId: s1.id });
  await send('POST', `/classes/${cls.id}/students`, acme, { studentId: s2.id });
  await send('POST', '/grades/bulk', acme, { classId: cls.id, type: 'exam', grades: [{ studentId: s1.id, value: 18 }, { studentId: s2.id, value: 6 }] }); // A + F
  const session = (await send('POST', '/attendance/sessions', acme, { classId: cls.id, date: today(), teacherId: t1.id })).body.session;
  await send('POST', `/attendance/sessions/${session.id}/mark`, acme, { presentStudentIds: [s1.id] }); // 1 present, 1 absent
  await send('POST', '/payments', acme, { studentId: s1.id, amount: 500, dueDate: today(), status: 'paid' });
  await send('POST', '/payments', acme, { studentId: s2.id, amount: 300, dueDate: '2020-01-01' }); // overdue

  banner('1. Summary + grades + attendance + finance');
  const a = (await send('GET', '/analytics', acme)).body;
  check('summary counts', a.summary.totalStudents === 2 && a.summary.totalTeachers === 2 && a.summary.totalClasses === 1 && a.summary.totalCourses === 1 && a.summary.totalPayments === 2);
  check('overdue count in summary', a.summary.totalOverduePayments === 1);
  check('grade distribution (one A, one F)', a.grades.distribution.A === 1 && a.grades.distribution.F === 1 && a.grades.averageGrade === 12);
  check('attendance overall rate 50%', Math.round(a.attendance.overallRate * 100) === 50 && a.attendance.byClass.length === 1);
  check('finance: collected 500, due 300, overdue 1', a.finance.totalCollected === 500 && a.finance.totalDue === 300 && a.finance.overdueCount === 1);
  check('trends present (students + payments over time)', Array.isArray(a.trends.studentsOverTime) && Array.isArray(a.trends.paymentsOverTime));
  // created_at arrives as a Date over the bus; String(Date).slice(0,7) used to
  // bucket by "Tue Jan" (weekday + month) instead of "2026-01".
  check('trend months are YYYY-MM', a.trends.studentsOverTime.length > 0 && [...a.trends.studentsOverTime, ...a.trends.paymentsOverTime].every((x: { month: string }) => /^\d{4}-\d{2}$/.test(x.month)));

  banner('1b. Year scoping (?academicYearId=)');
  // A year no row belongs to: year-scoped counts drop to zero, while teachers
  // (not per-year) stay — proof the filter is applied, not that the call failed.
  // Classes are NOT asserted: classes.list deliberately counts a class with no
  // academic_year_id under EVERY year (plugins/classes, list op), and this
  // tenant has no active year, so its one class carries none.
  const y = (await send('GET', '/analytics?academicYearId=999999999', acme)).body;
  check('unknown year → year-scoped counts are 0', y.summary.totalStudents === 0 && y.grades.distribution.A === 0 && y.grades.distribution.F === 0 && y.attendance.byClass.length === 0 && y.trends.studentsOverTime.length === 0);
  check('unknown year → teachers unfiltered (still 2)', y.summary.totalTeachers === 2);
  const ycsv = await send('GET', '/analytics/export?format=csv&academicYearId=999999999', acme);
  check('export honours the year too', typeof ycsv.body === 'string' && ycsv.body.includes('"Summary","Total students","0"'));

  banner('2. CSV export');
  const csv = await send('GET', '/analytics/export?format=csv', acme);
  check('export → text/csv', csv.ct.includes('text/csv') && typeof csv.body === 'string' && csv.body.includes('Total students'));

  banner('3. Tenant isolation');
  const g = (await send('GET', '/analytics', globex)).body;
  check('globex analytics is empty (isolation)', g.summary.totalStudents === 0 && g.summary.totalTeachers === 0);

  banner('4. Auth + feature gating');
  check('no token → 401', (await send('GET', '/analytics')).status === 401);
  await repo.updateSubscription('acme', 'professional'); // no ai feature
  check('non-enterprise tenant → 403 (feature gated)', (await send('GET', '/analytics', acme)).status === 403);
  await repo.updateSubscription('acme', 'enterprise');

  banner('Analytics — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) console.log(`  ${v ? '✓' : '✗'} ${k}`);
  console.log(`\n${allPass ? '✅ ANALYTICS E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
