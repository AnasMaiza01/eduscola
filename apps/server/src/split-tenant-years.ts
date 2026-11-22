import 'reflect-metadata';
import { execFileSync } from 'child_process';
import { existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import { PoolClient } from 'pg';
import { ConfigService, Database, LoggerService, RequestContextService, YearSchemaService, loadDotenv } from '@eduscola/core';
import { YEAR_TABLES, yearSchemaName } from '@eduscola/contracts';

/* eslint-disable no-console */
/**
 * Split a tenant into one schema per academic year (docs/architecture/year-schemas.md, phase 4).
 *
 *   npm run years:split -- --tenant iteam_university              # DRY RUN (default): does it all, rolls back
 *   npm run years:split -- --tenant iteam_university --apply      # pg_dump, then the same thing, committed
 *   ... --fallback-year 7     # the year for rows that name none (default: the tenant's ACTIVE year)
 *   npm run years:split -- --tenant iteam_university --rollback --apply   # move everything back, drop the year schemas
 *
 * Connects with DATABASE_URL (the environment, no default). Everything - year schemas, data move,
 * verification, registration - runs in ONE transaction: a dry run executes the real thing and
 * rolls it back, so a constraint violation shows up before --apply, and a failure leaves nothing.
 *
 * Which year does a row belong to?
 *   own      the row's own academic_year_id, when it names a real year
 *   via:...  otherwise the year of the row it points at (a student, a class, an exam, ...)
 *   fallback otherwise the fallback year (--fallback-year, default the ACTIVE year) - and the report
 *            says how many rows that was, per table.
 * Classes and cohorts without a year (the iTeam import buckets) take the year of the majority
 * of their students.
 *
 * Moving a row = INSERT into the year's table, DELETE from the base table. Ids are kept, so every
 * TEXT reference in other plugins still resolves, and the base sequences just keep counting.
 */

interface Via { table: string[]; col: string }
interface Rule {
  table: string;
  /** Column holding the row's own academic year. */
  own?: string;
  /** Where the year comes from when `own` is null/unknown, in order. */
  via?: Via[];
  /** Undated class / cohort: the year most of its students are in. */
  studentMode?: boolean;
}

const STUDENT: Via = { table: ['students__student'], col: 'student_id' };
const CLASS: Via = { table: ['classes__class', 'classes__cohort'], col: 'class_id' };

/** Order matters only in that a rule may use rows assigned EARLIER. */
const RULES: Rule[] = [
  { table: 'students__student', own: 'academic_year_id' },
  { table: 'students__enrollment', own: 'academic_year_id', via: [STUDENT] },
  { table: 'classes__class', own: 'academic_year_id', studentMode: true },
  { table: 'classes__cohort', own: 'academic_year_id', studentMode: true },
  { table: 'classes__class_student', via: [{ table: ['classes__class'], col: 'class_id' }, STUDENT] },
  { table: 'classes__class_course_teacher', via: [CLASS] },
  { table: 'students__student_request', via: [STUDENT] },
  { table: 'grades__grade', own: 'academic_year_id', via: [CLASS, STUDENT] },
  { table: 'grades__publication', via: [CLASS] },
  { table: 'deliberation__deliberation', via: [CLASS] },
  { table: 'transcripts__transcript', via: [STUDENT] },
  { table: 'attendance__session', own: 'academic_year_id', via: [CLASS] },
  { table: 'attendance__record', via: [{ table: ['attendance__session'], col: 'session_id' }, STUDENT] },
  { table: 'exams__exam', own: 'academic_year_id', via: [CLASS] },
  { table: 'exams__seating', via: [{ table: ['exams__exam'], col: 'exam_id' }, STUDENT] },
  { table: 'exams__absence', via: [{ table: ['exams__exam'], col: 'exam_id' }, STUDENT] },
  { table: 'exams__group_assignment', own: 'academic_year_id', via: [CLASS] },
  { table: 'exams__group_assignment_group', via: [{ table: ['exams__group_assignment'], col: 'assignment_id' }] },
  { table: 'exams__group_assignment_member', via: [{ table: ['exams__group_assignment'], col: 'assignment_id' }, STUDENT] },
  { table: 'planning__seance', own: 'academic_year_id' },
  { table: 'planning__seance_exception', via: [{ table: ['planning__seance'], col: 'seance_id' }] },
  { table: 'scheduling__calendar_event', own: 'academic_year_id' },
  { table: 'scheduling__timetable_slot', own: 'academic_year_id', via: [CLASS] },
  { table: 'payments__payment', own: 'academic_year_id', via: [STUDENT] },
  { table: 'payments__receipt', via: [{ table: ['payments__payment'], col: 'payment_id' }, STUDENT] },
  { table: 'payments__invoice', via: [STUDENT] },
  { table: 'payments__invoice_item', via: [{ table: ['payments__payment'], col: 'payment_id' }, { table: ['payments__invoice'], col: 'invoice_id' }] },
  { table: 'payments__scholarship', own: 'academic_year_id', via: [STUDENT] },
  { table: 'cash__installment_plan', via: [STUDENT] },
  { table: 'cash__installment', via: [{ table: ['cash__installment_plan'], col: 'plan_id' }] },
  { table: 'teacher_payments__payment', own: 'academic_year_id' },
  { table: 'teacher_sessions__session', via: [CLASS] },
  { table: 'teacher_sessions__attendance', own: 'academic_year_id', via: [CLASS] },
  { table: 'documents__document_request', via: [STUDENT] },
  { table: 'documents__request_field', via: [{ table: ['documents__document_request'], col: 'request_id' }] },
  { table: 'internships__internship', via: [STUDENT] },
  { table: 'internships__application', via: [STUDENT, { table: ['internships__internship'], col: 'internship_id' }] },
  { table: 'internships__document', via: [{ table: ['internships__internship'], col: 'internship_id' }] },
  // Everything that hangs off a stage follows the stage's year.
  { table: 'internships__logbook_entry', via: [{ table: ['internships__internship'], col: 'internship_id' }] },
  { table: 'internships__external_token', via: [{ table: ['internships__internship'], col: 'internship_id' }] },
  { table: 'internships__event', via: [{ table: ['internships__internship'], col: 'internship_id' }] },
  { table: 'internships__supervision_request', via: [{ table: ['internships__internship'], col: 'internship_id' }] },
  { table: 'internships__milestone', via: [{ table: ['internships__internship'], col: 'internship_id' }] },
  { table: 'internships__defense', via: [{ table: ['internships__internship'], col: 'internship_id' }] },
  { table: 'internships__pv', via: [{ table: ['internships__internship'], col: 'internship_id' }] },
  { table: 'internships__pv_jury', via: [{ table: ['internships__pv'], col: 'pv_id' }] },
  { table: 'internships__journal_comment', via: [{ table: ['internships__internship'], col: 'internship_id' }] },
  { table: 'internships__reminder_log', via: [{ table: ['internships__internship'], col: 'internship_id' }] },
  { table: 'internships__authorization', via: [{ table: ['internships__internship'], col: 'internship_id' }] },
  { table: 'internships__jury_member', via: [{ table: ['internships__defense'], col: 'defense_id' }] },
  { table: 'iso_competency__student_competency', via: [STUDENT] },
  { table: 'complaints__complaint', via: [STUDENT] },
  { table: 'import__file', own: 'academic_year_id' },
  { table: 'import__staging_workspace', own: 'academic_year_id' },
  { table: 'import__staged_entity', via: [{ table: ['import__staging_workspace'], col: 'workspace_id' }] },
  { table: 'import__staged_file_import', via: [{ table: ['import__staging_workspace'], col: 'workspace_id' }] },
];

const q = (ident: string) => `"${ident.replace(/"/g, '""')}"`;

function args() {
  const a = process.argv.slice(2);
  const val = (name: string) => {
    const i = a.indexOf(name);
    return i >= 0 ? a[i + 1] : undefined;
  };
  return { tenant: val('--tenant'), apply: a.includes('--apply'), rollback: a.includes('--rollback'), fallbackYear: val('--fallback-year') };
}

async function tableExists(c: PoolClient, schema: string, table: string): Promise<boolean> {
  return !!(await c.query(`SELECT to_regclass($1) AS o`, [`${q(schema)}.${q(table)}`])).rows[0].o;
}

async function columnsOf(c: PoolClient, schema: string, table: string): Promise<string[]> {
  const r = await c.query(
    `SELECT a.attname FROM pg_attribute a WHERE a.attrelid = to_regclass($1) AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`,
    [`${q(schema)}.${q(table)}`],
  );
  return r.rows.map((x) => x.attname as string);
}

/** Per-year tables ordered so a table comes after every per-year table it has a foreign key to. */
async function topoOrder(c: PoolClient, base: string, tables: string[]): Promise<string[]> {
  const fk = await c.query(
    `SELECT cl.relname AS child, pl.relname AS parent FROM pg_constraint k
       JOIN pg_class cl ON cl.oid = k.conrelid JOIN pg_class pl ON pl.oid = k.confrelid
       JOIN pg_namespace n ON n.oid = cl.relnamespace
      WHERE k.contype = 'f' AND n.nspname = $1 AND cl.oid <> pl.oid`,
    [base],
  );
  const deps = new Map<string, Set<string>>(tables.map((t) => [t, new Set<string>()]));
  for (const r of fk.rows) if (deps.has(r.child) && deps.has(r.parent)) deps.get(r.child)!.add(r.parent);
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (t: string, stack: string[] = []) => {
    if (seen.has(t)) return;
    if (stack.includes(t)) throw new Error(`foreign key cycle between per-year tables: ${[...stack, t].join(' -> ')}`);
    for (const d of deps.get(t) ?? []) visit(d, [...stack, t]);
    seen.add(t);
    out.push(t);
  };
  for (const t of tables) visit(t);
  return out;
}

async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const { tenant, apply, rollback, fallbackYear } = args();
  if (!tenant) {
    console.error('Usage: npm run years:split -- --tenant <id> [--fallback-year <yearId>] [--apply] [--rollback]');
    process.exit(1);
  }
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL is required (no default: it decides which database gets split).');
    process.exit(1);
  }

  const config = new ConfigService();
  const context = new RequestContextService();
  const db = new Database(config, context);
  const ys = new YearSchemaService(db, new LoggerService(config, context));
  const base = db.schemaFor(tenant);
  const mode = rollback ? 'ROLLBACK (merge back)' : 'SPLIT';
  console.log(`\n${mode} - tenant "${tenant}" - ${apply ? 'APPLY (will commit)' : 'DRY RUN (will roll back)'}\n`);

  try {
    if (apply) {
      const dir = join(process.cwd(), 'backups');
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `years-${rollback ? 'merge' : 'split'}-${tenant}-${new Date().toISOString().replace(/[:.]/g, '-')}.dump`);
      console.log(`pg_dump of ${base} + control_plane -> ${file}`);
      execFileSync('pg_dump', ['--format=custom', `--schema=${base}`, `--schema=${config.controlPlaneSchema}`, `--file=${file}`, process.env.DATABASE_URL], { stdio: 'inherit' });
      if (!existsSync(file)) throw new Error('backup was not written - refusing to continue');
    }

    await db.withClient(async (c) => {
      await c.query('BEGIN');
      try {
        if (rollback) await mergeBack(c, db, tenant, base);
        else await split(c, db, ys, tenant, base, fallbackYear);
        if (apply) {
          await c.query('COMMIT');
          db.yearSchemas.invalidate(tenant);
          console.log('\nCOMMITTED.');
        } else {
          await c.query('ROLLBACK');
          console.log('\nDRY RUN complete - rolled back, nothing changed. Re-run with --apply to commit.');
        }
      } catch (err) {
        await c.query('ROLLBACK');
        throw err;
      }
    });
  } finally {
    await db.onModuleDestroy();
  }
}

async function split(c: PoolClient, db: Database, ys: YearSchemaService, tenant: string, base: string, fallbackYear?: string): Promise<void> {
  const reg = await c.query(`SELECT count(*)::int AS n FROM ${q(db.controlSchema)}.tenant_year_schemas WHERE tenant_id = $1`, [tenant]);
  if (reg.rows[0].n > 0) throw new Error(`tenant "${tenant}" already has year schemas - use --rollback first`);

  const years = (await c.query(`SELECT id::text AS id, name, is_active, deleted_at FROM ${q(base)}.scheduling__academic_year ORDER BY id`)).rows;
  if (years.length === 0) throw new Error('the tenant has no academic years');
  const active = fallbackYear
    ? years.find((y) => y.id === fallbackYear)
    : years.find((y) => y.is_active && !y.deleted_at) ?? years.filter((y) => !y.deleted_at).pop();
  if (!active) throw new Error(fallbackYear ? `--fallback-year ${fallbackYear} is not one of the tenant's academic years` : 'the tenant has no active academic year to use as the fallback');
  console.log(`years: ${years.map((y) => `${y.id}=${y.name}${y.is_active ? '*' : ''}${y.deleted_at ? '(deleted)' : ''}`).join('  ')}   fallback year: ${active.id}\n`);

  // Tables that really exist for this tenant (a plugin that is not enabled has none).
  const present: string[] = [];
  for (const t of YEAR_TABLES) if (await tableExists(c, base, t)) present.push(t);
  const order = await topoOrder(c, base, present);

  // The base tables must still hold their own rows (nothing already moved by a previous run).
  const before = new Map<string, number>();
  for (const t of present) before.set(t, (await c.query(`SELECT count(*)::int AS n FROM ONLY ${q(base)}.${q(t)}`)).rows[0].n);

  await c.query(`CREATE TEMP TABLE _assign (tbl text NOT NULL, id text, tid tid NOT NULL, year text NOT NULL, how text NOT NULL) ON COMMIT DROP`);
  await c.query(`CREATE INDEX ON _assign (tbl, id)`);
  await c.query(`CREATE INDEX ON _assign (tbl, tid)`);
  const validYears = `(SELECT id::text FROM ${q(base)}.scheduling__academic_year)`;

  for (const rule of RULES) {
    if (!present.includes(rule.table)) continue;
    const cols = await columnsOf(c, base, rule.table);
    const idExpr = cols.includes('id') ? `b.id::text` : 'NULL';
    const parts: string[] = [];
    const hows: string[] = [];
    if (rule.own && cols.includes(rule.own)) {
      parts.push(`(CASE WHEN b.${q(rule.own)}::text IN ${validYears} THEN b.${q(rule.own)}::text END)`);
      hows.push('own');
    }
    if (rule.studentMode) {
      parts.push(`(SELECT s.academic_year_id FROM ONLY ${q(base)}.students__student s
                    WHERE s.class_id::text = b.id::text AND s.academic_year_id::text IN ${validYears}
                    GROUP BY s.academic_year_id ORDER BY count(*) DESC, s.academic_year_id DESC LIMIT 1)`);
      hows.push('via:students');
    }
    for (const v of rule.via ?? []) {
      if (!cols.includes(v.col)) continue;
      // A reference that matches rows of several tables / years is ambiguous: ignore it rather than guess.
      const tables = v.table.map((t) => `'${t}'`).join(', '); // constants from RULES, never user input
      parts.push(`(SELECT CASE WHEN count(DISTINCT a.year) = 1 THEN min(a.year) END FROM _assign a
                    WHERE a.tbl IN (${tables}) AND a.id = b.${q(v.col)}::text)`);
      hows.push(`via:${v.table[0]}`);
    }
    const howCase = hows.length
      ? `CASE ${parts.map((p, i) => `WHEN ${p} IS NOT NULL THEN '${hows[i]}'`).join(' ')} ELSE 'fallback' END`
      : `'fallback'`;
    const yearExpr = parts.length ? `COALESCE(${parts.join(', ')}, '${active.id}')` : `'${active.id}'`;
    await c.query(
      `INSERT INTO _assign (tbl, id, tid, year, how)
       SELECT '${rule.table}', ${idExpr}, b.ctid, ${yearExpr}, ${howCase} FROM ONLY ${q(base)}.${q(rule.table)} b`,
    );
  }

  const missingRule = present.filter((t) => !RULES.some((r) => r.table === t));
  if (missingRule.length) throw new Error(`no year rule for per-year table(s): ${missingRule.join(', ')} - add one to RULES`);

  // --- the report ---
  const report = await c.query(`SELECT tbl, year, how, count(*)::int AS n FROM _assign GROUP BY 1,2,3 ORDER BY 1,2,3`);
  console.log('table'.padEnd(38) + 'year'.padEnd(8) + 'resolved by'.padEnd(34) + 'rows');
  for (const r of report.rows) console.log(r.tbl.padEnd(38) + String(r.year).padEnd(8) + String(r.how).padEnd(34) + r.n);
  const fallbacks = report.rows.filter((r) => r.how === 'fallback');
  if (fallbacks.length) {
    console.log(`\nWARNING: ${fallbacks.reduce((s, r) => s + r.n, 0)} row(s) had no usable year and went to the fallback year ${active.id}:`);
    for (const r of fallbacks) console.log(`  ${r.tbl}: ${r.n}`);
  }

  // --- build the year schemas, copy, then delete ---
  const yearIds = [...new Set([...years.map((y) => y.id as string), ...report.rows.map((r) => r.year as string)])];
  for (const y of yearIds) await ys.syncOnClient(c, tenant, y);

  for (const t of order) {
    const cols = (await columnsOf(c, base, t)).map(q).join(', ');
    for (const y of yearIds) {
      await c.query(
        `INSERT INTO ${q(yearSchemaName(tenant, y))}.${q(t)} (${cols})
         SELECT ${(await columnsOf(c, base, t)).map((x) => `b.${q(x)}`).join(', ')}
           FROM ONLY ${q(base)}.${q(t)} b JOIN _assign a ON a.tbl = $1 AND a.tid = b.ctid AND a.year = $2`,
        [t, y],
      );
    }
  }
  for (const t of [...order].reverse()) {
    await c.query(`DELETE FROM ONLY ${q(base)}.${q(t)} b USING _assign a WHERE a.tbl = $1 AND a.tid = b.ctid`, [t]);
  }

  // --- verification: nothing lost, nothing duplicated, nothing left behind ---
  console.log('\nverification');
  let bad = 0;
  for (const t of present) {
    const left = (await c.query(`SELECT count(*)::int AS n FROM ONLY ${q(base)}.${q(t)}`)).rows[0].n;
    let moved = 0;
    for (const y of yearIds) moved += (await c.query(`SELECT count(*)::int AS n FROM ONLY ${q(yearSchemaName(tenant, y))}.${q(t)}`)).rows[0].n;
    const union = (await c.query(`SELECT count(*)::int AS n FROM ${q(base)}.${q(t)}`)).rows[0].n;
    const ok = left === 0 && moved === before.get(t) && union === before.get(t);
    if (!ok) bad += 1;
    if (!ok || (before.get(t) ?? 0) > 0) console.log(`  ${ok ? 'ok ' : 'BAD'} ${t.padEnd(38)} before=${before.get(t)} moved=${moved} left=${left} union=${union}`);
  }
  if (bad) throw new Error(`${bad} table(s) failed verification`);

  for (const y of yearIds) {
    await c.query(
      `INSERT INTO ${q(db.controlSchema)}.tenant_year_schemas (tenant_id, academic_year_id, schema_name) VALUES ($1, $2, $3)`,
      [tenant, y, yearSchemaName(tenant, y)],
    );
  }
  console.log(`\nregistered ${yearIds.length} year schema(s): ${yearIds.map((y) => yearSchemaName(tenant, y)).join(', ')}`);
}

async function mergeBack(c: PoolClient, db: Database, tenant: string, base: string): Promise<void> {
  const reg = await c.query(`SELECT academic_year_id AS y, schema_name FROM ${q(db.controlSchema)}.tenant_year_schemas WHERE tenant_id = $1 ORDER BY academic_year_id::bigint`, [tenant]);
  if (reg.rows.length === 0) throw new Error(`tenant "${tenant}" has no year schemas to merge back`);
  const present: string[] = [];
  for (const t of YEAR_TABLES) if (await tableExists(c, base, t)) present.push(t);
  const order = await topoOrder(c, base, present);
  const total = new Map<string, number>();

  for (const t of order) {
    const cols = (await columnsOf(c, base, t)).map(q).join(', ');
    let n = 0;
    for (const r of reg.rows) {
      const res = await c.query(`INSERT INTO ${q(base)}.${q(t)} (${cols}) SELECT ${cols} FROM ONLY ${q(r.schema_name)}.${q(t)}`);
      n += res.rowCount ?? 0;
    }
    total.set(t, n);
  }
  for (const r of reg.rows) await c.query(`DROP SCHEMA ${q(r.schema_name)} CASCADE`);
  await c.query(`DELETE FROM ${q(db.controlSchema)}.tenant_year_schemas WHERE tenant_id = $1`, [tenant]);
  for (const t of present) {
    const left = (await c.query(`SELECT count(*)::int AS n FROM ONLY ${q(base)}.${q(t)}`)).rows[0].n;
    if (left !== total.get(t)) throw new Error(`${t}: merged ${total.get(t)} rows but the base holds ${left}`);
    if (left > 0) console.log(`  ok  ${t.padEnd(38)} ${left}`);
  }
  console.log(`\nmerged ${reg.rows.length} year schema(s) back into ${base}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
