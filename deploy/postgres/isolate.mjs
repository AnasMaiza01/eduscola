#!/usr/bin/env node
/**
 * Move the EduScola production database from a shared PostgreSQL server to a cluster of its own
 * on the same machine: its own port, data directory, service and passwords.
 * Procedure: deploy/postgres/README.md. Run as root.
 *
 *   assess                    read-only: what would move, what stands in the way
 *   prepare [--apply]         create the empty cluster and its roles (the live server is not touched)
 *   rehearse                  copy the live database, compare every row, delete the copy, report the time
 *   cutover --approve DB      close the old database, copy, compare, set the old one aside
 *   repoint --config F [--config F2] [--apply] [--back]   change the connection URLs in these files
 *   abort --approve DB        back to the old server, while nothing was written on the new one
 *   rollback --approve DB     back to the old server, bringing along what was written on the new one
 *   recover                   finish or undo a move that was cut short (power loss, kill)
 *   status
 *
 * A copy that fails or differs in any way reopens the database where it was.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, chownSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { applySetting, BIN, databaseFacts, definitions, differences, fail, FINGERPRINT, fingerprint, hasDb, hide, on, pg, rolesOf, rows, setAcl, SOCKET, sql, up } from './database.mjs';

const DB = process.env.ISOLATE_DATABASE || 'eduscola2_prod';
const VERSION = '16';
const NAME = 'eduscola';
const OLD = { label: 'shared server', port: Number(process.env.ISOLATE_OLD_PORT || 5432) };
const NEW = { label: 'dedicated cluster', port: Number(process.env.ISOLATE_NEW_PORT || 5433) };
const STATE_DIR = process.env.ISOLATE_STATE_DIR || '/var/lib/eduscola-pg-isolation'; // root only: passwords, old URLs
const STATE = path.join(STATE_DIR, 'state.json');
const JOBS = '4';
const CONF = readFileSync(new URL('./eduscola.conf', import.meta.url), 'utf8');

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opts = (n) => args.flatMap((a, i) => (a === n && args[i + 1] ? [args[i + 1]] : []));
const log = (m) => console.log(`[isolate] ${m}`);
const stamp = () => new Date().toISOString().replace(/\D/g, '').slice(0, 14);

const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { phase: 'none' };
function save(change) {
  Object.assign(state, change);
  mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(`${STATE}.tmp`, JSON.stringify(state, null, 1), { mode: 0o600 });
  renameSync(`${STATE}.tmp`, STATE);
}

// ---- closing, copying --------------------------------------------------------------------------

const sessions = (server, name = DB) => Number(sql(server, 'postgres', "SELECT count(*) FROM pg_stat_activity WHERE datname = :'d'", { d: name }));

/** Nobody but the postgres superuser may connect any more; whoever is connected is disconnected. */
function close(server, name = DB) {
  setAcl(server, name, []);
  for (let i = 0; i < 20; i++) {
    sql(server, 'postgres', "SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname = :'d'", { d: name });
    spawnSync('sleep', ['0.5']);
    if (sessions(server, name) === 0) return;
  }
  fail(`${sessions(server, name)} session(s) keep reconnecting to ${name}: a superuser account is in use there. Stop that program first`);
}

/** Copy DB and prove the copy identical. `live`: writers may be active, so everything is read in one snapshot. */
function copy(from, to, facts, { live }) {
  if (hasDb(to, DB)) fail(`${DB} already exists on the ${to.label}`);
  const work = path.join('/var/lib/postgresql', `isolate-${stamp()}`);
  const size = Number(sql(from, 'postgres', "SELECT pg_database_size(:'d')", { d: DB }));
  const s = statfsSync('/var/lib/postgresql');
  if (s.bavail * s.bsize < size * 4 + 5 * 1024 ** 3) fail('not enough free disk space');
  pg('mkdir', ['-m', '700', work]);
  const started = Date.now();
  try {
    // One psql session holds the snapshot for both the dump and the fingerprint.
    const script = `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSELECT pg_export_snapshot() AS snap \\gset\n\\setenv SNAP :snap
\\! ${BIN}/pg_dump -h ${SOCKET} -p ${from.port} -Fd -j ${JOBS} --snapshot="$SNAP" -f ${work}/dump ${DB} < /dev/null || touch ${work}/failed\n${FINGERPRINT}COMMIT;`;
    const source = sql(from, DB, script).split('\n');
    if (spawnSync('test', ['-e', `${work}/failed`]).status === 0) fail('pg_dump failed (see above); nothing was changed');
    const p = facts.props;
    if (p.datlocprovider !== 'c') fail('only libc collations are supported');
    sql(to, 'postgres', `CREATE DATABASE :"d" TEMPLATE template0 OWNER :"o" ENCODING :'e' LC_COLLATE :'c' LC_CTYPE :'t' CONNECTION LIMIT ${Number(p.datconnlimit)};`, { d: DB, o: p.owner, e: p.encoding, c: p.datcollate, t: p.datctype });
    // Closed until it is proven: only postgres can connect meanwhile.
    setAcl(to, DB, []);
    pg(`${BIN}/pg_restore`, [...on(to), '--exit-on-error', '-j', JOBS, '-d', DB, `${work}/dump`]);
    if (p.comment) sql(to, 'postgres', `COMMENT ON DATABASE :"d" IS :'c'`, { d: DB, c: p.comment });
    for (const x of facts.settings) applySetting(to, { role: x.role || null, database: DB, setting: x.setting });
    const copyDone = Date.now();
    let [a, b] = [source, fingerprint(to)];
    // Sequences are not part of a snapshot, so on a live source they may have moved on.
    if (live) [a, b] = [a, b].map((l) => l.filter((x) => !x.startsWith('sequence ')));
    const diff = [...differences(a, b), ...differences(definitions(from), definitions(to))];
    if (diff.length) fail(`the copy differs in ${diff.length} place(s); first ones:\n  ${diff.slice(0, 5).map((d) => d.slice(0, 200)).join('\n  ')}`);
    pg(`${BIN}/vacuumdb`, [...on(to), '--analyze-only', '-q', '-j', JOBS, '-d', DB]);
    const count = (k) => source.filter((l) => l.startsWith(k)).length;
    return {
      tables: count('table '), sequences: count('sequence '), rows: source.filter((l) => l.startsWith('table ')).reduce((n, l) => n + Number(l.split('|').at(-2)), 0),
      bytes: size, copySeconds: Math.round((copyDone - started) / 1000), totalSeconds: Math.round((Date.now() - started) / 1000), fingerprint: fingerprint(to),
    };
  } finally {
    rmSync(work, { recursive: true, force: true }); // it holds real data
  }
}
const dropCopy = (server) => { if (hasDb(server, DB)) sql(server, 'postgres', 'DROP DATABASE :"d" WITH (FORCE)', { d: DB }); };
const describe = (r) => `${r.tables} tables, ${r.rows.toLocaleString('en')} rows, ${r.sequences} sequences, ${Math.round(r.bytes / 1e6)} MB: identical, in ${r.totalSeconds} s`;

/** Close `from`, copy to `to`, compare, open the copy, set the original aside. Any failure reopens `from`. */
function move(from, to, phase) {
  if (opts('--approve')[0] !== DB) fail(`this stops ${DB} for every user while it runs. Pass --approve ${DB} once the owner agreed on the time`);
  const facts = databaseFacts(from);
  if (!facts.props) fail(`${DB} is not on the ${from.label}`);
  if (!up(to)) fail(`the ${to.label} is not running`);
  const missing = rolesOf(from).map((r) => r.rolname).filter((r) => sql(to, 'postgres', "SELECT count(*) FROM pg_roles WHERE rolname = :'r'", { r }) !== '1');
  if (missing.length) fail(`role(s) missing on the ${to.label}: ${missing.join(', ')}`);
  // Renamed at the end, so that a program still pointing at the old server fails instead of reading stale data.
  const aside = `${DB}_moved_${stamp()}`;
  save({ facts, moving: { from: from.port, to: to.port, aside, phase, at: new Date().toISOString() } }); // what `recover` needs
  let result;
  try {
    close(from);
    result = copy(from, to, facts, { live: false });
    if (sessions(from) > 0) fail('someone reached the old database during the copy');
  } catch (err) {
    dropCopy(to);
    setAcl(from, DB, facts.acl);
    save({ moving: null });
    log(`stopped: ${DB} is open again on the ${from.label}, unchanged`);
    throw err;
  }
  save({ fingerprint: result.fingerprint });
  sql(from, 'postgres', 'ALTER DATABASE :"d" RENAME TO :"n"', { d: DB, n: aside });
  setAcl(to, DB, facts.acl);
  save({ phase, moving: null, aside: { port: from.port, name: aside }, movedAt: new Date().toISOString() });
  log(`${describe(result)}. ${DB} now lives on the ${to.label} (port ${to.port}); the old one is kept, closed, as ${aside}`);
}

/** The move never loses data by itself; this is for everything else that can go wrong the same evening. */
function requireSnapshot() {
  const file = path.join(process.env.EDUSCOLA_SNAPSHOT_DIR || '/var/lib/eduscola-snapshots', 'latest.json');
  const last = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  const how = 'See "Immediate backup" in deploy/backup/README.md';
  if (last?.database !== DB) fail(`no verified encrypted backup of ${DB}. ${how}`);
  if (Date.now() - Date.parse(last.verifiedAt) > 86_400_000) fail(`the last verified backup is from ${last.verifiedAt}, more than a day ago. ${how}`);
  if (!last.copiedAt) fail(`the backup of ${last.verifiedAt} was not confirmed as copied off this server. ${how}`);
}

// ---- commands ----------------------------------------------------------------------------------

function assess() {
  const facts = databaseFacts(OLD);
  if (!facts.props) fail(`${DB} is not on the ${OLD.label}`);
  const roles = rolesOf(OLD);
  const problems = [];
  const num = (q, db = DB) => Number(sql(OLD, db, q));
  const tables = num("SELECT count(*) FROM pg_class WHERE relkind IN ('r','m','S','p')");
  const locks = num("SELECT current_setting('max_locks_per_transaction')::int * (current_setting('max_connections')::int + current_setting('max_prepared_transactions')::int)");
  if (tables > locks * 0.8) problems.push(`${tables} relations against ${locks} lock slots: pg_dump may run out`);
  const outside = rows(OLD, DB, "SELECT srvname FROM pg_foreign_server UNION ALL SELECT subname FROM pg_subscription WHERE subdbid = (SELECT oid FROM pg_database WHERE datname = current_database()) UNION ALL SELECT pubname FROM pg_publication UNION ALL SELECT spcname FROM pg_tablespace WHERE spcname !~ '^pg_'");
  if (outside.length) problems.push(`depends on objects outside the database: ${outside.map((o) => o.srvname).join(', ')}`);
  for (const r of roles) if (r.rolsuper) problems.push(`role ${r.rolname} is a superuser: it is created without that right`);
  const busy = [...new Set(rows(OLD, 'postgres', "SELECT coalesce(nullif(application_name, ''), '?') || ' as ' || usename who FROM pg_stat_activity WHERE datname = :'d'", { d: DB }).map((x) => x.who))];
  const mem = Number(/MemAvailable:\s+(\d+)/.exec(readFileSync('/proc/meminfo', 'utf8'))[1]) / 1024 ** 2;
  const s = statfsSync('/var/lib/postgresql');
  if (mem < 3) problems.push('less than 3 GB of memory available');
  log(`${DB}: ${Math.round(num('SELECT pg_database_size(current_database())') / 1e6)} MB, ${tables} relations, extensions: ${rows(OLD, DB, 'SELECT extname FROM pg_extension').map((e) => e.extname).join(', ')}`);
  log(`owner ${facts.props.owner}, ${facts.props.encoding}, ${facts.props.datcollate}; roles: ${roles.map((r) => r.rolname).join(', ')}`);
  log(`connected now: ${busy.join(', ') || 'nobody'}`);
  log(`available: ${mem.toFixed(1)} GB memory (needs about 1.5), ${(s.bavail * s.bsize / 1e9).toFixed(0)} GB disk (needs ${(num('SELECT pg_database_size(current_database())') * 4 / 1e9 + 26).toFixed(0)} with the backup queue)`);
  log(problems.length ? `to look at:\n  - ${problems.join('\n  - ')}` : 'nothing stands in the way');
}

function prepare() {
  const roles = rolesOf(OLD);
  if (!roles.length) fail(`no role found for ${DB}`);
  const conf = `/etc/postgresql/${VERSION}/${NAME}`;
  if (!flag('--apply')) return void log(`would create cluster ${VERSION}/${NAME} on port ${NEW.port} (service postgresql@${VERSION}-${NAME}, data /var/lib/postgresql/${VERSION}/${NAME}, checksums on) with new passwords for: ${roles.map((r) => r.rolname).join(', ')}. The shared server is not changed. Run again with --apply`);
  if (!existsSync(conf)) {
    if (up(NEW)) fail(`port ${NEW.port} is already used by another server`);
    const p = databaseFacts(OLD).props;
    const r = spawnSync('pg_createcluster', [VERSION, NAME, '-p', String(NEW.port), '--locale', p.datcollate, '--encoding', p.encoding, '--start-conf', 'auto', '--', '--data-checksums', '--auth-local=peer', '--auth-host=scram-sha-256'], { encoding: 'utf8' });
    if (r.status !== 0) fail(`pg_createcluster: ${r.stderr}`);
  }
  writeFileSync(`${conf}/conf.d/eduscola.conf`, CONF, { mode: 0o644 });
  if (!up(NEW)) {
    const systemd = existsSync('/run/systemd/system');
    const r = systemd ? spawnSync('systemctl', ['enable', '--now', `postgresql@${VERSION}-${NAME}`], { encoding: 'utf8' }) : spawnSync('pg_ctlcluster', [VERSION, NAME, 'start'], { encoding: 'utf8' });
    if (r.status !== 0 || !up(NEW)) fail(`the cluster did not start: ${r.stderr}`);
  }
  const passwords = state.passwords ?? {};
  for (const r of roles) if (r.rolcanlogin) passwords[r.rolname] ??= randomBytes(24).toString('hex');
  save({ passwords, phase: state.phase === 'none' ? 'prepared' : state.phase });
  for (const r of roles) {
    const attributes = `NOSUPERUSER ${r.rolinherit ? '' : 'NO'}INHERIT ${r.rolcreaterole ? '' : 'NO'}CREATEROLE ${r.rolcreatedb ? '' : 'NO'}CREATEDB ${r.rolcanlogin ? '' : 'NO'}LOGIN ${r.rolbypassrls ? '' : 'NO'}BYPASSRLS CONNECTION LIMIT ${Number(r.rolconnlimit)}`;
    const exists = sql(NEW, 'postgres', "SELECT count(*) FROM pg_roles WHERE rolname = :'r'", { r: r.rolname }) === '1';
    // The password travels on stdin, never in a process's arguments.
    sql(NEW, 'postgres', `SET log_statement = 'none'; SET log_min_error_statement = 'panic';\n${exists ? 'ALTER' : 'CREATE'} ROLE :"r" ${attributes}${r.rolcanlogin ? ` PASSWORD '${passwords[r.rolname]}'` : ''};`, { r: r.rolname });
    for (const setting of r.settings ?? []) applySetting(NEW, { role: r.rolname, setting });
  }
  for (const r of roles) for (const g of r.member_of ?? []) sql(NEW, 'postgres', 'GRANT :"g" TO :"r"', { g: g.replace(/^"|"$/g, ''), r: r.rolname });
  log(`cluster ${VERSION}/${NAME} is running on port ${NEW.port} with ${roles.length} role(s). Passwords are in ${STATE} (root only)`);
}

function rehearse() {
  if (!['prepared', 'rolled-back'].includes(state.phase)) fail(`run prepare first (phase: ${state.phase})`);
  try {
    const r = copy(OLD, NEW, databaseFacts(OLD), { live: true });
    log(`rehearsal: ${describe(r)}. Expect the cutover to stop the application for about ${Math.ceil(r.totalSeconds / 60) + 2} minutes. The copy was deleted`);
  } finally {
    dropCopy(NEW);
  }
}

/** Replace `user:old@host:oldport/DB` by the new address in each file, keeping a copy; --back does the reverse. */
function repoint() {
  const files = opts('--config');
  if (!files.length) fail('--config FILE is required');
  const urls = state.urls ?? {};
  let total = 0;
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    let n = 0;
    let out = text;
    if (flag('--back')) {
      for (const [fresh, old] of Object.entries(urls)) out = out.replaceAll(fresh, () => { n++; return old; });
    } else {
      out = text.replace(new RegExp(`(postgres(?:ql)?://)([^:/\\s'"]+):[^@\\s'"]+@(localhost|127\\.0\\.0\\.1)(?::${OLD.port})/${DB}(?![A-Za-z0-9_])`, 'g'), (old, scheme, user, host) => {
        const password = state.passwords?.[decodeURIComponent(user)] ?? fail(`${file}: no password was prepared for ${user}`);
        const fresh = `${scheme}${user}:${password}@${host}:${NEW.port}/${DB}`;
        urls[fresh] = old;
        n++;
        return fresh;
      });
    }
    total += n;
    log(`${file}: ${n} address(es)${flag('--apply') ? ' changed' : ' to change'}`);
    if (!flag('--apply') || n === 0) continue;
    save({ urls });
    const st = statSync(file);
    writeFileSync(`${file}.before-isolation-${stamp()}`, text, { mode: 0o600 });
    writeFileSync(`${file}.tmp`, out, { mode: st.mode });
    chownSync(`${file}.tmp`, st.uid, st.gid);
    chmodSync(`${file}.tmp`, st.mode & 0o777);
    renameSync(`${file}.tmp`, file);
  }
  if (!total) fail('no address of this database was found');
}

function recover() {
  const m = state.moving ?? fail('no move was interrupted');
  const [from, to] = m.from === OLD.port ? [OLD, NEW] : [NEW, OLD];
  if (hasDb(from, DB)) {
    dropCopy(to); // never opened to anyone: only its proof makes a copy the live database
    setAcl(from, DB, state.facts.acl);
    save({ moving: null });
    return void log(`undone: ${DB} is open on the ${from.label}, unchanged`);
  }
  // The original was already set aside, which happens only after the copy was proven identical.
  if (!hasDb(from, m.aside) || !hasDb(to, DB)) fail('neither state is recognised; nothing was changed');
  setAcl(to, DB, state.facts.acl);
  save({ phase: m.phase, moving: null, aside: { port: from.port, name: m.aside }, movedAt: new Date().toISOString() });
  log(`finished: ${DB} is open on the ${to.label}`);
}

function abort() {
  if (state.phase !== 'moved') fail(`nothing to abort (phase: ${state.phase})`);
  if (opts('--approve')[0] !== DB) fail(`pass --approve ${DB}`);
  close(NEW);
  if (differences(state.fingerprint, fingerprint(NEW)).length) {
    setAcl(NEW, DB, state.facts.acl);
    fail('the new database was written to since the move: abort would lose that. Use rollback');
  }
  sql(OLD, 'postgres', 'ALTER DATABASE :"n" RENAME TO :"d"', { d: DB, n: state.aside.name });
  setAcl(OLD, DB, state.facts.acl);
  dropCopy(NEW); // proven identical to the one just reopened
  save({ phase: 'prepared', aside: null, fingerprint: null });
  log(`${DB} is open again on the ${OLD.label}. Next: repoint --back, then restart the application`);
}

const commands = {
  assess,
  prepare,
  rehearse,
  repoint,
  abort,
  recover,
  cutover: () => {
    if (!['prepared', 'rolled-back'].includes(state.phase)) fail(`run prepare first (phase: ${state.phase})`);
    requireSnapshot();
    move(OLD, NEW, 'moved');
  },
  rollback: () => (state.phase === 'moved' ? move(NEW, OLD, 'rolled-back') : fail(`nothing to roll back (phase: ${state.phase})`)),
  status: () => log(JSON.stringify({ phase: state.phase, movedAt: state.movedAt, keptAside: state.aside, interrupted: state.moving ?? undefined })),
};
try {
  if (!commands[args[0]]) {
    console.error(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0].split('\n').slice(2).map((l) => l.replace(/^ \* ?/, '')).join('\n'));
    process.exit(args[0] ? 2 : 0);
  }
  if (process.getuid() !== 0) fail('run as root');
  if (state.moving && !['status', 'recover'].includes(args[0])) fail(`a move was cut short at ${state.moving.at}: run recover first`);
  commands[args[0]]();
} catch (err) {
  console.error(`[isolate] STOPPED: ${hide(err.message)}`);
  process.exit(1);
}
