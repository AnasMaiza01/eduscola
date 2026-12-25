#!/usr/bin/env node
/**
 * One encrypted file with everything needed to rebuild EduScola: the database, its roles, stored files and the
 * configuration that holds the encryption keys. For the day before a risky operation, while the continuous
 * off-site backup is not active yet. Needs nothing but PostgreSQL and gpg. Procedure: README.md, "Immediate backup".
 *
 *   create --passphrase-file F [--port N] [--dir DIR]...    back up, then prove it by restoring it in isolation
 *   verify FILE --passphrase-file F                         prove it again
 *   confirm-copy SHA256                                     note that the copy off this server has this checksum
 *
 * The live database is only read, in one transaction, while the application keeps running. The restore test runs
 * in a temporary PostgreSQL of its own, without network access, and is deleted.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { BIN, databaseFacts, definitions, differences, fail, fingerprint, FINGERPRINT, hide, on, pg, rolesOf, SOCKET, sql } from '../postgres/database.mjs';
import { sources } from './files.mjs';
import { registry, uncoveredLocations } from './storage.mjs';

const DB = process.env.ISOLATE_DATABASE || 'eduscola2_prod';
const OUT = process.env.EDUSCOLA_SNAPSHOT_DIR || '/var/lib/eduscola-snapshots';
const LATEST = path.join(OUT, 'latest.json');
const PM2_CONF = process.env.EDUSCOLA_PM2_CONF || '/root/eduscola2-prod.config.cjs';
// Without these the restored personal data stays unreadable and the application cannot start.
const CONFIG = [PM2_CONF, '/root/.config/eduscola2/migrator-url', '/root/.config/eduscola2/production.env', '/root/eduscola2/.env', '/etc/eduscola-backup/backup.env'];

const args = process.argv.slice(2);
const opts = (n) => args.flatMap((a, i) => (a === n && args[i + 1] ? [args[i + 1]] : []));
const log = (m) => console.log(`[snapshot] ${m}`);
const ident = (n) => `"${n.replace(/"/g, '""')}"`;
const literal = (v) => `'${String(v).replace(/'/g, "''")}'`;

async function sha256(file) {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest('hex');
}
function passphrase() {
  const file = opts('--passphrase-file')[0] ?? fail('--passphrase-file is required');
  if ((statSync(file).mode & 0o077) !== 0) fail(`${file} can be read by others: chmod 600`);
  if (readFileSync(file, 'utf8').split('\n')[0].length < 32) fail('the passphrase must have 32 characters or more: openssl rand -hex 32');
  return path.resolve(file);
}
/** gpg with a keyring of its own; the passphrase stays in its file. */
function gpg(script, argv) {
  const home = mkdtempSync('/tmp/gpg-');
  try {
    const r = spawnSync('bash', ['-o', 'pipefail', '-c', script, '_', ...argv], { env: { PATH: process.env.PATH, GNUPGHOME: home, LC_ALL: 'C' }, encoding: 'utf8' });
    if (r.status !== 0) fail(`encryption tool: ${(r.stderr || 'failed').trim().split('\n').slice(-3).join(' ')}`);
  } finally {
    spawnSync('gpgconf', ['--homedir', home, '--kill', 'all']);
    rmSync(home, { recursive: true, force: true });
  }
}
const GPG = 'gpg --batch --quiet --no-symkey-cache --pinentry-mode loopback --passphrase-file';
const inside = (root, file) => { const p = path.resolve(root, file); return p.startsWith(`${root}/`) ? p : fail(`unsafe file name: ${file}`); };

/** Statements that recreate the roles. No passwords: those are in the configuration, or are set anew. */
function rolesSql(server) {
  const roles = rolesOf(server);
  const no = (b) => (b ? '' : 'NO');
  return [
    ...roles.map((r) => `CREATE ROLE ${ident(r.rolname)} ${no(r.rolsuper)}SUPERUSER ${no(r.rolinherit)}INHERIT ${no(r.rolcreaterole)}CREATEROLE ${no(r.rolcreatedb)}CREATEDB ${no(r.rolcanlogin)}LOGIN ${no(r.rolbypassrls)}BYPASSRLS CONNECTION LIMIT ${Number(r.rolconnlimit)};`),
    ...roles.flatMap((r) => (r.settings ?? []).map((s) => `ALTER ROLE ${ident(r.rolname)} SET ${ident(s.slice(0, s.indexOf('=')))} = ${literal(s.slice(s.indexOf('=') + 1))};`)),
    ...roles.flatMap((r) => (r.member_of ?? []).map((g) => `GRANT ${g} TO ${ident(r.rolname)};`)),
  ].join('\n');
}

async function create() {
  const pass = passphrase();
  const server = { label: 'live server', port: Number(opts('--port')[0] ?? 5432) };
  const env = createRequire(import.meta.url)(PM2_CONF).apps.find((a) => a.env?.DATABASE_URL)?.env ?? fail(`${PM2_CONF} describes no application`);
  if (!env.DATA_ENCRYPTION_KEY) fail(`${PM2_CONF} has no DATA_ENCRYPTION_KEY: the backup could not be read after a restore`);
  const from = { dirs: opts('--dir'), buckets: env.MINIO_ENDPOINT ? [env.MINIO_BUCKET || 'eduscola-documents'] : [], endpoint: env.MINIO_ENDPOINT, accessKey: env.MINIO_ACCESS_KEY, secretKey: env.MINIO_SECRET_KEY };
  const left = uncoveredLocations(from);
  if (left.length) fail(`registered storage would be left out: ${left.join(', ')}. Pass --dir for a directory`);

  mkdirSync(OUT, { recursive: true, mode: 0o700 });
  chmodSync(OUT, 0o700);
  const size = Number(sql(server, 'postgres', "SELECT pg_database_size(:'d')", { d: DB }));
  const s = statfsSync(OUT);
  if (s.bavail * s.bsize < size * 5 + 2 * 1024 ** 3) fail('not enough free disk space');
  const at = new Date();
  const name = `${DB}-${at.toISOString().replace(/\D/g, '').slice(0, 14)}`;
  const work = path.join(OUT, `.${name}`);
  const file = path.join(OUT, `${name}.tar.gpg`);
  mkdirSync(path.join(work, 'files'), { recursive: true, mode: 0o700 });
  // pg_dump runs as postgres, who may not enter OUT; it writes to a place of its own first.
  const drop = pg('mktemp', ['-d', '/var/lib/postgresql/snapshot-XXXXXX']).trim();
  try {
    // Fingerprint and dump see the same instant. Sequences ignore snapshots: read first, they can only be ahead in the dump.
    const script = `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSELECT pg_export_snapshot() AS snap \\gset\n\\setenv SNAP :snap\n${FINGERPRINT}
\\! ${BIN}/pg_dump -h ${SOCKET} -p ${server.port} -Fc --snapshot="$SNAP" -f ${drop}/db.dump ${DB} < /dev/null || touch ${drop}/failed\nCOMMIT;`;
    const content = sql(server, DB, script).split('\n');
    if (existsSync(`${drop}/failed`)) fail('pg_dump failed');
    const definition = definitions(server);
    writeFileSync(path.join(work, 'roles.sql'), rolesSql(server));
    spawnSync('cp', [`${drop}/db.dump`, path.join(work, 'db.dump')]);

    const files = [];
    for (const source of sources(from)) {
      for (const item of await source.list()) {
        const body = await source.read(item.key);
        const rel = path.join('files', source.name, item.key);
        const target = inside(work, rel);
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, body);
        files.push(rel);
      }
    }
    const config = CONFIG.filter((f) => existsSync(f));
    for (const f of config) {
      mkdirSync(path.join(work, 'config', path.dirname(f)), { recursive: true });
      writeFileSync(path.join(work, 'config', f), readFileSync(f), { mode: 0o600 });
    }
    const sums = {};
    for (const f of ['db.dump', 'roles.sql', ...files, ...config.map((c) => path.join('config', c))]) sums[f] = await sha256(path.join(work, f));
    writeFileSync(path.join(work, 'manifest.json'), JSON.stringify({ database: DB, at: at.toISOString(), facts: databaseFacts(server), content, definition, sums, storage: registry.persistent }));
    gpg(`tar -C "$1" -cf - . | ${GPG} "$2" --symmetric --cipher-algo AES256 --s2k-digest-algo SHA512 --compress-algo none -o "$3"`, [work, pass, `${file}.partial`]);
    chmodSync(`${file}.partial`, 0o600);
    renameSync(`${file}.partial`, file);
    log(`${file}: ${(statSync(file).size / 1e6).toFixed(1)} MB, ${files.length} stored file(s), ${config.length} configuration file(s)`);
  } finally {
    rmSync(work, { recursive: true, force: true });
    rmSync(drop, { recursive: true, force: true });
    rmSync(`${file}.partial`, { force: true });
  }
  await verify(file, pass);
}

/** Decrypt the file itself and rebuild from it, exactly as after a disaster. */
async function verify(file = fail('which file?'), pass = passphrase()) {
  const started = Date.now();
  // Short: a socket path is limited to 107 bytes.
  const work = pg('mktemp', ['-d', '/var/lib/postgresql/snapshot-XXXXXX']).trim();
  const server = { label: 'restore test', port: 5498, socket: work };
  const data = path.join(work, 'data');
  try {
    mkdirSync(path.join(work, 'in'), { mode: 0o700 });
    gpg(`${GPG} "$1" --decrypt "$2" | tar -C "$3" -xf -`, [pass, path.resolve(file), path.join(work, 'in')]);
    const m = JSON.parse(readFileSync(path.join(work, 'in/manifest.json'), 'utf8'));
    for (const [f, sum] of Object.entries(m.sums)) if ((await sha256(inside(path.join(work, 'in'), f))) !== sum) fail(`${f} is damaged`);
    spawnSync('chown', ['postgres:', path.join(work, 'in'), path.join(work, 'in/db.dump')]); // the configuration stays root's
    pg(`${BIN}/initdb`, ['-D', data, '-E', m.facts.props.encoding, `--locale=${m.facts.props.datcollate}`, '-A', 'peer', '-N']);
    pg(`${BIN}/pg_ctl`, ['-D', data, '-w', '-t', '60', '-l', path.join(work, 'log'), '-o', `-c listen_addresses='' -c unix_socket_directories=${work} -c port=${server.port} -c fsync=off -c max_locks_per_transaction=256 -c autovacuum=off`, 'start']);
    sql(server, 'postgres', readFileSync(path.join(work, 'in/roles.sql'), 'utf8'));
    pg(`${BIN}/pg_restore`, [...on(server), '--exit-on-error', '--create', '-d', 'postgres', path.join(work, 'in/db.dump')]);
    const isSequence = (l) => l.startsWith('sequence ');
    const restored = fingerprint(server, m.database);
    const values = new Map(restored.filter(isSequence).map((l) => l.split('|')));
    const behind = m.content.filter(isSequence).filter((l) => { const [n, v] = l.split('|'); return !values.has(n) || BigInt(values.get(n)) < BigInt(v); });
    const facts = databaseFacts(server, m.database);
    const diff = [
      ...differences(m.content.filter((l) => !isSequence(l)), restored.filter((l) => !isSequence(l))), ...behind.map((l) => `behind: ${l}`),
      ...differences(m.definition, definitions(server, m.database)),
      ...differences([JSON.stringify(m.facts)], [JSON.stringify(facts)]),
    ];
    if (diff.length) fail(`the restored copy differs in ${diff.length} place(s); first ones:\n  ${diff.slice(0, 5).map((d) => d.slice(0, 200)).join('\n  ')}`);
    const tables = m.content.filter((l) => l.startsWith('table '));
    const sum = await sha256(file);
    const last = existsSync(LATEST) ? JSON.parse(readFileSync(LATEST, 'utf8')) : {};
    writeFileSync(LATEST, JSON.stringify({ database: m.database, file: path.resolve(file), sha256: sum, takenAt: m.at, verifiedAt: new Date().toISOString(), copiedAt: last.sha256 === sum ? last.copiedAt : null }, null, 1), { mode: 0o600 });
    log(`verified: restored in isolation in ${Math.round((Date.now() - started) / 1000)} s; ${tables.length} tables, ${tables.reduce((n, l) => n + Number(l.split('|').at(-2)), 0).toLocaleString('en')} rows, every definition and permission, ${Object.keys(m.sums).length} files identical`);
    log(`sha256 ${sum}\nNow copy it off this server, then: snapshot.mjs confirm-copy <the checksum computed there>`);
  } finally {
    if (existsSync(path.join(data, 'postmaster.pid'))) spawnSync('runuser', ['-u', 'postgres', '--', `${BIN}/pg_ctl`, '-D', data, '-m', 'immediate', '-w', 'stop'], { cwd: '/' });
    rmSync(work, { recursive: true, force: true }); // it holds real data and every secret
  }
}

function confirmCopy(sum = '') {
  const last = existsSync(LATEST) ? JSON.parse(readFileSync(LATEST, 'utf8')) : fail('no verified backup');
  if (sum.trim().toLowerCase() !== last.sha256) fail(`this is not the checksum of ${last.file}: the copy is incomplete, or of another file`);
  writeFileSync(LATEST, JSON.stringify({ ...last, copiedAt: new Date().toISOString() }, null, 1), { mode: 0o600 });
  log(`noted: ${path.basename(last.file)} is off this server`);
}

const commands = { create, verify: () => verify(args[1]), 'confirm-copy': () => confirmCopy(args[1]) };
try {
  if (!commands[args[0]]) {
    console.error(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0].split('\n').slice(2).map((l) => l.replace(/^ \* ?/, '')).join('\n'));
    process.exit(args[0] ? 2 : 0);
  }
  if (process.getuid() !== 0) fail('run as root');
  await commands[args[0]]();
} catch (err) {
  console.error(`[snapshot] STOPPED: ${hide(err.message)}`);
  process.exit(1);
}
