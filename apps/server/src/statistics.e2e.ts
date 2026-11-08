import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PlatformModule, loadDotenv, MigrationRunner, ProvisioningService, ControlPlaneRepo, PluginRuntime, Database } from '@eduscola/core';
import {
  DEFAULT_ROLE_PERMISSIONS,
  FEATURES_MAP,
  GENDER_KEYS,
  METRIC_REASONS,
  PAYMENT_FEE_TYPES,
  MANAGEABLE_FEATURE_KEYS,
  StatisticsAttendanceSchema,
  StatisticsEnrollmentSchema,
  StatisticsFinanceSchema,
  StatisticsGradesSchema,
  StatisticsOverviewSchema,
  StatisticsTeachersSchema,
  STATISTICS_STATEMENT_TIMEOUT,
  withStatsTimeout,
  PluginExecutionContext,
} from '@eduscola/contracts';
import schedulingPlugin from '@eduscola/plugin-scheduling';
import programsPlugin from '@eduscola/plugin-programs';
import teachersPlugin from '@eduscola/plugin-teachers';
import coursesPlugin from '@eduscola/plugin-courses';
import classesPlugin from '@eduscola/plugin-classes';
import studentsPlugin from '@eduscola/plugin-students';
import gradesPlugin from '@eduscola/plugin-grades';
import attendancePlugin from '@eduscola/plugin-attendance';
import paymentsPlugin from '@eduscola/plugin-payments';
import analyticsPlugin from '@eduscola/plugin-analytics';
import * as jwt from 'jsonwebtoken';
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
import { GatewayModule } from '../../gateway/src/gateway.module';

/* eslint-disable no-console */
/**
 * Statistics e2e — /statistics/*: exact KPI values on a hand-built dataset,
 * year scoping, people vs rows, re-enrolment, soft-deleted / cancelled /
 * pre-enrolled rows, gender normalisation, CC weighting + bins, attendance
 * (justified absences), the payments ledger (paid / partial / cancelled /
 * refund / deleted), demo-world exclusion, tenant isolation, role + tier +
 * per-section feature gating, and no PII in any payload.
 *
 * Runs on its OWN two tenants (stat_a, stat_b), wiped at start and seeded with
 * parameterised SQL (cohorts have no create endpoint), then read through HTTP
 * only — never the shared acme/globex demo tenants, never production.
 */
@Module({ imports: [PlatformModule, GatewayModule] })
class TestBackendModule {}

const results: Record<string, boolean> = {};
const check = (c: string, ok: boolean) => { results[c] = ok; console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${c}`); };
const banner = (t: string) => console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
const near = (a: unknown, b: number) => typeof a === 'number' && Math.abs(a - b) < 1e-9;

/**
 * The SPA's Statistics wording: the French catalogue (apps/web/src/i18n/locales/fr/statistics.ts,
 * keyed by the English text) compiled and evaluated here — the same trick offers-parity uses, so
 * the web strings are checked without a browser test runner. Locale files stay import-free.
 */
const WEB = path.join(__dirname, '../../web/src');
function loadCatalogue(ns: string): Record<string, string> {
  const source = fs.readFileSync(path.join(WEB, `i18n/locales/fr/${ns}.ts`), 'utf8');
  if (/^\s*import\s/m.test(source)) throw new Error(`apps/web/src/i18n/locales/fr/${ns}.ts must stay import-free`);
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 } }).outputText;
  const exported: Record<string, unknown> = {};
  new Function('exports', js)(exported);
  return exported.default as Record<string, string>;
}
/** The French the dashboard can read: every app-bundle namespace plus common (see i18n/locales/fr/app.ts). */
function loadAppFrench(): Record<string, string> {
  const dir = path.join(WEB, 'i18n/locales/fr');
  const out: Record<string, string> = {};
  for (const f of fs.readdirSync(dir)) {
    const ns = f.replace(/\.ts$/, '');
    if (['app', 'site', 'marketing', 'auth', 'landing'].includes(ns)) continue;
    Object.assign(out, loadCatalogue(ns));
  }
  return out;
}
/** `const NAME: Record<string, TranslationKey> = { code: msg('Key'), … }` in StatisticsPage.tsx → code → key. */
function pageTable(source: string, name: string): Record<string, string> {
  const body = new RegExp(`const ${name}[^=]*=\\s*\\{([\\s\\S]*?)\\n\\};`).exec(source)?.[1] ?? '';
  return Object.fromEntries([...body.matchAll(/(\w+):\s*msg\('((?:[^'\\]|\\.)*)'\)/g)].map((m) => [m[1], m[2].replace(/\\'/g, "'")]));
}
const placeholders = (str: string) => [...str.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

const A = 'stat_a';
const B = 'stat_b';
const WIPE = [
  'payments__receipt', 'payments__payment', 'attendance__record', 'attendance__session', 'grades__grade',
  'classes__class_course_teacher', 'classes__class_student', 'classes__class', 'classes__cohort',
  'courses__course', 'students__enrollment', 'students__student', 'students__person',
  'teachers__teacher_year', 'teachers__teacher', 'programs__program', 'scheduling__academic_year',
];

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
  for (const [id, name] of [[A, 'Stat A'], [B, 'Stat B']] as const) {
    if (!(await repo.getTenant(id))) await provisioning.provisionTenant(id, name);
  }
  const plugins = [schedulingPlugin, programsPlugin, teachersPlugin, coursesPlugin, classesPlugin, studentsPlugin, gradesPlugin, attendancePlugin, paymentsPlugin, analyticsPlugin];
  for (const p of plugins) await runtime.register(p);
  for (const t of [A, B]) {
    for (const p of plugins) { await repo.grantEntitlement(t, p.manifest.entitlement); await runtime.enableForTenant(t, p.manifest.id); }
    await repo.updateSubscription(t, 'enterprise');
    for (const tbl of WIPE) await db.tenantQueryForTenant(t, `DELETE FROM ${tbl}`);
  }
  // Default roles back to the contract presets, so a previous failed run's edits cannot leak in.
  for (const t of [A, B]) {
    for (const role of await repo.listRoles(t)) {
      if (role.is_default && role.name in DEFAULT_ROLE_PERMISSIONS) await repo.updateRole(t, role.id, { permissions: DEFAULT_ROLE_PERMISSIONS[role.name] });
      if (!role.is_default) await repo.deleteRole(t, role.id).catch(() => undefined);
    }
  }

  const q = <T = Record<string, unknown>>(t: string, sql: string, params: unknown[] = []) => db.tenantQueryForTenant<T>(t, sql, params);
  const one = async (t: string, sql: string, params: unknown[] = []) => String((await q<{ id: string }>(t, sql, params))[0].id);

  /* ------------------------------------------------------------ seed stat_a */
  const y1 = await one(A, `INSERT INTO scheduling__academic_year (name, start_date, end_date, is_active) VALUES ('2024/2025', '2024-09-01', '2025-07-31', false) RETURNING id`);
  const y2 = await one(A, `INSERT INTO scheduling__academic_year (name, start_date, end_date, is_active) VALUES ('2025/2026', '2025-09-01', '2026-07-31', true) RETURNING id`);
  const p1 = await one(A, `INSERT INTO programs__program (name, code) VALUES ('Génie Informatique', 'GI') RETURNING id`);
  const pDemo = await one(A, `INSERT INTO programs__program (name, code) VALUES ('[DEMO] Filière de démonstration', 'DEMO-PROG') RETURNING id`);
  // Cohort ids have no sequence (the rows came from an import), so the test picks them.
  let cohortId = 5000;
  const cohort = (name: string, year: string, program: string) =>
    one(A, `INSERT INTO classes__cohort (id, name, program_id, academic_year_id) VALUES ($1, $2, $3, $4) RETURNING id`, [++cohortId, name, program, year]);
  const c1 = await cohort('GI 1', y2, p1);
  const c2 = await cohort('GI 2', y2, p1);
  const cDemo = await cohort('[DEMO] Classe de démonstration', y2, pDemo);
  const c0 = await cohort('GI ancienne', y1, p1);
  const course = (name: string, code: string) => one(A, `INSERT INTO courses__course (name, code) VALUES ($1, $2) RETURNING id`, [name, code]);
  const k1 = await course('Algorithmique', 'ALG');
  const k2 = await course('Bases de données', 'BD');
  const kDemo = await course('[DEMO] Matière', 'DEMO-M1');

  const person = () => one(A, 'INSERT INTO students__person DEFAULT VALUES RETURNING id');
  let seq = 0;
  const student = async (o: { year: string; person: string | null; cohort?: string | null; program?: string; gender?: string | null; nationality?: string | null; status?: string; cancelled?: boolean; deleted?: boolean; name?: string; email?: string }) => {
    seq += 1;
    return one(A,
      `INSERT INTO students__student (name, email, academic_year_id, person_id, class_id, program_id, gender, nationality, status, is_cancelled, deleted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, CASE WHEN $11::boolean THEN now() END) RETURNING id`,
      [o.name ?? `Étudiant ${seq}`, o.email ?? `etudiant${seq}@stat.test`, o.year, o.person, o.cohort ?? null, o.program ?? p1,
        o.gender ?? null, o.nationality ?? null, o.status ?? 'registered', o.cancelled ?? false, o.deleted ?? false]);
  };

  // 25 people in 2024/2025 (cohort C0); the first 20 of them re-enrol in 2025/2026 (C1).
  const bulkPeople: string[] = [];
  for (let i = 0; i < 25; i++) bulkPeople.push(await person());
  for (const pp of bulkPeople) await student({ year: y1, person: pp, cohort: c0, gender: 'F', nationality: 'Tunisienne' });
  const bulkY2: string[] = [];
  for (const pp of bulkPeople.slice(0, 20)) bulkY2.push(await student({ year: y2, person: pp, cohort: c1, gender: 'F', nationality: 'Tunisienne' }));
  // Named individuals of 2025/2026.
  const pA = await person();
  await student({ year: y1, person: pA, cohort: c0, gender: 'F', nationality: 'Tunisienne' });
  const sA = await student({ year: y2, person: pA, cohort: c1, gender: 'F', nationality: 'Tunisienne', name: 'Alice Secret', email: 'alice.secret@stat.test' });
  const pB = await person();
  const sB = await student({ year: y2, person: pB, cohort: c1, gender: 'Femme', nationality: 'tunisienne' });
  await student({ year: y2, person: pB, cohort: c2, gender: 'Femme', nationality: 'tunisienne' }); // same person, 2nd row
  const sC = await student({ year: y2, person: await person(), cohort: c2, gender: 'M', nationality: 'Française' });
  const sD = await student({ year: y2, person: await person(), cohort: c2, gender: null, nationality: null });
  const sF = await student({ year: y2, person: null, cohort: c2, gender: 'H', nationality: 'Algérienne' });
  // Excluded from 2025/2026: cancelled, soft-deleted, pre-enrolled, demo.
  await student({ year: y2, person: await person(), cohort: c1, cancelled: true });
  await student({ year: y2, person: await person(), cohort: c1, deleted: true });
  await student({ year: y2, person: await person(), cohort: c1, status: 'pre_enrolled' });
  const sDemo = await student({ year: y2, person: await person(), cohort: cDemo, program: pDemo, name: '[DEMO] Faux Étudiant', email: 'faux@demo-eduscola.example' });
  // 2024/2025 only: a person who did not come back, and a row with no person_id.
  await student({ year: y1, person: await person(), cohort: c0 });
  await student({ year: y1, person: null, cohort: c0 });
  // 2025/2026 = 25 people (20 bulk + A, B, C, D, F) on 26 rows; 2024/2025 = 28 people.
  // Re-enrolment: 27 traceable 2024/2025 people (one has no person_id), 21 back.

  // Teachers: 2 in 2025/2026, 1 in 2024/2025, + a demo one.
  const teacher = (name: string, email: string) => one(A, 'INSERT INTO teachers__teacher (name, email) VALUES ($1, $2) RETURNING id', [name, email]);
  const t1 = await teacher('Prof Un', 'un@stat.test');
  const t2 = await teacher('Prof Deux', 'deux@stat.test');
  const t3 = await teacher('Prof Trois', 'trois@stat.test');
  const tDemo = await teacher('[DEMO] Prof', 'prof@demo-eduscola.example');
  for (const [t, y] of [[t1, y2], [t2, y2], [t3, y1], [tDemo, y2]]) await q(A, 'INSERT INTO teachers__teacher_year (teacher_id, academic_year_id) VALUES ($1, $2)', [t, y]);
  // Assignments: C1×K1→T1, C1×K2→T2, demo; C2 has none.
  for (const [c, k, t] of [[c1, k1, t1], [c1, k2, t2], [cDemo, kDemo, tDemo]]) {
    // Same id rule as classes.assignCourseTeacher (the table has no sequence).
    await q(A, `INSERT INTO classes__class_course_teacher (id, class_id, course_id, teacher_id)
                SELECT COALESCE(MAX(id), 0) + 1, $1, $2, $3 FROM classes__class_course_teacher`, [c, k, t]);
  }

  // Grades: bulk student i gets ONE cc mark of value i on C1×K1 (notes 0..19);
  // Alice: cc 10 (coef 1) + project 16 (coef 2) → 14; + an exam mark (not CC);
  // a deleted mark, a demo mark, and a 2024/2025 mark, all excluded.
  const grade = (s: string, c: string, k: string, category: string, value: number, coef = 1, year = y2, deleted = false) =>
    q(A, `INSERT INTO grades__grade (class_id, student_id, course_id, category, value, coefficient, academic_year_id, deleted_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $8::boolean THEN now() END)`, [c, s, k, category, value, coef, year, deleted]);
  for (let i = 0; i < 20; i++) await grade(bulkY2[i], c1, k1, 'cc', i);
  await grade(sA, c1, k1, 'cc', 10, 1);
  await grade(sA, c1, k1, 'project', 16, 2);
  await grade(sA, c1, k1, 'exam', 3);
  await grade(sB, c1, k1, 'cc', 20, 1, y2, true);
  await grade(sDemo, cDemo, kDemo, 'cc', 20);
  await grade(sC, c1, k1, 'cc', 20, 1, y1);

  // Attendance: 25 records on C1 (20 present, 5 absent of which 2 justified) + a demo session.
  const sess1 = await one(A, `INSERT INTO attendance__session (class_id, date, academic_year_id) VALUES ($1, '2025-10-06', $2) RETURNING id`, [c1, y2]);
  const sess2 = await one(A, `INSERT INTO attendance__session (class_id, date, academic_year_id) VALUES ($1, '2025-11-03', $2) RETURNING id`, [c1, y2]);
  const att = (sess: string, s: string, status: string, justified = false) =>
    q(A, 'INSERT INTO attendance__record (session_id, student_id, status, justified) VALUES ($1, $2, $3, $4)', [sess, s, status, justified]);
  for (let i = 0; i < 20; i++) await att(sess1, bulkY2[i], 'present');
  await att(sess2, sA, 'absent', true);
  await att(sess2, sB, 'absent', true);
  await att(sess2, sC, 'absent');
  await att(sess2, sD, 'absent');
  await att(sess2, sF, 'absent');
  const sessDemo = await one(A, `INSERT INTO attendance__session (class_id, date, academic_year_id) VALUES ($1, '2025-10-06', $2) RETURNING id`, [cDemo, y2]);
  await att(sessDemo, sDemo, 'absent');

  // Payments of 2025/2026 (TND).
  const pay = (o: { s: string; amount: number; status: string; due: string; paid?: string | null; direction?: string; year?: string; deleted?: boolean; fee?: string }) =>
    one(A, `INSERT INTO payments__payment (student_id, amount, due_date, status, payment_date, direction, academic_year_id, fee_type, deleted_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $9::boolean THEN now() END) RETURNING id`,
      [o.s, o.amount, o.due, o.status, o.paid ?? null, o.direction ?? 'in', o.year ?? y2, o.fee ?? 'tuition', o.deleted ?? false]);
  await pay({ s: sA, amount: 1000, status: 'paid', due: '2025-10-01', paid: '2025-10-01' });
  const partial = await pay({ s: sB, amount: 500, status: 'partial', due: '2099-01-01', fee: 'registration' });
  await q(A, `INSERT INTO payments__receipt (payment_id, student_id, amount, received_on, method, receipt_number) VALUES ($1, $2, 200, '2025-11-15', 'cash', 'R-STAT-1')`, [partial, sB]);
  await pay({ s: sC, amount: 300, status: 'unpaid', due: '2020-01-01' }); // overdue
  await pay({ s: sD, amount: 999, status: 'cancelled', due: '2025-10-01' });
  await pay({ s: sA, amount: 100, status: 'paid', due: '2025-12-01', paid: '2025-12-01', direction: 'out' }); // refund
  await pay({ s: sF, amount: 400, status: 'partial', due: '2099-01-01' }); // no receipt
  await pay({ s: sDemo, amount: 777, status: 'paid', due: '2025-10-01', paid: '2025-10-01' });
  await pay({ s: sA, amount: 5000, status: 'paid', due: '2024-10-01', paid: '2024-10-01', year: y1 });
  await pay({ s: sC, amount: 50, status: 'unpaid', due: '2020-01-01', deleted: true });
  for (let i = 0; i < 20; i++) await pay({ s: bulkY2[i], amount: 10, status: 'paid', due: '2025-10-01', paid: '2025-10-15' });
  // billed 2200+200 = 2400; collected 1000+200+200 = 1400; outstanding 300+300+400 = 1000; 24 charges.

  /* ------------------------------------------------------------ seed stat_b */
  const yb = await one(B, `INSERT INTO scheduling__academic_year (name, start_date, end_date, is_active) VALUES ('2025/2026', '2025-09-01', '2026-07-31', true) RETURNING id`);
  await q(B, `INSERT INTO students__student (name, email, academic_year_id) VALUES ('Bob B', 'bob@statb.test', $1)`, [yb]);

  /* ------------------------------------------------------------ HTTP */
  const token = (tenantId: string, role: string) => jwt.sign({ userId: `u-${tenantId}-${role}`, email: `${role.toLowerCase()}@${tenantId}.test`, tenantId, role }, secret, { algorithm: 'HS256', expiresIn: 3600 });
  const admin = token(A, 'Admin');
  const PORT = Number(process.env.E2E_STATISTICS_PORT ?? 4118);
  await app.listen(PORT);
  const base = `http://localhost:${PORT}`;
  const get = async (path: string, tok?: string) => {
    const r = await fetch(`${base}${path}`, { headers: tok ? { Authorization: `Bearer ${tok}` } : {} });
    return { status: r.status, body: (await r.json().catch(() => ({}))) as any };
  };
  const all: unknown[] = [];
  const stat = async (section: string, tok = admin, year: string | null = y2) => {
    const r = await get(`/statistics/${section}${year ? `?academicYearId=${year}` : ''}`, tok);
    if (r.status === 200) all.push(r.body);
    return r;
  };

  try {
    banner('0. EN/FR catalogue + SPA contract mirror');
    const stats = loadCatalogue('statistics');
    const entries = Object.entries(stats);
    check(`every one of the ${entries.length} strings has non-empty French`, entries.length > 50 && entries.every(([k, v]) => k.trim() !== '' && v.trim() !== ''));
    const source = (k: string) => k.replace(/^[a-zA-Z][a-zA-Z0-9_-]*::/, '');
    const mismatched = entries.filter(([k, v]) => placeholders(source(k)) !== placeholders(v)).map(([k]) => k);
    check(`English keys and French use the same {placeholders} (mismatch: ${mismatched.join(', ') || 'none'})`, mismatched.length === 0);
    const page = fs.readFileSync(path.join(WEB, 'pages/StatisticsPage.tsx'), 'utf8');
    const french = loadAppFrench();
    const reasons = pageTable(page, 'REASON_TEXT');
    const genders = pageTable(page, 'GENDER_TEXT');
    const fees = pageTable(page, 'FEE_TEXT');
    const untranslated = [...Object.values(reasons), ...Object.values(genders), ...Object.values(fees)].filter((k) => !(k in french));
    check(`every reason / gender / fee label has French (missing: ${untranslated.join(', ') || 'none'})`, untranslated.length === 0);
    const missingReasons = METRIC_REASONS.filter((r) => !(r in reasons));
    check(`every MetricReason has wording (missing: ${missingReasons.join(', ') || 'none'})`, missingReasons.length === 0);
    check('every gender key has wording', GENDER_KEYS.every((k) => k in genders));
    const missingFees = PAYMENT_FEE_TYPES.filter((f) => !(f in fees));
    check(`every payment fee type has wording (missing: ${missingFees.join(', ') || 'none'})`, missingFees.length === 0);
    const api = fs.readFileSync(path.join(WEB, 'api.ts'), 'utf8');
    const mirrored = /export type StatisticsMetricReason =([^;]+);/.exec(api)?.[1] ?? '';
    const webReasons = [...mirrored.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort();
    check('SPA StatisticsMetricReason mirrors the contract exactly', JSON.stringify(webReasons) === JSON.stringify([...METRIC_REASONS].sort()));

    // withStatsTimeout: transaction-local set_config first, then the plugin queries.
    const seen: Array<{ sql: string; params?: unknown[] }> = [];
    const fakeCtx = { tx: async (fn: (t: { query: (sql: string, params?: unknown[]) => Promise<unknown[]> }) => Promise<unknown>) => fn({ query: async (sql: string, params?: unknown[]) => { seen.push({ sql, params }); return []; } }) } as unknown as PluginExecutionContext;
    await withStatsTimeout(fakeCtx, async (q) => { await q.query('SELECT 1'); });
    check('statistics queries run after a transaction-local statement_timeout',
      seen.length === 2
      && seen[0].sql === `SELECT set_config('statement_timeout', $1, true)`
      && seen[0].params?.[0] === STATISTICS_STATEMENT_TIMEOUT
      && seen[1].sql === 'SELECT 1');

    banner('1. Contracts: tier, catalogue, Manager default');
    check('statistics is in professional + enterprise, not starter',
      FEATURES_MAP.professional.includes('statistics') && FEATURES_MAP.enterprise.includes('statistics') && !FEATURES_MAP.starter.includes('statistics'));
    check('statistics is grantable in the role editor', MANAGEABLE_FEATURE_KEYS.includes('statistics'));
    check('Manager preset: view statistics, no write', !!DEFAULT_ROLE_PERMISSIONS.Manager?.view.includes('statistics') && !DEFAULT_ROLE_PERMISSIONS.Manager?.write.includes('statistics'));

    banner('2. Enrolment');
    const en = (await stat('enrollment')).body;
    check('enrollment matches the contract schema', StatisticsEnrollmentSchema.safeParse(en).success);
    check('period = selected year + previous year', en.period?.academicYearId === y2 && en.period?.previousAcademicYearId === y1 && en.period?.academicYearName === '2025/2026');
    check('enrolled counts PEOPLE (25), not rows (26)', en.enrolled?.value === 25 && en.enrollmentRows === 26);
    check('cancelled, soft-deleted, pre-enrolled and demo rows are excluded', en.enrolled?.value === 25);
    check('previous year: 28 people', en.previousEnrolled?.value === 28);
    check('change = (25 − 28) / 28', near(en.change?.value, (25 - 28) / 28) && en.change?.n === 28);
    check('re-enrolment = 21 / 27 (rows without person_id not eligible)', near(en.reEnrollment?.value, 21 / 27) && en.reEnrollment?.n === 27);
    const gender = Object.fromEntries((en.gender ?? []).map((g: { key: string; count: number }) => [g.key, g.count]));
    check('gender normalised: F + Femme → female 22, M + H → male 2, blank → unspecified 1', gender.female === 22 && gender.male === 2 && gender.unspecified === 1 && gender.other === undefined);
    const nat = Object.fromEntries((en.nationality ?? []).map((g: { key: string; count: number }) => [g.key, g.count]));
    check('nationality: case-folded, small groups → other, blank → unspecified', nat.Tunisienne === 22 && nat.__other === 2 && nat.__unspecified === 1 && nat['Française'] === undefined);
    const byGroup = Object.fromEntries((en.byGroup ?? []).map((g: { name: string; count: number }) => [g.name, g.count]));
    check('by cohort: GI 1 = 22, GI 2 = 4 (names resolved, demo cohort absent)', byGroup['GI 1'] === 22 && byGroup['GI 2'] === 4 && !Object.keys(byGroup).some((k) => k.startsWith('[DEMO]')));
    check('by programme: Génie Informatique = 25, demo programme absent', en.byProgram?.length === 1 && en.byProgram[0].name === 'Génie Informatique' && en.byProgram[0].count === 25);
    check('demo exclusions are reported', en.quality?.demoExcluded?.programs === 1 && en.quality?.demoExcluded?.groups === 1 && en.quality?.demoExcluded?.students === 1);
    const enY1 = (await stat('enrollment', admin, y1)).body;
    check('year scoping: 2024/2025 → 28 people, no previous year → change unavailable', enY1.enrolled?.value === 28 && enY1.change?.status === 'unavailable' && enY1.change?.reason === 'no_previous_year' && enY1.change?.value === null);
    const enNone = await stat('enrollment', admin, '999999999');
    check('unknown year → 200 with every metric unavailable (never 0)', enNone.status === 200 && enNone.body.enrolled?.value === null && enNone.body.enrolled?.reason === 'no_academic_year');
    const enActive = (await stat('enrollment', admin, null)).body;
    check('no year given → the active year', enActive.period?.academicYearId === y2);
    check('malformed academicYearId → 400', (await get('/statistics/enrollment?academicYearId=1%20OR%201=1', admin)).status === 400);

    banner('3. Teachers + assignments');
    const te = (await stat('teachers')).body;
    check('teachers matches the contract schema', StatisticsTeachersSchema.safeParse(te).success);
    check('teachers = year members (2), demo excluded; previous year 1', te.teachers?.value === 2 && te.previousTeachers?.value === 1);
    check('assignments: 2 pairs, 2 teachers, 2 groups in year', te.assignments?.pairs === 2 && te.assignments?.teachersAssigned === 2 && te.assignments?.groupsInYear === 2);
    check('groups without any assignment: 1 of 2', te.assignments?.groupsWithoutAssignment?.value === 1 && te.assignments?.groupsWithoutAssignment?.n === 2);
    check('per-teacher buckets: two teachers with 1 assignment', te.assignments?.perTeacher?.find((b: { bucket: string }) => b.bucket === '1')?.teachers === 2);
    check('unassigned (group, subject) pairs are declared not derivable', te.unassignedPairs?.status === 'unavailable' && te.unassignedPairs?.reason === 'unassigned_pairs_not_derivable');

    banner('4. Assessments (CC)');
    const gr = (await stat('grades')).body;
    check('grades matches the contract schema', StatisticsGradesSchema.safeParse(gr).success);
    check('CC notes: 21 (20 + Alice), exam / deleted / demo / other-year marks excluded', gr.ccNotes?.n === 21);
    check('weighted CC note (10×1 + 16×2)/3 = 14 → mean (0+…+19 + 14)/21', near(gr.ccNotes?.mean?.value, (190 + 14) / 21));
    check('bins [0,4) [4,8) [8,12) [12,16) [16,20]: 4/4/4/5/4 (12.00 lands in 12–16)', JSON.stringify(gr.ccNotes?.bins?.map((b: { count: number }) => b.count)) === JSON.stringify([4, 4, 4, 5, 4]));
    check('student coverage = 21 / 25', near(gr.studentCoverage?.value, 21 / 25) && gr.studentCoverage?.n === 25);
    check('pair coverage withheld on 2 pairs (insufficient, n shown)', gr.pairCoverage?.status === 'insufficient' && gr.pairCoverage?.n === 2 && gr.pairCoverage?.value === null);
    check('final results withheld, exam marks counted', gr.finalResults?.status === 'unavailable' && gr.finalResults?.reason === 'final_results_not_reliable' && gr.examMarks === 1);

    banner('5. Attendance');
    const at = (await stat('attendance')).body;
    check('attendance matches the contract schema', StatisticsAttendanceSchema.safeParse(at).success);
    check('rate = 20 / 25 (justified absences stay absences); demo session excluded', near(at.rate?.value, 20 / 25) && at.rate?.n === 25 && at.present === 20 && at.absent === 5 && at.justified === 2 && at.sessions === 2);
    check('by group: GI 1 labelled, rate 0.8', at.byGroup?.length === 1 && at.byGroup[0].name === 'GI 1' && near(at.byGroup[0].rate?.value, 0.8));
    check('by month: 2025-10 and 2025-11', JSON.stringify(at.byMonth?.map((m: { month: string }) => m.month)) === JSON.stringify(['2025-10', '2025-11']));
    const legacyStats = await get(`/attendance/stats?academicYearId=${y2}`, admin);
    check('attendance.getStats (N+1 removed) still labels its classes', legacyStats.status === 200 && (legacyStats.body.byClass ?? legacyStats.body.stats?.byClass ?? []).some((c: { className: string | null }) => c.className === 'GI 1'));

    banner('6. Finance (payments ledger)');
    const fi = (await stat('finance')).body;
    check('finance matches the contract schema', StatisticsFinanceSchema.safeParse(fi).success);
    check('billed 2400 (cancelled, refund, deleted, demo, other year excluded)', near(fi.billed, 2400) && fi.charges === 24);
    check('collected 1400 (paid in full + receipts on the partial)', near(fi.collected, 1400));
    check('outstanding 1000 and billed = collected + outstanding', near(fi.outstanding, 1000) && near(fi.billed, fi.collected + fi.outstanding));
    check('collection rate = 1400 / 2400, n = 24 charges', near(fi.collectionRate?.value, 1400 / 2400) && fi.collectionRate?.n === 24);
    check('refunds reported beside collected: 100', near(fi.refunded, 100));
    check('overdue: 300 on 1 charge', near(fi.overdue?.amount, 300) && fi.overdue?.count === 1);
    check('partial charge without a receipt is flagged', fi.partialWithoutReceipts === 1);
    const fee = Object.fromEntries((fi.byFeeType ?? []).map((f: { feeType: string; billed: number }) => [f.feeType, f.billed]));
    check('by fee type: tuition 1900, registration 500', near(fee.tuition, 1900) && near(fee.registration, 500));
    const months = Object.fromEntries((fi.byMonth ?? []).map((m: { month: string; collected: number }) => [m.month, m.collected]));
    check('collected by month: Oct 1200, Nov 200 (receipt date)', near(months['2025-10'], 1200) && near(months['2025-11'], 200));
    const summary = await get(`/payments/summary?academicYearId=${y2}`, admin);
    check('outstanding agrees with payments.getSummary.totalDue', summary.status === 200 && near(summary.body.summary?.totalDue, fi.outstanding));

    banner('7. Overview');
    const ov = (await stat('overview')).body;
    check('overview matches the contract schema', StatisticsOverviewSchema.safeParse(ov).success);
    check('overview headline figures agree with the sections', ov.enrolled?.value === 25 && near(ov.change?.value, -3 / 28) && ov.teachers?.value === 2 && ov.groupsWithoutAssignment?.value === 1);

    banner('8. No PII in any statistics payload');
    const blob = JSON.stringify(all);
    check('no student name, e-mail or demo marker in any response', !/Alice|alice\.secret|@stat\.test|Étudiant|\[DEMO\]|demo-eduscola/.test(blob));
    check('no student id field in any response', !/"studentId"|"studentName"|"email"/.test(blob));

    banner('9. Tenant isolation');
    const bTok = token(B, 'Admin');
    const bEn = (await stat('enrollment', bTok, null)).body;
    check('stat_b sees its own 1 student, none of stat_a', bEn.enrolled?.value === 1 && bEn.byGroup?.every((g: { name: string | null }) => g.name !== 'GI 1'));
    const bForeign = (await stat('enrollment', bTok, y2)).body;
    check("stat_a's year id on stat_b → no such year, nothing leaks", bForeign.period?.academicYearId === null && bForeign.enrolled?.value === null);
    const crossTok = jwt.sign({ userId: 'x', email: 'x@x.test', tenantId: A, role: 'Admin' }, 'wrong-secret', { algorithm: 'HS256', expiresIn: 3600 });
    check('forged token → 401', (await get('/statistics/overview', crossTok)).status === 401);
    check('no token → 401', (await get('/statistics/overview')).status === 401);

    banner('10. Roles');
    const manager = token(A, 'Manager');
    check('Manager (default preset) → overview 200', (await stat('overview', manager)).status === 200);
    check('Manager → finance 200 (holds student-payments)', (await stat('finance', manager)).status === 200);
    check('Manager → grades 403 (no grades key)', (await stat('grades', manager)).status === 403);
    check('Manager → attendance 403 (no attendance key)', (await stat('attendance', manager)).status === 403);
    const mgrRole = (await repo.getRoleByName(A, 'Manager'))!;
    const mgrPerms = DEFAULT_ROLE_PERMISSIONS.Manager!;
    await repo.updateRole(A, mgrRole.id, { permissions: { view: mgrPerms.view.filter((k) => k !== 'student-payments'), write: mgrPerms.write.filter((k) => k !== 'student-payments') } });
    check('Manager without student-payments → finance 403, overview still 200',
      (await stat('finance', manager)).status === 403 && (await stat('overview', manager)).status === 200);
    await repo.updateRole(A, mgrRole.id, { permissions: { view: mgrPerms.view.filter((k) => k !== 'statistics'), write: mgrPerms.write } });
    check('Manager without statistics → 403 immediately (no cache)', (await stat('overview', manager)).status === 403 && (await stat('finance', manager)).status === 403);
    await repo.updateRole(A, mgrRole.id, { permissions: mgrPerms });
    for (const role of ['Teacher', 'Student', 'Parent']) {
      check(`${role} → 403`, (await stat('overview', token(A, role))).status === 403);
    }
    const teacherRole = (await repo.getRoleByName(A, 'Teacher'))!;
    const tp = DEFAULT_ROLE_PERMISSIONS.Teacher!;
    await repo.updateRole(A, teacherRole.id, { permissions: { view: [...tp.view, 'statistics'], write: tp.write } });
    check('Teacher granted statistics is STILL refused (Admin/Manager only)', (await stat('overview', token(A, 'Teacher'))).status === 403);
    await repo.updateRole(A, teacherRole.id, { permissions: tp });
    const custom = await repo.createRole(A, 'Auditeur', 'e2e custom role');
    await repo.updateRole(A, custom.id, { permissions: { view: ['statistics', 'student-payments', 'grades', 'attendance'], write: [] } });
    check('custom role granted statistics → 403', (await stat('overview', token(A, 'Auditeur'))).status === 403);
    await repo.deleteRole(A, custom.id);

    banner('11. Tiers');
    await repo.updateSubscription(A, 'starter');
    check('Starter → 403 on every statistics route', (await Promise.all(['overview', 'enrollment', 'finance'].map((s) => stat(s)))).every((r) => r.status === 403));
    await repo.updateSubscription(A, 'professional');
    check('Professional → overview, grades, attendance, finance 200',
      (await Promise.all(['overview', 'grades', 'attendance', 'finance'].map((s) => stat(s)))).every((r) => r.status === 200));
    await repo.updateSubscription(A, 'enterprise');

    banner('12. Existing analytics still operational');
    const legacy = await get(`/analytics?academicYearId=${y2}`, admin);
    check('/analytics still answers 200', legacy.status === 200 && typeof legacy.body.summary?.totalStudents === 'number');
    const dash = await get(`/dashboard/stats?academicYearId=${y2}`, admin);
    check('/dashboard/stats still answers 200', dash.status === 200);
  } finally {
    // Leave the test tenants' roles as the presets, whatever happened above.
    for (const role of await repo.listRoles(A)) {
      if (role.is_default && role.name in DEFAULT_ROLE_PERMISSIONS) await repo.updateRole(A, role.id, { permissions: DEFAULT_ROLE_PERMISSIONS[role.name] });
      if (!role.is_default) await repo.deleteRole(A, role.id).catch(() => undefined);
    }
    await repo.updateSubscription(A, 'enterprise');
  }

  banner('Statistics — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) if (!v) console.log(`  ✗ ${k}`);
  const passed = Object.values(results).filter(Boolean).length;
  console.log(`\n${passed}/${Object.keys(results).length} checks — ${allPass ? '✅ STATISTICS E2E VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  await app.close();
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
