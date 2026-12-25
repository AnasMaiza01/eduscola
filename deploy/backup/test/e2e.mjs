/* End-to-end test of the off-site backup, one part per container (run.sh runs them side by side), never on a host. */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, openSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

if (!existsSync('/.dockerenv')) throw new Error('run this through deploy/backup/test/run.sh');

const CLI = '/repo/deploy/backup/offsite-backup.mjs';
const BIN = '/usr/lib/postgresql/16/bin';
const DATA = '/var/lib/postgresql/16/main';
const CONF = '/etc/postgresql/16/main/conf.d';
const SOCK = '/var/run/postgresql';
const STATE = '/var/lib/eduscola-backup';
const DB = 'eduscola2_prod';
const FILES = '/srv/files';
const PART = process.argv[2];
const began = Date.now();
let failed = 0;
let passed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? '✓' : '✗'} [${Math.round((Date.now() - began) / 1000)}s] ${name}${detail ? ` — ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, seconds, what) => {
  for (let i = 0; i < seconds * 2; i++) {
    if (await fn()) return true;
    await sleep(500);
  }
  throw new Error(`timed out waiting for ${what}`);
};
const pg = (cmd, args, input) => execFileSync('runuser', ['-u', 'postgres', '--', cmd, ...args], { cwd: '/', input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 1 << 28 });
const sql = (q, { db = DB, sock = SOCK, port = 5432 } = {}) => pg(`${BIN}/psql`, ['-X', '-At', '-v', 'ON_ERROR_STOP=1', '-h', sock, '-p', String(port), '-d', db], q).trim();
const cli = (...args) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: '/', });
  return { code: r.status, out: r.stdout + r.stderr };
};
const must = (...args) => {
  const r = cli(...args);
  if (r.code !== 0) throw new Error(`${args.join(' ')} exited ${r.code}: ${r.out}`);
  return r.out;
};
const status = () => {
  must('monitor');
  return JSON.parse(readFileSync(`${STATE}/status.json`, 'utf8'));
};
const codes = (s) => s.alerts.map((a) => a.code);
const control = (path) => fetch(`http://127.0.0.1:9101${path}`).then((r) => r.json());
const startPg = () => pg(`${BIN}/pg_ctl`, ['-D', DATA, '-l', '/tmp/pg.log', '-w', '-t', '600', 'start']);
const stopPg = (mode = 'fast') => pg(`${BIN}/pg_ctl`, ['-D', DATA, '-m', mode, '-w', 'stop']);
const switchAndWait = async () => {
  const wal = sql('SELECT pg_walfile_name(pg_switch_wal())');
  await until(() => sql(`SELECT coalesce(last_archived_wal >= '${wal}', false) FROM pg_stat_archiver`) === 't', 60, 'WAL archiving');
};
const secrets = { key: 'testkey', secret: randomBytes(20).toString('hex'), pass: randomBytes(32).toString('hex') };
const ENV = '/etc/eduscola-backup/backup.env';
const writeEnv = (extra = {}) => {
  const env = {
    OFFSITE_BACKUP_ENABLED: 'true', OFFSITE_BACKUP_RESIDENCY_CONFIRMED: 'yes',
    PGBACKREST_REPO1_S3_BUCKET: 'backup', PGBACKREST_REPO1_S3_ENDPOINT: 'r2.test:9443',
    PGBACKREST_REPO1_S3_KEY: secrets.key, PGBACKREST_REPO1_S3_KEY_SECRET: secrets.secret, PGBACKREST_REPO1_CIPHER_PASS: secrets.pass,
    OFFSITE_BACKUP_CA_FILE: '/tls/cert.pem', OFFSITE_BACKUP_ARCHIVE_TIMEOUT: '10', OFFSITE_BACKUP_HOUR: '0',
    OFFSITE_BACKUP_WAL_QUEUE_MAX_GB: '1', PGBACKREST_IO_TIMEOUT: '5', OFFSITE_BACKUP_FILES_DIRS: FILES,
    OFFSITE_BACKUP_FILES_ENDPOINT: 'http://127.0.0.1:9100', OFFSITE_BACKUP_FILES_BUCKETS: 'eduscola-documents', OFFSITE_BACKUP_FILES_IGNORED_BUCKETS: 'backup',
    OFFSITE_BACKUP_FILES_ACCESS_KEY: secrets.key, OFFSITE_BACKUP_FILES_SECRET_KEY: secrets.secret,
    OFFSITE_BACKUP_PG_DATA: DATA, OFFSITE_BACKUP_PG_CONF_DIR: CONF, OFFSITE_BACKUP_PG_PORT: '5432', ...extra,
  };
  writeFileSync(ENV, Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
};
const isolated = (dir) => ({ sock: `${dir}.work`, port: 5499 });

// ---- the world ----
appendFileSync('/etc/hosts', '\n127.0.0.1 r2.test\n');
mkdirSync('/minio/backup', { recursive: true });
mkdirSync('/minio/eduscola-documents', { recursive: true });
spawn('minio', ['server', '--address', '127.0.0.1:9100', '/minio'], { stdio: 'ignore', env: { ...process.env, MINIO_ROOT_USER: secrets.key, MINIO_ROOT_PASSWORD: secrets.secret } });
spawn(process.execPath, ['/repo/deploy/backup/test/r2-proxy.mjs', '9443', '9101', '9100', '/tls/key.pem', '/tls/cert.pem'], { stdio: 'inherit' });
await until(() => fetch('http://127.0.0.1:9100/minio/health/live').then((r) => r.ok, () => false), 30, 'the S3 server');

mkdirSync(CONF, { recursive: true });
mkdirSync('/etc/eduscola-backup', { recursive: true });
mkdirSync('/etc/pgbackrest', { recursive: true });
execFileSync('sh', ['-c', `mkdir -p ${DATA} ${SOCK} && chown -R postgres /var/lib/postgresql ${SOCK} && chmod 700 ${DATA}`]);
pg(`${BIN}/initdb`, ['-D', DATA, '--data-checksums', '-E', 'UTF8', '--locale=C.UTF-8']);
appendFileSync(`${DATA}/postgresql.conf`, `\nlisten_addresses=''\nmax_connections=50\nmax_locks_per_transaction=512\nfsync=off\ninclude_dir='${CONF}'\n`);
startPg();
pg('createdb', ['-h', SOCK, DB]);
const real = existsSync('/template.dump');
if (real) {
  sql('CREATE ROLE eduscola2_user');
  pg('pg_restore', ['-h', SOCK, '-d', DB, '--no-owner', '--no-privileges', '/template.dump']);
} else {
  sql(`CREATE SCHEMA control_plane; CREATE TABLE control_plane.tenants (id text PRIMARY KEY, name text, schema_name text, created_at timestamptz DEFAULT now());
    CREATE TABLE control_plane.tenant_year_schemas (tenant_id text, academic_year_id text, schema_name text);
    CREATE SCHEMA t_one; CREATE TABLE t_one.students__student (id text PRIMARY KEY, name text); INSERT INTO control_plane.tenants VALUES ('one', 'One', 't_one')`);
}
sql('CREATE TABLE public.beat (at timestamptz PRIMARY KEY); CREATE TABLE public.bulk (id bigserial, v text); CREATE TABLE public.mark (v text)');
console.log(`world: ${real ? "the application's real schema (test template), synthetic schools" : 'minimal synthetic schema'}; simulated R2`);

mkdirSync(`${FILES}/one/pdf`, { recursive: true });
writeFileSync(`${FILES}/one/pdf/a.pdf`, 'first version');

const day = 86_400_000;
const lib = await import('../lib.mjs');
let s;
let writing = false;
let escrow;
/** What an operator does once: secrets, setup, PostgreSQL restart, first backup. */
async function activate(extra = {}) {
  writeEnv(extra);
  escrow = /FINGERPRINT=(\w+)/.exec(must('escrow'))[1];
  writeEnv({ OFFSITE_BACKUP_ESCROW_FINGERPRINT: escrow, ...extra });
  must('setup', '--apply');
  stopPg(); startPg();
  must('init');
  must('files', '--now');
}

const parts = {
  async backup() {
    // ---- activation gates ----
    writeEnv({ OFFSITE_BACKUP_ENABLED: 'false' });
    check('disabled: setup --apply refuses', cli('setup', '--apply').code === 1 && !existsSync(`${CONF}/eduscola-backup.conf`));
    check('disabled: a deploy is not blocked, and is told', /not enabled/.test(must('pre-migration')));
    must('jobs'); must('files', '--now');
    check('disabled: nothing was uploaded', (await control('/')).classA === 0);
    writeEnv();
    check('no escrow: refused', /ESCROW_FINGERPRINT/.test(cli('setup', '--apply').out));
    escrow = /FINGERPRINT=(\w+)/.exec(must('escrow'))[1];
    writeEnv({ OFFSITE_BACKUP_ESCROW_FINGERPRINT: escrow, OFFSITE_BACKUP_RESIDENCY_CONFIRMED: 'no' });
    check('no residency review: refused', /RESIDENCY/.test(cli('setup', '--apply').out));
    writeEnv({ OFFSITE_BACKUP_ESCROW_FINGERPRINT: escrow, EDUSCOLA_DEPLOYMENT: 'local' });
    check('local installation without authorization: refused', /local installation/.test(cli('setup', '--apply').out));
    writeEnv({ OFFSITE_BACKUP_ESCROW_FINGERPRINT: escrow });
    must('setup', '--apply');
    const first = readFileSync('/etc/pgbackrest/pgbackrest.conf', 'utf8') + readFileSync(`${CONF}/eduscola-backup.conf`, 'utf8');
    must('setup', '--apply');
    check('setup is idempotent', first === readFileSync('/etc/pgbackrest/pgbackrest.conf', 'utf8') + readFileSync(`${CONF}/eduscola-backup.conf`, 'utf8'));
    check('no secret in the generated configuration', !Object.values(secrets).some((s) => first.includes(s)));
    check('the secrets file is not world-readable', (statSync(ENV).mode & 0o007) === 0);

    // ---- full + incremental ----
    await activate();
    s = status();
    check('first full backup', s.lastFull !== null && s.repository.ok);
    sql(`INSERT INTO public.bulk (v) SELECT repeat(md5(random()::text), 20) FROM generate_series(1, 60000)`);
    // A new school, a new plugin's tables and a migration, after the full backup.
    sql(`CREATE SCHEMA t_newschool; CREATE TABLE t_newschool.newplugin__thing (id text PRIMARY KEY, note text); INSERT INTO t_newschool.newplugin__thing SELECT i::text, 'n' || i FROM generate_series(1, 500) i;
      CREATE TABLE t_newschool.newplugin__attachment (id bigserial PRIMARY KEY, original_name text, data bytea); INSERT INTO t_newschool.newplugin__attachment (original_name, data) VALUES ('scan.pdf', 'attached bytes');
    INSERT INTO control_plane.tenants (id, name, schema_name) VALUES ('newschool', 'New', 't_newschool'); ALTER TABLE public.mark ADD COLUMN added_later int DEFAULT 7`);
    must('backup', 'incr');
    s = status();
    check('incremental backup, smaller than the full', s.lastBackup.type === 'incr' && s.lastBackup.repositoryBytes < s.lastFull.repositoryBytes, `${s.lastFull.repositoryBytes} → ${s.lastBackup.repositoryBytes} bytes`);

    // ---- scheduler ----
    const before = s.backups.length;
    must('jobs');
    s = status();
    check('scheduler: no second backup the same day', s.backups.length === before);
    check('scheduler: ran the first restore test', s.verify?.ok === true, `${s.verify?.durationSeconds} s, ${s.verify?.databases} databases, ${s.verify?.tenants} schools`);
    check('documents kept in the database are counted by the restore test', s.verify.documents?.count >= 1 && s.verify.files?.total === 1, JSON.stringify(s.verify.documents));
    check('restore test removed its copy', !existsSync('/var/lib/eduscola-backup-restore/verify'));
    check('every school covered and proven, the new one included', s.tenants.covered === s.tenants.total && s.tenants.proven === s.tenants.total && s.tenants.missing.length === 0, `${s.tenants.total}`);
    check('no alert on a healthy system', s.alerts.length === 0, codes(s).join(','));

    // ---- PITR under concurrent writes, with files ----
    writing = true;
    const writer = (async () => {
      while (writing) {
        sql(`INSERT INTO public.beat VALUES (clock_timestamp())`);
        await sleep(200);
      }
    })();
    await sleep(2000);
    mkdirSync(`${FILES}/newschool/pdf`, { recursive: true });
    writeFileSync(`${FILES}/newschool/pdf/n.pdf`, 'of the new school');
    must('files', '--now');
    const T = sql('SELECT clock_timestamp()');
    await sleep(1500);
    sql(`INSERT INTO public.mark (v) VALUES ('after the target'); DROP SCHEMA t_newschool CASCADE`);
    writeFileSync(`${FILES}/one/pdf/a.pdf`, 'overwritten after T');
    utimesSync(`${FILES}/one/pdf/a.pdf`, new Date(), new Date());
    writeFileSync(`${FILES}/one/pdf/b.pdf`, 'created after T');
    must('files', '--now');
    await switchAndWait();
    must('restore', '--to', '/restore/pitr', '--time', T, '--files', '--start');
    const at = isolated('/restore/pitr');
    check('PITR: nothing after the target', sql('SELECT count(*) FROM public.mark', at) === '0' && sql(`SELECT count(*) FROM public.beat WHERE at > '${T}'`, at) === '0');
    const last = Number(sql(`SELECT extract(epoch FROM '${T}'::timestamptz - max(at)) FROM public.beat`, at));
    check('PITR: concurrent writes kept up to the target', last < 1.5, `last write ${last.toFixed(2)} s before it`);
    check('PITR: the school dropped later is back', sql('SELECT count(*) FROM t_newschool.newplugin__thing', at) === '500');
    check('restore --files: database and files of one moment, in one command', readFileSync('/restore/pitr.files/dir/files/one/pdf/a.pdf', 'utf8') === 'first version' && existsSync('/restore/pitr.files/dir/files/one/pdf/b.pdf') /* first copied after T: kept, it may have existed */);
    must('files-restore', '--to', '/restore/files', '--time', T);
    check('files at the same moment as the database', readFileSync('/restore/files/dir/files/one/pdf/a.pdf', 'utf8') === 'first version');

    const lines = (...args) => must(...args).trim().split('\n').map((l) => JSON.parse(l));
    const versions = lines('files-versions', '--file', 'one/pdf/a.pdf');
    must('files-restore', '--to', '/restore/version', '--file', 'one/pdf/a.pdf', '--time', versions[0].time);
    check('one file: listed, its versions, and an earlier one brought back', lines('files-list', '--tenant', 'one').length === 2 && versions.length === 2 && readFileSync('/restore/version/dir/files/one/pdf/a.pdf', 'utf8') === 'first version');
    const copiedAt = status().files.checkedAt;
    must('files');
    check('file copies wait for the configured interval', status().files.checkedAt === copiedAt);
    must('files-accept');

    // ---- single tenant ----
    must('tenant-export', '--from', '/restore/pitr', '--tenant', 'newschool', '--to', '/restore/newschool');
    pg(`${BIN}/pg_restore`, ['-h', SOCK, '-d', DB, '--exit-on-error', '--no-owner', '/restore/newschool/tenant.dump']);
    check('single tenant: exported, load-tested and put back', sql('SELECT count(*) FROM t_newschool.newplugin__thing') === '500' && existsSync('/restore/newschool/control_plane.tenants.jsonl'));
    check('single tenant: its stored files of the same moment, and only its own', readFileSync('/restore/newschool/files/dir/files/newschool/pdf/n.pdf', 'utf8') === 'of the new school' && !existsSync('/restore/newschool/files/dir/files/one'));
    const doc = JSON.parse(must('documents-list', '--from', '/restore/pitr', '--tenant', 'newschool').trim());
    must('document-export', '--from', '/restore/pitr', '--tenant', 'newschool', '--table', doc.table, '--column', doc.column, '--row', JSON.stringify(doc.row), '--to', '/restore/scan.pdf');
    check('one document out of the database', doc.name === 'scan.pdf' && readFileSync('/restore/scan.pdf', 'utf8') === 'attached bytes');
    check('one document: another school’s table is refused', cli('document-export', '--from', '/restore/pitr', '--tenant', 'newschool', '--table', 'control_plane.tenants', '--column', 'name', '--row', '{}', '--to', '/restore/x').code === 1);
    if (real) {
      const other = sql(`SELECT id FROM control_plane.tenants WHERE id <> 'newschool' ORDER BY id LIMIT 1`);
      check('single tenant: a real application schema', /identical row counts/.test(must('tenant-export', '--from', '/restore/pitr', '--tenant', other, '--to', '/restore/other')), other);
    }
    check('the isolated copy never archived', sql('SHOW archive_mode', at) === 'off');
    check('restore refuses the live directory', cli('restore', '--to', DATA).code === 1 && cli('restore', '--to', `${DATA}/x`).code === 1);
    must('restore-stop', '--to', '/restore/pitr', '--remove');

    writing = false;
    await writer;

    // ---- migrations ----
    check('pre-migration: recovery point confirmed off-site', /is off-site/.test(must('pre-migration')));
  },
  async outage() {
    await activate();
    // ---- outage ----
    s = status();
    await control('/down');
    const t0 = Date.now();
    sql(`INSERT INTO public.bulk (v) SELECT md5(random()::text) FROM generate_series(1, 1000)`);
    sql('SELECT pg_switch_wal()');
    sql(`INSERT INTO public.mark (v) VALUES ('during the outage')`);
    check('outage: transactions still commit', Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
    await until(() => Number(sql('SELECT failed_count FROM pg_stat_archiver')) > 0, 180, 'a failed archive');
    rmSync(`${STATE}/requests/refresh.json`, { force: true });
    writeFileSync(`${STATE}/requests/refresh.json`, '{}');
    s = status();
    check('outage: reported', codes(s).includes('repository') && s.archive.waitingFiles > 0, codes(s).join(','));
    check('outage: a deploy with migrations is refused', cli('pre-migration').code === 1);
    check('outage: a manual backup fails loudly', cli('backup', 'incr').code === 1);
    stopPg('immediate'); startPg(); // a crash during the outage
    await control('/up');
    await until(() => sql(`SELECT count(*) FROM pg_ls_archive_statusdir() WHERE name LIKE '%.ready'`) === '0', 180, 'the queue to drain');
    s = status();
    check('outage + crash: the queue drained by itself', s.archive.waitingFiles === 0 && s.repository.ok && !s.walGapAt);
    must('backup', 'incr');
  },
  async timers() {
    // Under a real systemd (run.sh starts this container with it): the units exactly as `setup` writes them.
    const ctl = (...args) => execFileSync('systemctl', args, { encoding: 'utf8' });
    mkdirSync('/etc/systemd/system.conf.d', { recursive: true });
    writeFileSync('/etc/systemd/system.conf.d/test.conf', '[Manager]\nDefaultEnvironment=NODE_EXTRA_CA_CERTS=/tls/cert.pem\n');
    ctl('daemon-reexec');
    await activate();
    ctl('daemon-reload');
    const names = ['monitor', 'jobs', 'files'];
    const lint = spawnSync('systemd-analyze', ['verify', ...names.map((n) => `/etc/systemd/system/eduscola-backup@${n}.timer`)], { encoding: 'utf8' });
    check('units: accepted by systemd without a warning', lint.status === 0 && !/eduscola/.test(lint.stderr), lint.stderr.trim().slice(0, 200));
    rmSync(`${STATE}/status.json`, { force: true });
    writeFileSync(`${FILES}/one/pdf/timer.pdf`, 'copied by the timer');
    writeFileSync(ENV, readFileSync(ENV, 'utf8') + 'OFFSITE_BACKUP_FILES_INTERVAL_MINUTES=1\n');
    ctl('enable', '--now', ...names.map((n) => `eduscola-backup@${n}.timer`));
    const prop = (n, p) => ctl('show', `eduscola-backup@${n}.service`, '-p', p, '--value').trim();
    await until(() => names.every((n) => prop(n, 'ExecMainExitTimestampMonotonic') !== '0' && prop(n, 'ActiveState') === 'inactive'), 150, 'the three timers');
    check('timers: each ran by itself and succeeded', names.every((n) => prop(n, 'Result') === 'success' && prop(n, 'ExecMainStatus') === '0'), names.map((n) => `${n} ${prop(n, 'Result')}`).join(', '));
    const again = names.map((n) => prop(n, 'ExecMainStartTimestampMonotonic'));
    await until(() => names.every((n, i) => prop(n, 'ExecMainStartTimestampMonotonic') !== again[i] && prop(n, 'ActiveState') === 'inactive'), 130, 'the next minute');
    s = JSON.parse(readFileSync(`${STATE}/status.json`, 'utf8'));
    check('timers: again a minute later; status, restore test and file copies are theirs', s.files.count === 2 && s.verify?.ok === true && s.alerts.length === 0, JSON.stringify({ files: s.files.count, verify: s.verify?.ok, alerts: codes(s) }));
    check('timers: come back after a reboot', names.every((n) => ctl('is-enabled', `eduscola-backup@${n}.timer`).trim() === 'enabled'));
    // Storage nobody registered.
    mkdirSync('/srv/release/uploads', { recursive: true });
    writeFileSync('/srv/release/.release-files', 'deploy.sh');
    writeFileSync('/srv/release/uploads/logo.png', 'x');
    process.env.EDUSCOLA_RELEASE_DIR = '/srv/release';
    writeFileSync(ENV, readFileSync(ENV, 'utf8').replace(/^OFFSITE_BACKUP_FILES_BUCKETS=.*$/m, 'OFFSITE_BACKUP_FILES_BUCKETS=backup'));
    s = status();
    check('coverage: a registered place left out, and files written in the release, are reported', codes(s).includes('files_unregistered') && codes(s).includes('files_stray'), codes(s).join());
  },
  async objects() {
    // The application's MinIO and a plugin's folder as sources, against the simulated R2. No PostgreSQL needed.
    for (const b of ['docs', 'forgotten']) mkdirSync(`/minio/${b}`, { recursive: true });
    mkdirSync('/srv/plugin-assets/iteam/logo', { recursive: true });
    writeFileSync('/srv/plugin-assets/iteam/logo/l.png', 'logo');
    const { fileStore } = await import('../files.mjs');
    const { DeleteObjectsCommand, PutObjectCommand, S3Client } = await import('@aws-sdk/client-s3');
    const minio = new S3Client({ endpoint: 'http://127.0.0.1:9100', region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId: secrets.key, secretAccessKey: secrets.secret } });
    const upload = (Key, Body) => minio.send(new PutObjectCommand({ Bucket: 'docs', Key, Body, ContentType: 'application/pdf' }));
    const env = { PGBACKREST_REPO1_CIPHER_PASS: secrets.pass, PGBACKREST_REPO1_S3_KEY: secrets.key, PGBACKREST_REPO1_S3_KEY_SECRET: secrets.secret };
    const cfg = { endpoint: 'r2.test:9443', bucket: 'backup', files: { dirs: ['/srv/plugin-assets'], endpoint: 'http://127.0.0.1:9100', buckets: ['docs'], ignoredBuckets: ['backup'], accessKey: secrets.key, secretKey: secrets.secret } };
    const store = fileStore(cfg, env);
    const text = (...p) => readFileSync(p.join('/'), 'utf8');
    for (let i = 0; i < 30; i++) await upload(`other/pdf/${i}.pdf`, `other ${i}`);
    await upload('iteam/pdf/1.pdf', 'one');
    await upload('iteam/pdf/same.pdf', 'one');
    const first = await store.sync(null);
    check('files: buckets and directories, identical content stored once', first.count === 33 && first.uploaded === 32);
    check('files: a bucket nobody configured is reported', first.uncovered.join() === 'eduscola-documents,forgotten');
    const before = { ...store.ops };
    const idle = await store.sync(first.index);
    check('files: nothing changed, no request sent to R2', !idle.changed && store.ops.classA === before.classA);
    await sleep(1100);
    const T = new Date().toISOString();
    await sleep(1100);
    await upload('iteam/pdf/1.pdf', 'two');
    const second = await store.sync(idle.index);
    check('files: one change costs three uploads (file, school list, snapshot)', store.ops.classA - before.classA === 3, `${store.ops.uploadedBytes - before.uploadedBytes} bytes`);
    const again = await store.sync(null);
    check('files: a lost local index re-uploads nothing', again.uploaded === 0);
    await store.restore('/restore/then', { time: T });
    await store.restore('/restore/now');
    check('files: everything, each moment with its own version', text('/restore/then/bucket/docs/iteam/pdf/1.pdf') === 'one' && text('/restore/now/bucket/docs/iteam/pdf/1.pdf') === 'two' && text('/restore/now/dir/plugin-assets/iteam/logo/l.png') === 'logo');
    const school = await store.restore('/restore/school', { tenant: 'iteam' });
    check('files: one school, from every source, nothing of another', school.restored === 3 && !existsSync('/restore/school/bucket/docs/other'));
    const versions = await store.versions('iteam/pdf/1.pdf');
    await store.restore('/restore/one', { file: 'iteam/pdf/1.pdf', time: versions[0].time });
    check('files: one file, any earlier version', versions.length === 2 && text('/restore/one/bucket/docs/iteam/pdf/1.pdf') === 'one');
    check('files: an unknown school is an error, not an empty success', await store.restore('/restore/none', { tenant: 'nobody' }).then(() => false, () => true));
    await minio.send(new DeleteObjectsCommand({ Bucket: 'docs', Delete: { Objects: Array.from({ length: 30 }, (_, i) => ({ Key: `other/pdf/${i}.pdf` })) } }));
    const less = await store.sync(second.index);
    check('files: a mass deletion is noticed, and still restorable', less.shrunk?.from === 33 && (await store.restore('/restore/undeleted', { tenant: 'other', time: T })).restored === 30);
    const gone = fileStore({ ...cfg, files: { ...cfg.files, dirs: ['/srv/not-mounted'] } }, env);
    check('files: an unreadable source fails, and writes no partial snapshot', await gone.sync(less.index).then(() => false, () => true) && (await store.snapshots()).at(-1) === (await gone.snapshots()).at(-1));
    const later = new Date(Date.now() + 3 * 86_400_000);
    check('files: nothing expires without a recovery point to measure from', (await store.prune(null, later)).deleted === 0);
    const pruned = await store.prune(new Date(Date.now() + 2 * 86_400_000).toISOString(), later);
    await store.restore('/restore/kept');
    check('files: expiry drops what no recovery point needs, keeps the rest', pruned.deleted > 30 && pruned.snapshots === 1 && text('/restore/kept/bucket/docs/iteam/pdf/1.pdf') === 'two' && (await store.check()).checked === 3);
    check('files: the lists are encrypted too', spawnSync('grep', ['-rqa', 'iteam/pdf', '/minio/backup']).status === 1);
  },
  async isolation() {
    const NEWDATA = '/var/lib/postgresql/16/eduscola';
    const iso = (...args) => { const r = spawnSync(process.execPath, ['/repo/deploy/postgres/isolate.mjs', ...args], { encoding: 'utf8', cwd: '/' }); return { code: r.status, out: r.stdout + r.stderr }; };
    const okIso = (...args) => { const r = iso(...args); if (r.code !== 0) throw new Error(`isolate ${args.join(' ')}: ${r.out}`); return r.out; };
    const fresh = { port: 5433 };
    const as = (user, q, port) => pg(`${BIN}/psql`, ['-X', '-At', '-v', 'ON_ERROR_STOP=1', '-h', SOCK, '-p', String(port), '-U', user, '-d', DB], q).trim();
    // The production permission model: a migrator that owns everything, an application role that only uses it.
    if (!real) sql('CREATE ROLE eduscola2_user');
    sql(`CREATE ROLE app_migrator LOGIN PASSWORD 'old-migrator-pw'; ALTER ROLE eduscola2_user LOGIN PASSWORD 'old-app-pw'; ALTER ROLE eduscola2_user SET statement_timeout = '90s';
      ALTER DATABASE ${DB} OWNER TO app_migrator; GRANT CONNECT, TEMPORARY ON DATABASE ${DB} TO eduscola2_user; ALTER DATABASE ${DB} SET lock_timeout = '7s'; ALTER ROLE app_migrator IN DATABASE ${DB} SET work_mem = '9MB';
      CREATE EXTENSION citext; CREATE SEQUENCE public.odd START 41 INCREMENT 5; SELECT nextval('public.odd'), nextval('public.odd');
      CREATE SCHEMA y1; CREATE TABLE public.base (id int, v citext); CREATE TABLE y1.base (CHECK (id > 0)) INHERITS (public.base); INSERT INTO public.base VALUES (1, 'shared'); INSERT INTO y1.base VALUES (2, 'per year');
      CREATE TABLE public.docs (id int PRIMARY KEY, data bytea); INSERT INTO public.docs SELECT i, decode(md5(i::text), 'hex') FROM generate_series(1, 5000) i; SELECT lo_from_bytea(0, 'large object')`);
    sql(`SELECT format('ALTER SCHEMA %I OWNER TO app_migrator', nspname) FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' \\gexec
      SELECT format('ALTER TABLE %I.%I OWNER TO app_migrator', schemaname, tablename) FROM pg_tables WHERE schemaname !~ '^pg_' AND schemaname <> 'information_schema' \\gexec
      SELECT format('GRANT USAGE ON SCHEMA %I TO eduscola2_user', nspname) FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' \\gexec
      SELECT format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA %I TO eduscola2_user; ALTER DEFAULT PRIVILEGES FOR ROLE app_migrator IN SCHEMA %I GRANT SELECT ON TABLES TO eduscola2_user', nspname, nspname) FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' \\gexec`);
    pg('createdb', ['-h', SOCK, 'finance']);
    sql(`CREATE TABLE secret AS SELECT 'finance-only-row' v`, { db: 'finance' });
    writeEnv();
    escrow = /FINGERPRINT=(\w+)/.exec(must('escrow'))[1];
    writeEnv({ OFFSITE_BACKUP_ESCROW_FINGERPRINT: escrow });
    check('backup refuses a cluster shared with another application', /other applications \(finance\)/.test(cli('setup', '--apply').out));

    const boot = sql('SELECT pg_postmaster_start_time()');
    // ---- the backup taken before anything else ----
    const { PutObjectCommand, S3Client } = await import('@aws-sdk/client-s3');
    await new S3Client({ endpoint: 'http://127.0.0.1:9100', region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId: secrets.key, secretAccessKey: secrets.secret } })
      .send(new PutObjectCommand({ Bucket: 'eduscola-documents', Key: 'acme/pdf/report/1.pdf', Body: 'a stored report' }));
    const PLAIN = 'data-key-that-must-not-leak';
    writeFileSync('/root/eduscola2-prod.config.cjs', `module.exports = { apps: [{ name: 'eduscola2-prod', env: { DATABASE_URL: 'x', DATA_ENCRYPTION_KEY: '${PLAIN}', MINIO_ENDPOINT: 'http://127.0.0.1:9100', MINIO_ACCESS_KEY: '${secrets.key}', MINIO_SECRET_KEY: '${secrets.secret}' } }] };`, { mode: 0o600 });
    writeFileSync('/root/pass', `${randomBytes(32).toString('hex')}\n`, { mode: 0o600 });
    writeFileSync('/root/other', `${randomBytes(32).toString('hex')}\n`, { mode: 0o600 });
    const snap = (...args) => { const r = spawnSync(process.execPath, ['/repo/deploy/backup/snapshot.mjs', ...args], { encoding: 'utf8', cwd: '/' }); return { code: r.status, out: r.stdout + r.stderr }; };
    const latest = () => JSON.parse(readFileSync('/var/lib/eduscola-snapshots/latest.json', 'utf8'));
    const busy = spawn('runuser', ['-u', 'postgres', '--', 'bash', '-c', `while :; do ${BIN}/psql -X -q -h ${SOCK} -d ${DB} -c "INSERT INTO public.beat VALUES (clock_timestamp()); SELECT nextval('public.odd')" >/dev/null; sleep 0.02; done`], { cwd: '/', detached: true, stdio: 'ignore' });
    const taken = snap('create', '--passphrase-file', '/root/pass');
    process.kill(-busy.pid, 'SIGKILL');
    sql(`ALTER SEQUENCE public.odd RESTART 41; SELECT nextval('public.odd'), nextval('public.odd')`); // what a later check counts on
    check('snapshot under constant writes: restored in isolation, identical', taken.code === 0 && /verified/.test(taken.out), taken.out.trim().split('\n').at(-3)?.slice(0, 190));
    const { file } = latest();
    const show = (q) => spawnSync('bash', ['-c', `gpg --batch --quiet --pinentry-mode loopback --passphrase-file /root/pass -d ${file} 2>/dev/null | tar -xOf - ${q}`], { encoding: 'utf8' }).stdout;
    check('snapshot: files, roles and the encryption key are in it, readable with gpg and tar alone', show('./files/bucket/eduscola-documents/acme/pdf/report/1.pdf') === 'a stored report' && /CREATE ROLE "app_migrator"/.test(show('./roles.sql')) && show('./config/root/eduscola2-prod.config.cjs').includes(PLAIN));
    check('snapshot: nothing readable without the passphrase, nothing left behind', spawnSync('grep', ['-qa', PLAIN, file]).status === 1 && (statSync(file).mode & 0o077) === 0 && !readdirSync('/var/lib/postgresql').some((f) => f.startsWith('snapshot-')) && readdirSync('/var/lib/eduscola-snapshots').length === 2, `${readdirSync('/var/lib/postgresql')} | ${readdirSync('/var/lib/eduscola-snapshots')}`);
    const damaged = readFileSync(file);
    damaged[Math.floor(damaged.length / 2)] ^= 1;
    writeFileSync('/root/damaged.gpg', damaged);
    check('snapshot: a damaged file and a wrong passphrase are refused', snap('verify', '/root/damaged.gpg', '--passphrase-file', '/root/pass').code === 1 && snap('verify', file, '--passphrase-file', '/root/other').code === 1 && latest().file === file);
    check('assess: reads, finds nothing in the way', /nothing stands in the way/.test(okIso('assess')));
    check('prepare without --apply changes nothing', /Run again with --apply/.test(okIso('prepare')) && !existsSync(NEWDATA));
    okIso('prepare', '--apply');
    okIso('prepare', '--apply');
    const passwords = JSON.parse(readFileSync('/var/lib/eduscola-pg-isolation/state.json', 'utf8')).passwords;
    check('prepare: own port, directory and passwords; repeatable', sql('SHOW data_directory', { db: 'postgres', ...fresh }) === NEWDATA && sql('SHOW data_checksums', { db: 'postgres', ...fresh }) === 'on' && passwords.app_migrator !== 'old-migrator-pw' && (statSync('/var/lib/eduscola-pg-isolation/state.json').mode & 0o077) === 0);

    const write = () => as('eduscola2_user', 'INSERT INTO public.beat VALUES (clock_timestamp()) RETURNING at', 5432);
    // Its own process: the tool is run synchronously, which would pause a writer living in this one.
    // Every insert the server acknowledged is noted, so each one can be looked for afterwards.
    const ACKED = '/tmp/acked';
    const client = `${BIN}/psql -X -At -q -h ${SOCK} -U eduscola2_user -d ${DB}`;
    const writer = spawn('runuser', ['-u', 'postgres', '--', 'bash', '-c', `while :; do ${client} -c 'INSERT INTO public.beat VALUES (clock_timestamp()) RETURNING at' 2>/dev/null; sleep 0.05; done`], { cwd: '/', detached: true, stdio: ['ignore', openSync(ACKED, 'w'), 'ignore'] });
    const acked = () => readFileSync(ACKED, 'utf8').split('\n').filter(Boolean);
    const rehearsal = okIso('rehearse');
    check('rehearse on the live database: identical, then deleted', /identical/.test(rehearsal) && sql(`SELECT count(*) FROM pg_database WHERE datname = '${DB}'`, { db: 'postgres', ...fresh }) === '0', rehearsal.trim().slice(10, 130));
    check('cutover refused until that backup is confirmed off this server', /not confirmed as copied/.test(iso('cutover', '--approve', DB).out) && snap('confirm-copy', '0'.repeat(64)).code === 1 && snap('confirm-copy', latest().sha256).code === 0);
    check('cutover refused without approval', /--approve/.test(iso('cutover').out) && write() !== '');

    sql(`CREATE FUNCTION public.positive(int) RETURNS boolean LANGUAGE sql IMMUTABLE AS 'SELECT true'; CREATE TABLE public.broken (i int CHECK (public.positive(i))); INSERT INTO public.broken VALUES (-1); CREATE OR REPLACE FUNCTION public.positive(int) RETURNS boolean LANGUAGE sql IMMUTABLE AS 'SELECT $1 > 0'`);
    const refused = iso('cutover', '--approve', DB);
    check('a copy that fails reopens the old database at once', refused.code === 1 && /open again/.test(refused.out) && write() !== '' && sql(`SELECT count(*) FROM pg_database WHERE datname = '${DB}'`, { db: 'postgres', ...fresh }) === '0');
    sql('DROP TABLE public.broken; DROP FUNCTION public.positive(int)');

    const killed = spawn(process.execPath, ['/repo/deploy/postgres/isolate.mjs', 'cutover', '--approve', DB], { stdio: 'ignore', cwd: '/', detached: true });
    await until(() => sql(`SELECT count(*) FROM pg_database WHERE datname = '${DB}'`, { db: 'postgres', ...fresh }) === '1', 60, 'the copy to start');
    process.kill(-killed.pid, 'SIGKILL');
    await sleep(1000);
    check('killed half-way: nothing else runs before recover', /run recover/.test(iso('rehearse').out));
    check('killed half-way: recover reopens the old database', /undone/.test(okIso('recover')) && write() !== '');

    const unfinished = spawn('runuser', ['-u', 'postgres', '--', 'bash', '-c', `${client} -c "BEGIN; INSERT INTO public.mark VALUES ('uncommitted'); SELECT pg_sleep(600)"`], { cwd: '/', detached: true, stdio: 'ignore' });
    await until(() => sql("SELECT count(*) FROM pg_stat_activity WHERE query LIKE 'BEGIN%pg_sleep%' AND pid <> pg_backend_pid()") === '1', 20, 'the open transaction');
    await sleep(1000);
    const [ackedBefore, cutAt] = [acked().length, Date.now()];
    const moved = okIso('cutover', '--approve', DB);
    await sleep(500);
    process.kill(-writer.pid, 'SIGKILL');
    try { process.kill(-unfinished.pid, 'SIGKILL'); } catch { /* disconnected by the cutover */ }
    const all = acked();
    const lastAck = (Date.parse(`${all.at(-1).replace(' ', 'T')}:00`) - cutAt) / 1000;
    check('cutover under load: identical, writers active until the database closed', /identical/.test(moved) && ackedBefore > 20 && all.length >= ackedBefore, `${all.length} acknowledged writes, the last ${lastAck.toFixed(2)} s after the cutover began`);
    const missing = sql(`SELECT count(*) FROM unnest('{${all.map((t) => `"${t}"`).join(',')}}'::timestamptz[]) a WHERE NOT EXISTS (SELECT 1 FROM public.beat b WHERE b.at = a)`, fresh);
    check('cutover: every acknowledged write is on the new cluster, an uncommitted one is not', missing === '0' && sql("SELECT count(*) FROM public.mark WHERE v = 'uncommitted'", fresh) === '0', `${missing} missing`);
    const rowsOld = sql('SELECT count(*) FROM public.beat', { db: JSON.parse(okIso('status').slice(10)).keptAside.name });
    check('cutover: not one committed row lost', rowsOld === sql('SELECT count(*) FROM public.beat', fresh), `${rowsOld} rows`);
    check('cutover: a program left on the old server fails, not reads old data', spawnSync('runuser', ['-u', 'postgres', '--', `${BIN}/psql`, '-h', SOCK, '-U', 'eduscola2_user', '-d', DB, '-c', 'SELECT 1'], { cwd: '/' }).status !== 0);
    const url = (user, pw) => `postgres://${user}:${pw}@localhost:5433/${DB}`;
    const login = (user, pw, q) => spawnSync(`${BIN}/psql`, [url(user, pw), '-X', '-At', '-c', q], { encoding: 'utf8' });
    check('credentials: the new password works, the old one does not', login('eduscola2_user', passwords.eduscola2_user, 'SELECT 1').stdout.trim() === '1' && login('eduscola2_user', 'old-app-pw', 'SELECT 1').status !== 0);
    check('permissions: the application can write rows, not change the schema', login('eduscola2_user', passwords.eduscola2_user, "INSERT INTO public.mark VALUES ('x') RETURNING 1").status === 0 && /permission denied/.test(login('eduscola2_user', passwords.eduscola2_user, 'CREATE TABLE y1.nope (i int)').stderr) && login('app_migrator', passwords.app_migrator, 'CREATE TABLE y1.yes (i int); DROP TABLE y1.yes').status === 0);
    check('settings, extension, inheritance, sequence and large object kept', login('eduscola2_user', passwords.eduscola2_user, 'SHOW statement_timeout').stdout.trim() === '90s' && login('eduscola2_user', passwords.eduscola2_user, 'SHOW lock_timeout').stdout.trim() === '7s' && login('app_migrator', passwords.app_migrator, 'SHOW work_mem').stdout.trim() === '9MB' && sql("SELECT nextval('public.odd'), (SELECT count(*) FROM public.base), (SELECT count(*) FROM pg_largeobject_metadata), (SELECT v = 'PER YEAR' FROM y1.base)", fresh) === '51|2|1|t');
    check('the shared server never restarted, its other database untouched', sql('SELECT pg_postmaster_start_time()', { db: 'postgres' }) === boot && sql('SELECT v FROM secret', { db: 'finance' }) === 'finance-only-row');
    check('abort refused once the new database was written to', /Use rollback/.test(iso('abort', '--approve', DB).out) && login('eduscola2_user', passwords.eduscola2_user, 'SELECT 1').status === 0);

    const config = `module.exports = { a: 'postgres://eduscola2_user:old-app-pw@localhost:5432/${DB}', m: 'postgres://app_migrator:old-migrator-pw@localhost:5432/${DB}', dev: 'postgres://eduscola2_user:old-app-pw@localhost:5432/eduscola2' };\n`;
    writeFileSync('/tmp/app.cjs', config, { mode: 0o600 });
    okIso('repoint', '--config', '/tmp/app.cjs');
    check('repoint: a dry run by default', readFileSync('/tmp/app.cjs', 'utf8') === config);
    okIso('repoint', '--config', '/tmp/app.cjs', '--apply');
    const now = readFileSync('/tmp/app.cjs', 'utf8');
    check('repoint: both production addresses, not the dev one', now.includes(url('eduscola2_user', passwords.eduscola2_user)) && now.includes(url('app_migrator', passwords.app_migrator)) && now.includes(':5432/eduscola2\''));

    const rb = okIso('rollback', '--approve', DB);
    okIso('repoint', '--back', '--config', '/tmp/app.cjs', '--apply');
    check('rollback: rows written after the cutover come back with it', /identical/.test(rb) && as('eduscola2_user', "SELECT count(*) FROM public.mark WHERE v = 'x'", 5432) === '1' && readFileSync('/tmp/app.cjs', 'utf8') === config);
    okIso('cutover', '--approve', DB);
    check('abort, while nothing was written: straight back', /open again/.test(okIso('abort', '--approve', DB)) && write() !== '');
    okIso('cutover', '--approve', DB);

    // The backup's own defaults now point at the dedicated cluster.
    writeEnv({ OFFSITE_BACKUP_ESCROW_FINGERPRINT: escrow, OFFSITE_BACKUP_PG_DATA: '', OFFSITE_BACKUP_PG_CONF_DIR: '', OFFSITE_BACKUP_PG_PORT: '' });
    must('setup', '--apply');
    execFileSync('pg_ctlcluster', ['16', 'eduscola', 'restart']);
    must('init');
    must('files', '--now');
    must('verify');
    s = status();
    check('backup of the dedicated cluster: healthy and restored, nothing of another application in it', s.verify.ok && s.verify.databases === 3 && sql('SELECT string_agg(datname, chr(44) ORDER BY datname) FROM pg_database WHERE datallowconn AND NOT datistemplate', { db: 'postgres', ...fresh }).replace(/_moved_\d+/, '_moved') === `${DB},${DB}_moved,postgres` /* the rollback above set one aside there */ && s.foreignDatabases.length === 0 && s.alerts.length === 0, JSON.stringify({ alerts: codes(s), verify: s.verify, on: sql('SELECT string_agg(datname, chr(44)) FROM pg_database', { db: 'postgres', ...fresh }) }));
    pg('createdb', ['-h', SOCK, '-p', '5433', 'intruder']);
    check('a foreign database created there later is reported', codes(status()).includes('cluster_shared'));
  },
  async queue() {
    await activate();
    // ---- disk safeguard: the queue limit is 1 GiB here ----
    await control('/down');
    const fill = (files) => { for (let i = 0; i < files; i++) sql(`INSERT INTO public.bulk (v) VALUES ('x'); SELECT pg_switch_wal()`); };
    fill(56); // 16 MB each: under the limit, where nothing may be dropped however slow this machine is
    const queued = status();
    check('full queue: warned before anything is dropped', codes(queued).includes('wal_queue') && !existsSync('/var/spool/pgbackrest/wal-dropped'), queued.alerts.find((a) => a.code === 'wal_queue')?.message);
    fill(12); // over it
    await until(() => existsSync('/var/spool/pgbackrest/wal-dropped'), 300, 'the queue limit');
    await sleep(1500);
    sql(`INSERT INTO public.mark (v) VALUES ('still writable')`);
    check('full queue: PostgreSQL keeps running', sql('SELECT 1') === '1');
    await control('/up');
    await sleep(2000);
    must('jobs');
    s = status();
    check('dropped WAL: a new backup closed the gap by itself', s.walGapAt === null && s.jobs.backup.failures === 0, codes(s).join(','));
  },
  async repository() {
    await activate();
    // ---- retention ----
    const full = (n, d) => { const t = new Date(Date.now() - d * day).toISOString(); return { label: n, type: 'full', startedAt: t, finishedAt: t }; };
    const chain = [full('20200101-000000F', 20), full('20200108-000000F', 13), full('20200115-000000F', 6)];
    check('retention: held while only a backup about to expire is proven', !lib.expireAllowed({ backups: chain, state: { verify: { ok: true, label: '20200101-000000F' } }, retentionDays: 7, now: new Date() }));
    check('retention: allowed once a kept one is proven', lib.expireAllowed({ backups: chain, state: { verify: { ok: true, label: '20200108-000000F_20200109-000000I' } }, retentionDays: 7, now: new Date() }));
    must('backup', 'full');
    const count = status().backups.length;
    pg('/usr/local/lib/eduscola-backup/pgbackrest', ['--stanza=eduscola', '--repo1-retention-full-type=count', '--repo1-retention-full=1', 'expire']);
    writeFileSync(`${STATE}/requests/refresh.json`, '{}');
    s = status();
    check('expiry removes whole old chains, keeps the last', s.backups.length < count && s.backups[0].type === 'full', `${count} → ${s.backups.length}`);
    must('verify');
    check('the remaining chain restores', status().verify.ok);

    // ---- multipart, as R2 requires ----
    sql(`CREATE TABLE public.big AS SELECT i, md5(random()::text) || md5(random()::text) || md5(random()::text) || md5(random()::text) v FROM generate_series(1, 1400000) i`);
    await control('/reset');
    must('backup', 'full');
    let c = await control('/');
    check('large files go up in equal parts', c.multipart > 0, `${c.multipart} multipart uploads, ${c.byKind.UploadPart} parts`);
    console.log(`  requests of one full backup: ${JSON.stringify(c)}`);

    // ---- request cost of archiving, which decides the free tier ----
    await until(() => sql(`SELECT count(*) FROM pg_ls_archive_statusdir() WHERE name LIKE '%.ready'`) === '0', 60, 'an empty queue');
    await sleep(3000);
    await control('/reset');
    for (let i = 0; i < 20; i++) { sql(`INSERT INTO public.bulk (v) VALUES ('y')`); await switchAndWait(); }
    c = await control('/');
    const perWal = c.classA / 20;
    console.log(`  requests of 20 archived WAL files: ${JSON.stringify(c)}`);
    check('archiving costs at most 2 Class A requests per WAL file', perWal <= 2.1, `${perWal}; at one file every 30 s: ${Math.round(perWal * 86_400).toLocaleString('en')} per 30 days`);
  },
  async corruption() {
    await activate();
    // ---- corruption ----
    must('files', '--now');
    const blobDir = '/minio/backup/files/blobs';
    const blob = readdirSync(blobDir)[0];
    const part = execFileSync('find', [`${blobDir}/${blob}`, '-type', 'f']).toString().trim().split('\n')[0];
    const good = readFileSync(part);
    writeFileSync(part, Buffer.from(good).fill(0, good.length - 40));
    check('corruption: a damaged file is refused', cli('files-restore', '--to', '/restore/bad').code === 1);
    writeFileSync(part, good);
    // Lose the newest backup's data: the restore test must fail and say so.
    const label = status().lastBackup.label;
    renameSync(`/minio/backup/pgbackrest/backup/eduscola/${label}/bundle`, '/minio/lost');
    check('corruption: the restore test fails', cli('verify').code === 1);
    s = status();
    check('corruption: alert, and expiry held', codes(s).includes('verify_failed') && !lib.expireAllowed({ backups: s.backups, state: { verify: { ...s.verify } }, retentionDays: 7, now: new Date() }), s.verify.error?.slice(0, 120));
    renameSync('/minio/lost', `/minio/backup/pgbackrest/backup/eduscola/${label}/bundle`);

    // ---- secrets ----
    writeEnv({ OFFSITE_BACKUP_ESCROW_FINGERPRINT: escrow, PGBACKREST_REPO1_S3_KEY_SECRET: 'wrong-secret-value' });
    const bad = cli('backup', 'incr');
    writeFileSync(`${STATE}/requests/refresh.json`, '{}');
    const text = bad.out + JSON.stringify(status()) + readFileSync(`${STATE}/jobs.json`, 'utf8') + readFileSync('/tmp/pg.log', 'utf8');
    check('a rejected key is reported without any secret', bad.code === 1 && ![...Object.values(secrets), 'wrong-secret-value'].some((x) => x !== secrets.key && text.includes(x)), bad.out.trim().slice(0, 160));
    check('stored objects are encrypted', spawnSync('grep', ['-rqaE', 'students__student|first version', '/minio/backup']).status === 1);
    writeEnv({ OFFSITE_BACKUP_ESCROW_FINGERPRINT: escrow });
  },
  async loss() {
    // The production default, so that the figure below means something.
    writeFileSync(`${FILES}/one/pdf/b.pdf`, 'second file');
    await activate({ OFFSITE_BACKUP_ARCHIVE_TIMEOUT: '30' });
    // ---- total loss of the server: the RPO and RTO measurement ----
    must('verify');
    check('production restore refused without approval', /--approve/.test(cli('restore-production').out));
    check('production restore refused while PostgreSQL runs', /is running/.test(cli('restore-production', '--approve', 'eduscola').out));
    let lastWrite = 0;
    writing = true;
    const beats = (async () => { while (writing) { sql('INSERT INTO public.beat VALUES (clock_timestamp())'); lastWrite = Date.now(); await sleep(100); } })();
    await sleep(45_000);
    writing = false;
    await beats;
    stopPg('immediate');
    rmSync(DATA, { recursive: true });
    rmSync(STATE, { recursive: true });
    rmSync('/etc/pgbackrest/pgbackrest.conf');
    const t1 = Date.now();
    // A new server: an empty cluster from the package, the saved secrets, this repository.
    mkdirSync(DATA, { recursive: true });
    execFileSync('chown', ['postgres', DATA]);
    chmodSync(DATA, 0o700);
    rmSync(`${CONF}/eduscola-backup.conf`);
    pg(`${BIN}/initdb`, ['-D', DATA]);
    must('setup', '--apply');
    const restored = must('restore-production', '--approve', 'eduscola');
    startPg();
    await until(() => sql('SELECT pg_is_in_recovery()') === 'f', 300, 'recovery');
    const rto = (Date.now() - t1) / 1000;
    const lost = lastWrite / 1000 - Number(sql('SELECT extract(epoch FROM max(at)) FROM public.beat'));
    check('total loss: restored on a new cluster, the empty one kept aside', /is kept in/.test(restored));
    check('total loss: RPO within 60 s (simulated)', lost <= 60, `${lost.toFixed(1)} s of writes lost, archive_timeout 30 s`);
    check('total loss: RTO (simulated, small database, local storage)', rto < 3600, `${rto.toFixed(0)} s`);
    must('files-restore', '--to', '/restore/after-loss');
    check('total loss: files back', readFileSync('/restore/after-loss/dir/files/one/pdf/b.pdf', 'utf8') === 'second file');
    must('backup', 'full');
    check('total loss: archiving and backups resume on the new timeline', status().lastBackup.type === 'full');

    // ---- production overwrite guard ----
    stopPg();
    check('production restore refused without a verified pre-restore backup', /no verified pre-restore backup/.test(cli('restore-production', '--approve', 'eduscola').out));
    check('…and the live cluster was not touched', existsSync(`${DATA}/PG_VERSION`) && readdirSync('/var/lib/postgresql/16').filter((n) => n.includes('before-restore')).length === 1);
    startPg();

    // ---- deactivation ----
    must('deactivate', '--apply');
    await sleep(500);
    check('deactivate: PostgreSQL stops archiving, WAL is not kept forever', sql('SHOW archive_command') === '/bin/true');
  },
};

try {
  await parts[PART]();
} catch (err) {
  failed++;
  console.log(`✗ stopped: ${err.message}\n${err.stderr ?? ''}`);
  if (existsSync('/tmp/pg.log')) console.log(readFileSync('/tmp/pg.log', 'utf8').split('\n').slice(-15).join('\n'));
}
console.log(`${PART}: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
