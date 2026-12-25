/** What isolate.mjs and the encrypted snapshot (deploy/backup/snapshot.mjs) both need to copy a database and prove the copy. */
import { spawnSync } from 'node:child_process';
import path from 'node:path';

export const BIN = '/usr/lib/postgresql/16/bin';
export const SOCKET = '/var/run/postgresql';
const DB = process.env.ISOLATE_DATABASE || 'eduscola2_prod';
export const fail = (m) => { throw new Error(m); };
export const hide = (t) => String(t).replace(/(:\/\/[^:\s/]+:)[^@\s]+@/g, '$1***@').replace(/PASSWORD '[^']*'/g, "PASSWORD '***'");

export function pg(command, argv, input) {
  const r = spawnSync('runuser', ['-u', 'postgres', '--', command, ...argv], { cwd: '/', input, encoding: 'utf8', maxBuffer: 1024 ** 3 });
  if (r.status !== 0) fail(hide(`${path.basename(command)}: ${(r.stderr || r.error?.message || `exit ${r.status}`).trim().split('\n').slice(-6).join('\n')}`));
  return r.stdout;
}
export const on = (server) => ['-h', server.socket ?? SOCKET, '-p', String(server.port)];
export const sql = (server, db, text, vars = {}) =>
  pg(`${BIN}/psql`, ['-X', '-At', '-q', '-v', 'ON_ERROR_STOP=1', ...Object.entries(vars).flatMap(([k, v]) => ['-v', `${k}=${v}`]), ...on(server), '-d', db], text).trim();
export const rows = (server, db, text, vars) => JSON.parse(sql(server, db, `SELECT coalesce(json_agg(x), '[]') FROM (${text}) x`, vars));
export const hasDb = (server, name) => sql(server, 'postgres', "SELECT count(*) FROM pg_database WHERE datname = :'d'", { d: name }) === '1';
export const up = (server) => spawnSync(`${BIN}/pg_isready`, ['-q', ...on(server)]).status === 0;


// ---- what belongs to the database but lives outside its dump --------------------------------

export function databaseFacts(server, name = DB) {
  const v = { d: name };
  return {
    props: rows(server, 'postgres', "SELECT pg_get_userbyid(datdba) owner, pg_encoding_to_char(encoding) encoding, datcollate, datctype, datlocprovider::text, daticulocale, datconnlimit, shobj_description(oid, 'pg_database') comment FROM pg_database WHERE datname = :'d'", v)[0],
    acl: rows(server, 'postgres', "SELECT coalesce(nullif(a.grantee, 0)::regrole::text, 'PUBLIC') grantee, a.privilege_type privilege, a.is_grantable grantable FROM pg_database d, aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) a WHERE datname = :'d' ORDER BY 1, 2", v),
    settings: rows(server, 'postgres', "SELECT coalesce(nullif(setrole, 0)::regrole::text, '') role, unnest(setconfig) setting FROM pg_db_role_setting s JOIN pg_database d ON d.oid = s.setdatabase WHERE d.datname = :'d' ORDER BY 1, 2", v),
  };
}

/** Every role that owns something in the database or was granted something, plus those that log in to it. */
export function rolesOf(server, name = DB) {
  return rows(server, name, `SELECT DISTINCT r.rolname, r.rolsuper, r.rolinherit, r.rolcreaterole, r.rolcreatedb, r.rolcanlogin, r.rolbypassrls, r.rolconnlimit,
      (SELECT jsonb_agg(s ORDER BY s) FROM pg_db_role_setting g, unnest(g.setconfig) s WHERE g.setrole = r.oid AND g.setdatabase = 0) settings,
      (SELECT jsonb_agg(m.roleid::regrole::text ORDER BY 1) FROM pg_auth_members m WHERE m.member = r.oid) member_of
    FROM pg_roles r
    WHERE r.rolname !~ '^pg_' AND r.rolname <> 'postgres' AND (
      EXISTS (SELECT 1 FROM pg_shdepend d WHERE d.refclassid = 'pg_authid'::regclass AND d.refobjid = r.oid AND d.dbid = (SELECT oid FROM pg_database WHERE datname = current_database()))
      OR EXISTS (SELECT 1 FROM pg_shdepend d JOIN pg_database b ON b.oid = d.objid WHERE d.classid = 'pg_database'::regclass AND b.datname = current_database() AND d.refobjid = r.oid)
      OR EXISTS (SELECT 1 FROM pg_database b WHERE b.datname = current_database() AND b.datdba = r.oid))
    ORDER BY 1`);
}

// Role and database names go through psql's :"x" quoting, settings through format(); nothing is pasted into SQL.
const grantSql = (acl) => acl.map((a, i) => ({
  text: `GRANT ${/^(CREATE|TEMPORARY|CONNECT)$/.test(a.privilege) ? a.privilege : fail('unexpected privilege')} ON DATABASE :"d" TO ${a.grantee === 'PUBLIC' ? 'PUBLIC' : `:"g${i}"`}${a.grantable ? ' WITH GRANT OPTION' : ''};`,
  vars: a.grantee === 'PUBLIC' ? {} : { [`g${i}`]: a.grantee.replace(/^"|"$/g, '') },
}));
export function setAcl(server, name, acl) {
  const revoke = `SELECT format('REVOKE ALL ON DATABASE %I FROM %s', :'d', coalesce(nullif(a.grantee, 0)::regrole::text, 'PUBLIC')) FROM pg_database d, aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) a WHERE datname = :'d' GROUP BY 1 \\gexec\n`;
  const g = grantSql(acl);
  sql(server, 'postgres', `BEGIN;\n${revoke}${g.map((x) => x.text).join('\n')}\nCOMMIT;`, Object.assign({ d: name }, ...g.map((x) => x.vars)));
}
export function applySetting(server, { role, database, setting }) {
  const [key, ...rest] = setting.split('=');
  const who = role && database ? "format('ROLE %I IN DATABASE %I', :'r', :'d')" : role ? "format('ROLE %I', :'r')" : "format('DATABASE %I', :'d')";
  sql(server, 'postgres', `SELECT format('ALTER %s SET %I = %L', ${who}, :'k', :'v') \\gexec`, { r: role ?? '', d: database ?? '', k: key, v: rest.join('=') });
}

// ---- comparison --------------------------------------------------------------------------------

/** psql script: one line per table (rows + order-independent hash of their full content), sequence and large object. */
export const FINGERPRINT = `SET datestyle = 'ISO, YMD'; SET timezone = 'UTC'; SET intervalstyle = 'postgres'; SET extra_float_digits = 3; SET bytea_output = 'hex'; SET search_path = '';
SELECT format('SELECT %L, count(*), coalesce(sum(pg_catalog.hashtextextended(t::text, 0)::numeric), 0) FROM ONLY %I.%I t', 'table ' || n.nspname || '.' || c.relname, n.nspname, c.relname)
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'm') AND c.relpersistence <> 't' AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' ORDER BY n.nspname, c.relname \\gexec
SELECT format('SELECT %L, last_value, is_called FROM %I.%I', 'sequence ' || n.nspname || '.' || c.relname, n.nspname, c.relname)
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'S' AND n.nspname !~ '^pg_' ORDER BY 1 \\gexec
SELECT 'large object ' || oid, pg_catalog.md5(pg_catalog.lo_get(oid)) FROM pg_catalog.pg_largeobject_metadata ORDER BY oid;
SELECT 'extension ' || extname, extversion FROM pg_catalog.pg_extension ORDER BY 1;
`;
export const fingerprint = (server, name = DB) => sql(server, name, FINGERPRINT).split('\n');

/** Every definition, owner and permission, as statements in no particular order. */
export const definitions = (server, name = DB) =>
  pg(`${BIN}/pg_dump`, [...on(server), '--schema-only', name]).split('\n').filter((l) => l.trim() && !/^(--|\\(un)?restrict|SET |SELECT pg_catalog\.set_config)/.test(l)).sort();

export function differences(a, b) {
  const [x, y] = [new Set(a), new Set(b)];
  return [...a.filter((l) => !y.has(l)).map((l) => `source: ${l}`), ...b.filter((l) => !x.has(l)).map((l) => `copy:   ${l}`)];
}
