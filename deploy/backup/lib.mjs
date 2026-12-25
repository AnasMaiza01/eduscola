/**
 * Off-site backup: the decisions, without any I/O (tested by scripts/offsite-backup.test.mjs).
 * The commands that act on them are in offsite-backup.mjs.
 */

export const MIN_PGBACKREST = [2, 59, 3]; // first release that refuses to make weak encryption subkeys
export const STANZA = 'eduscola';
const MIB = 1024 ** 2;
const GIB = 1024 ** 3;
const GB = 1e9; // R2 bills decimal gigabytes
const HOUR = 3600_000;
const DAY = 24 * HOUR;

/** R2 Standard, checked 2026-12-25 (developers.cloudflare.com/r2/pricing). Account-wide, per month. */
export const FREE_TIER = { storageBytes: 10 * GB, classA: 1_000_000, classB: 10_000_000 };
const PRICE_CLASS_A = 4.5 / 1e6;
const PRICE_CLASS_B = 0.36 / 1e6;

/** `KEY=value` lines. No quoting and no expansion, so the shell wrapper and Node read the same thing. */
export function parseEnvFile(text) {
  const env = {};
  text.split('\n').forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const m = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (!m) throw new Error(`line ${i + 1} is not KEY=value`);
    if (!/^[A-Za-z0-9_\-+=:/.,@%]*$/.test(m[2])) throw new Error(`line ${i + 1}: ${m[1]} has a character that is not allowed (no spaces, quotes or $)`);
    env[m[1]] = m[2];
  });
  return env;
}

function int(env, key, fallback, min, max) {
  const n = env[key] ? Number(env[key]) : fallback;
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${key} must be a whole number between ${min} and ${max}`);
  return n;
}

export function readConfig(env) {
  const list = (key) => (env[key] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return {
    enabled: env.OFFSITE_BACKUP_ENABLED === 'true',
    pgUser: env.OFFSITE_BACKUP_PG_USER || 'postgres',
    pgData: env.OFFSITE_BACKUP_PG_DATA || '/var/lib/postgresql/16/eduscola',
    pgBin: env.OFFSITE_BACKUP_PG_BIN || '/usr/lib/postgresql/16/bin',
    pgSocket: env.OFFSITE_BACKUP_PG_SOCKET || '/var/run/postgresql',
    pgPort: int(env, 'OFFSITE_BACKUP_PG_PORT', 5433, 1, 65535),
    pgConfDir: env.OFFSITE_BACKUP_PG_CONF_DIR || '/etc/postgresql/16/eduscola/conf.d',
    database: env.OFFSITE_BACKUP_DATABASE || 'eduscola2_prod',
    workDir: env.OFFSITE_BACKUP_WORK_DIR || '/var/lib/eduscola-backup-restore',
    bucket: env.PGBACKREST_REPO1_S3_BUCKET || '',
    endpoint: env.PGBACKREST_REPO1_S3_ENDPOINT || '',
    caFile: env.OFFSITE_BACKUP_CA_FILE || '',
    retentionDays: int(env, 'OFFSITE_BACKUP_RETENTION_DAYS', 7, 7, 90),
    hour: int(env, 'OFFSITE_BACKUP_HOUR', 3, 0, 23),
    archiveTimeout: int(env, 'OFFSITE_BACKUP_ARCHIVE_TIMEOUT', 30, 10, 3600),
    walQueueMaxBytes: int(env, 'OFFSITE_BACKUP_WAL_QUEUE_MAX_GB', 20, 1, 1000) * GIB,
    processMax: int(env, 'OFFSITE_BACKUP_PROCESS_MAX', 2, 1, 16),
    alertEmail: env.OFFSITE_BACKUP_ALERT_EMAIL || '',
    heartbeatUrl: env.OFFSITE_BACKUP_HEARTBEAT_URL || '',
    priceGbMonth: Number(env.OFFSITE_BACKUP_PRICE_GB_MONTH || '0.0185'),
    files: {
      intervalMinutes: int(env, 'OFFSITE_BACKUP_FILES_INTERVAL_MINUTES', 5, 1, 1440),
      dirs: list('OFFSITE_BACKUP_FILES_DIRS'),
      endpoint: env.OFFSITE_BACKUP_FILES_ENDPOINT || '',
      buckets: list('OFFSITE_BACKUP_FILES_BUCKETS'),
      ignoredBuckets: list('OFFSITE_BACKUP_FILES_IGNORED_BUCKETS'),
      accessKey: env.OFFSITE_BACKUP_FILES_ACCESS_KEY || '',
      secretKey: env.OFFSITE_BACKUP_FILES_SECRET_KEY || '',
    },
    cloudflare: { accountId: env.OFFSITE_BACKUP_CF_ACCOUNT_ID || '', token: env.OFFSITE_BACKUP_CF_ANALYTICS_TOKEN || '' },
  };
}

/** What still forbids uploading. Empty = allowed. `fingerprint` is that of the configured cipher passphrase. */
export function activationBlockers(env, fingerprint) {
  const out = [];
  if (env.OFFSITE_BACKUP_ENABLED !== 'true') out.push('OFFSITE_BACKUP_ENABLED is not true');
  for (const key of ['PGBACKREST_REPO1_S3_BUCKET', 'PGBACKREST_REPO1_S3_ENDPOINT', 'PGBACKREST_REPO1_S3_KEY', 'PGBACKREST_REPO1_S3_KEY_SECRET', 'PGBACKREST_REPO1_CIPHER_PASS']) {
    if (!env[key]) out.push(`${key} is not set`);
  }
  if (/^https?:|\//.test(env.PGBACKREST_REPO1_S3_ENDPOINT ?? '')) out.push('PGBACKREST_REPO1_S3_ENDPOINT must be a host name, without https:// or a path');
  if (env.PGBACKREST_REPO1_CIPHER_PASS && env.PGBACKREST_REPO1_CIPHER_PASS.length < 40) out.push('PGBACKREST_REPO1_CIPHER_PASS is shorter than 40 characters');
  if (env.OFFSITE_BACKUP_RESIDENCY_CONFIRMED !== 'yes') out.push('OFFSITE_BACKUP_RESIDENCY_CONFIRMED is not yes (bucket location and every database in the cluster reviewed)');
  if (!fingerprint || env.OFFSITE_BACKUP_ESCROW_FINGERPRINT !== fingerprint) out.push('OFFSITE_BACKUP_ESCROW_FINGERPRINT does not match: store the recovery secrets off this server, then copy the fingerprint printed by `escrow`');
  if (env.EDUSCOLA_DEPLOYMENT === 'local' && env.OFFSITE_BACKUP_LOCAL_AUTHORIZED !== 'yes') out.push('this is a local installation: OFFSITE_BACKUP_LOCAL_AUTHORIZED is not yes (the school must authorize the upload)');
  return out;
}

export function versionAtLeast(text, min = MIN_PGBACKREST) {
  const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(text ?? '');
  if (!m) return false;
  const v = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
  for (let i = 0; i < 3; i++) if (v[i] !== min[i]) return v[i] > min[i];
  return true;
}

/** pgbackrest.conf. Holds no secret: those reach pgBackRest as PGBACKREST_* variables through the wrapper. */
export function renderPgbackrestConf(cfg) {
  return `# Written by deploy/backup/offsite-backup.mjs setup. Secrets are in /etc/eduscola-backup/backup.env.
[global]
repo1-type=s3
repo1-path=/pgbackrest
repo1-s3-region=auto
repo1-s3-uri-style=path
repo1-storage-verify-tls=y
${cfg.caFile ? `repo1-storage-ca-file=${cfg.caFile}\n` : ''}# R2 refuses a multipart upload whose parts differ in size. pgBackRest enlarges its parts after
# the 205th, so 16MiB keeps every file under 3.2GiB (PostgreSQL files stop at 1GiB) on equal parts.
repo1-storage-upload-chunk-size=16MiB
repo1-cipher-type=aes-256-cbc
repo1-bundle=y
repo1-block=y
repo1-retention-full-type=time
repo1-retention-full=${cfg.retentionDays}
# Expiry is a separate step: it is held while no recent backup has been proven restorable.
expire-auto=n
compress-type=zst
compress-level=6
process-max=${cfg.processMax}
start-fast=y
archive-async=y
spool-path=/var/spool/pgbackrest
# Last resort against a full disk: past this size WAL is dropped and a new backup is needed.
archive-push-queue-max=${cfg.walQueueMaxBytes / GIB}GiB
archive-push-batch-size=1GiB
archive-timeout=120
log-level-console=warn
log-level-file=info
log-path=/var/log/pgbackrest

[${STANZA}]
pg1-path=${cfg.pgData}
pg1-port=${cfg.pgPort}
pg1-socket-path=${cfg.pgSocket}
pg1-user=${cfg.pgUser}
`;
}

export function renderPostgresConf(cfg, wrapper) {
  return `# Written by deploy/backup/offsite-backup.mjs setup. archive_mode needs a PostgreSQL restart.
wal_level = replica
archive_mode = on
archive_timeout = ${cfg.archiveTimeout}
archive_command = '${wrapper} --stanza=${STANZA} archive-push %p'
`;
}

/** Backups from `pgbackrest info --output=json`, oldest first. */
export function parseInfo(json) {
  const stanza = (Array.isArray(json) ? json : []).find((s) => s.name === STANZA);
  const backups = (stanza?.backup ?? []).filter((b) => !b.error).map((b) => ({
    label: b.label,
    type: b.type,
    startedAt: new Date(b.timestamp.start * 1000).toISOString(),
    finishedAt: new Date(b.timestamp.stop * 1000).toISOString(),
    durationSeconds: b.timestamp.stop - b.timestamp.start,
    databaseBytes: b.info?.size ?? 0,
    repositoryBytes: b.info?.repository?.delta ?? 0,
  }));
  return { ok: stanza?.status?.code === 0, message: stanza?.status?.message ?? 'no stanza', backups };
}

/** The clusters the repository belongs to. Read from the text: these 64-bit numbers do not survive JSON.parse. */
export const systemIds = (infoText) => [...infoText.matchAll(/"system-id"\s*:\s*(\d+)/g)].map((m) => m[1]);

/** Minutes to wait after `failures` failures in a row: 5, 10, 20 … 240. */
export const retryDelayMs = (failures) => Math.min(5 * 2 ** (failures - 1), 240) * 60_000;

const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * The jobs that must run now, in order. Success times come from the repository, not from a
 * calendar, so a missed night runs at the next tick and two schedulers cannot double a backup.
 */
export function dueJobs({ cfg, state, backups, now }) {
  const t = now.getTime();
  const ready = (name) => {
    const job = state.jobs?.[name];
    return !job?.failures || t - Date.parse(job.lastAttemptAt) >= retryDelayMs(job.failures);
  };
  const out = [];
  const fulls = backups.filter((b) => b.type === 'full');
  const lastFull = fulls.at(-1);
  const last = backups.at(-1);
  const inWindow = now.getHours() >= cfg.hour;
  const gap = state.walGapAt && (!last || Date.parse(last.startedAt) <= Date.parse(state.walGapAt));
  if (ready('backup')) {
    // 6.5 days: a weekly backup that finished at 03:10 is due again at 03:00 a week later.
    if (!lastFull) out.push('full');
    else if (inWindow && t - Date.parse(lastFull.startedAt) >= 6.5 * DAY) out.push('full');
    else if (gap) out.push('incr');
    else if (inWindow && !sameDay(new Date(last.startedAt), now)) out.push('incr');
  }
  if (out.length === 0 && last && ready('verify')) {
    const verified = state.verify?.ok ? Date.parse(state.verify.at) : 0;
    if (!verified || (inWindow && t - verified >= 6.5 * DAY)) out.push('verify');
  }
  return out;
}

/**
 * May old backups be expired? pgBackRest keeps the newest full older than the retention and
 * everything after it. So the last proven backup survives exactly when its full is not older
 * than that one; otherwise expiry waits for a new successful restore test.
 */
export function expireAllowed({ backups, state, retentionDays, now }) {
  const label = state.verify?.ok ? state.verify.label : null;
  if (!label) return false;
  const full = backups.find((b) => b.label === label.slice(0, 16)); // an incremental's label starts with its full's
  if (!full) return false;
  const cutoff = now.getTime() - retentionDays * DAY;
  const keptFrom = backups.filter((b) => b.type === 'full' && Date.parse(b.finishedAt) <= cutoff).at(-1);
  return !keptFrom || Date.parse(full.startedAt) >= Date.parse(keptFrom.startedAt);
}

/** Seconds of committed work that exist only on this server right now (an upper bound). */
export function archiveLag(pg, archiveTimeout) {
  const now = Date.parse(pg.now);
  if (pg.ready_count > 0) return Math.max(0, Math.round((now - Date.parse(pg.oldest_ready)) / 1000)) + archiveTimeout;
  // Nothing waits: PostgreSQL closes the open segment at most archive_timeout after a write.
  if (!pg.last_archived_time) return null;
  return Math.min(archiveTimeout, Math.max(0, Math.round((now - Date.parse(pg.last_archived_time)) / 1000)));
}

const monthOf = (day) => day.slice(0, 7);

/** Month-to-date use and its projection. Storage is billed on the average of each day's peak. */
export function usageSummary({ daily, ops, now, priceGbMonth, source }) {
  const today = now.toISOString().slice(0, 10);
  const samples = Object.entries(daily).filter(([d]) => monthOf(d) === monthOf(today)).sort(([a], [b]) => a.localeCompare(b));
  const current = samples.at(-1)?.[1] ?? 0;
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const day = now.getUTCDate();
  const all = Object.entries(daily).sort(([a], [b]) => a.localeCompare(b)).slice(-8);
  const span = all.length > 1 ? (Date.parse(all.at(-1)[0]) - Date.parse(all[0][0])) / DAY : 0;
  const growthPerDay = span > 0 ? Math.round((all.at(-1)[1] - all[0][1]) / span) : null;
  const mean = samples.length ? samples.reduce((s, [, v]) => s + v, 0) / samples.length : 0;
  const elapsed = Math.max(day - 1 + now.getUTCHours() / 24, 1);
  const project = (n) => Math.round((n / elapsed) * daysInMonth);
  const classA = { used: ops.classA, projected: project(ops.classA) };
  const classB = { used: ops.classB, projected: project(ops.classB) };
  const over = (v, free) => Math.max(0, v - free);
  const cost =
    Math.ceil(over(mean, FREE_TIER.storageBytes) / GB) * priceGbMonth +
    over(classA.projected, FREE_TIER.classA) * PRICE_CLASS_A +
    over(classB.projected, FREE_TIER.classB) * PRICE_CLASS_B;
  const metric = (used, projected, limit) => ({ used, projected, limit, percent: Math.round((Math.max(used, projected) / limit) * 1000) / 10 });
  return {
    source, // 'cloudflare' = the whole account, measured; 'estimate' = this server's own requests only
    storage: { ...metric(current, Math.max(current, current + (growthPerDay ?? 0) * (daysInMonth - day)), FREE_TIER.storageBytes), growthBytesPerDay: growthPerDay },
    classA: metric(classA.used, classA.projected, FREE_TIER.classA),
    classB: metric(classB.used, classB.projected, FREE_TIER.classB),
    estimatedMonthlyCostUsd: Math.round(cost * 100) / 100,
  };
}

const age = (now, iso) => (iso ? now.getTime() - Date.parse(iso) : Infinity);

/** Everything wrong now. `level`: warning | critical. */
export function evaluateAlerts(s, now) {
  const out = [];
  const add = (level, code, message) => out.push({ level, code, message });
  if (!s.enabled) {
    if (s.archive?.commandInstalled) add('critical', 'disabled_but_archiving', 'Backups are disabled but PostgreSQL still tries to archive: WAL is piling up. Run `deactivate`.');
    return out;
  }
  if (s.blockers?.length) add('critical', 'not_authorized', `Uploads are blocked: ${s.blockers.join('; ')}`);
  const a = s.archive;
  if (!a) add('critical', 'postgres_unreachable', 'The backup agent cannot query PostgreSQL.');
  else {
    if (a.mode !== 'on' || !a.commandInstalled) add('critical', 'archiving_off', 'PostgreSQL is not archiving its WAL: only the last backup could be restored.');
    if (a.lagSeconds > 900) add('critical', 'archive_lag', `WAL has been waiting ${Math.round(a.lagSeconds / 60)} min to leave this server.`);
    else if (a.lagSeconds > 180) add('warning', 'archive_lag', `WAL has been waiting ${Math.round(a.lagSeconds / 60)} min to leave this server.`);
    if (s.wal) {
      const share = s.wal.queueBytes / s.wal.queueMaxBytes;
      if (share >= 0.8) add('critical', 'wal_queue', `The WAL queue is at ${Math.round(share * 100)}% of its limit; past it WAL is dropped to keep PostgreSQL running.`);
      else if (share >= 0.4) add('warning', 'wal_queue', `The WAL queue is at ${Math.round(share * 100)}% of its limit.`);
      const free = s.wal.diskFreeBytes / s.wal.diskTotalBytes;
      if (free < 0.08) add('critical', 'disk', `Only ${Math.round(free * 100)}% of the database disk is free.`);
      else if (free < 0.15) add('warning', 'disk', `Only ${Math.round(free * 100)}% of the database disk is free.`);
      if (s.wal.diskFreeBytes < (s.wal.queueMaxBytes - s.wal.queueBytes) * 1.2) add('critical', 'queue_exceeds_disk', 'The WAL queue limit is larger than the free disk space: an R2 outage could fill the disk. Lower OFFSITE_BACKUP_WAL_QUEUE_MAX_GB.');
    }
  }
  if (s.foreignDatabases?.length) add('critical', 'cluster_shared', `The backed-up cluster holds ${s.foreignDatabases.length} database(s) of other applications: ${s.foreignDatabases.join(', ')}.`);
  if (s.walGapAt) add('critical', 'wal_gap', `WAL was dropped at ${s.walGapAt}: no recovery point exists between then and the next backup.`);
  if (s.repository && !s.repository.ok) add('critical', 'repository', `The backup repository is not healthy: ${s.repository.message}`);
  if (age(now, s.lastBackup?.finishedAt) > 30 * HOUR) add('critical', 'backup_stale', 'No backup has finished in the last 30 hours.');
  if (age(now, s.lastFull?.finishedAt) > 8 * DAY) add('warning', 'full_stale', 'No full backup has finished in the last 8 days.');
  if (s.verify && !s.verify.ok) add('critical', 'verify_failed', `The last restore test failed: ${s.verify.error}`);
  else if (age(now, s.verify?.at) > 8 * DAY) add('warning', 'verify_stale', 'No restore test has succeeded in the last 8 days.');
  if (s.expiry?.held) add('warning', 'expiry_held', 'Old backups are kept past the retention because no recent backup has been proven restorable; storage will grow.');
  if (s.tenants?.missing?.length) add('critical', 'tenant_missing', `${s.tenants.missing.length} tenant schema(s) were missing from the last restore test.`);
  if (!s.files?.configured) add('warning', 'files_not_configured', 'Uploaded files are not backed up: OFFSITE_BACKUP_FILES_* is not set.');
  else {
    const late = age(now, s.files.checkedAt);
    const every = s.files.intervalMinutes * 60_000;
    if (late > Math.max(12 * every, HOUR)) add('critical', 'files_stale', 'Uploaded files have not been copied for over an hour.');
    else if (late > 3 * every + 60_000) add('warning', 'files_stale', 'The last copies of uploaded files were missed.');
    if (s.files.shrunk) add('critical', 'files_shrunk', `The stored files went from ${s.files.shrunk.from} to ${s.files.shrunk.to} at once. Nothing is expired until this is confirmed with \`files-accept\`; earlier files can be restored.`);
    if (s.files.unregistered?.length) add('critical', 'files_unregistered', `The application stores files in places the backup leaves out: ${s.files.unregistered.join(', ')}. Add them to OFFSITE_BACKUP_FILES_BUCKETS or OFFSITE_BACKUP_FILES_DIRS.`);
    if (s.files.stray?.length) add('warning', 'files_stray', `The application wrote files in its own release folder. They are in no backup and the next deployment leaves them behind: ${s.files.stray.slice(0, 3).join(', ')}${s.files.stray.length > 3 ? '…' : ''}.`);
    if (s.files.uncovered?.length) add('warning', 'files_uncovered', `Object storage has buckets that are not backed up: ${s.files.uncovered.join(', ')}.`);
  }
  for (const [name, job] of Object.entries(s.jobs ?? {})) {
    if (job.failures >= 2 && name !== 'verify') add('warning', `job_${name}`, `${name} has failed ${job.failures} times in a row: ${job.lastError}`);
  }
  for (const [key, label] of [['storage', 'storage'], ['classA', 'Class A requests'], ['classB', 'Class B requests']]) {
    const u = s.usage?.[key];
    if (!u) continue;
    if (u.percent >= 90) add('critical', `usage_${key}`, `R2 ${label}: ${u.percent}% of the free tier.`);
    else if (u.percent >= 80) add('warning', `usage_${key}`, `R2 ${label}: ${u.percent}% of the free tier.`);
  }
  return out;
}

/** Remove every configured secret, then anything that looks like one, from text shown to people. */
export function redact(text, env) {
  let out = String(text ?? '');
  for (const [key, value] of Object.entries(env)) {
    if (/KEY|SECRET|PASS|TOKEN|HEARTBEAT/.test(key) && value.length >= 6) out = out.split(value).join('***');
  }
  return out
    .replace(/:\/\/[^\s/@]+@/g, '://***@')
    .replace(/((?:cipher-pass|key-secret|s3-key|password|token|signature|credential)\s*[=:]\s*)\S+/gi, '$1***')
    .slice(0, 600);
}

/** The manifests that together hold the files as they were at `time` (the newest before, the first after). */
export function manifestsFor(names, time) {
  const at = (n) => Date.parse(n.replace(/^.*\//, '').replace('.enc', '').replace(/_/g, ':'));
  const sorted = [...names].sort((a, b) => at(a) - at(b));
  if (!time) return { before: null, after: sorted.at(-1) ?? null };
  const t = Date.parse(time);
  return { before: sorted.filter((n) => at(n) < t).at(-1) ?? null, after: sorted.find((n) => at(n) >= t) ?? null };
}

/**
 * Merge the two: a file changed or removed just after `time` comes from the snapshot before it. A file first
 * seen after `time` is included even if its date is later: it may have existed and been overwritten since.
 * One file too many can be ignored; a missing one would go unnoticed.
 */
export function filesAt(before, after, time) {
  const files = new Map((before?.files ?? []).map((f) => [f.key, f]));
  for (const f of after?.files ?? []) {
    if (!time || !files.has(f.key) || Date.parse(f.modifiedAt) <= Date.parse(time)) files.set(f.key, f);
  }
  return [...files.values()];
}

/** Snapshots to delete: those older than the oldest recovery point, always keeping the newest of them. */
export function expiredManifests(names, oldestNeeded) {
  const { before } = manifestsFor(names, oldestNeeded);
  return before ? names.filter((n) => n < before) : [];
}

/** Half of the files gone at once is more often an accident than a clean-up. */
export const shrunk = (before, after) => before >= 20 && after < before / 2;

/** Databases of the cluster that are not EduScola's. A backup of the cluster would take them along. */
export const foreignDatabases = (names, database) => names.filter((n) => n !== database && n !== 'postgres' && !n.startsWith(`${database}_moved_`));

export const SCHEMA_NAME = /^[a-z_][a-z0-9_]{0,62}$/;
export { MIB, GIB, DAY, HOUR };
