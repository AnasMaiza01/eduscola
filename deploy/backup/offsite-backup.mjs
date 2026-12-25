#!/usr/bin/env node
/**
 * Off-site backup of the whole PostgreSQL cluster and the uploaded files.
 * pgBackRest does the work (full, incremental, WAL, PITR, encryption); this drives it.
 * Runbook: deploy/backup/README.md
 *
 *   setup [--apply]          write the configuration and timers (prints them without --apply)
 *   init                     create the repository, check it, take the first backup
 *   preflight                may a deploy proceed? (exit 1 = no; disabled = yes, with a notice)
 *   pre-migration            make everything committed so far recoverable off-site, or exit 1
 *   backup [full|incr]       back up now
 *   verify                   restore the latest backup in isolation, check it, remove it
 *   status                   print the current status
 *   escrow                   print the fingerprint of the recovery secret
 *   restore --to DIR [--time T] [--set LABEL] [--start [--port N]]
 *   restore-stop --to DIR [--remove]
 *   files-restore --to DIR [--time T]
 *   tenant-export --from DIR --tenant ID --to DIR [--port N]
 *   restore-production --approve eduscola [--time T] [--set LABEL]
 *   deactivate [--apply]     stop archiving and the timers; keeps every existing backup
 *   monitor | jobs | files   what the three timers run
 */
import { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, chownSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  activationBlockers, archiveLag, dueJobs, evaluateAlerts, expireAllowed, parseEnvFile, parseInfo, readConfig, redact,
  renderPgbackrestConf, renderPostgresConf, SCHEMA_NAME, STANZA, systemIds, usageSummary, versionAtLeast,
} from './lib.mjs';

const exec = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENV_FILE = '/etc/eduscola-backup/backup.env';
const WRAPPER = '/usr/local/lib/eduscola-backup/pgbackrest';
const PGBR_CONF = '/etc/pgbackrest/pgbackrest.conf';
const STATE = process.env.OFFSITE_BACKUP_STATE_DIR || '/var/lib/eduscola-backup';
const DROPPED = '/var/spool/pgbackrest/wal-dropped';
const UNITS = '/etc/systemd/system';
const TIMERS = ['monitor', 'jobs', 'files'];
const WAL_SEGMENT = 16 * 1024 ** 2;
const INFO_EVERY = 15 * 60_000;

const env = existsSync(ENV_FILE) ? parseEnvFile(readFileSync(ENV_FILE, 'utf8')) : {};
const cfg = readConfig(env);
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const log = (message) => console.log(`[offsite-backup] ${message}`);
class Refusal extends Error {}
const refuse = (message) => { throw new Refusal(message); };

// ---- processes ---------------------------------------------------------------

/** Run as the PostgreSQL user. The error carries the program's own message, with secrets removed. */
async function asPg(command, argv, { timeout = 0, input, cwd = '/' } = {}) {
  const [file, list] = process.getuid() === 0 ? ['runuser', ['-u', cfg.pgUser, '--', command, ...argv]] : [command, argv];
  const run = exec(file, list, { timeout, cwd, maxBuffer: 512 * 1024 ** 2 });
  if (input !== undefined) run.child.stdin.end(input);
  try {
    return (await run).stdout;
  } catch (err) {
    const said = (err.stderr || err.stdout || err.message).trim();
    const errors = said.split('\n').filter((l) => /ERROR|FATAL|error:/.test(l)).map((l) => l.replace(/^[\d-]+ [\d:.]+ P\d+\s+/, ''));
    throw new Error(redact(errors.length ? errors.join('\n') : said, env));
  }
}
const pgbr = (argv, options) => asPg(WRAPPER, [`--stanza=${STANZA}`, ...argv], options);
const psql = (sql, { db = 'postgres', socket = cfg.pgSocket, port = cfg.pgPort, vars = {} } = {}) =>
  asPg(path.join(cfg.pgBin, 'psql'), ['-X', '-At', '-v', 'ON_ERROR_STOP=1', ...Object.entries(vars).flatMap(([k, v]) => ['-v', `${k}=${v}`]), '-h', socket, '-p', String(port), '-d', db], { input: sql, timeout: 60_000 });
const json = async (...a) => JSON.parse((await psql(...a)).trim() || 'null');

const fingerprint = () => (env.PGBACKREST_REPO1_CIPHER_PASS ? createHash('sha256').update(`escrow:${env.PGBACKREST_REPO1_CIPHER_PASS}`).digest('hex').slice(0, 16) : null);
const blockers = () => activationBlockers({ ...env, EDUSCOLA_DEPLOYMENT: env.EDUSCOLA_DEPLOYMENT || process.env.EDUSCOLA_DEPLOYMENT }, fingerprint());
function requireActive() {
  const b = blockers();
  if (b.length) refuse(`not authorized to upload:\n  - ${b.join('\n  - ')}`);
}

// ---- state: one writer per file, so the three timers never overwrite each other ----

function load(name) {
  try {
    return JSON.parse(readFileSync(path.join(STATE, `${name}.json`), 'utf8'));
  } catch {
    return {};
  }
}
function save(name, value, mode = 0o600) {
  mkdirSync(STATE, { recursive: true, mode: 0o750 });
  const file = path.join(STATE, `${name}.json`);
  writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 1), { mode });
  renameSync(`${file}.tmp`, file);
}

/** Runs `fn` alone. Returns false when another process holds the lock (a dead holder's lock is taken over). */
async function locked(name, fn) {
  const file = path.join(STATE, `${name}.lock`);
  mkdirSync(STATE, { recursive: true, mode: 0o750 });
  for (let i = 0; ; i++) {
    try {
      writeFileSync(file, String(process.pid), { flag: 'wx' });
      break;
    } catch (err) {
      if (err.code !== 'EEXIST' || i > 0) return false;
      const pid = Number(readFileSync(file, 'utf8'));
      const alive = pid > 0 && existsSync(`/proc/${pid}`) && readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('offsite-backup');
      if (alive) return false;
      rmSync(file, { force: true });
    }
  }
  try {
    await fn();
    return true;
  } finally {
    rmSync(file, { force: true });
  }
}

const countOps = (state, a, b, now = new Date()) => {
  const month = now.toISOString().slice(0, 7);
  if (state.ops?.month !== month) state.ops = { month, classA: 0, classB: 0 };
  state.ops.classA += a;
  state.ops.classB += b;
};

const info = async () => parseInfo(JSON.parse(await pgbr(['info', '--output=json'], { timeout: 120_000 })));

// ---- jobs ----------------------------------------------------------------------

async function runJob(state, name, fn) {
  state.jobs ??= {};
  const job = (state.jobs[name] ??= { failures: 0 });
  job.lastAttemptAt = new Date().toISOString();
  save('jobs', state);
  try {
    await fn();
    Object.assign(job, { failures: 0, lastSuccessAt: new Date().toISOString(), lastError: null });
    log(`${name}: done`);
    return true;
  } catch (err) {
    Object.assign(job, { failures: job.failures + 1, lastError: redact(err.message, env) });
    log(`${name}: FAILED — ${job.lastError}`);
    return false;
  } finally {
    save('jobs', state);
  }
}

const backup = (state, type) => runJob(state, 'backup', async () => {
  requireActive();
  const startedAt = Date.now();
  await pgbr([`--type=${type}`, 'backup']);
  // Only a backup that began after the drop closes the gap.
  if (state.walGapAt && startedAt > Date.parse(state.walGapAt)) {
    state.walGapAt = null;
    if (existsSync(DROPPED) && statSync(DROPPED).mtimeMs < startedAt) rmSync(DROPPED, { force: true });
  }
});

/** Expire old backups, but only while a proven one stays (see expireAllowed). */
const expire = (state) => runJob(state, 'expire', async () => {
  const { backups } = await info();
  const held = !expireAllowed({ backups, state, retentionDays: cfg.retentionDays, now: new Date() });
  if (!held) await pgbr(['expire']);
  state.expiry = { held, at: new Date().toISOString() };
});

async function jobs() {
  if (!cfg.enabled) return;
  await locked('jobs', async () => {
    const state = load('jobs');
    if (existsSync(DROPPED) && !state.walGapAt) state.walGapAt = readFileSync(DROPPED, 'utf8').trim();
    const requests = path.join(STATE, 'requests');
    const take = (action) => {
      const file = path.join(requests, `${action}.json`);
      if (!existsSync(file)) return false;
      rmSync(file);
      return true;
    };
    if (take('test-connection')) {
      await runJob(state, 'connection', async () => {
        requireActive();
        await pgbr(['check'], { timeout: 300_000 });
      });
    }
    const { backups } = await info().catch(() => ({ backups: null }));
    if (!backups) return void save('jobs', state); // R2 unreachable: the monitor reports it, the next minute retries
    const asked = take('backup');
    const due = dueJobs({ cfg, state, backups, now: new Date() });
    if (asked && !due.some((j) => j !== 'verify')) due.unshift(backups.length ? 'incr' : 'full');
    for (const job of due) {
      if (job === 'verify') await runJob(state, 'verify', () => verify(state));
      else await backup(state, job);
    }
    if (due.length) await expire(state);
    save('jobs', state);
  });
}

async function files() {
  if (!cfg.enabled) return;
  const { fileStore, filesConfigured } = await import('./files.mjs');
  if (!filesConfigured(cfg)) return;
  await locked('files', async () => {
    const state = load('files');
    const store = fileStore(cfg, env);
    try {
      requireActive();
      const result = await store.sync(state.index);
      Object.assign(state, { index: result.files, checkedAt: new Date().toISOString(), count: result.files.length, lastError: null });
      if (result.changed) state.lastCopyAt = state.checkedAt;
      if (!state.prunedAt || Date.now() - Date.parse(state.prunedAt) > 86_400_000) {
        const { backups } = await info();
        state.repositoryBytes = (await store.prune(backups[0]?.startedAt)).bytes;
        state.prunedAt = new Date().toISOString();
      }
    } catch (err) {
      state.lastError = redact(err.message, env);
      log(`files: FAILED — ${state.lastError}`);
      process.exitCode = 1;
    }
    countOps(state, store.ops.classA, store.ops.classB);
    save('files', state);
  });
}

// ---- monitoring ------------------------------------------------------------------

const PG_STATUS = `SELECT json_build_object(
  'now', clock_timestamp(), 'mode', current_setting('archive_mode'), 'command', current_setting('archive_command'),
  'archived_count', a.archived_count, 'last_archived_time', a.last_archived_time, 'last_failed_time', a.last_failed_time,
  'ready_count', s.n, 'oldest_ready', s.oldest, 'wal_bytes', (SELECT sum(size) FROM pg_ls_waldir()))
FROM pg_stat_archiver a, (SELECT count(*) n, min(modification) oldest FROM pg_ls_archive_statusdir() WHERE name LIKE '%.ready') s;`;

const TENANTS = `SELECT coalesce(json_agg(json_build_object('id', t.id, 'schema', t.schema_name, 'createdAt', t.created_at) ORDER BY t.id), '[]')
FROM control_plane.tenants t JOIN pg_namespace n ON n.nspname = t.schema_name;`;

/** Cloudflare's own figures for the whole account, when an analytics token is configured. */
async function cloudflareUsage(now) {
  const { accountId, token } = cfg.cloudflare;
  if (!accountId || !token) return null;
  const query = `query($a: String!, $from: Time!, $to: Time!) { viewer { accounts(filter: { accountTag: $a }) {
    ops: r2OperationsAdaptiveGroups(limit: 1000, filter: { datetime_geq: $from, datetime_leq: $to }) { sum { requests } dimensions { actionType } }
    size: r2StorageAdaptiveGroups(limit: 1000, filter: { datetime_geq: $from, datetime_leq: $to }) { max { payloadSize metadataSize } dimensions { date bucketName } } } } }`;
  const from = `${now.toISOString().slice(0, 7)}-01T00:00:00Z`;
  const res = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables: { a: accountId, from, to: now.toISOString() } }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = await res.json();
  const account = body.data?.viewer?.accounts?.[0];
  if (!account) throw new Error(`Cloudflare analytics: ${body.errors?.[0]?.message ?? res.status}`);
  const ops = { classA: 0, classB: 0 };
  for (const { sum, dimensions } of account.ops) {
    if (/^(Delete|Abort)/.test(dimensions.actionType)) continue; // free
    ops[/^(Get|Head|UsageSummary)/.test(dimensions.actionType) ? 'classB' : 'classA'] += sum.requests;
  }
  const daily = {};
  for (const { max, dimensions } of account.size) daily[dimensions.date] = (daily[dimensions.date] ?? 0) + max.payloadSize + max.metadataSize;
  return { ops, daily };
}

async function monitor() {
  const now = new Date();
  const m = load('monitor');
  const refresh = path.join(STATE, 'requests', 'refresh.json');
  const asked = existsSync(refresh);
  rmSync(refresh, { force: true });
  const errors = [];
  const attempt = async (label, fn) => {
    try {
      return await fn();
    } catch (err) {
      errors.push({ at: now.toISOString(), source: label, message: redact(err.message, env) });
      return null;
    }
  };

  const pg = await attempt('postgresql', () => json(PG_STATUS));
  const commandInstalled = Boolean(pg?.command?.includes(WRAPPER));
  const tenants = cfg.enabled ? await attempt('tenants', () => json(TENANTS, { db: cfg.database })) : null;

  if (cfg.enabled && blockers().length === 0) {
    const jobsState = load('jobs');
    const lastJob = Math.max(...Object.values(jobsState.jobs ?? {}).map((j) => Date.parse(j.lastSuccessAt ?? 0) || 0), 0);
    if (asked || !m.repository?.ok || now - Date.parse(m.repositoryAt ?? 0) > INFO_EVERY || lastJob > Date.parse(m.repositoryAt ?? 0)) {
      const result = await attempt('repository', info);
      countOps(m, 2, 2, now); // listings and reads of one `info`
      m.repository = result ?? { ...m.repository, ok: false, message: errors.at(-1).message };
      m.repositoryAt = now.toISOString();
      if (result) m.reachedAt = m.repositoryAt;
    }
    const today = now.toISOString().slice(0, 10);
    if (m.repository.ok && (asked || m.daily?.[today] === undefined || lastJob > Date.parse(m.sizeAt ?? 0))) {
      await attempt('usage', async () => {
        const list = Object.values(JSON.parse(await asPg(WRAPPER, ['repo-ls', '--recurse', '--output=json'], { timeout: 300_000 })));
        const bytes = list.reduce((s, f) => s + (f.size ?? 0), 0) + (load('files').repositoryBytes ?? 0);
        countOps(m, Math.ceil(list.length / 1000) + 1, 0, now);
        m.daily = Object.fromEntries(Object.entries({ ...m.daily, [today]: Math.max(bytes, m.daily?.[today] ?? 0) }).sort().slice(-62));
        m.sizeAt = now.toISOString();
      });
    }
    if (cfg.cloudflare.token && (asked || now - Date.parse(m.cloudflare?.at ?? 0) > 3600_000)) {
      const usage = await attempt('cloudflare', () => cloudflareUsage(now));
      if (usage) m.cloudflare = { ...usage, at: now.toISOString() };
    }
    if (pg) {
      // Measured on pgBackRest 2.60.2 (test/e2e.mjs): one archived WAL file costs a listing, an upload and a read.
      const pushed = m.archivedCount !== undefined && pg.archived_count >= m.archivedCount ? pg.archived_count - m.archivedCount : 0;
      countOps(m, pushed * 2, pushed, now);
      m.archivedCount = pg.archived_count;
    }
  }

  const j = load('jobs');
  const f = load('files');
  const lag = pg ? archiveLag(pg, cfg.archiveTimeout) : null;
  if (lag !== null) {
    const hour = now.toISOString().slice(0, 13);
    m.lagByHour = Object.fromEntries(Object.entries({ ...m.lagByHour, [hour]: Math.max(lag, m.lagByHour?.[hour] ?? 0) }).sort().slice(-24));
  }
  if (errors.length) m.errors = [...(m.errors ?? []), ...errors].slice(-20);
  save('monitor', m);

  const backups = m.repository?.backups ?? [];
  const disk = existsSync(cfg.pgData) ? statfsSync(cfg.pgData) : null;
  const ops = (s) => (s.ops?.month === now.toISOString().slice(0, 7) ? s.ops : { classA: 0, classB: 0 });
  const verifiedSchemas = new Set(j.verify?.schemas ?? []);
  const verifyStart = Date.parse(j.verify?.startedAt ?? 0);
  const recoveredTo = pg?.last_archived_time ?? null;
  const jobErrors = Object.entries(j.jobs ?? {}).filter(([, x]) => x.lastError).map(([source, x]) => ({ at: x.lastAttemptAt, source, message: x.lastError }));
  const status = {
    version: 1,
    generatedAt: now.toISOString(),
    enabled: cfg.enabled,
    blockers: cfg.enabled ? blockers() : [],
    alertEmail: cfg.alertEmail || null,
    archive: pg && { mode: pg.mode, commandInstalled, lagSeconds: lag, lastArchivedAt: pg.last_archived_time, lastFailedAt: pg.last_failed_time, waitingFiles: pg.ready_count },
    wal: pg && disk && {
      bytes: Number(pg.wal_bytes ?? 0), queueBytes: pg.ready_count * WAL_SEGMENT, queueMaxBytes: cfg.walQueueMaxBytes,
      diskFreeBytes: disk.bavail * disk.bsize, diskTotalBytes: disk.blocks * disk.bsize,
    },
    walGapAt: j.walGapAt ?? null,
    repository: m.repository ? { ok: m.repository.ok, message: m.repository.message, checkedAt: m.repositoryAt, reachedAt: m.reachedAt ?? null } : null,
    connectionTest: j.jobs?.connection ? { ok: !j.jobs.connection.lastError, at: j.jobs.connection.lastAttemptAt, error: j.jobs.connection.lastError ?? null } : null,
    lastBackup: backups.at(-1) ?? null,
    lastFull: backups.filter((b) => b.type === 'full').at(-1) ?? null,
    backups: backups.slice(-40),
    recovery: { earliest: backups[0]?.finishedAt ?? null, latest: backups.length ? recoveredTo : null },
    verify: j.verify ? { ok: j.verify.ok, at: j.verify.at, label: j.verify.label, durationSeconds: j.verify.durationSeconds, recoveredTo: j.verify.recoveredTo, databases: j.verify.databases, tenants: j.verify.schemas?.length ?? 0, error: j.verify.error ?? null } : null,
    rpo: { targetSeconds: 60, currentSeconds: lag, worst24hSeconds: Object.values(m.lagByHour ?? {}).reduce((a, b) => Math.max(a, b), 0) || null },
    rto: { targetSeconds: 3600, measuredSeconds: j.verify?.ok ? j.verify.durationSeconds : null },
    tenants: tenants && {
      total: tenants.length,
      covered: backups.length && recoveredTo ? tenants.filter((t) => Date.parse(t.createdAt) <= Date.parse(recoveredTo)).length : 0,
      proven: tenants.filter((t) => verifiedSchemas.has(t.schema)).length,
      missing: j.verify?.ok ? tenants.filter((t) => Date.parse(t.createdAt) < verifyStart && !verifiedSchemas.has(t.schema)).map((t) => t.id) : [],
    },
    files: { configured: Boolean(cfg.files.dir || cfg.files.endpoint), checkedAt: f.checkedAt ?? null, lastCopyAt: f.lastCopyAt ?? null, count: f.count ?? 0, error: f.lastError ?? null },
    usage: cfg.enabled ? usageSummary({
      daily: m.cloudflare?.daily ?? m.daily ?? {},
      ops: m.cloudflare?.ops ?? { classA: ops(m).classA + ops(f).classA, classB: ops(m).classB + ops(f).classB },
      now, priceGbMonth: cfg.priceGbMonth, source: m.cloudflare ? 'cloudflare' : 'estimate',
    }) : null,
    expiry: j.expiry ?? null,
    jobs: Object.fromEntries(Object.entries(j.jobs ?? {}).map(([k, x]) => [k, { failures: x.failures, lastAttemptAt: x.lastAttemptAt, lastSuccessAt: x.lastSuccessAt ?? null, lastError: x.lastError ?? null }])),
    errors: [...(m.errors ?? []), ...jobErrors].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 10),
  };
  status.alerts = evaluateAlerts(status, now);
  save('status', status, 0o640);
  if (cfg.enabled && cfg.heartbeatUrl && !status.alerts.some((a) => a.level === 'critical')) {
    await fetch(cfg.heartbeatUrl, { signal: AbortSignal.timeout(10_000) }).catch(() => {});
  }
  return status;
}

// ---- restore ---------------------------------------------------------------------

const inside = (child, parent) => (path.resolve(child) + path.sep).startsWith(path.resolve(parent) + path.sep);
const systemId = async (dir) => /Database system identifier:\s+(\d+)/.exec(await asPg(path.join(cfg.pgBin, 'pg_controldata'), [dir]))?.[1];
const quoteTime = (t) => {
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) refuse(`not a time: ${t} (use e.g. 2027-01-31T14:05:00+01:00)`);
  return d.toISOString().replace('T', ' ').replace('Z', '+00');
};
const makeDir = (dir) => {
  mkdirSync(path.dirname(dir), { recursive: true }); // parents stay traversable, the directory itself is private
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.getuid() === 0) {
    const [uid, gid] = ['-u', '-g'].map((f) => Number(spawnSync('id', [f, cfg.pgUser], { encoding: 'utf8' }).stdout));
    chownSync(dir, uid, gid);
  }
};

function targetArgs({ time, set }) {
  return [...(set ? [`--set=${set}`] : []), ...(time ? ['--type=time', `--target=${quoteTime(time)}`, '--target-action=promote'] : [])];
}

/** Restore into `dir`, which can never be the live cluster and never archives. */
async function restoreIsolated(dir, target = {}) {
  if (!path.isAbsolute(dir)) refuse('--to must be an absolute path');
  if (inside(dir, cfg.pgData) || inside(cfg.pgData, dir)) refuse('refusing to restore over the live data directory');
  if (existsSync(dir) && readdirSync(dir).length) refuse(`${dir} is not empty`);
  const { backups } = await info();
  if (!backups.length) refuse('the repository holds no backup');
  for (const d of [dir, `${dir}.work`, `${dir}.work/lock`, `${dir}.work/spool`, `${dir}.work/tblspc`]) makeDir(d);
  const need = Math.max(...backups.map((b) => b.databaseBytes)) * 1.3;
  const s = statfsSync(dir);
  // Keep what the live cluster may still need if both are on one disk.
  if (s.bavail * s.bsize < need + 2 * 1024 ** 3) refuse('not enough free disk space for an isolated restore');
  // Own lock and spool: a restore must never make the live cluster's archiving wait.
  const own = [`--pg1-path=${dir}`, `--lock-path=${dir}.work/lock`, `--spool-path=${dir}.work/spool`];
  await pgbr([...own, '--archive-mode=off', `--tablespace-map-all=${dir}.work/tblspc`, ...targetArgs(target),
    `--recovery-option=restore_command=${WRAPPER} --stanza=${STANZA} ${own.join(' ')} archive-get %f "%p"`, 'restore']);
}

/** Start it on a private socket: no TCP, no archiving, none of the live server's settings. */
async function startIsolated(dir, port = 5499) {
  const conf = path.join(dir, 'isolated.conf');
  writeFileSync(conf, `listen_addresses = ''\nunix_socket_directories = '${dir}.work'\nport = ${port}\nhba_file = '${dir}/isolated_hba.conf'\nshared_buffers = 128MB\nhot_standby = off\nautovacuum = off\nlogging_collector = off\nmax_locks_per_transaction = 512\n`);
  writeFileSync(path.join(dir, 'isolated_hba.conf'), 'local all all peer\n');
  const o = `-c config_file=${conf} -c archive_mode=off -c shared_preload_libraries= -c listen_addresses= -c port=${port} -c unix_socket_directories=${dir}.work -c ssl=off`;
  const logTail = () => redact(readFileSync(`${dir}.work/postgres.log`, 'utf8').split('\n').filter((l) => /FATAL|ERROR|PANIC/.test(l) && !l.includes('not accepting connections')).slice(-3).join(' | '), env);
  try {
    await asPg(path.join(cfg.pgBin, 'pg_ctl'), ['-D', dir, '-l', `${dir}.work/postgres.log`, '-o', o, '-w', '-t', '3600', 'start']);
  } catch (err) {
    throw new Error(`the restored cluster did not start: ${existsSync(`${dir}.work/postgres.log`) ? logTail() : err.message}`);
  }
  const at = { socket: `${dir}.work`, port };
  // pg_ctl returns while WAL is still being replayed, and connections are refused until that ends.
  for (;;) {
    const answer = await psql('SELECT pg_is_in_recovery()', at).catch(() => null);
    if (answer?.trim() === 'f') return at;
    if (!existsSync(path.join(dir, 'postmaster.pid'))) throw new Error(`the restored cluster stopped during recovery: ${logTail()}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}
const stopIsolated = (dir) => asPg(path.join(cfg.pgBin, 'pg_ctl'), ['-D', dir, '-m', 'fast', '-w', 'stop']);
const removeIsolated = (dir) => { for (const d of [dir, `${dir}.work`]) rmSync(d, { recursive: true, force: true }); };

async function verify(state) {
  requireActive();
  const dir = path.join(cfg.workDir, 'verify');
  if (existsSync(path.join(dir, 'postmaster.pid'))) await stopIsolated(dir).catch(() => {});
  removeIsolated(dir);
  const startedAt = new Date();
  const label = (await info()).backups.at(-1)?.label ?? refuse('the repository holds no backup');
  try {
    const live = await json(TENANTS, { db: cfg.database });
    await restoreIsolated(dir);
    const at = await startIsolated(dir);
    // Restore + WAL replay until it accepts connections: the measured part of the RTO.
    const durationSeconds = Math.round((Date.now() - startedAt) / 1000);
    const databases = await json(`SELECT json_agg(datname ORDER BY datname) FROM pg_database WHERE datallowconn AND datname !~ '^template'`, at);
    const recoveredTo = /last completed transaction was at log time (.+)/.exec(readFileSync(`${dir}.work/postgres.log`, 'utf8').split('\n').reverse().find((l) => l.includes('last completed transaction')) ?? '')?.[1] ?? null;
    const restored = await json(TENANTS, { db: cfg.database, ...at });
    const schemas = restored.map((t) => t.schema);
    const missing = live.filter((t) => Date.parse(t.createdAt) < startedAt - 5 * 60_000 && !schemas.includes(t.schema));
    if (missing.length) throw new Error(`${missing.length} tenant schema(s) missing after the restore`);
    // Reads every row of the application database, so a damaged page or an unreadable table fails here.
    await asPg(path.join(cfg.pgBin, 'pg_dump'), ['-h', at.socket, '-p', String(at.port), '-Fc', '-Z0', '--no-sync', '-f', '/dev/null', cfg.database]);
    const { fileStore, filesConfigured } = await import('./files.mjs');
    let checkedFiles = null;
    if (filesConfigured(cfg)) checkedFiles = await fileStore(cfg, env).check();
    state.verify = { ok: true, at: new Date().toISOString(), startedAt: startedAt.toISOString(), label, durationSeconds, recoveredTo, databases: databases.length, schemas, files: checkedFiles };
  } catch (err) {
    // `label` of the last success is kept apart so expiry still knows what is proven.
    state.verify = { ...state.verify, ok: false, at: new Date().toISOString(), error: redact(err.message, env) };
    throw err;
  } finally {
    if (existsSync(path.join(dir, 'postmaster.pid'))) await stopIsolated(dir).catch(() => {});
    removeIsolated(dir);
  }
}

async function restoreProduction() {
  if (opt('--approve') !== STANZA) refuse(`this replaces the live cluster and EVERY database in it. Pass --approve ${STANZA} once the owner agreed`);
  requireActive();
  if (existsSync(path.join(cfg.pgData, 'postmaster.pid'))) refuse('PostgreSQL is running. Stop the applications, then the cluster, and run this again');
  const { backups } = await info();
  if (!backups.length) refuse('the repository holds no backup');
  let aside = null;
  if (existsSync(cfg.pgData) && readdirSync(cfg.pgData).length) {
    const repoIds = systemIds(await pgbr(['info', '--output=json']));
    const id = await systemId(cfg.pgData);
    if (!id || !repoIds.length) refuse('cannot tell whether this is the cluster of the backups');
    if (repoIds.includes(id)) {
      const v = load('jobs').verify;
      const fresh = v?.ok && v.label === backups.at(-1).label && Date.now() - Date.parse(v.at) < 2 * 3600_000;
      if (!fresh) refuse('no verified pre-restore backup: start PostgreSQL, run `backup` then `verify`, and restore within two hours');
    } // else: a freshly installed server's empty cluster; there is nothing of ours to protect
    aside = `${cfg.pgData}.before-restore-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    renameSync(cfg.pgData, aside); // kept, never deleted
  }
  makeDir(cfg.pgData);
  await pgbr([...targetArgs({ time: opt('--time'), set: opt('--set') }), `--recovery-option=restore_command=${WRAPPER} --stanza=${STANZA} archive-get %f "%p"`, 'restore']);
  log(`restored into ${cfg.pgData}${aside ? `; the previous cluster is kept in ${aside}` : ''}`);
  log('next: start PostgreSQL, check it, run files-restore, start the applications, then `backup full`');
}

async function tenantExport() {
  const from = opt('--from');
  const to = opt('--to');
  const tenant = opt('--tenant');
  if (!from || !to || !tenant) refuse('--from, --tenant and --to are required');
  if (inside(cfg.pgData, from)) refuse('--from must be an isolated restore, not the live cluster');
  const at = { socket: `${from}.work`, port: Number(opt('--port') ?? 5499) };
  const db = { db: cfg.database, ...at };
  const schemas = await json(`SELECT json_agg(s) FROM (
    SELECT schema_name s FROM control_plane.tenants WHERE id = :'t'
    UNION SELECT schema_name FROM control_plane.tenant_year_schemas WHERE tenant_id = :'t') x`, { ...db, vars: { t: tenant } });
  if (!schemas) refuse(`no tenant ${tenant} at that recovery point`);
  if (!schemas.every((s) => SCHEMA_NAME.test(s))) refuse('unexpected schema name');
  makeDir(to);
  const run = (tool, argv) => asPg(path.join(cfg.pgBin, tool), ['-h', at.socket, '-p', String(at.port), ...argv]);
  const dump = path.join(to, 'tenant.dump');
  await run('pg_dump', ['-Fc', '--no-owner', '--no-privileges', ...schemas.flatMap((s) => ['-n', `"${s}"`]), '-f', dump, cfg.database]);
  // The tenant's rows in the shared tables, for a person to compare; they are never loaded automatically.
  const tables = await json(`SELECT json_agg(DISTINCT c.table_name) FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
    WHERE c.table_schema = 'control_plane' AND c.column_name = 'tenant_id' AND t.table_type = 'BASE TABLE'`, db);
  for (const [table, column] of [['tenants', 'id'], ...(tables ?? []).map((t) => [t, 'tenant_id'])]) {
    if (!SCHEMA_NAME.test(table)) continue;
    const rows = await psql(`SELECT row_to_json(x) FROM control_plane."${table}" x WHERE "${column}"::text = :'t'`, { ...db, vars: { t: tenant } });
    writeFileSync(path.join(to, `control_plane.${table}.jsonl`), rows, { mode: 0o600 });
  }
  // Prove that the dump loads on its own and holds the same rows.
  const scratch = `check_${Date.now()}`;
  const counts = `SELECT coalesce(json_object_agg(format('%I.%I', schemaname, tablename), (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) c FROM %I.%I', schemaname, tablename), false, true, '')))[1]::text ORDER BY schemaname, tablename), '{}')
    FROM pg_tables WHERE schemaname = ANY (string_to_array(:'s', ','))`;
  await run('createdb', ['-T', 'template0', scratch]);
  try {
    await run('pg_restore', ['--exit-on-error', '--no-owner', '-d', scratch, dump]);
    const vars = { s: schemas.join(',') };
    const [a, b] = [await json(counts, { ...db, vars }), await json(counts, { ...at, db: scratch, vars })];
    if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error('the exported tenant does not match the restored one');
    log(`${schemas.join(', ')}: ${Object.keys(a).length} tables exported to ${dump}, load tested with identical row counts`);
  } finally {
    await run('dropdb', ['--if-exists', scratch]);
  }
}

// ---- deploy and activation ---------------------------------------------------------

async function deployPreflight() {
  if (process.env.SKIP_OFFSITE_BACKUP) return void log(`!! SKIPPED (${process.env.SKIP_OFFSITE_BACKUP}): this deploy has no confirmed off-site recovery point`);
  if (!cfg.enabled) return void log('off-site backup is not enabled: this deploy has no off-site recovery point (deploy/backup/README.md)');
  requireActive();
  const s = await monitor();
  const stop = s.alerts.filter((a) => a.level === 'critical' && !/^(usage_|files_)/.test(a.code));
  if (stop.length) refuse(`backups are not healthy:\n  - ${stop.map((a) => a.message).join('\n  - ')}`);
  log('off-site backup is healthy');
}

async function preMigration() {
  await deployPreflight();
  if (!cfg.enabled || process.env.SKIP_OFFSITE_BACKUP) return;
  const at = (await psql('SELECT clock_timestamp()')).trim();
  const wal = (await psql('SELECT pg_walfile_name(pg_switch_wal())')).trim();
  // A segment name orders by timeline then position, so >= means this one is off-site too.
  for (let i = 0; i < 180; i++) {
    const done = (await psql(`SELECT last_archived_wal >= :'w' FROM pg_stat_archiver`, { vars: { w: wal } })).trim();
    if (done === 't') return void log(`pre-migration recovery point is off-site. To return to it: restore --time "${at}"`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  refuse('the pre-migration recovery point did not reach the repository within 3 minutes');
}

function units() {
  const self = path.join(HERE, 'offsite-backup.mjs');
  const service = `[Unit]\nDescription=EduScola off-site backup (%i)\nAfter=network-online.target postgresql.service\nWants=network-online.target\n
[Service]\nType=oneshot\nExecStart=${process.execPath} ${self} %i\nNice=10\nIOSchedulingClass=best-effort\nIOSchedulingPriority=7\nTimeoutStartSec=6h\nPrivateTmp=yes\n`;
  const out = { 'eduscola-backup@.service': service };
  for (const name of TIMERS) out[`eduscola-backup@${name}.timer`] = `[Unit]\nDescription=EduScola off-site backup (${name}, every minute)\n\n[Timer]\nOnCalendar=minutely\nAccuracySec=5s\n\n[Install]\nWantedBy=timers.target\n`;
  return out;
}

async function setup() {
  const version = await exec('/usr/bin/pgbackrest', ['version']).then((r) => r.stdout, () => '');
  if (!versionAtLeast(version)) refuse(`pgBackRest 2.59.3 or later is required (found: ${version.trim() || 'none'}). Older versions can make weak encryption keys. See deploy/backup/README.md`);
  const plan = { [PGBR_CONF]: renderPgbackrestConf(cfg), [path.join(cfg.pgConfDir, 'eduscola-backup.conf')]: renderPostgresConf(cfg, WRAPPER) };
  for (const [name, text] of Object.entries(units())) plan[path.join(UNITS, name)] = text;
  if (!flag('--apply')) {
    for (const [file, text] of Object.entries(plan)) console.log(`# ${file}\n${text}`);
    const b = blockers();
    log(b.length ? `not ready to apply:\n  - ${b.join('\n  - ')}` : 'ready: run again with --apply');
    return;
  }
  requireActive();
  if (!existsSync(cfg.pgConfDir)) refuse(`${cfg.pgConfDir} does not exist`);
  const other = (await psql('SHOW archive_command').catch(() => '')).trim();
  if (other && other !== '(disabled)' && other !== '/bin/true' && !other.includes(WRAPPER)) refuse(`PostgreSQL already archives with another command: ${redact(other, env)}`);
  const gid = Number(spawnSync('id', ['-g', cfg.pgUser], { encoding: 'utf8' }).stdout);
  chownSync(ENV_FILE, 0, gid);
  chmodSync(ENV_FILE, 0o640);
  chmodSync(path.dirname(ENV_FILE), 0o755);
  for (const dir of ['/var/spool/pgbackrest', '/var/log/pgbackrest', cfg.workDir]) makeDir(dir);
  for (const dir of [path.dirname(WRAPPER), path.dirname(PGBR_CONF), UNITS]) mkdirSync(dir, { recursive: true });
  mkdirSync(path.join(STATE, 'requests'), { recursive: true, mode: 0o750 });
  copyFileSync(path.join(HERE, 'pgbackrest-env.sh'), WRAPPER);
  chmodSync(WRAPPER, 0o755);
  for (const [file, text] of Object.entries(plan)) {
    if (existsSync(file) && readFileSync(file, 'utf8') !== text && !readFileSync(file, 'utf8').includes('eduscola') && !readFileSync(file, 'utf8').includes('EduScola')) refuse(`${file} exists and is not ours`);
    writeFileSync(file, text, { mode: 0o644 });
  }
  log('configuration written. Nothing is uploaded until PostgreSQL is restarted. Next: restart PostgreSQL, run `init`, then enable the timers');
}

async function init() {
  requireActive();
  if ((await psql('SHOW archive_mode')).trim() !== 'on') refuse('archive_mode is off: restart PostgreSQL first');
  await pgbr(['stanza-create']);
  await pgbr(['check'], { timeout: 300_000 });
  log('repository created and WAL archiving checked');
  if (!(await info()).backups.length) await locked('jobs', async () => { if (!(await backup(load('jobs'), 'full'))) process.exitCode = 1; });
  log(`next: systemctl daemon-reload && systemctl enable --now ${TIMERS.map((t) => `eduscola-backup@${t}.timer`).join(' ')}`);
}

async function deactivate() {
  const file = path.join(cfg.pgConfDir, 'eduscola-backup.conf');
  if (!flag('--apply')) return void log(`would set archive_command to /bin/true in ${file}, reload PostgreSQL and stop the timers. Point-in-time recovery ends at that moment. Existing backups are kept. Run again with --apply`);
  writeFileSync(file, "# Off-site backup deactivated. With archive_mode still on, an empty command would keep WAL forever.\narchive_command = '/bin/true'\n");
  await psql('SELECT pg_reload_conf()');
  spawnSync('systemctl', ['disable', '--now', ...TIMERS.map((t) => `eduscola-backup@${t}.timer`)], { stdio: 'ignore' });
  log('archiving stopped. Now set OFFSITE_BACKUP_ENABLED=false; remove the conf.d file at the next PostgreSQL restart');
}

/** A job run by hand: alone, and failing loudly. */
async function manual(fn) {
  let ok = false;
  const ran = await locked('jobs', async () => { ok = await fn(load('jobs')); });
  if (!ran) refuse('another backup job is running');
  if (!ok) process.exitCode = 1;
}

const commands = {
  setup, init, preflight: deployPreflight, 'pre-migration': preMigration, jobs, files, deactivate, 'tenant-export': tenantExport, 'restore-production': restoreProduction,
  monitor: async () => { await monitor(); },
  status: async () => {
    const { alertEmail: _hidden, ...status } = await monitor();
    console.log(JSON.stringify(status, null, 2));
  },
  escrow: async () => {
    if (!env.PGBACKREST_REPO1_CIPHER_PASS) refuse('PGBACKREST_REPO1_CIPHER_PASS is not set');
    console.log(`Store off this server first: ${ENV_FILE}, and the application's DATA_ENCRYPTION_KEY and AUTH_SECRET.\nThen set OFFSITE_BACKUP_ESCROW_FINGERPRINT=${fingerprint()}`);
  },
  backup: () => {
    const type = args[1] ?? 'incr';
    if (!['full', 'incr'].includes(type)) refuse('backup type must be full or incr');
    return manual((state) => backup(state, type));
  },
  verify: () => manual((state) => runJob(state, 'verify', () => verify(state))),
  restore: async () => {
    requireActive();
    const dir = opt('--to') ?? refuse('--to is required');
    const t = Date.now();
    await restoreIsolated(dir, { time: opt('--time'), set: opt('--set') });
    log(`restored into ${dir}`);
    if (flag('--start')) {
      const at = await startIsolated(dir, Number(opt('--port') ?? 5499));
      log(`running, isolated, after ${Math.round((Date.now() - t) / 1000)} s: psql -h ${at.socket} -p ${at.port} (as ${cfg.pgUser})`);
    }
  },
  'restore-stop': async () => {
    const dir = opt('--to') ?? refuse('--to is required');
    if (inside(cfg.pgData, dir) || !existsSync(`${dir}.work`)) refuse(`${dir} is not an isolated restore`);
    if (existsSync(path.join(dir, 'postmaster.pid'))) await stopIsolated(dir);
    if (flag('--remove')) removeIsolated(dir);
  },
  'files-restore': async () => {
    requireActive();
    const dir = opt('--to') ?? refuse('--to is required');
    if (existsSync(dir) && readdirSync(dir).length) refuse(`${dir} is not empty`);
    const { fileStore } = await import('./files.mjs');
    const r = await fileStore(cfg, env).restore(dir, opt('--time') && new Date(quoteTime(opt('--time'))).toISOString());
    log(`${r.restored} file(s) restored into ${dir}`);
  },
};

const command = commands[args[0]];
if (!command) {
  console.error(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].split('\n').slice(2).map((l) => l.replace(/^ \* ?/, '')).join('\n'));
  process.exit(args[0] ? 2 : 0);
}
try {
  await command();
} catch (err) {
  console.error(`[offsite-backup] ${err instanceof Refusal ? 'REFUSED' : 'FAILED'}: ${redact(err.message, env)}`);
  process.exit(1);
}
