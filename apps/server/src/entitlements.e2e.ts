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
import { FEATURES_MAP, TIER_LIMITS, SUBSCRIPTION_TIERS, SubscriptionTier } from '@eduscola/contracts';
import studentsPlugin from '@eduscola/plugin-students';
import teachersPlugin from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import gradesPlugin from '@eduscola/plugin-grades';
import attendancePlugin from '@eduscola/plugin-attendance';
import transcriptsPlugin from '@eduscola/plugin-transcripts';
import internshipsPlugin from '@eduscola/plugin-internships';
import documentsPlugin from '@eduscola/plugin-documents';
import teacherPaymentsPlugin from '@eduscola/plugin-teacher-payments';
import schedulingPlugin from '@eduscola/plugin-scheduling';
import messagesPlugin from '@eduscola/plugin-messages';
import * as jwt from 'jsonwebtoken';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Subscription ENTITLEMENT ENFORCEMENT suite — the backend is authoritative.
 *
 * subscription.e2e.ts already proves the mechanism works on one feature
 * (`grades`). This suite proves it is applied EVERYWHERE: it walks one tenant
 * through starter → professional → enterprise and probes a representative route
 * for every tier of FEATURES_MAP, asserting a 403 exactly when the tier does not
 * own the feature and never otherwise.
 *
 * It exists because two enterprise features — `internships` and `documents` —
 * were declared in FEATURES_MAP and gated in the SPA but their controllers
 * carried only AuthGuard, so any tier could use both modules straight from the
 * API. Frontend gating is UX; this file is the regression test for the rule that
 * the gate must live on the server.
 *
 * Three things it deliberately checks that are easy to get wrong:
 *  • the ALL-TIER modules (messages, deliberation, audit, notifications,
 *    feedback) must NEVER 403 on a tier — they have no FEATURES_MAP
 *    key on purpose and gating them would be a pricing change, not a fix;
 *  • `GET /documents/pdf/:kind` is checked PER KIND against the feature owning
 *    the data (a payslip is `teacher-payments`, a receipt is `student-payments`),
 *    because gating the renderer as a whole would take receipts away from the
 *    tier that pays for them;
 *  • the student/teacher/class caps are live counts, so the boundary is exact:
 *    the Nth create is allowed and the (N+1)th is a 409 on every tier, and
 *    enterprise (null) never caps.
 *
 * Runs on its own throwaway tenant, dropped in a finally — never acme/globex.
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

/** A route standing in for one feature key, and the tiers that may reach it. */
interface Probe {
  /** The feature this route is gated on; null = core platform, never gated. */
  feature: string | null;
  path: string;
  label: string;
}

/**
 * One probe per tier-gated feature key that has a controller. Portal TAB keys
 * are covered by the portal probe (a tab requires its portal too, and the portal
 * is the coarser gate — revoking it shuts every tab).
 */
const PROBES: Probe[] = [
  // starter
  { feature: 'students', path: '/students', label: 'GET /students' },
  { feature: 'teachers', path: '/teachers', label: 'GET /teachers' },
  { feature: 'classes', path: '/classes', label: 'GET /classes' },
  { feature: 'courses', path: '/courses', label: 'GET /courses' },
  { feature: 'statistics', path: '/statistics/overview', label: 'GET /statistics/overview' },
  { feature: 'programs', path: '/programs', label: 'GET /programs' },
  { feature: 'modules', path: '/modules', label: 'GET /modules' },
  { feature: 'student-payments', path: '/payments', label: 'GET /payments' },
  // On every tier by product decision (contracts/subscription.ts): an unknown job is a 404, never a 403.
  { feature: 'ai-import', path: '/import/assist/unknown', label: 'GET /import/assist/:id' },
  // professional
  { feature: 'grades', path: '/grades/class/1', label: 'GET /grades/class/1' },
  { feature: 'exams', path: '/exams', label: 'GET /exams' },
  { feature: 'attendance', path: '/attendance/sessions', label: 'GET /attendance/sessions' },
  { feature: 'transcripts', path: '/transcripts', label: 'GET /transcripts' },
  { feature: 'complaints', path: '/complaints', label: 'GET /complaints' },
  // enterprise
  { feature: 'internships', path: '/internships', label: 'GET /internships' },
  { feature: 'documents', path: '/documents/requests', label: 'GET /documents/requests' },
  { feature: 'documents', path: '/documents/types', label: 'GET /documents/types' },
  { feature: 'timetabling', path: '/timetable', label: 'GET /timetable' },
  { feature: 'teacher-payments', path: '/teacher-payments/fee-configurations', label: 'GET /teacher-payments/fee-configurations' },
  { feature: 'cash', path: '/cash/expenses', label: 'GET /cash/expenses' },
  { feature: 'admissions', path: '/applicants', label: 'GET /applicants' },
  { feature: 'course-materials', path: '/materials', label: 'GET /materials' },
  { feature: 'ai', path: '/analytics', label: 'GET /analytics' },
  { feature: 'ai', path: '/search?q=x', label: 'GET /search' },
  { feature: 'iso', path: '/iso/requirements', label: 'GET /iso/requirements' },
  { feature: 'competency', path: '/iso/competencies', label: 'GET /iso/competencies' },
  // GET /blog/posts is @Public() (the marketing site's published feed) and is
  // therefore exempt from FeatureGuard by design — probe the authenticated one.
  { feature: 'blog', path: '/blog/admin/posts', label: 'GET /blog/admin/posts' },
  { feature: 'contact', path: '/contact/inquiries', label: 'GET /contact/inquiries' },
  { feature: 'teacher-portal', path: '/portal/teacher/classes', label: 'GET /portal/teacher/classes' },
  { feature: 'student-portal', path: '/portal/student/grades', label: 'GET /portal/student/grades' },
  { feature: 'parent-portal', path: '/parents', label: 'GET /parents' },
  // core platform — no FEATURES_MAP key, must never be tier-gated
  { feature: null, path: '/messages/inbox', label: 'GET /messages/inbox' },
  { feature: null, path: '/deliberation', label: 'GET /deliberation' },
  { feature: null, path: '/audit', label: 'GET /audit' },
  { feature: null, path: '/branding', label: 'GET /branding' },
];

/** PDF kinds and the feature whose data they render (PDF_KIND_FEATURE). */
const PDF_PROBES: Array<{ feature: string | null; kind: string; query: string }> = [
  { feature: 'students', kind: 'enrollment-certificate', query: 'studentId=1' },
  { feature: 'transcripts', kind: 'transcript', query: 'transcriptId=1' },
  { feature: 'student-payments', kind: 'payment-receipt', query: 'paymentId=1' },
  { feature: 'teacher-payments', kind: 'teacher-payslip', query: 'paymentId=1' },
  { feature: 'attendance', kind: 'attendance-report', query: 'studentId=1' },
  { feature: 'grades', kind: 'grade-report', query: 'studentId=1' },
  { feature: 'exams', kind: 'exam-convocation', query: 'studentId=1&examId=1' },
  // Deliberation is core platform on every tier — deliberately not in the map.
  { feature: null, kind: 'deliberation-pv', query: 'classId=1' },
];

const TENANT = 'entgate';

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('AUTH_SECRET must be set to run the entitlements e2e');
  // This suite fires several hundred authenticated requests from one IP in a few
  // seconds — far past RATE_LIMIT_AUTH (100/min). The limiter reads the env per
  // request, so switching it off here affects only this in-process gateway; what
  // is under test is the feature gate, not the throttle (rate-limit.middleware
  // has its own coverage).
  process.env.RATE_LIMIT = 'false';

  const app = await NestFactory.create(TestBackendModule, { logger: false });
  const migrations = app.get(MigrationRunner);
  const repo = app.get(ControlPlaneRepo);
  const provisioning = app.get(ProvisioningService);
  const runtime = app.get(PluginRuntime);
  const db = app.get(Database);

  await migrations.runControlPlane();
  await provisioning.deprovisionTenant(TENANT).catch(() => undefined);
  await provisioning.provisionTenant(TENANT, 'Entitlement Gate Test');

  const plugins = [
    studentsPlugin, teachersPlugin, coursesPlugin, classesPlugin, gradesPlugin,
    attendancePlugin, transcriptsPlugin, internshipsPlugin, documentsPlugin,
    teacherPaymentsPlugin, schedulingPlugin, messagesPlugin,
  ];
  for (const p of plugins) await runtime.register(p).catch(() => undefined);
  for (const p of plugins) {
    await repo.grantEntitlement(TENANT, p.manifest.entitlement);
    await runtime.enableForTenant(TENANT, p.manifest.id).catch(() => undefined);
  }

  const admin = jwt.sign(
    { userId: `admin-${TENANT}`, email: `admin@${TENANT}.test`, tenantId: TENANT, role: 'Admin' },
    secret,
    { algorithm: 'HS256', expiresIn: 3600 },
  );

  const PORT = Number(process.env.E2E_ENTITLEMENTS_PORT ?? 4131);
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
  const setTier = async (tier: SubscriptionTier) => {
    const r = await send('PUT', '/subscription', admin, { tier });
    if (!r.ok) throw new Error(`could not set tier ${tier}: ${r.status}`);
  };
  const truncate = async (table: string) => db.tenantQueryForTenant(TENANT, `DELETE FROM ${table}`);

  try {
    // ========================================================================
    banner('1. Every FEATURES_MAP key has a route that enforces it');
    // A key nobody enforces is a paid feature a starter tenant can simply use.
    // `ai-fixer` is the one documented exception: the feedback widget is
    // available on every tier by design (see feedback.controller.ts), so the key
    // is unused — assert that explicitly instead of letting it hide in a diff.
    const probed = new Set(PROBES.map((p) => p.feature).filter(Boolean) as string[]);
    const portalTabKeys = FEATURES_MAP.enterprise.filter((f) => f.startsWith('portal.'));
    const unprobed = FEATURES_MAP.enterprise.filter(
      (f) => !probed.has(f) && !portalTabKeys.includes(f) && f !== 'ai-fixer',
    );
    check(`every tier-gated feature key has a probe (missing: ${unprobed.join(', ') || 'none'})`, unprobed.length === 0);
    check('ai-fixer is the only unenforced key, and feedback is all-tier by design', FEATURES_MAP.enterprise.includes('ai-fixer'));

    // ========================================================================
    for (const tier of SUBSCRIPTION_TIERS) {
      banner(`2.${SUBSCRIPTION_TIERS.indexOf(tier) + 1} Feature matrix — ${tier}`);
      await setTier(tier);
      const owned = FEATURES_MAP[tier];

      const sub = await send('GET', '/subscription', admin);
      check(`${tier}: GET /subscription reports tier + TIER_LIMITS`,
        sub.body.tier === tier
        && sub.body.limits.maxStudents === TIER_LIMITS[tier].maxStudents
        && sub.body.limits.maxTeachers === TIER_LIMITS[tier].maxTeachers
        && sub.body.limits.maxClasses === TIER_LIMITS[tier].maxClasses);

      for (const p of PROBES) {
        const res = await send('GET', p.path, admin);
        const shouldDeny = p.feature !== null && !owned.includes(p.feature);
        if (shouldDeny) {
          check(`${tier}: ${p.label} → 403 (${p.feature} not in tier)`, res.status === 403);
        } else {
          check(`${tier}: ${p.label} → not 403${p.feature === null ? ' (core platform)' : ''}`, res.status !== 403);
        }
      }

      banner(`3.${SUBSCRIPTION_TIERS.indexOf(tier) + 1} PDF renderer is gated per kind — ${tier}`);
      for (const p of PDF_PROBES) {
        const res = await send('GET', `/documents/pdf/${p.kind}?${p.query}`, admin);
        const shouldDeny = p.feature !== null && !owned.includes(p.feature);
        check(
          `${tier}: GET /documents/pdf/${p.kind} → ${shouldDeny ? '403' : 'not 403'}`,
          shouldDeny ? res.status === 403 : res.status !== 403,
        );
      }
    }

    // ========================================================================
    banner('4. Denials use the existing FeatureGuard error shape');
    await setTier('starter');
    const denied = await send('GET', '/internships', admin);
    check('403 body carries the standard upgrade message',
      denied.status === 403 && typeof denied.body.message === 'string' && denied.body.message.includes('Upgrade'));
    check('403 leaks no tier/feature internals',
      !JSON.stringify(denied.body).includes('starter') && !JSON.stringify(denied.body).includes('internships'));

    // ========================================================================
    banner('5. Resource limits — exact boundaries on every tier');
    check('enterprise students are unlimited (null), not a numeric sentinel', TIER_LIMITS.enterprise.maxStudents === null);
    check('starter caps at 200 students and professional at 1,000', TIER_LIMITS.starter.maxStudents === 200 && TIER_LIMITS.professional.maxStudents === 1000);
    const seed = async (table: string, n: number, sql: string) => {
      await truncate(table);
      if (n > 0) await db.tenantQueryForTenant(TENANT, sql.replace('$N', String(n)));
    };
    const seedStudents = (n: number) => seed('students__student', n,
      `INSERT INTO students__student (name, email) SELECT 'S'||g, 's'||g||'@ent.test' FROM generate_series(1,$N) g`);
    const seedTeachers = (n: number) => seed('teachers__teacher', n,
      `INSERT INTO teachers__teacher (name, email) SELECT 'T'||g, 't'||g||'@ent.test' FROM generate_series(1,$N) g`);
    const seedClasses = (n: number) => seed('classes__class', n,
      `INSERT INTO classes__class (course_id, teacher_id, name, start_date, end_date, capacity)
         SELECT '1','1','C'||g, DATE '2026-01-01', DATE '2026-06-30', 30 FROM generate_series(1,$N) g`);

    // 409 is the cap; any other status means the cap did not fire. Asserting on
    // 409 rather than on 2xx keeps the check about the LIMIT and not about the
    // downstream plugin validation of the payload.
    const createStudent = async () => (await send('POST', '/students', admin, { gender: 'F', name: 'Boundary', email: `b${Date.now()}@ent.test` })).status;
    const createTeacher = async () => (await send('POST', '/teachers', admin, { name: 'Boundary', email: `bt${Date.now()}@ent.test` })).status;
    const createClass = async () => (await send('POST', '/classes', admin, {
      courseId: '1', teacherId: '1', name: 'Boundary', startDate: '2026-01-01', endDate: '2026-06-30', room: 'R', capacity: 30,
    })).status;

    banner('5b. A downgrade over the student cap deletes nobody');
    await setTier('enterprise');
    check('enterprise stores a null student cap', (await repo.getTenant(TENANT))?.max_students === null);
    const over = (TIER_LIMITS.starter.maxStudents ?? 0) + 1;
    await seedStudents(over);
    const kept = await db.tenantQueryForTenant<{ c: number }>(TENANT, `SELECT count(*)::int AS c FROM students__student`);
    await setTier('starter');
    const still = await db.tenantQueryForTenant<{ c: number }>(TENANT, `SELECT count(*)::int AS c FROM students__student`);
    check('downgrade to starter keeps every student', (kept[0]?.c ?? 0) === over && (still[0]?.c ?? 0) === over);
    check('the destination cap is 200, not a sentinel', (await repo.getTenant(TENANT))?.max_students === 200);
    check('a further student is refused → 409', (await createStudent()) === 409);
    const afterRefuse = await db.tenantQueryForTenant<{ c: number }>(TENANT, `SELECT count(*)::int AS c FROM students__student`);
    check('the refused create added no row', (afterRefuse[0]?.c ?? 0) === over);

    for (const tier of SUBSCRIPTION_TIERS) {
      await setTier(tier);
      const { maxStudents, maxTeachers, maxClasses } = TIER_LIMITS[tier];

      if (maxStudents === null) {
        await seedStudents(1200);
        check(`${tier}: 1201st student allowed (unlimited)`, (await createStudent()) !== 409);
      } else {
        await seedStudents(maxStudents - 1);
        check(`${tier}: student #${maxStudents} allowed`, (await createStudent()) !== 409);
        await seedStudents(maxStudents);
        check(`${tier}: student #${maxStudents + 1} → 409`, (await createStudent()) === 409);
      }

      if (maxTeachers === null) {
        await seedTeachers(150);
        check(`${tier}: 151st teacher allowed (unlimited)`, (await createTeacher()) !== 409);
      } else {
        await seedTeachers(maxTeachers - 1);
        check(`${tier}: teacher #${maxTeachers} allowed`, (await createTeacher()) !== 409);
        await seedTeachers(maxTeachers);
        check(`${tier}: teacher #${maxTeachers + 1} → 409`, (await createTeacher()) === 409);
      }

      if (maxClasses === null) {
        await seedClasses(600);
        check(`${tier}: 601st class allowed (unlimited)`, (await createClass()) !== 409);
      } else {
        await seedClasses(maxClasses - 1);
        check(`${tier}: class #${maxClasses} allowed`, (await createClass()) !== 409);
        await seedClasses(maxClasses);
        check(`${tier}: class #${maxClasses + 1} → 409`, (await createClass()) === 409);
      }
    }

    // ========================================================================
    banner('6. Usage counts stay LIVE (never served from the feature cache)');
    // TenantCacheService fronts getSubscription/checkFeature, never checkLimits —
    // a cached usage count would let a tenant walk past its cap for the TTL.
    await setTier('starter');
    await seedStudents(10);
    const before = await send('GET', '/subscription/limits', admin);
    await db.tenantQueryForTenant(TENANT, `INSERT INTO students__student (name, email) VALUES ('Live', 'live@ent.test')`);
    const after = await send('GET', '/subscription/limits', admin);
    check('a row inserted between two reads is visible immediately',
      before.body.studentCount === 10 && after.body.studentCount === 11);
  } finally {
    await provisioning.deprovisionTenant(TENANT).catch(() => undefined);
  }

  banner('ENTITLEMENT ENFORCEMENT — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) if (!v) console.log(`  ✗ ${k}`);
  const passed = Object.values(results).filter(Boolean).length;
  console.log(`\n${allPass ? '✅ ENTITLEMENTS E2E VERIFIED' : '❌ SOME CHECKS FAILED'} (${passed}/${Object.keys(results).length})\n`);

  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
