#!/usr/bin/env node
/**
 * Boot the compiled server against a throwaway database, then back it up.
 * Never opens eduscola2_prod. Drops the throwaway database when it finishes.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbName = 'eduscola2_local_phase2';
const port = 4198;

function readDotEnv(name) {
  const file = path.join(root, '.env');
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (line.startsWith(`${name}=`)) return line.slice(name.length + 1).trim().replace(/^"|"$/g, '');
  }
  return '';
}

function psql(sql) {
  const result = spawnSync('sudo', ['-n', '-u', 'postgres', 'psql', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error((result.stderr || result.stdout || 'psql failed').trim().slice(-400));
}

const source = process.env.DATABASE_URL || readDotEnv('DATABASE_URL');
if (!source) throw new Error('DATABASE_URL is missing');
const sourceUrl = new URL(source);
if (sourceUrl.pathname === '/eduscola2_prod') throw new Error('refusing the production database URL');
const role = decodeURIComponent(sourceUrl.username);
if (!/^[a-z][a-z0-9_]{0,62}$/.test(role) || !/^[a-z][a-z0-9_]{0,62}$/.test(dbName)) {
  throw new Error('unsafe database identifier');
}

const dataDir = mkdtempSync(path.join(tmpdir(), 'eduscola-standalone-'));
const envFile = path.join(dataDir, 'install.env');
const isolated = new URL(source);
isolated.pathname = `/${dbName}`;
const secret = 'local-standalone-secret-32chars-min';
writeFileSync(envFile, [
  'EDUSCOLA_DEPLOYMENT=local',
  `DATABASE_URL=${isolated.toString()}`,
  `AUTH_SECRET=${secret}`,
  `DATA_ENCRYPTION_KEY=${secret}`,
  `LOCAL_DATA_DIR=${dataDir}`,
  `EDUSCOLA_INSTALL_DIR=${root}`,
  'EVENT_TRANSPORT=memory',
  'STORAGE_DRIVER=local',
  'YEAR_SCHEMAS=false',
  'TENANT_SUBDOMAINS=false',
  `GATEWAY_PORT=${port}`,
  'GATEWAY_HOST=127.0.0.1',
  'MAIL_ENABLED=false',
].join('\n'), { mode: 0o600 });

let child;
try {
  psql(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${dbName}' AND pid <> pg_backend_pid()`);
  psql(`DROP DATABASE IF EXISTS ${dbName}`);
  psql(`CREATE DATABASE ${dbName} OWNER ${role}`);

  child = spawn(process.execPath, ['dist/apps/server/src/dev.js'], {
    cwd: root,
    env: {
      ...process.env,
      EDUSCOLA_DEPLOYMENT: 'local',
      EDUSCOLA_ENV_FILE: envFile,
      EDUSCOLA_INSTALL_DIR: root,
      EDUSCOLA_CONFIG_GLOB: path.join(root, 'dist/config/**/*.js'),
      DATABASE_URL: isolated.toString(),
      AUTH_SECRET: secret,
      DATA_ENCRYPTION_KEY: secret,
      LOCAL_DATA_DIR: dataDir,
      REDIS_URL: '',
      BREVO_API_KEY: '',
      MAIL_HOST: '',
      SENTRY_DSN: '',
      ANTHROPIC_API_KEY: '',
      EVENT_TRANSPORT: 'memory',
      STORAGE_DRIVER: 'local',
      GATEWAY_PORT: String(port),
      GATEWAY_HOST: '127.0.0.1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (chunk) => { log += chunk; });
  child.stderr.on('data', (chunk) => { log += chunk; });

  const deadline = Date.now() + 180000;
  let health;
  while (Date.now() < deadline) {
    if (child.exitCode != null) throw new Error(`server exited ${child.exitCode}\n${log.slice(-1500)}`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      if (response.ok) {
        health = await response.json();
        if (health.services?.database === 'ok') break;
      }
    } catch {
      // still starting
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  if (!health || health.services?.database !== 'ok') throw new Error(`health was not ready\n${log.slice(-1500)}`);
  if (health.services.deployment !== 'local' || health.services.jobs !== 'local' || health.services.storage !== 'local') {
    throw new Error(`unexpected health ${JSON.stringify(health.services)}`);
  }
  const setup = await fetch(`http://127.0.0.1:${port}/setup/status`);
  if (!setup.ok) throw new Error(`setup status ${setup.status}`);
  const setupBody = await setup.json();
  if (setupBody.setupRequired !== true) throw new Error(`setup was not required: ${JSON.stringify(setupBody)}`);

  const backup = spawnSync(process.execPath, ['deploy/local/backup.mjs'], {
    cwd: root,
    env: { ...process.env, EDUSCOLA_DEPLOYMENT: 'local', DATABASE_URL: isolated.toString(), LOCAL_DATA_DIR: dataDir },
    encoding: 'utf8',
  });
  if (backup.status !== 0) throw new Error((backup.stderr || backup.stdout || 'backup failed').slice(-500));
  console.log('standalone smoke: health, setup and backup passed');
  console.log(JSON.stringify({
    deployment: health.services.deployment,
    jobs: health.services.jobs,
    storage: health.services.storage,
    database: health.services.database,
    setupRequired: setupBody.setupRequired,
  }));
} finally {
  if (child && child.exitCode == null) child.kill('SIGTERM');
  try {
    psql(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${dbName}' AND pid <> pg_backend_pid()`);
    psql(`DROP DATABASE IF EXISTS ${dbName}`);
  } catch (error) {
    console.error(error);
  }
  rmSync(dataDir, { recursive: true, force: true });
}
