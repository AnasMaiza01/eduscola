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
