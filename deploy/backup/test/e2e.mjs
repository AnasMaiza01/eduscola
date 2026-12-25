/* End-to-end test of the off-site backup, one part per container (run.sh runs them side by side), never on a host. */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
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
    OFFSITE_BACKUP_WAL_QUEUE_MAX_GB: '1', PGBACKREST_IO_TIMEOUT: '5', OFFSITE_BACKUP_FILES_DIR: FILES, ...extra,
  };
  writeFileSync(ENV, Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
};
const isolated = (dir) => ({ sock: `${dir}.work`, port: 5499 });

// ---- the world ----
appendFileSync('/etc/hosts', '\n127.0.0.1 r2.test\n');
mkdirSync('/minio/backup', { recursive: true });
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
  must('files');
}

const parts = {
  async backup() {
    // ---- activation gates ----
    writeEnv({ OFFSITE_BACKUP_ENABLED: 'false' });
    check('disabled: setup --apply refuses', cli('setup', '--apply').code === 1 && !existsSync(`${CONF}/eduscola-backup.conf`));
    check('disabled: a deploy is not blocked, and is told', /not enabled/.test(must('pre-migration')));
    must('jobs'); must('files');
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
    must('files');
    const T = sql('SELECT clock_timestamp()');
    await sleep(1500);
    sql(`INSERT INTO public.mark (v) VALUES ('after the target'); DROP SCHEMA t_newschool CASCADE`);
    writeFileSync(`${FILES}/one/pdf/a.pdf`, 'overwritten after T');
    utimesSync(`${FILES}/one/pdf/a.pdf`, new Date(), new Date());
    writeFileSync(`${FILES}/one/pdf/b.pdf`, 'created after T');
    must('files');
    await switchAndWait();
    must('restore', '--to', '/restore/pitr', '--time', T, '--start');
    const at = isolated('/restore/pitr');
    check('PITR: nothing after the target', sql('SELECT count(*) FROM public.mark', at) === '0' && sql(`SELECT count(*) FROM public.beat WHERE at > '${T}'`, at) === '0');
    const last = Number(sql(`SELECT extract(epoch FROM '${T}'::timestamptz - max(at)) FROM public.beat`, at));
    check('PITR: concurrent writes kept up to the target', last < 1.5, `last write ${last.toFixed(2)} s before it`);
    check('PITR: the school dropped later is back', sql('SELECT count(*) FROM t_newschool.newplugin__thing', at) === '500');
    must('files-restore', '--to', '/restore/files', '--time', T);
    check('files at the same moment as the database', readFileSync('/restore/files/one/pdf/a.pdf', 'utf8') === 'first version');

    // ---- single tenant ----
    must('tenant-export', '--from', '/restore/pitr', '--tenant', 'newschool', '--to', '/restore/newschool');
    pg(`${BIN}/pg_restore`, ['-h', SOCK, '-d', DB, '--exit-on-error', '--no-owner', '/restore/newschool/tenant.dump']);
    check('single tenant: exported, load-tested and put back', sql('SELECT count(*) FROM t_newschool.newplugin__thing') === '500' && existsSync('/restore/newschool/control_plane.tenants.jsonl'));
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
  async objects() {
    // The application's MinIO as the source of the files, and their expiry. No PostgreSQL needed.
    mkdirSync('/minio/docs', { recursive: true });
    const { fileStore } = await import('../files.mjs');
    const { PutObjectCommand, S3Client } = await import('@aws-sdk/client-s3');
    const minio = new S3Client({ endpoint: 'http://127.0.0.1:9100', region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId: secrets.key, secretAccessKey: secrets.secret } });
    const upload = (Key, Body) => minio.send(new PutObjectCommand({ Bucket: 'docs', Key, Body, ContentType: 'application/pdf' }));
    const env = { PGBACKREST_REPO1_CIPHER_PASS: secrets.pass, PGBACKREST_REPO1_S3_KEY: secrets.key, PGBACKREST_REPO1_S3_KEY_SECRET: secrets.secret };
    const store = fileStore({ endpoint: 'r2.test:9443', bucket: 'backup', files: { endpoint: 'http://127.0.0.1:9100', bucket: 'docs', accessKey: secrets.key, secretKey: secrets.secret } }, env);
    await upload('school/pdf/1.pdf', 'one');
    await upload('school/pdf/same.pdf', 'one');
    const first = await store.sync(null);
    check('MinIO files: copied, identical content stored once', first.files.length === 2 && first.uploaded === 1);
    check('MinIO files: nothing to do, nothing written', !(await store.sync(first.files)).changed);
    await sleep(1100);
    const T = new Date();
    await sleep(1100);
    await upload('school/pdf/1.pdf', 'two');
    const second = await store.sync(first.files);
    const lostIndex = await store.sync(null);
    check('MinIO files: a lost local index re-uploads nothing', second.uploaded === 1 && lostIndex.uploaded === 0);
    await store.restore('/restore/then', T.toISOString());
    await store.restore('/restore/now');
    check('MinIO files: each moment gets its own version', readFileSync('/restore/then/school/pdf/1.pdf', 'utf8') === 'one' && readFileSync('/restore/now/school/pdf/1.pdf', 'utf8') === 'two');
    await upload('school/pdf/same.pdf', 'three');
    await store.sync(second.files);
    const later = new Date(Date.now() + 3 * 86_400_000);
    const pruned = await store.prune(new Date(Date.now() + 2 * 86_400_000).toISOString(), later);
    await store.restore('/restore/kept');
    check('MinIO files: expiry drops what no recovery point needs, keeps the rest', pruned.deleted > 1 && (await store.manifests()).length === 1 && readFileSync('/restore/kept/school/pdf/1.pdf', 'utf8') === 'two' && (await store.check()).checked === 2);
  },
  async queue() {
    await activate();
    // ---- disk safeguard: the queue limit is 1 GiB here ----
    await control('/down');
    for (let i = 0; i < 68; i++) sql(`INSERT INTO public.bulk (v) VALUES ('x'); SELECT pg_switch_wal()`);
    const queued = status();
    check('full queue: warned before anything is dropped', codes(queued).includes('wal_queue') && !existsSync('/var/spool/pgbackrest/wal-dropped'), queued.alerts.find((a) => a.code === 'wal_queue')?.message);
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
    must('files');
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
    check('total loss: files back', readFileSync('/restore/after-loss/one/pdf/b.pdf', 'utf8') === 'second file');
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
