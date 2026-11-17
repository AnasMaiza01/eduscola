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
} from '@eduscola/core';
import { PluginModule, YEAR_TABLES, SHARED_TABLES, tablePlacement } from '@eduscola/contracts';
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
 * Year schemas, STRUCTURE (phase 2 - docs/architecture/year-schemas.md).
 *
 * Provisions a throwaway tenant with EVERY real plugin (so the template is the real
 * one: ~80 tables, their foreign keys, indexes and sequences), then creates year
 * schemas from it and proves the copy is faithful where it matters:
 *   - only per-year tables are copied, never a shared one;
 *   - columns, indexes and constraints match the base;
 *   - per-year ids come from the BASE sequences (unique across years);
 *   - foreign keys to shared tables point at the base, the others stay inside the year;
 *   - the sync is idempotent and picks up a column added to the base later;
 *   - a new year gets its schema on first use, an unknown year is refused;
 *   - erasing the tenant drops every year schema.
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

const TENANT = 'yslab';
const BASE = `t_${TENANT}`;
const Y1 = `t_${TENANT}_y1`;
const Y2 = `t_${TENANT}_y2`;
const Y3 = `t_${TENANT}_y3`;

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const app = await NestFactory.create(TestBackendModule, { logger: false });
  await app.init();
  const db = app.get(Database);
  const prov = app.get(ProvisioningService);
  const ys = app.get(YearSchemaService);
  const repo = app.get(ControlPlaneRepo);
  await app.get(MigrationService).upControlPlane();

  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    db.withClient(async (c) => (await c.query(sql, params)).rows as T[]);
  const tablesIn = async (schema: string) =>
    (await q<{ t: string }>(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = $1 AND table_type = 'BASE TABLE'`, [schema])).map((r) => r.t).sort();

  try {
    await prov.deprovisionTenant(TENANT).catch(() => undefined);
    await prov.provisionTenant(TENANT, 'Year Schema Lab');
    const runtime = app.get(PluginRuntime);
    for (const p of LOADED_PLUGINS) await runtime.register(p);
    // Internships is enabled only AFTER the split (see "A plugin enabled after the split").
    for (const p of LOADED_PLUGINS) {
      await repo.grantEntitlement(TENANT, p.manifest.entitlement);
      if (p.manifest.id !== 'internships') await runtime.enableForTenant(TENANT, p.manifest.id);
    }
    const baseTables = await tablesIn(BASE);
    console.log(`base schema has ${baseTables.length} tables`);
    await q(`INSERT INTO "${BASE}".scheduling__academic_year (id, name, start_date, end_date, is_active) VALUES (1,'2024/25','2024-09-01','2025-06-30',false),(2,'2025/26','2025-09-01','2026-06-30',true)`);

    banner('Create the year schemas');
    await ys.ensure(TENANT, '1');
    await ys.ensure(TENANT, '2');
    const y1 = await tablesIn(Y1);
    const expectedYear = YEAR_TABLES.filter((t) => baseTables.includes(t)).sort();
    check(`year schema holds exactly the per-year tables (${y1.length})`, JSON.stringify(y1) === JSON.stringify(expectedYear));
    check('no shared table was copied into a year schema', y1.every((t) => tablePlacement(t) === 'year'));
    // import__* belongs to the import plugin, which no tenant loads at runtime (Prisma template only).
    const notInBase = YEAR_TABLES.filter((t) => !baseTables.includes(t));
    check(`the only per-year tables absent from a real tenant are the unwired import__* ones and internships (enabled later) (${notInBase.length})`, notInBase.every((t) => t.startsWith('import__') || t.startsWith('internships__')));
    const unplaced = baseTables.filter((t) => t.includes('__') && !tablePlacement(t));
    check(`every base table has a placement${unplaced.length ? ` (missing: ${unplaced.join(', ')})` : ''}`, unplaced.length === 0);
    check('years are registered in tenant_year_schemas', (await ys.list(TENANT)).map((y) => y.yearId).join() === '1,2');

    banner('Structure matches the base');
    const cols = async (schema: string) =>
      (await q<{ k: string }>(
        `SELECT table_name || '.' || column_name || ':' || data_type || ':' || is_nullable AS k
           FROM information_schema.columns WHERE table_schema = $1 AND table_name = ANY($2) ORDER BY 1`,
        [schema, expectedYear],
      )).map((r) => r.k);
    check('columns (name, type, nullability) are identical', JSON.stringify(await cols(BASE)) === JSON.stringify(await cols(Y1)));
    const idx = async (schema: string) =>
      (await q<{ n: string }>(`SELECT tablename || '.' || indexname AS n FROM pg_indexes WHERE schemaname = $1 AND tablename = ANY($2) ORDER BY 1`, [schema, expectedYear])).map((r) => r.n);
    check('indexes (incl. primary and unique keys) have the same names', JSON.stringify(await idx(BASE)) === JSON.stringify(await idx(Y1)));
    const cons = async (schema: string) =>
      (await q<{ n: string }>(
        `SELECT c.relname || '.' || k.conname || ':' || k.contype::text AS n FROM pg_constraint k
           JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace s ON s.oid = c.relnamespace
          WHERE s.nspname = $1 AND c.relname = ANY($2) ORDER BY 1`, [schema, expectedYear])).map((r) => r.n);
    const selfFks = await q<{ n: string }>(
      `SELECT c.relname || '.' || k.conname || ':' || k.contype::text AS n FROM pg_constraint k
         JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace s ON s.oid = c.relnamespace
        WHERE s.nspname = $1 AND k.contype = 'f' AND k.confrelid = k.conrelid AND c.relname = ANY($2)`, [BASE, expectedYear]);
    const baseCons = (await cons(BASE)).filter((n) => !selfFks.some((f) => f.n === n));
    check(`constraints (pk, unique, check, fk) have the same names (${baseCons.length})`, JSON.stringify(baseCons) === JSON.stringify(await cons(Y1)));
    check(`a table's foreign key to ITSELF is not copied - it would point at an earlier year (${selfFks.map((f) => f.n).join(', ') || 'none'})`, selfFks.length > 0);

    banner('Sequences and foreign keys');
    const seqOwner = await q<{ d: string }>(
      `SELECT pg_get_expr(adbin, adrelid) AS d FROM pg_attrdef WHERE adrelid = to_regclass($1)`, [`"${Y1}".students__student`]);
    check('per-year id default calls the BASE sequence', seqOwner.some((r) => r.d.includes(BASE) && r.d.includes('nextval')));
    check('no sequence was created in a year schema', (await q(`SELECT 1 FROM information_schema.sequences WHERE sequence_schema = ANY($1)`, [[Y1, Y2]])).length === 0);
    const fk = async (schema: string, table: string) =>
      (await q<{ target: string }>(
        `SELECT n.nspname || '.' || t.relname AS target FROM pg_constraint k
           JOIN pg_class t ON t.oid = k.confrelid JOIN pg_namespace n ON n.oid = t.relnamespace
          WHERE k.contype = 'f' AND k.conrelid = to_regclass($1)`, [`"${schema}".${table}`])).map((r) => r.target);
    check('FK per-year -> shared points at the base (students__student -> students__person)', (await fk(Y1, 'students__student')).includes(`${BASE}.students__person`));
    check('FK per-year -> per-year stays inside the year (exams__seating -> exams__exam)', (await fk(Y1, 'exams__seating')).includes(`${Y1}.exams__exam`));
    await q(`INSERT INTO "${BASE}".students__person (id, first_name, last_name) VALUES (1,'A','B') ON CONFLICT DO NOTHING`).catch(() => undefined);

    banner('Ids are unique across years');
    const ins = (schema: string, yr: string) =>
      q<{ id: string }>(`INSERT INTO "${schema}".exams__exam (class_id, name, date, start_time, end_time, academic_year_id) VALUES ('c','x','2025-01-01','09:00','10:00', $1) RETURNING id::text AS id`, [yr]);
    const a = await ins(Y1, '1');
    const b = await ins(Y2, '2');
    const c = await ins(Y1, '1');
    check('two year schemas draw ids from one sequence', new Set([a[0].id, b[0].id, c[0].id]).size === 3 && Number(b[0].id) === Number(a[0].id) + 1 && Number(c[0].id) === Number(b[0].id) + 1);
    check('year 2 does not see year 1 rows', (await q(`SELECT 1 FROM "${Y2}".exams__exam WHERE id = $1`, [a[0].id])).length === 0);
    check('the routed query stays inside its year', (await db.tenantQueryForTenant(TENANT, 'SELECT id FROM exams__exam', [], '2')).length === 1);

    banner('Reading across years (table inheritance)');
    await db.withClient((c) => c.query(`INSERT INTO "${Y1}".exams__exam (class_id, name, date, start_time, end_time, academic_year_id) VALUES ('c','y1b','2025-01-01','09:00','10:00','1')`));
    const total = await db.tenantQueryForTenant<{ n: number }>(TENANT, 'SELECT count(*)::int AS n FROM exams__exam', [], '*');
    check('year "*" (base schema) reads every year at once: 4 exams = 3 + 1', total[0].n === 4);
    const only = await q<{ n: number }>(`SELECT count(*)::int AS n FROM ONLY "${BASE}".exams__exam`);
    check('the base table itself holds no rows - all data sits in the year children', only[0].n === 0);
    const y1only = await db.tenantQueryForTenant<{ n: number }>(TENANT, 'SELECT count(*)::int AS n FROM exams__exam', [], '1');
    check('a year-scoped read still sees only its own year', y1only[0].n === 3);
    const hasParent = await q(`SELECT 1 FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relname = 'exams__exam'`, [Y1]);
    check('the year table is a child of the base table', hasParent.length === 1);

    banner('Sync is idempotent and additive');
    await ys.syncAll(TENANT);
    check('re-running the sync changes nothing', JSON.stringify(await cons(Y1)) === JSON.stringify(baseCons) && (await tablesIn(Y1)).length === expectedYear.length);
    await q(`ALTER TABLE "${BASE}".exams__exam ADD COLUMN IF NOT EXISTS zz_new_col TEXT`);
    await q(`CREATE INDEX IF NOT EXISTS zz_new_idx ON "${BASE}".exams__exam (zz_new_col)`);
    await ys.syncAll(TENANT);
    const newCol = await q(`SELECT 1 FROM information_schema.columns WHERE table_schema = ANY($1) AND table_name = 'exams__exam' AND column_name = 'zz_new_col'`, [[Y1, Y2]]);
    check('a column added to the base reaches every year schema (inherited)', newCol.length === 2);
    const newIdx = await q(`SELECT 1 FROM pg_indexes WHERE schemaname = ANY($1) AND indexname = 'zz_new_idx'`, [[Y1, Y2]]);
    check('an index added to the base reaches every year schema', newIdx.length === 2);

    banner('New years');
    await q(`INSERT INTO "${BASE}".scheduling__academic_year (id, name, start_date, end_date, is_active) VALUES (3,'2026/27','2026-09-01','2027-06-30',false)`);
    check('a year that exists but has no schema gets one on first use', (await db.tenantQueryForTenant(TENANT, 'SELECT id FROM exams__exam', [], '3')).length === 0 && (await tablesIn(Y3)).length === expectedYear.length);
    let msg = '';
    try { await db.tenantQueryForTenant(TENANT, 'SELECT 1', [], '99'); } catch (e) { msg = (e as Error).message; }
    check('a year that does not exist is refused (no schema is conjured)', /does not exist/.test(msg) && (await tablesIn('t_yslab_y99')).length === 0);

    banner('A plugin enabled after the split (feedback #610)');
    // Migrations must run on the BASE (the template), not on the active year schema the
    // search_path would otherwise put first; the years then get the per-year tables by sync.
    let enableErr = '';
    try { await runtime.enableForTenant(TENANT, 'internships'); } catch (e) { enableErr = (e as Error).message; }
    check(`enabling a plugin on a split tenant succeeds${enableErr ? ` (${enableErr})` : ''}`, enableErr === '');
    const baseAfter = await tablesIn(BASE);
    check('its tables are created in the base schema', ['internships__internship', 'internships__settings', 'internships__logbook_entry'].every((t) => baseAfter.includes(t)));
    const inYears = await q(`SELECT table_schema AS s FROM information_schema.tables WHERE table_name = 'internships__internship' AND table_schema = ANY($1)`, [[Y1, Y2, Y3]]);
    check('its per-year tables reach every year schema (synced)', inYears.length === 3);
    const sharedInYear = await q(`SELECT 1 FROM information_schema.tables WHERE table_name = 'internships__settings' AND table_schema = ANY($1)`, [[Y1, Y2, Y3]]);
    check('its shared tables stay in the base only', sharedInYear.length === 0);
    const yearParent = await q(
      `SELECT 1 FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_class p ON p.oid = i.inhparent JOIN pg_namespace pn ON pn.oid = p.relnamespace
       WHERE n.nspname = $1 AND c.relname = 'internships__internship' AND pn.nspname = $2`, [Y2, BASE]);
    check('the active year’s copy is a child of the base table, not a stray table', yearParent.length === 1);

    banner('Erasure');
    await prov.deprovisionTenant(TENANT);
    const left = await q(`SELECT nspname FROM pg_namespace WHERE nspname LIKE 't\\_yslab%'`);
    check('deprovisioning the tenant drops the base AND every year schema', left.length === 0);
    check('and clears the registrations', (await db.controlQuery(`SELECT 1 FROM tenant_year_schemas WHERE tenant_id = $1`, [TENANT])).length === 0);
    check('(sanity) shared placement list is non-empty', SHARED_TABLES.length > 0);
  } finally {
    await prov.deprovisionTenant(TENANT).catch(() => undefined);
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
