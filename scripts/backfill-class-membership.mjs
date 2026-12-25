#!/usr/bin/env node
/**
 * backfill-class-membership.mjs — reconcile the two class-membership stores.
 *
 *   node scripts/backfill-class-membership.mjs                    # DRY RUN, prod
 *   node scripts/backfill-class-membership.mjs --apply
 *   node scripts/backfill-class-membership.mjs --db eduscola2 --apply
 *   node scripts/backfill-class-membership.mjs iteam_university
 *
 * Class membership was written to two stores that never spoke to each other
 * (see scripts/class-membership-report.mjs for the audit and
 * `applyMembership` in plugins/classes for the unification that stops it
 * happening again). This script repairs the rows that diverged BEFORE that
 * unification shipped.
 *
 * WHAT IT DOES, in a real-class tenant only:
 *   1. roster → record: a `classes__class_student` row whose student has NO
 *      class on their record sets `students__student.class_id`. The roster is
 *      canonical for a real class, and this is the direction ~100 % of the
 *      real divergence took (every roster row in production had a NULL record).
 *   2. record → roster: a student whose `class_id` names a real class but who
 *      has no roster row gets one, with `enrolled_at` left to its default.
 *
 * WHAT IT REFUSES TO DO — the two cases where guessing would destroy an
 * operator's actual intent, both REPORTED for manual review instead:
 *   • BOTH stores set and DISAGREEING (record says 1A, roster says 1B). There
 *     is no evidence in the data for which is current, and silently picking one
 *     moves a student between classes.
 *   • the same student on SEVERAL rosters at once. Which one is real is a
 *     question for the school, not for a script.
 *
 * WHY SQL AND NOT THE HTTP API (the house default for importers): this is not
 * an import, it is the repair of an invariant between two tables. The API path
 * enforces CAPACITY — so it would refuse to record memberships that already
 * exist in a class that is already full, which is precisely the data most in
 * need of recording. Nothing here creates or deletes a membership; it only
 * writes down, in the second store, a fact the first store already holds.
 *
 * Nothing is ever deleted. Cohort-mode tenants are skipped entirely: their
 * join table cannot hold a cohort id (its FK targets `classes__class`), so
 * there is nothing to reconcile. Idempotent — a second run reports 0 changes.
 *
 * Connects via `psql` as the OS postgres role (peer auth), like
 * tenant-db-report.mjs — no credential is read, passed or logged.
 */
import { execFileSync } from 'node:child_process';
import { assertTenantSchema, quoteIdentifier, tenantSchemaFor } from './lib/sql-safety.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const DB = flag('db', 'eduscola2_prod');
const PORT = flag('port', process.env.EDUSCOLA_PG_PORT ?? '5432'); // 5433 once isolated (deploy/postgres)
const APPLY = args.includes('--apply');
const ONLY_TENANT = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--db')?.replace(/-/g, '_'); // hyphen form accepted

/** psql field separator: a control byte no name or id can contain. */
const SEP = '\x1f';
function q(sql) {
  const out = execFileSync('sudo', ['-u', 'postgres', 'psql', '-p', PORT, '-d', DB, '-tAF', SEP, '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return out.split('\n').filter(Boolean).map((l) => l.split(SEP));
}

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

const schemas = ONLY_TENANT ? [tenantSchemaFor(ONLY_TENANT)] : tenantSchemas();

console.log(`\n  Class-membership backfill — database ${DB}`);
console.log(`  mode: ${APPLY ? 'APPLY (writing)' : 'DRY RUN (no writes)'}\n`);

let totals = { rosterToRecord: 0, recordToRoster: 0, conflicts: 0, multi: 0, skipped: 0 };

for (const schema of schemas) {
  const S = quoteIdentifier(assertTenantSchema(schema));
  const tenant = schema.replace(/^t_/, '');
  const realClasses = Number(q(`SELECT count(*) FROM ${S}.classes__class`)[0]?.[0] ?? 0);
  if (realClasses === 0) {
    totals.skipped++;
    console.log(`─ ${tenant}: cohort mode (no classes__class rows) — nothing to reconcile`);
    continue;
  }

  // ---- refusals, computed first so they can be EXCLUDED from both repairs ---
  const conflicts = q(`
    SELECT cs.student_id, s.name, cs.class_id::text, s.class_id
      FROM ${S}.classes__class_student cs
      JOIN ${S}.students__student s ON s.id::text = cs.student_id
     WHERE s.deleted_at IS NULL
       AND s.class_id IS NOT NULL AND s.class_id <> ''
       AND s.class_id <> cs.class_id::text
     ORDER BY cs.student_id`);
  const multi = q(`
    SELECT student_id, count(*)::text, string_agg(class_id::text, ',' ORDER BY class_id)
      FROM ${S}.classes__class_student GROUP BY student_id HAVING count(*) > 1 ORDER BY 1`);
  const notExcluded = (studentId) => `
       AND NOT EXISTS (
         SELECT 1
           FROM ${S}.classes__class_student conflict_cs
           JOIN ${S}.students__student conflict_s ON conflict_s.id::text = conflict_cs.student_id
          WHERE conflict_cs.student_id = ${studentId}
            AND conflict_s.deleted_at IS NULL
            AND conflict_s.class_id IS NOT NULL AND conflict_s.class_id <> ''
            AND conflict_s.class_id <> conflict_cs.class_id::text)
       AND NOT EXISTS (
         SELECT 1 FROM ${S}.classes__class_student multi_cs
          WHERE multi_cs.student_id = ${studentId}
          GROUP BY multi_cs.student_id HAVING count(*) > 1)`;

  // ---- 1. roster → record ---------------------------------------------------
  const rosterToRecord = q(`
    SELECT cs.student_id, s.name, cs.class_id::text
      FROM ${S}.classes__class_student cs
      JOIN ${S}.students__student s ON s.id::text = cs.student_id
      WHERE s.deleted_at IS NULL AND COALESCE(s.class_id, '') = '' ${notExcluded('cs.student_id')}
     ORDER BY cs.student_id`);

  // ---- 2. record → roster ---------------------------------------------------
  const recordToRoster = q(`
    SELECT s.id::text, s.name, s.class_id
      FROM ${S}.students__student s
      JOIN ${S}.classes__class c ON c.id::text = s.class_id
     WHERE s.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM ${S}.classes__class_student cs
                        WHERE cs.class_id = c.id AND cs.student_id = s.id::text)
       ${notExcluded('s.id::text')}
     ORDER BY s.id`);

  console.log(`─ ${tenant}: ${rosterToRecord.length} roster→record, ${recordToRoster.length} record→roster, ` +
              `${conflicts.length} conflict(s), ${multi.length} multi-class`);
  for (const [id, name, cls] of rosterToRecord.slice(0, 5)) console.log(`    → record #${id} ${name} := class ${cls}`);
  if (rosterToRecord.length > 5) console.log(`    → … and ${rosterToRecord.length - 5} more`);
  for (const [id, name, cls] of recordToRoster.slice(0, 5)) console.log(`    → roster class ${cls} += #${id} ${name}`);
  if (recordToRoster.length > 5) console.log(`    → … and ${recordToRoster.length - 5} more`);
  for (const [id, name, roster, record] of conflicts) {
    console.log(`    ! MANUAL REVIEW #${id} ${name}: roster says ${roster}, record says ${record} — left untouched`);
  }
  for (const [id, n, list] of multi) {
    console.log(`    ! MANUAL REVIEW #${id}: on ${n} rosters (${list}) — left untouched`);
  }

  if (APPLY && (rosterToRecord.length || recordToRoster.length)) {
    // One transaction per tenant: a partial reconciliation is a new kind of
    // divergence, which is the thing this script exists to remove.
    q(`
      BEGIN;
      UPDATE ${S}.students__student s
         SET class_id = cs.class_id::text, updated_at = now()
        FROM ${S}.classes__class_student cs
       WHERE cs.student_id = s.id::text
         AND s.deleted_at IS NULL AND COALESCE(s.class_id, '') = ''
         ${notExcluded('cs.student_id')};

      INSERT INTO ${S}.classes__class_student (class_id, student_id)
      SELECT c.id, s.id::text
        FROM ${S}.students__student s
        JOIN ${S}.classes__class c ON c.id::text = s.class_id
        WHERE s.deleted_at IS NULL ${notExcluded('s.id::text')}
      ON CONFLICT (class_id, student_id) DO NOTHING;
      COMMIT;`);
    console.log(`    ✓ applied`);
  }

  totals.rosterToRecord += rosterToRecord.length;
  totals.recordToRoster += recordToRoster.length;
  totals.conflicts += conflicts.length;
  totals.multi += multi.length;
}

console.log(`\n  TOTAL  roster→record ${totals.rosterToRecord}   record→roster ${totals.recordToRoster}` +
            `   manual review ${totals.conflicts + totals.multi}   cohort tenants skipped ${totals.skipped}`);
if (!APPLY) console.log('\n  DRY RUN — nothing written. Re-run with --apply.\n');
else console.log('\n  Re-run scripts/class-membership-report.mjs to confirm 0 unintended mismatches.\n');
