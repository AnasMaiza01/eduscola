#!/usr/bin/env node
/**
 * Restore a backup produced by backup.mjs.
 *
 *   node deploy/local/restore.mjs --from <backup-dir> --yes
 *
 * --yes is required. The hosted production database is refused. The database
 * named by DATABASE_URL is replaced from database.dump, and LOCAL_DATA_DIR/files
 * is replaced when the backup contains a files directory.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';

const PROD_DATABASES = new Set(['eduscola2_prod']);

function fail(message) {
  console.error(`[eduscola restore] ${message}`);
  process.exit(1);
}

function arg(name) {
  const index = process.argv.indexOf(name);
  return index === -1 ? '' : (process.argv[index + 1] ?? '');
}

function databaseName(databaseUrl) {
  let url;
  try {
    url = new URL(databaseUrl);
  } catch {
    fail('DATABASE_URL is not a valid URL');
  }
  return decodeURIComponent(url.pathname.replace(/^\//, ''));
}

if (!process.argv.includes('--yes')) fail('refusing to restore without --yes');
const from = arg('--from');
if (!from) fail('--from <backup-dir> is required');
if (process.env.EDUSCOLA_DEPLOYMENT !== 'local') fail('EDUSCOLA_DEPLOYMENT=local is required');
const databaseUrl = process.env.DATABASE_URL?.trim();
const dataDir = process.env.LOCAL_DATA_DIR?.trim();
if (!databaseUrl) fail('DATABASE_URL is required');
if (!dataDir || !path.isAbsolute(dataDir)) fail('LOCAL_DATA_DIR must be an absolute path');
const name = databaseName(databaseUrl);
if (!name || PROD_DATABASES.has(name)) fail(`refusing to restore database ${name || '(none)'}`);
if (!existsSync(path.join(from, 'database.dump'))) fail(`no database.dump in ${from}`);

const restored = spawnSync(
  'pg_restore',
  ['--clean', '--if-exists', '--no-owner', '--no-privileges', '--dbname', databaseUrl, path.join(from, 'database.dump')],
  { stdio: ['ignore', 'inherit', 'pipe'], encoding: 'utf8' },
);
if (restored.error) fail(`pg_restore could not be started (${restored.error.message}). Install the PostgreSQL client tools.`);
const stderr = restored.stderr ?? '';
// pg_restore --clean exits non-zero when an object was not there to drop. The
// dump is still applied. A connection failure, or a missing database, is fatal.
if (restored.status !== 0 && /could not connect|authentication failed|database .* does not exist|\bFATAL\b/i.test(stderr)) {
  process.stderr.write(stderr);
  fail(`pg_restore exited ${restored.status}`);
}
if (stderr.trim()) process.stderr.write(stderr);

const backedFiles = path.join(from, 'files');
if (existsSync(backedFiles)) {
  const files = process.env.LOCAL_FILES_DIR?.trim() || path.join(dataDir, 'files');
  rmSync(files, { recursive: true, force: true });
  cpSync(backedFiles, files, { recursive: true });
}
console.log(`[eduscola restore] restored ${name} from ${from}`);
