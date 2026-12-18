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
  YearDataCopyService,
  Database,
} from '@eduscola/core';
import { PluginModule } from '@eduscola/contracts';
import students from '@eduscola/plugin-students';
import teachers from '@eduscola/plugin-teachers';
import classes from '@eduscola/plugin-classes';
import grades from '@eduscola/plugin-grades';
import scheduling from '@eduscola/plugin-scheduling';

/* eslint-disable no-console */
/**
 * Academic-year copy on a split tenant (prod iteam-university is split).
 * Destination rows are kept: a matching class is reused, a destination-only
 * class, student and grade stay, and a second copy does not insert again.
 */
process.env.YEAR_SCHEMAS = 'true';

@Module({ imports: [PlatformModule] })
class TestBackendModule {}

const PLUGINS: PluginModule[] = [scheduling, teachers, classes, students, grades];
const TENANT = 'ycopy';

const results: Record<string, boolean> = {};
function check(criterion: string, ok: boolean) {
  results[criterion] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${criterion}`);
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const app = await NestFactory.create(TestBackendModule, { logger: false });
  await app.init();
  const db = app.get(Database);
  const prov = app.get(ProvisioningService);
  const ys = app.get(YearSchemaService);
  const repo = app.get(ControlPlaneRepo);
  const copy = app.get(YearDataCopyService);
  await app.get(MigrationService).upControlPlane();

  const q = <T = Record<string, unknown>>(sql: string, params: unknown[] = [], year?: string) =>
    db.tenantQueryForTenant<T>(TENANT, sql, params, year);

  try {
    await prov.deprovisionTenant(TENANT).catch(() => undefined);
    await prov.provisionTenant(TENANT, 'Year Copy Lab');
    const runtime = app.get(PluginRuntime);
    for (const p of PLUGINS) await runtime.register(p);
    for (const p of PLUGINS) {
      await repo.grantEntitlement(TENANT, p.manifest.entitlement);
      await runtime.enableForTenant(TENANT, p.manifest.id);
    }

    await q(
      `INSERT INTO scheduling__academic_year (id, name, start_date, end_date, is_active) VALUES
        (1,'2024/25','2024-09-01','2025-06-30',true),
        (2,'2025/26','2025-09-01','2026-06-30',false)`,
    );
    await ys.ensure(TENANT, '1');
    await ys.ensure(TENANT, '2');

    const classSql = `INSERT INTO classes__class (course_id, teacher_id, name, start_date, end_date, capacity, program_id, level, academic_year_id)
      VALUES ($1,$2,$3,'2024-09-01','2025-06-30',30,$4,$5,$6) RETURNING id::text AS id`;
    const sourceA = (await q<{ id: string }>(classSql, ['c', 't', 'Group A', 'p', '1', '1'], '1'))[0].id;
    await q(classSql, ['c', 't', 'Group B', 'p', '1', '1'], '1');
    const destA = (await q<{ id: string }>(classSql, ['c', 't', 'Group A', 'p', '1', '2'], '2'))[0].id;
    const keep = (await q<{ id: string }>(classSql, ['c', 't', 'Keep me', 'p', '2', '2'], '2'))[0].id;

    const ada = (await q<{ id: string }>(
      `INSERT INTO students__student (name, email, class_id, academic_year_id) VALUES ('Ada','ada@school.test',$1,'1') RETURNING id::text AS id`,
      [sourceA], '1',
    ))[0].id;
    const bea = (await q<{ id: string }>(
      `INSERT INTO students__student (name, email, class_id, academic_year_id) VALUES ('Bea','bea@school.test',$1,'2') RETURNING id::text AS id`,
      [destA], '2',
    ))[0].id;
    await q(
      `INSERT INTO grades__grade (class_id, student_id, value, category, academic_year_id) VALUES ($1,$2,15,'cc','1')`,
      [sourceA, ada], '1',
    );
    const beaGrade = (await q<{ id: string }>(
      `INSERT INTO grades__grade (class_id, student_id, value, category, academic_year_id) VALUES ($1,$2,10,'cc','2') RETURNING id::text AS id`,
      [destA, bea], '2',
    ))[0].id;
    const teacher = (await q<{ id: string }>(
      `INSERT INTO teachers__teacher (name, email) VALUES ('Sam','sam@school.test') RETURNING id::text AS id`,
    ))[0].id;
    await q(`INSERT INTO teachers__teacher_year (teacher_id, academic_year_id) VALUES ($1::bigint,'1')`, [teacher]);

    const first = await copy.copy(TENANT, '1', '2', ['teachers', 'classes', 'students', 'grades']);
    const row = (table: string) => first.tables.find((t) => t.table === table);
    check('Group A is reused and Group B is copied', row('classes__class')?.copied === 1 && row('classes__class')?.kept === 1);
    check('Ada is copied and Bea is not touched as a match', row('students__student')?.copied === 1 && row('students__student')?.kept === 0);
    check('Ada’s grade is copied', row('grades__grade')?.copied === 1 && row('grades__grade')?.kept === 0);
    check('the teacher membership is copied', row('teachers__teacher_year')?.copied === 1 && row('teachers__teacher_year')?.kept === 0);

    const adaCopy = (await q<{ id: string; email: string; previous_student_id: string; class_id: string }>(
      `SELECT id::text AS id, email, previous_student_id, class_id FROM students__student WHERE lower(email) = 'ada@school.test'`,
      [], '2',
    ))[0];
    check('Ada’s copy is a new row pointing at the destination class', Boolean(adaCopy) && adaCopy.id !== ada && adaCopy.class_id === destA && adaCopy.previous_student_id === ada);
    const sourceAda = await q<{ email: string }>(`SELECT email FROM students__student WHERE id::text = $1`, [ada], '1');
    check('the source student keeps the real email', sourceAda.length === 1 && sourceAda[0].email === 'ada@school.test');

    const year2Classes = await q<{ id: string; name: string }>(`SELECT id::text AS id, name FROM classes__class ORDER BY name`, [], '2');
    check('the destination-only class is still there', year2Classes.some((c) => c.id === keep && c.name === 'Keep me') && year2Classes.length === 3);
    const beaStill = await q<{ id: string; value: string }>(
      `SELECT id::text AS id, value::text AS value FROM grades__grade WHERE student_id = $1`, [bea], '2',
    );
    check('Bea’s grade is unchanged', beaStill.length === 1 && beaStill[0].id === beaGrade && Number(beaStill[0].value) === 10);
    const adaGrade = await q<{ class_id: string; value: string }>(
      `SELECT class_id, value::text AS value FROM grades__grade WHERE student_id = $1`, [adaCopy.id], '2',
    );
    check('the copied grade is 15 on the destination class', adaGrade.length === 1 && adaGrade[0].class_id === destA && Number(adaGrade[0].value) === 15);
    const membership = await q(`SELECT 1 FROM teachers__teacher_year WHERE teacher_id::text = $1 AND academic_year_id = '2'`, [teacher]);
    check('the teacher is on file for the destination year', membership.length === 1);

    const again = await copy.copy(TENANT, '1', '2', ['teachers', 'classes', 'students', 'grades']);
    const againRow = (table: string) => again.tables.find((t) => t.table === table);
    check('a second copy inserts nothing', ['classes__class', 'students__student', 'grades__grade', 'teachers__teacher_year'].every((table) => againRow(table)?.copied === 0));
    const studentsAfter = await q<{ n: number }>(`SELECT count(*)::int AS n FROM students__student`, [], '2');
    check('the destination still has exactly Ada and Bea', studentsAfter[0].n === 2);

    await q(
      `INSERT INTO scheduling__academic_year (id, name, start_date, end_date, is_active) VALUES (3,'2026/27','2026-09-01','2027-06-30',false)`,
    );
    const only = await copy.copy(TENANT, '1', '3', ['classes']);
    const year3Classes = await q<{ n: number }>(`SELECT count(*)::int AS n FROM classes__class`, [], '3');
    const year3Students = await q<{ n: number }>(`SELECT count(*)::int AS n FROM students__student`, [], '3');
    check('copying only classes does not copy students', only.groups.join(',') === 'classes' && year3Classes[0].n === 2 && year3Students[0].n === 0);

    let same = '';
    try { await copy.copy(TENANT, '1', '1', ['classes']); } catch (err) { same = (err as Error).message; }
    check('the same year is refused', same === 'The source and the destination are the same year');
    const sourceClasses = await q<{ n: number }>(`SELECT count(*)::int AS n FROM classes__class`, [], '1');
    check('the source year is unchanged', sourceClasses[0].n === 2);
  } finally {
    await prov.deprovisionTenant(TENANT).catch(() => undefined);
    await app.close();
  }

  const failed = Object.entries(results).filter(([, ok]) => !ok);
  console.log(`\n${Object.keys(results).length - failed.length}/${Object.keys(results).length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
