import 'reflect-metadata';
import { execFileSync } from 'child_process';
import { readdirSync, rmSync } from 'fs';
import { join } from 'path';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  PlatformModule,
  loadDotenv,
  ProvisioningService,
  MigrationService,
  PluginRuntime,
  ControlPlaneRepo,
  Database,
  EventBus,
} from '@eduscola/core';
import { PluginModule } from '@eduscola/contracts';
import students from '@eduscola/plugin-students';
import teachers from '@eduscola/plugin-teachers';
import courses from '@eduscola/plugin-courses';
import classes from '@eduscola/plugin-classes';
import grades from '@eduscola/plugin-grades';
import transcripts from '@eduscola/plugin-transcripts';
import attendance from '@eduscola/plugin-attendance';
import exams from '@eduscola/plugin-exams';
import programs from '@eduscola/plugin-programs';
import modules from '@eduscola/plugin-modules';
import payments from '@eduscola/plugin-payments';
import teacherPayments from '@eduscola/plugin-teacher-payments';
import admissions from '@eduscola/plugin-admissions';
import scheduling from '@eduscola/plugin-scheduling';
import parents from '@eduscola/plugin-parents';
import search from '@eduscola/plugin-search';
import analytics from '@eduscola/plugin-analytics';
import aiAssistant from '@eduscola/plugin-ai-assistant';
import isoCompetency from '@eduscola/plugin-iso-competency';
import blog from '@eduscola/plugin-blog';
import contact from '@eduscola/plugin-contact';
import complaints from '@eduscola/plugin-complaints';
import feedback from '@eduscola/plugin-feedback';
import messages from '@eduscola/plugin-messages';
import internships from '@eduscola/plugin-internships';
import documents from '@eduscola/plugin-documents';
import teacherSessions from '@eduscola/plugin-teacher-sessions';
import deliberation from '@eduscola/plugin-deliberation';
import audit from '@eduscola/plugin-audit';
import cash from '@eduscola/plugin-cash';
import notifications from '@eduscola/plugin-notifications';
import materials from '@eduscola/plugin-materials';
import planning from '@eduscola/plugin-planning';

/* eslint-disable no-console */
/**
 * The tenant split tool (phase 4 - docs/architecture/year-schemas.md): `npm run years:split`.
 *
 * Builds an UNSPLIT throwaway tenant with the real plugins and rows that exercise every kind
 * of year rule (own year, via a student, via a class, an undated class that takes its
 * students' year, an orphan that falls back), then runs the real CLI as a child process:
 *   dry run -> nothing changes; --apply -> rows land in the right year schema, counts match;
 *   a second split is refused; --rollback --apply -> everything is back and the schemas are gone.
 */
process.env.YEAR_SCHEMAS = 'true';

@Module({ imports: [PlatformModule] })
class TestBackendModule {}

const LOADED_PLUGINS: PluginModule[] = [students, teachers, courses, classes, grades, transcripts, attendance, exams, programs, modules, payments, teacherPayments, admissions, scheduling, parents, search, analytics, aiAssistant, isoCompetency, blog, contact, feedback, messages, internships, documents, teacherSessions, deliberation, audit, cash, notifications, materials, complaints, planning];

const results: Record<string, boolean> = {};
function check(criterion: string, ok: boolean) {
  results[criterion] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${criterion}`);
}
function banner(t: string) {
  console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
}

const T = 'ysplit';
const BASE = `t_${T}`;

function cli(...extra: string[]): { code: number; out: string } {
  try {
    const out = execFileSync(
      'npx',
      ['ts-node', '-r', 'tsconfig-paths/register', 'apps/server/src/split-tenant-years.ts', '--tenant', T, ...extra],
      { env: process.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    return { code: 0, out };
  } catch (e: any) {
    return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const app = await NestFactory.create(TestBackendModule, { logger: false });
  await app.init();
  const db = app.get(Database);
  const prov = app.get(ProvisioningService);
  const repo = app.get(ControlPlaneRepo);
  const bus = app.get(EventBus);
  await app.get(MigrationService).upControlPlane();

  const call = async (plugin: string, op: string, payload: Record<string, unknown>) => {
    const r = await bus.request({ targetPlugin: plugin, operation: op, version: 1, tenantId: T, source: 'test', payload });
    if (!r.ok) throw new Error(`${plugin}.${op}: ${r.error?.message}`);
    return (r.payload ?? {}) as Record<string, any>;
  };
  const sql = async <R = any>(text: string, params: unknown[] = []) => db.withClient(async (c) => (await c.query(text, params)).rows as R[]);
  const count = async (schema: string, table: string, only = true) =>
    (await sql<{ n: number }>(`SELECT count(*)::int AS n FROM ${only ? 'ONLY ' : ''}"${schema}".${table}`))[0].n;
  const schemasLike = async () => (await sql<{ s: string }>(`SELECT nspname AS s FROM pg_namespace WHERE nspname LIKE 't\\_ysplit\\_y%' ORDER BY 1`)).map((r) => r.s);

  const cleanBackups = () => {
    for (const f of readdirSync(join(process.cwd(), 'backups')).filter((n) => n.startsWith(`years-`) && n.includes(`-${T}-`))) rmSync(join(process.cwd(), 'backups', f));
  };

  try {
    await prov.deprovisionTenant(T).catch(() => undefined);
    await prov.provisionTenant(T, 'Year Split Lab');
    const runtime = app.get(PluginRuntime);
    for (const p of LOADED_PLUGINS) await runtime.register(p).catch(() => undefined);
    for (const p of LOADED_PLUGINS) {
      await repo.grantEntitlement(T, p.manifest.entitlement);
      await runtime.enableForTenant(T, p.manifest.id);
    }
    await sql(`INSERT INTO "${BASE}".scheduling__academic_year (id, name, start_date, end_date, is_active) VALUES (1,'2024/25','2024-09-01','2025-06-30',false),(2,'2025/26','2025-09-01','2026-06-30',true)`);

    banner('Fixture (unsplit): every kind of year rule');
    const ali = String((await call('students', 'create', { name: 'Ali Ben', email: 'ali@e.test', academicYearId: '1' })).student.id);
    const sara = String((await call('students', 'create', { name: 'Sara Z', email: 'sara@e.test', academicYearId: '2' })).student.id);
    const ali2 = String((await call('students', 'enrollStudent', { id: ali, academicYearId: '2' })).student.id);
    await call('payments', 'create', { studentId: ali, amount: 100, dueDate: '2025-01-01', settle: true, academicYearId: '1' });
    await call('payments', 'create', { studentId: sara, amount: 50, dueDate: '2026-01-01', settle: true, academicYearId: '2' });
    // an orphan: a year that does not exist and a student that does not exist -> fallback year
    await sql(`INSERT INTO "${BASE}".payments__payment (student_id, amount, due_date, status, academic_year_id) VALUES ('999999', 10, '2026-02-01', 'unpaid', '99')`);
    // two classes: one dated 2024/25, one UNDATED that Sara (2025/26) sits in -> takes 2025/26
    const classIns = (name: string, year: string | null) =>
      sql<{ id: string }>(`INSERT INTO "${BASE}".classes__class (course_id, teacher_id, name, start_date, end_date, capacity, academic_year_id) VALUES ('c','t',$1,'2025-01-01','2025-06-30',30,$2) RETURNING id::text AS id`, [name, year]);
    const c1 = (await classIns('Dated 24/25', '1'))[0].id;
    const c2 = (await classIns('Undated', null))[0].id;
    await sql(`UPDATE "${BASE}".students__student SET class_id = $1 WHERE id = $2::bigint`, [c2, sara]);
    await sql(`INSERT INTO "${BASE}".classes__class_student (class_id, student_id) VALUES ($1::bigint, $2), ($3::bigint, $4)`, [c1, ali, c2, sara]);
    const exam = (name: string, cls: string, year: string | null) =>
      sql(`INSERT INTO "${BASE}".exams__exam (class_id, name, date, start_time, end_time, academic_year_id) VALUES ($1,$2,'2025-05-01','09:00','10:00',$3)`, [cls, name, year]);
    await exam('own year', c1, '1');
    await exam('via undated class', c2, null);

    const before = {
      student: await count(BASE, 'students__student'), payment: await count(BASE, 'payments__payment'),
      receipt: await count(BASE, 'payments__receipt'), cls: await count(BASE, 'classes__class'),
      cs: await count(BASE, 'classes__class_student'), exam: await count(BASE, 'exams__exam'),
    };
    console.log('before', JSON.stringify(before));

    banner('Dry run');
    const dry = cli();
    check('dry run exits 0 and says it rolled back', dry.code === 0 && /DRY RUN complete/.test(dry.out));
    if (dry.code !== 0) console.log(dry.out);
    check('dry run reports the fallback rows (the orphan payment)', /payments__payment/.test(dry.out) && /fallback/.test(dry.out));
    check('dry run left nothing behind: no year schemas, no registration', (await schemasLike()).length === 0 && (await db.controlQuery(`SELECT 1 FROM tenant_year_schemas WHERE tenant_id = $1`, [T])).length === 0);
    check('dry run left every row where it was', (await count(BASE, 'students__student')) === before.student && (await count(BASE, 'exams__exam')) === before.exam);

    banner('Apply');
    const app1 = cli('--apply');
    if (app1.code !== 0) console.log(app1.out);
    check('--apply exits 0 and commits', app1.code === 0 && /COMMITTED/.test(app1.out));
    db.yearSchemas.invalidate(T);
    check('year schemas exist for both years', (await schemasLike()).join() === 't_ysplit_y1,t_ysplit_y2');
    check('base tables are empty (rows moved, not copied)', (await count(BASE, 'students__student')) === 0 && (await count(BASE, 'payments__payment')) === 0);
    const y = (n: string) => `t_ysplit_y${n}`;
    check('students: Ali 2024/25 alone in year 1; Sara + re-enrolled Ali in year 2', (await count(y('1'), 'students__student')) === 1 && (await count(y('2'), 'students__student')) === 2);
    check('payments follow their own year; the orphan fell back to the active year', (await count(y('1'), 'payments__payment')) === 1 && (await count(y('2'), 'payments__payment')) === 2);
    check('receipts follow their payment', (await count(y('1'), 'payments__receipt')) === 1 && (await count(y('2'), 'payments__receipt')) === 1);
    check('dated class -> its year, UNDATED class -> its students\' year', (await count(y('1'), 'classes__class')) === 1 && (await count(y('2'), 'classes__class')) === 1);
    check('class rosters follow their class', (await count(y('1'), 'classes__class_student')) === 1 && (await count(y('2'), 'classes__class_student')) === 1);
    check('exam with a year stays; exam without one follows its (undated) class', (await count(y('1'), 'exams__exam')) === 1 && (await count(y('2'), 'exams__exam')) === 1);
    const union = { student: await count(BASE, 'students__student', false), payment: await count(BASE, 'payments__payment', false), exam: await count(BASE, 'exams__exam', false) };
    check('reading the base table spans every year again (nothing lost)', union.student === before.student && union.payment === before.payment && union.exam === before.exam);
    const ids = (await sql<{ id: string }>(`SELECT id::text FROM "${BASE}".students__student`)).map((r) => r.id);
    check('ids were kept (Ali, Sara and the re-enrolled Ali are still the same rows)', [ali, sara, ali2].every((i) => ids.includes(i)));
    const viaApp = (await db.tenantQueryForTenant<{ name: string }>(T, 'SELECT name FROM students__student ORDER BY id', [], '1')).map((r) => r.name).join();
    check('the app routes a year-1 read to the year-1 schema', viaApp === 'Ali Ben');

    banner('Second split is refused');
    const again = cli('--apply');
    check('already split -> refused, nothing committed', again.code !== 0 && /already has year schemas/.test(again.out));

    banner('Rollback');
    const back = cli('--rollback', '--apply');
    if (back.code !== 0) console.log(back.out);
    check('--rollback --apply exits 0', back.code === 0 && /COMMITTED/.test(back.out));
    db.yearSchemas.invalidate(T);
    check('year schemas dropped and unregistered', (await schemasLike()).length === 0 && (await db.controlQuery(`SELECT 1 FROM tenant_year_schemas WHERE tenant_id = $1`, [T])).length === 0);
    const after = {
      student: await count(BASE, 'students__student'), payment: await count(BASE, 'payments__payment'),
      receipt: await count(BASE, 'payments__receipt'), cls: await count(BASE, 'classes__class'),
      cs: await count(BASE, 'classes__class_student'), exam: await count(BASE, 'exams__exam'),
    };
    check('every row is back in the base schema', JSON.stringify(after) === JSON.stringify(before));
  } finally {
    await prov.deprovisionTenant(T).catch(() => undefined);
    try { cleanBackups(); } catch { /* no backups dir */ }
    await app.close();
  }

  const failed = Object.entries(results).filter(([, ok]) => !ok);
  console.log(`\n${Object.keys(results).length - failed.length}/${Object.keys(results).length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
