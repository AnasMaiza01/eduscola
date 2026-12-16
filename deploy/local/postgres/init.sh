#!/usr/bin/env bash
# Create the local role and database named by DATABASE_URL.
# Connects as the local Postgres superuser (peer auth). Does not edit
# postgresql.conf. Refuses a non-loopback host and the hosted production
# database name. The password is taken from DATABASE_URL; nothing is hardcoded.
set -euo pipefail

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "DATABASE_URL is required" >&2
  exit 1
fi

node --input-type=module <<'NODE'
import { spawnSync } from 'node:child_process';

const raw = process.env.DATABASE_URL;
const url = new URL(raw);
const host = url.hostname;
const role = decodeURIComponent(url.username);
const password = decodeURIComponent(url.password);
const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
  console.error(`refusing host ${host}; local Postgres must listen on loopback`);
  process.exit(1);
}
if (!/^[a-z][a-z0-9_]{0,62}$/.test(role) || !/^[a-z][a-z0-9_]{0,62}$/.test(database)) {
  console.error('role and database must be lowercase identifiers');
  process.exit(1);
}
if (database === 'eduscola2' || database === 'eduscola2_prod') {
  console.error(`refusing database ${database}`);
  process.exit(1);
}
if (!password) {
  console.error('DATABASE_URL has no password');
  process.exit(1);
}
const literal = password.replace(/'/g, "''");
const sql = `
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
    CREATE ROLE ${role} LOGIN PASSWORD '${literal}';
  ELSE
    ALTER ROLE ${role} WITH LOGIN PASSWORD '${literal}';
  END IF;
END
$$;
SELECT format('CREATE DATABASE %I OWNER %I', '${database}', '${role}')
 WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = '${database}')\\gexec
REVOKE ALL ON DATABASE ${database} FROM PUBLIC;
GRANT CONNECT, TEMP ON DATABASE ${database} TO ${role};
`;
const psql = spawnSync('psql', ['-v', 'ON_ERROR_STOP=1', '-d', 'postgres', '-f', '-'], {
  input: sql,
  encoding: 'utf8',
});
if (psql.status !== 0) {
  process.stderr.write(psql.stderr || psql.stdout || '');
  console.error('psql failed. Run this as the local Postgres superuser (for example: sudo -u postgres).');
  process.exit(psql.status || 1);
}
console.log(`role ${role} and database ${database} are ready on ${host}`);
console.log('Keep listen_addresses = localhost and a scram-sha-256 line for 127.0.0.1 only. See deploy/local/postgres/pg_hba.snippet.conf');
NODE
