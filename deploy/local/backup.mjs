#!/usr/bin/env node
/**
 * Backup one local EduScola installation.
 *
 * Writes LOCAL_DATA_DIR/backups/<timestamp>/ :
 *   database.dump   pg_dump custom format
 *   files/          the local object store, when it exists
 *   manifest.json   time and database name (no secrets)
 *
 * Refuses the hosted production database. Requires EDUSCOLA_DEPLOYMENT=local,
 * DATABASE_URL and LOCAL_DATA_DIR. Prints the backup directory on stdout.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const PROD_DATABASES = new Set(['eduscola2_prod']);

function fail(message) {
  console.error(`[eduscola backup] ${message}`);
  process.exit(1);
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

if (process.env.EDUSCOLA_DEPLOYMENT !== 'local') fail('EDUSCOLA_DEPLOYMENT=local is required');
const databaseUrl = process.env.DATABASE_URL?.trim();
const dataDir = process.env.LOCAL_DATA_DIR?.trim();
if (!databaseUrl) fail('DATABASE_URL is required');
if (!dataDir || !path.isAbsolute(dataDir)) fail('LOCAL_DATA_DIR must be an absolute path');
const name = databaseName(databaseUrl);
if (!name || PROD_DATABASES.has(name)) fail(`refusing to back up database ${name || '(none)'}`);

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const dest = path.join(dataDir, 'backups', stamp);
mkdirSync(dest, { recursive: true });

const dump = spawnSync('pg_dump', ['--format=custom', '--no-owner', '--file', path.join(dest, 'database.dump'), '--dbname', databaseUrl], {
  stdio: ['ignore', 'inherit', 'inherit'],
});
if (dump.error) fail(`pg_dump could not be started (${dump.error.message}). Install the PostgreSQL client tools.`);
if (dump.status !== 0) fail(`pg_dump exited ${dump.status}`);

const files = process.env.LOCAL_FILES_DIR?.trim() || path.join(dataDir, 'files');
if (existsSync(files)) cpSync(files, path.join(dest, 'files'), { recursive: true });

writeFileSync(
  path.join(dest, 'manifest.json'),
  JSON.stringify({ createdAt: new Date().toISOString(), database: name, files: existsSync(path.join(dest, 'files')) }, null, 2),
);
console.log(dest);
