/**
 * A throwaway PostgreSQL for the tests: never the database in `.env`.
 *
 * Uses the server in TEST_PG_URL when it is set (CI service container), otherwise
 * starts `postgres:16` in Docker on a random loopback port with its data in memory.
 * Durability is off: a crash loses the data, which is the point. SQL semantics,
 * transactions and locks are those of the real server.
 */
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { promisify } from 'node:util';
import pg from 'pg';

const exec = promisify(execFile);
const IMAGE = process.env.TEST_PG_IMAGE ?? 'postgres:16';
const TEMPLATES = 'test-results/db-templates';

async function ready(url) {
  for (let i = 0; ; i++) {
    const client = new pg.Client({ connectionString: url });
    try {
      await client.connect();
      await client.query('SELECT 1');
      return;
    } catch (err) {
      if (i >= 150) throw err;
      await new Promise((r) => setTimeout(r, 200));
    } finally {
      await client.end().catch(() => {});
    }
  }
}

const runTs = (file, databaseUrl) =>
  exec(process.execPath, ['-r', './scripts/lib/register-ts.cjs', file], {
    env: {
      ...process.env, DATABASE_URL: databaseUrl, MIGRATOR_DATABASE_URL: databaseUrl, REDIS_URL: '', LOG_LEVEL: 'error',
      // Never the developer's .env.
      EDUSCOLA_ENV_FILE: '/dev/null', AUTH_SECRET: process.env.AUTH_SECRET ?? 'test-secret-not-for-production',
    },
    maxBuffer: 32 * 1024 * 1024,
  });

/** Everything the template database is made from. */
function templateKey() {
  const hash = createHash('sha256').update(IMAGE);
  const add = (path) => {
    if (statSync(path).isFile()) return void hash.update(`\0${path}\0`).update(readFileSync(path));
    for (const name of readdirSync(path).sort()) if (name !== 'node_modules' && name !== 'dist') add(`${path}/${name}`);
  };
  ['prisma/control', 'prisma/tenant', 'packages', 'apps/core', 'apps/server/src/migrate-control.ts', 'plugins', 'scripts/lib', 'package-lock.json'].forEach(add);
  return hash.digest('hex').slice(0, 20);
}

/**
 * The database the integration suites are copied from: migrated, with the baseline schools. Its dump is
 * kept in test-results/db-templates and reused while none of the files it is made from has changed.
 */
export async function createTemplate(pg, name) {
  const url = await pg.create(name);
  const dump = `${TEMPLATES}/${templateKey()}.dump`;
  if (pg.container && existsSync(dump)) {
    await exec('docker', ['cp', dump, `${pg.container}:/tmp/template.dump`]);
    await exec('docker', ['exec', pg.container, 'pg_restore', '-U', 'eduscola2_user', '-d', name, '-j', '4', '--exit-on-error', '/tmp/template.dump']);
    return;
  }
  await migrateControlPlane(url);
  await runTs('scripts/lib/test-baseline.ts', url);
  if (!pg.container) return;
  rmSync(TEMPLATES, { recursive: true, force: true });
  mkdirSync(TEMPLATES, { recursive: true });
  await exec('docker', ['exec', pg.container, 'pg_dump', '-U', 'eduscola2_user', '-Fc', '-f', '/tmp/template.dump', name]);
  await exec('docker', ['cp', `${pg.container}:/tmp/template.dump`, `${dump}.${process.pid}`]);
  renameSync(`${dump}.${process.pid}`, dump);
}

/** Apply the control-plane migrations to a database (the server does not do it on boot). */
export const migrateControlPlane = (databaseUrl) => runTs('apps/server/src/migrate-control.ts', databaseUrl);
export async function startTestPostgres() {
  let admin = process.env.TEST_PG_URL;
  let container = null;
  if (!admin) {
    const password = randomBytes(12).toString('hex');
    container = `eduscola-test-pg-${process.pid}-${randomBytes(3).toString('hex')}`;
    await exec('docker', [
      'run', '-d', '--rm', '--name', container, '-p', '127.0.0.1::5432', '--shm-size', '256m',
      '--tmpfs', '/var/lib/postgresql/data:rw,size=6g',
      '-e', 'POSTGRES_USER=eduscola2_user', '-e', `POSTGRES_PASSWORD=${password}`, '-e', 'POSTGRES_DB=postgres', IMAGE,
      '-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off', '-c', 'max_connections=400',
      '-c', 'max_locks_per_transaction=512', '-c', 'max_wal_size=2GB',
    ]);
    const { stdout } = await exec('docker', ['port', container, '5432/tcp']);
    admin = `postgres://eduscola2_user:${password}@127.0.0.1:${stdout.trim().split('\n')[0].split(':').pop()}/postgres`;
  }
  const stop = async () => {
    if (container) await exec('docker', ['rm', '-f', '-v', container]).catch(() => {});
  };
  try {
    await ready(admin);
  } catch (err) {
    await stop();
    throw err;
  }
  const url = (name) => {
    const u = new URL(admin);
    u.pathname = `/${name}`;
    return u.toString();
  };
  const run = async (sql) => {
    const client = new pg.Client({ connectionString: admin });
    await client.connect();
    try {
      await client.query(sql);
    } finally {
      await client.end();
    }
  };
  const ident = (name) => {
    if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error(`invalid test database name: ${name}`);
    return `"${name}"`;
  };
  return {
    url,
    container,
    /** `template`: copy an already migrated database instead of starting empty. */
    async create(name, template) {
      await run(`DROP DATABASE IF EXISTS ${ident(name)} WITH (FORCE)`);
      await run(`CREATE DATABASE ${ident(name)}${template ? ` TEMPLATE ${ident(template)}` : ''}`);
      return url(name);
    },
    drop: (name) => run(`DROP DATABASE IF EXISTS ${ident(name)} WITH (FORCE)`),
    stop,
  };
}
