import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const migrationManagedLmsTables = new Set([
  'lms__course_mapping',
  'lms__enrollment_mapping',
  'lms__grade_sync',
  'lms__sync_log',
  'lms__user_mapping',
]);

// The old internships module (dropped 2026-11-30 by tenant migration 20261130180000_internships_rebuilt).
const migrationManagedInternshipsTables = new Set([
  'internships__application', 'internships__authorization', 'internships__company',
  'internships__company_contact', 'internships__company_fallback_access', 'internships__defense',
  'internships__document', 'internships__document_type', 'internships__event',
  'internships__external_token', 'internships__internship', 'internships__journal_comment',
  'internships__jury_member', 'internships__logbook_entry', 'internships__milestone',
  'internships__offer', 'internships__pv', 'internships__pv_jury', 'internships__reminder_log',
  'internships__role_grant', 'internships__settings', 'internships__supervision_request',
  'internships__teacher_quota', 'internships__type',
]);

const runtimeNullableTables = new Set([
  'exams__exam',
  'grades__grade',
  'scheduling__timetable_slot',
]);

function statementBody(statement) {
  return statement
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .trim();
}

function isMigrationManagedDrop(statement) {
  const body = statementBody(statement);
  const tableDrop = body.match(/^DROP TABLE(?: IF EXISTS)?\s+"?([^"\s;]+)"?\s*;?$/i);
  if (tableDrop && migrationManagedLmsTables.has(tableDrop[1])) return true;
  if (tableDrop && migrationManagedInternshipsTables.has(tableDrop[1])) return true;
  // A dropped table's own foreign keys go first in Prisma's diff.
  const fkDrop = body.match(/^ALTER TABLE\s+"?([^"\s]+)"?\s+DROP CONSTRAINT\s+"?[^"\s;]+"?\s*;?$/i);
  if (fkDrop && migrationManagedInternshipsTables.has(fkDrop[1])) return true;

  if (/^ALTER TABLE\s+"?health_internships__hospital"?\s+DROP COLUMN(?: IF EXISTS)?\s+"?convention_expires_at"?\s*;?$/i.test(body)) {
    return true;
  }

  const alterTable = body.match(/^ALTER TABLE\s+"?([^"\s]+)"?/i);
  if (!alterTable || !runtimeNullableTables.has(alterTable[1])) return false;
  return /\bDROP\s+(?:NOT NULL|DEFAULT)\b/i.test(body);
}

export function preserveMigrationManagedDrops(sql) {
  const statements = sql.match(/[\s\S]*?;|[\s\S]+$/g) ?? [];
  let preserved = 0;
  const output = statements.filter((statement) => {
    if (!isMigrationManagedDrop(statement)) return true;
    preserved += 1;
    return false;
  });
  return { sql: output.join(''), preserved };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { sql, preserved } = preserveMigrationManagedDrops(readFileSync(0, 'utf8'));
  process.stdout.write(sql);
  if (preserved > 0) {
    process.stderr.write(`Deferred ${preserved} migration-managed schema removals to explicit migrations.\n`);
  }
}
