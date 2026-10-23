import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  PlatformModule,
  loadDotenv,
  ProvisioningService,
  MigrationService,
  PluginRuntime,
  ControlPlaneRepo,
  YearSchemaService,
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
 * Real plugins on a SPLIT tenant (phase 3 - docs/architecture/year-schemas.md).
 *
 * Runs ONE scenario through the real students plugin (over the bus, the way the gateway
 * does) on two throwaway tenants - one with a schema per year, one without - and requires
 * the same answers from both. That is the whole promise of the layering: plugin code is
 * unaware of which layout it runs on.
 *
 *   create a student in 2024/25 -> re-enrol into 2025/26 -> list each year -> read the
 *   enrolment chain -> year-over-year statistics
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

const SPLIT = 'yplsplit';
const FLAT = 'yplflat';

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const app = await NestFactory.create(TestBackendModule, { logger: false });
  await app.init();
  const db = app.get(Database);
  const prov = app.get(ProvisioningService);
  const ys = app.get(YearSchemaService);
  const repo = app.get(ControlPlaneRepo);
  const bus = app.get(EventBus);
  await app.get(MigrationService).upControlPlane();

  const call = async (tenantId: string, plugin: string, op: string, payload: Record<string, unknown>) => {
    const r = await bus.request({ targetPlugin: plugin, operation: op, version: 1, tenantId, source: 'test', payload });
    if (!r.ok) throw new Error(`${plugin}.${op}: ${r.error?.message}`);
    return (r.payload ?? {}) as Record<string, any>;
  };

  async function provision(tenantId: string): Promise<void> {
    await prov.deprovisionTenant(tenantId).catch(() => undefined);
    await prov.provisionTenant(tenantId, tenantId);
    const runtime = app.get(PluginRuntime);
    for (const p of LOADED_PLUGINS) await runtime.register(p).catch(() => undefined);
    for (const p of LOADED_PLUGINS) {
      await repo.grantEntitlement(tenantId, p.manifest.entitlement);
      await runtime.enableForTenant(tenantId, p.manifest.id);
    }
    await db.withClient((c) =>
      c.query(
        `INSERT INTO "t_${tenantId}".scheduling__academic_year (id, name, start_date, end_date, is_active)
         VALUES (1,'2024/25','2024-09-01','2025-06-30',false),(2,'2025/26','2025-09-01','2026-06-30',true)`,
      ),
    );
  }

  /** The scenario, as the answers a user would see - identical on both layouts. */
  async function scenario(t: string) {
    const created = await call(t, 'students', 'create', { name: 'Ali Ben', email: 'ali@example.test', academicYearId: '1' });
    const id = String((created.student ?? created).id);
    await call(t, 'students', 'create', { name: 'Sara Z', email: 'sara@example.test', academicYearId: '2' });
    const names = async (year: string) => ((await call(t, 'students', 'list', { academicYearId: year })).students as any[]).map((s) => s.name).sort().join(',');
    const before = { y1: await names('1'), y2: await names('2') };

    const enrolled = await call(t, 'students', 'enrollStudent', { id, academicYearId: '2', year: '2025/26' });
    const newId = String(enrolled.student.id);
    const after = { y1: await names('1'), y2: await names('2') };
    const chain = (await call(t, 'students', 'getEnrollments', { id: newId })).enrollments as any[];
    const stats = await call(t, 'students', 'statsEnrollment', { academicYearId: '2', previousAcademicYearId: '1' });
    return {
      before, after,
      reenrolled: enrolled.reenrolled === true,
      newIdDiffers: newId !== id,
      chainYears: chain.map((r) => String(r.academic_year_id)).join('>'),
      oldEmailArchived: String(enrolled.previous.email) === 'ali@example.test',
      enrolled: stats.enrolled, previousEnrolled: stats.previousEnrolled,
      reEnrollment: JSON.stringify(stats.reEnrollment),
      ids: { id, newId },
    };
  }

  try {
    banner('Provision: one tenant split into year schemas, one not');
    await provision(FLAT);
    await provision(SPLIT);
    await ys.ensure(SPLIT, '1');
    await ys.ensure(SPLIT, '2');
    check('the split tenant has year schemas, the flat one has none', (await ys.list(SPLIT)).length === 2 && (await ys.list(FLAT)).length === 0);

    banner('Same scenario on both layouts');
    const flat = await scenario(FLAT);
    const split = await scenario(SPLIT);
    console.log('flat ', JSON.stringify({ ...flat, ids: undefined }));
    console.log('split', JSON.stringify({ ...split, ids: undefined }));
    check('each year lists only its own students before re-enrolment', JSON.stringify(split.before) === JSON.stringify(flat.before) && split.before.y1 === 'Ali Ben' && split.before.y2 === 'Sara Z');
    check('re-enrolment works and returns the new row', split.reenrolled && split.newIdDiffers);
    check('after re-enrolment year 2 has both students, year 1 keeps its own', JSON.stringify(split.after) === JSON.stringify(flat.after) && split.after.y2 === 'Ali Ben,Sara Z' && split.after.y1 === 'Ali Ben');
    check('the enrolment chain crosses both years, oldest first', split.chainYears === flat.chainYears && split.chainYears === '1>2');
    check('year-over-year statistics read both years', split.enrolled === flat.enrolled && split.previousEnrolled === flat.previousEnrolled && split.enrolled === 2 && split.previousEnrolled === 1);
    check('the re-enrolment rate is computed across years, identically', split.reEnrollment === flat.reEnrollment && JSON.parse(split.reEnrollment).eligible === 1);

    banner('Where the rows physically are (split tenant)');
    const phys = async (schema: string) =>
      (await db.withClient((c) => c.query(`SELECT name, academic_year_id AS y FROM "${schema}".students__student ORDER BY id`))).rows.map((r: any) => `${r.name}@${r.y}`).join(',');
    check('year 1 schema holds only its row', (await phys('t_yplsplit_y1')) === 'Ali Ben@1');
    check('year 2 schema holds the re-enrolled row and the new student', (await phys('t_yplsplit_y2')) === 'Sara Z@2,Ali Ben@2');
    const parent = await db.withClient((c) => c.query(`SELECT count(*)::int AS n FROM ONLY "t_yplsplit".students__student`));
    check('the base (parent) table holds nothing', parent.rows[0].n === 0);
    const archived = await db.withClient((c) => c.query(`SELECT email FROM "t_yplsplit_y1".students__student`));
    check('the previous row kept in year 1 has its email archived (so year 2 can reuse it)', String(archived.rows[0].email).includes('+prev-'));
    check('ids are unique across the years (shared sequence)', split.ids.id !== split.ids.newId);

    banner('Receipt numbers stay unique across year schemas');
    const pay = (year: string, studentId: string) =>
      call(SPLIT, 'payments', 'create', { studentId, amount: 100, dueDate: '2025-10-01', settle: true, academicYearId: year });
    await pay('1', split.ids.id);
    await pay('2', split.ids.newId);
    await pay('2', split.ids.newId);
    const receipts = (await db.withClient((c) => c.query(`SELECT receipt_number AS n FROM "t_yplsplit".payments__receipt ORDER BY receipt_number`))).rows.map((r: any) => r.n);
    check(`3 payments over 2 year schemas -> 3 distinct receipt numbers (${receipts.join(', ')})`, receipts.length === 3 && new Set(receipts).size === 3);
    check('the numbers are consecutive over the whole tenant', receipts.map((n: string) => Number(n.split('-').pop())).join() === '1,2,3');

    banner('Callers that name no year (import scripts) still see every year');
    const exportOf = async (t: string, year?: string) =>
      ((await call(t, 'students', 'listFull', year ? { academicYearId: year } : {})).students as any[]).length;
    check('export with no year = all rows of all years, on both layouts', (await exportOf(SPLIT)) === 3 && (await exportOf(FLAT)) === 3);
    check('export for a named year = that year only, on both layouts', (await exportOf(SPLIT, '1')) === 1 && (await exportOf(FLAT, '1')) === 1 && (await exportOf(SPLIT, '2')) === 2);
    const browsing = await bus.request({ targetPlugin: 'students', operation: 'listFull', version: 1, tenantId: SPLIT, source: 'test', payload: {}, academicYearId: '2' });
    check('export while browsing a year = that year (the SPA sends X-Academic-Year)', ((browsing.payload as any).students as any[]).length === 2);
  } finally {
    await prov.deprovisionTenant(SPLIT).catch(() => undefined);
    await prov.deprovisionTenant(FLAT).catch(() => undefined);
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
