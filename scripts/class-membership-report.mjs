#!/usr/bin/env node
/**
 * class-membership-report.mjs — READ-ONLY audit of the two class-membership
 * stores, per tenant.
 *
 *   node scripts/class-membership-report.mjs                      # every tenant, prod DB
 *   node scripts/class-membership-report.mjs iteam_university
 *   node scripts/class-membership-report.mjs --db eduscola2        # dev DB
 *   node scripts/class-membership-report.mjs --json                # machine-readable
 *
 * WHY THIS EXISTS
 *
 * Class membership was written to two places that never spoke to each other:
 *   • `students__student.class_id`  — set by students.update / register /
 *     enrollStudent (Scolarité, the student record, re-enrolment, assign-batch)
 *   • `classes__class_student`      — set by classes.enroll / unenroll
 *     (Classes → Gérer la classe → Roster)
 * so a student assigned from one door was invisible to the other. This report
 * is the before/after evidence for the unification: run it, unify, backfill,
 * run it again — the "unintended mismatch" total must reach 0.
 *
 * THE TWO MODES (see the cohort-fallback block in plugins/classes/src/index.ts)
 *   • REAL-CLASS mode — `classes__class` has rows. The join table is canonical;
 *     `students__student.class_id` is the mirror.
 *   • COHORT mode — `classes__class` is EMPTY and membership is the student's
 *     own `class_id`, pointing at a `classes__cohort` row. The join table
 *     cannot be used at all: its FK targets `classes__class`. A cohort-mode
 *     tenant with an empty join table is CORRECT, not a mismatch.
 *
 * Connects via `psql` as the OS postgres role (peer auth), like
 * tenant-db-report.mjs — no credential is read, passed or logged.
 */
import { execFileSync } from 'node:child_process';
import { assertTenantSchema, psqlVariableArgs, quoteIdentifier, tenantSchemaFor } from './lib/sql-safety.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const DB = flag('db', 'eduscola2_prod');
const PORT = flag('port', process.env.EDUSCOLA_PG_PORT ?? '5432'); // 5433 once isolated (deploy/postgres)
const JSON_OUT = args.includes('--json');
const ONLY_TENANT = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--db')?.replace(/-/g, '_'); // hyphen form accepted
const ONLY_SCHEMA = ONLY_TENANT ? tenantSchemaFor(ONLY_TENANT) : null;

/** psql field separator: a control byte no name or id can contain. */
const SEP = '\x1f';

function q(sql, variables = {}) {
  const out = execFileSync('sudo', ['-u', 'postgres', 'psql', '-p', PORT, '-d', DB, '-tAF', SEP, ...psqlVariableArgs(variables), '-v', 'ON_ERROR_STOP=1', '-f', '-'], {
    input: sql,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return out.split('\n').filter(Boolean).map((l) => l.split(SEP));
}

/** Tenant schemas that carry BOTH tables — anything else has nothing to compare. */
function tenantSchemas() {
  const rows = q(`
    SELECT c.table_schema
      FROM information_schema.tables c
      JOIN information_schema.tables s
        ON s.table_schema = c.table_schema AND s.table_name = 'students__student'
     WHERE c.table_name = 'classes__class_student' AND c.table_schema LIKE 't\\_%'
     GROUP BY c.table_schema ORDER BY 1`);
  return rows.map((r) => assertTenantSchema(r[0]));
}

/**
 * One tenant's audit. Every query is scoped with an explicit schema prefix
 * rather than a search_path, so a failure can never silently read another
 * tenant's rows.
 */
function auditTenant(schema) {
  const S = `${quoteIdentifier(assertTenantSchema(schema))}`;
  const one = (sql) => Number(q(sql)[0]?.[0] ?? 0);

  const realClasses = one(`SELECT count(*) FROM ${S}.classes__class`);
  const cohortMode = realClasses === 0;
  const joinRows = one(`SELECT count(*) FROM ${S}.classes__class_student`);
  const studentsWithClass = one(
    `SELECT count(*) FROM ${S}.students__student WHERE class_id IS NOT NULL AND class_id <> '' AND deleted_at IS NULL`);

  // A) class_id names a REAL class, but there is no join row → invisible in the roster.
  const missingJoin = q(`
    SELECT s.id::text, s.name, s.class_id
      FROM ${S}.students__student s
      JOIN ${S}.classes__class c ON c.id::text = s.class_id
     WHERE s.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM ${S}.classes__class_student cs
                        WHERE cs.class_id = c.id AND cs.student_id = s.id::text)
     ORDER BY s.id LIMIT 500`);

  // B) a join row exists but the student record disagrees → no class on the record.
  const joinNotMirrored = q(`
    SELECT cs.student_id, s.name, cs.class_id::text, COALESCE(s.class_id, '(null)')
      FROM ${S}.classes__class_student cs
      JOIN ${S}.students__student s ON s.id::text = cs.student_id
     WHERE s.deleted_at IS NULL AND COALESCE(s.class_id, '') <> cs.class_id::text
     ORDER BY cs.student_id LIMIT 500`);

  // C) a join row whose student is gone/soft-deleted → orphan roster entry.
  const orphanJoin = q(`
    SELECT cs.student_id, cs.class_id::text
      FROM ${S}.classes__class_student cs
      LEFT JOIN ${S}.students__student s ON s.id::text = cs.student_id
     WHERE s.id IS NULL OR s.deleted_at IS NOT NULL
     ORDER BY cs.student_id LIMIT 500`);

  // D) the same student in TWO real classes at once — the join table's PK allows it.
  const multiClass = q(`
    SELECT student_id, count(*)::text
      FROM ${S}.classes__class_student GROUP BY student_id HAVING count(*) > 1
     ORDER BY 2 DESC LIMIT 500`);

  // E) class_id points at neither a real class nor a cohort → dangling reference.
  const hasCohortTable = q(`SELECT 1 FROM information_schema.tables
     WHERE table_schema = :'tenant_schema' AND table_name = 'classes__cohort'`, { tenant_schema: schema }).length > 0;
  const dangling = q(`
    SELECT s.id::text, s.name, s.class_id
      FROM ${S}.students__student s
     WHERE s.deleted_at IS NULL AND s.class_id IS NOT NULL AND s.class_id <> ''
       AND NOT EXISTS (SELECT 1 FROM ${S}.classes__class c WHERE c.id::text = s.class_id)
       ${hasCohortTable ? `AND NOT EXISTS (SELECT 1 FROM ${S}.classes__cohort ch WHERE ch.id::text = s.class_id AND ch.deleted_at IS NULL)` : ''}
     ORDER BY s.id LIMIT 500`);

  // Cohort-mode tenants cannot use the join table (its FK targets classes__class),
  // so A and B are structurally impossible there and only D/E can be real.
  const unintended = cohortMode
    ? orphanJoin.length + multiClass.length
    : missingJoin.length + joinNotMirrored.length + orphanJoin.length + multiClass.length;

  return {
    schema,
    tenant: schema.replace(/^t_/, ''),
    mode: cohortMode ? 'cohort' : 'real-class',
    realClasses,
    joinRows,
    studentsWithClass,
    missingJoin,
    joinNotMirrored,
    orphanJoin,
    multiClass,
    dangling,
    unintended,
  };
}

const schemas = ONLY_SCHEMA ? [ONLY_SCHEMA] : tenantSchemas();
const results = schemas.map(auditTenant);

if (JSON_OUT) {
  console.log(JSON.stringify(results, null, 1));
} else {
  console.log(`\n  Class-membership audit — database ${DB}\n`);
  let total = 0;
  for (const r of results) {
    total += r.unintended;
    console.log(`─ ${r.tenant}  [${r.mode}]  classes=${r.realClasses}  join rows=${r.joinRows}  students with a class=${r.studentsWithClass}`);
    const show = (label, rows, fmt) => {
      if (!rows.length) return;
      console.log(`    ${label}: ${rows.length}${rows.length === 500 ? '+ (capped)' : ''}`);
      for (const row of rows.slice(0, 5)) console.log(`      • ${fmt(row)}`);
      if (rows.length > 5) console.log(`      … and ${rows.length - 5} more`);
    };
    show('A. class_id set on a REAL class but absent from the roster', r.missingJoin, ([id, name, cls]) => `#${id} ${name} → class ${cls}`);
    show('B. in the roster but the student record disagrees', r.joinNotMirrored, ([id, name, cls, own]) => `#${id} ${name} → roster ${cls}, record ${own}`);
    show('C. roster rows for a missing/deleted student', r.orphanJoin, ([id, cls]) => `#${id} → class ${cls}`);
    show('D. same student in several real classes', r.multiClass, ([id, n]) => `#${id} in ${n} classes`);
    show('E. class_id references neither a class nor a live cohort (informational)', r.dangling, ([id, name, cls]) => `#${id} ${name} → ${cls}`);
    if (r.unintended === 0) console.log('    ✓ no unintended mismatch');
    console.log('');
  }
  console.log(`  UNINTENDED MISMATCHES ACROSS ALL TENANTS: ${total}`);
  console.log('  (E is informational: a stale/soft-deleted cohort reference is not a store divergence.)\n');
}
