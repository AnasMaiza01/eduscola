import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  activationBlockers, archiveLag, dueJobs, evaluateAlerts, expireAllowed, expiredManifests, filesAt, foreignDatabases, manifestsFor, parseEnvFile,
  readConfig, redact, renderPgbackrestConf, renderPostgresConf, retryDelayMs, shrunk, systemIds, usageSummary, versionAtLeast,
} from '../deploy/backup/lib.mjs';

const H = 3600_000;
const D = 24 * H;
const now = new Date('2027-03-10T04:00:00');
const ago = (ms) => new Date(now.getTime() - ms).toISOString();
const bk = (label, type, ms) => ({ label, type, startedAt: ago(ms), finishedAt: ago(ms) });
const cfg = readConfig({});

test('off by default, and nothing half-configured may upload', () => {
  assert.equal(cfg.enabled, false);
  const ok = {
    OFFSITE_BACKUP_ENABLED: 'true', OFFSITE_BACKUP_RESIDENCY_CONFIRMED: 'yes', OFFSITE_BACKUP_ESCROW_FINGERPRINT: 'f',
    PGBACKREST_REPO1_S3_BUCKET: 'b', PGBACKREST_REPO1_S3_ENDPOINT: 'x.eu.r2.cloudflarestorage.com', PGBACKREST_REPO1_S3_KEY: 'k',
    PGBACKREST_REPO1_S3_KEY_SECRET: 's', PGBACKREST_REPO1_CIPHER_PASS: 'p'.repeat(48),
  };
  assert.deepEqual(activationBlockers(ok, 'f'), []);
  for (const key of Object.keys(ok)) assert.equal(activationBlockers({ ...ok, [key]: '' }, 'f').length > 0, true, key);
  assert.equal(activationBlockers(ok, 'other').length, 1);
  assert.equal(activationBlockers({ ...ok, EDUSCOLA_DEPLOYMENT: 'local' }, 'f').length, 1);
});

test('the env file is plain KEY=value: what a shell would expand is refused', () => {
  assert.deepEqual(parseEnvFile('# c\n\nA=1\nB=x/y=\n'), { A: '1', B: 'x/y=' });
  for (const bad of ['A=$(id)', 'A=`id`', 'A="x"', 'A=a b', 'A=a;b', 'export A=1']) assert.throws(() => parseEnvFile(bad), bad);
});

test('pgBackRest older than 2.59.3 is refused', () => {
  assert.equal(versionAtLeast('pgBackRest 2.50'), false);
  assert.equal(versionAtLeast('pgBackRest 2.59.2'), false);
  assert.equal(versionAtLeast('pgBackRest 2.59.3'), true);
  assert.equal(versionAtLeast('pgBackRest 2.60.2'), true);
  assert.equal(versionAtLeast(''), false);
});

test('generated configuration: TLS checked, encrypted, bounded queue, no secret', () => {
  const text = renderPgbackrestConf(cfg);
  for (const line of ['repo1-storage-verify-tls=y', 'repo1-cipher-type=aes-256-cbc', 'expire-auto=n', 'compress-type=zst', 'archive-push-queue-max=20GiB', 'repo1-s3-region=auto']) assert.match(text, new RegExp(`^${line}$`, 'm'));
  assert.doesNotMatch(text, /key|cipher-pass/i);
  assert.match(renderPostgresConf(cfg, '/w/pgbackrest'), /archive_timeout = 30/);
  assert.throws(() => readConfig({ OFFSITE_BACKUP_RETENTION_DAYS: '3' }));
});

test('schedule: weekly full, daily incremental, weekly restore test, never twice', () => {
  const state = { verify: { ok: true, at: ago(D) } };
  const due = (backups, s = state, at = now) => dueJobs({ cfg, state: s, backups, now: at });
  assert.deepEqual(due([]), ['full']);
  assert.deepEqual(due([bk('a', 'full', 2 * D)]), ['incr']);
  assert.deepEqual(due([bk('a', 'full', 2 * D), bk('b', 'incr', H / 2)]), []);
  assert.deepEqual(due([bk('a', 'full', 7 * D), bk('b', 'incr', D)]), ['full']);
  assert.deepEqual(due([bk('a', 'full', 2 * D)], state, new Date('2027-03-10T01:00:00')), [], 'waits for the night window');
  assert.deepEqual(due([bk('a', 'full', H / 2)], { verify: { ok: true, at: ago(7 * D) } }), ['verify']);
  assert.deepEqual(due([bk('a', 'full', H)], { ...state, walGapAt: ago(H / 2) }), ['incr'], 'dropped WAL needs a backup at once');
});

test('cluster identifiers keep all 64 bits', () => {
  assert.deepEqual(systemIds('[{"db":[{"id":1,"system-id":7587654321098765433}]}]'), ['7587654321098765433']);
});

test('retries back off, up to four hours', () => {
  assert.deepEqual([1, 2, 3, 9].map(retryDelayMs), [5, 10, 20, 240].map((m) => m * 60_000));
  const failed = (ms) => ({ jobs: { backup: { failures: 2, lastAttemptAt: ago(ms) } } });
  assert.deepEqual(dueJobs({ cfg, state: failed(5 * 60_000), backups: [], now }), []);
  assert.deepEqual(dueJobs({ cfg, state: failed(11 * 60_000), backups: [], now }), ['full']);
});

test('expiry never removes the last backup proven restorable', () => {
  const backups = [bk('20270218-030000F', 'full', 20 * D), bk('20270225-030000F', 'full', 13 * D), bk('20270304-030000F', 'full', 6 * D)];
  const allowed = (verify) => expireAllowed({ backups, state: { verify }, retentionDays: 7, now });
  assert.equal(allowed(undefined), false);
  assert.equal(allowed({ ok: true, label: '20270218-030000F' }), false);
  assert.equal(allowed({ ok: true, label: '20270225-030000F_20270226-030000I' }), true);
  assert.equal(allowed({ ok: false, label: '20270304-030000F' }), false);
});

test('archive lag: age of the oldest waiting file, else at most archive_timeout', () => {
  const pg = { now: '2027-01-01T00:10:00Z', ready_count: 0, last_archived_time: '2027-01-01T00:00:00Z' };
  assert.equal(archiveLag(pg, 30), 30, 'an idle server is not late');
  assert.equal(archiveLag({ ...pg, ready_count: 2, oldest_ready: '2027-01-01T00:05:00Z' }, 30), 330);
  assert.equal(archiveLag({ ...pg, last_archived_time: null }, 30), null);
});

const healthy = () => ({
  enabled: true, blockers: [], archive: { mode: 'on', commandInstalled: true, lagSeconds: 20 },
  wal: { queueBytes: 0, queueMaxBytes: 20e9, diskFreeBytes: 300e9, diskTotalBytes: 480e9 },
  repository: { ok: true }, lastBackup: { finishedAt: ago(H) }, lastFull: { finishedAt: ago(D) }, verify: { ok: true, at: ago(D) },
  tenants: { missing: [] }, files: { configured: true, intervalMinutes: 5, checkedAt: ago(60_000) }, jobs: {}, usage: null,
});
const codes = (change) => evaluateAlerts({ ...healthy(), ...change }, now).map((a) => `${a.level}:${a.code}`);

test('alerts', () => {
  assert.deepEqual(codes({}), []);
  assert.deepEqual(codes({ archive: null }), ['critical:postgres_unreachable']);
  assert.deepEqual(codes({ archive: { mode: 'on', commandInstalled: true, lagSeconds: 1000 } }), ['critical:archive_lag']);
  assert.deepEqual(codes({ wal: { queueBytes: 9e9, queueMaxBytes: 20e9, diskFreeBytes: 300e9, diskTotalBytes: 480e9 } }), ['warning:wal_queue']);
  assert.deepEqual(codes({ wal: { queueBytes: 17e9, queueMaxBytes: 20e9, diskFreeBytes: 30e9, diskTotalBytes: 480e9 } }), ['critical:wal_queue', 'critical:disk']);
  assert.deepEqual(codes({ wal: { queueBytes: 0, queueMaxBytes: 20e9, diskFreeBytes: 20e9, diskTotalBytes: 100e9 } }), ['critical:queue_exceeds_disk']);
  assert.deepEqual(codes({ lastBackup: { finishedAt: ago(31 * H) } }), ['critical:backup_stale']);
  assert.deepEqual(codes({ verify: { ok: false, at: ago(H), error: 'x' } }), ['critical:verify_failed']);
  assert.deepEqual(codes({ walGapAt: ago(H) }), ['critical:wal_gap']);
  assert.deepEqual(codes({ enabled: false, archive: { commandInstalled: true } }), ['critical:disabled_but_archiving']);
  assert.deepEqual(codes({ enabled: false, archive: { commandInstalled: false } }), []);
});

test('stored files: late copies, mass deletion and unlisted buckets are reported', () => {
  const files = (change) => codes({ files: { configured: true, intervalMinutes: 5, checkedAt: ago(60_000), ...change } });
  assert.deepEqual(files({}), []);
  assert.deepEqual(files({ checkedAt: ago(20 * 60_000) }), ['warning:files_stale']);
  assert.deepEqual(files({ checkedAt: ago(61 * 60_000) }), ['critical:files_stale']);
  assert.deepEqual(files({ intervalMinutes: 60, checkedAt: ago(61 * 60_000) }), []);
  assert.deepEqual(files({ shrunk: { from: 100, to: 3 }, uncovered: ['other'] }), ['critical:files_shrunk', 'warning:files_uncovered']);
  assert.deepEqual(files({ unregistered: ['/srv/plugin-assets'], stray: ['uploads/logo.png'] }), ['critical:files_unregistered', 'warning:files_stray']);
  assert.deepEqual([shrunk(100, 49), shrunk(100, 50), shrunk(10, 0)], [true, false, false]);
});

test('a cluster shared with other applications is reported', () => {
  assert.deepEqual(foreignDatabases(['eduscola2_prod', 'postgres', 'eduscola2_prod_moved_2027', 'finance'], 'eduscola2_prod'), ['finance']);
  assert.deepEqual(codes({ foreignDatabases: ['finance'] }), ['critical:cluster_shared']);
});

test('free tier: warning at 80 %, critical at 90 %, cost beyond it', () => {
  const usage = (gb, classA) => usageSummary({ daily: { '2027-03-09': gb * 1e9, '2027-03-10': gb * 1e9 }, ops: { classA, classB: 0 }, now: new Date('2027-03-10T00:00:00Z'), priceGbMonth: 0.0185, source: 'estimate' });
  assert.deepEqual(codes({ usage: usage(7.9, 0) }), []);
  assert.deepEqual(codes({ usage: usage(8.1, 0) }), ['warning:usage_storage']);
  assert.deepEqual(codes({ usage: usage(9.1, 0) }), ['critical:usage_storage']);
  assert.equal(usage(9.1, 0).estimatedMonthlyCostUsd, 0);
  assert.equal(usage(14.2, 0).estimatedMonthlyCostUsd, 0.09, 'whole gigabytes over 10');
  // 9 of 31 days gone: 300,000 requests become over a million by the end of the month.
  assert.deepEqual(codes({ usage: usage(1, 300_000) }), ['critical:usage_classA']);
});

test('secrets never reach a message', () => {
  const env = { PGBACKREST_REPO1_S3_KEY_SECRET: 'abc123secret', PGBACKREST_REPO1_CIPHER_PASS: 'passphrase', OFFSITE_BACKUP_HOUR: '3' };
  const out = redact('failed abc123secret passphrase postgres://u:pw@h/db token=xyz at 3', env);
  for (const s of ['abc123secret', 'passphrase', 'pw@', 'xyz']) assert.equal(out.includes(s), false, s);
  assert.match(out, /at 3$/);
});

test('files as of a moment: before it from the older list, never a later version', () => {
  const name = (t) => `files/snapshots/${t.replace(/:/g, '_')}.enc`;
  const names = ['2027-01-01T10:00:00.000Z', '2027-01-01T11:00:00.000Z', '2027-01-01T12:00:00.000Z'].map(name);
  assert.deepEqual(manifestsFor(names, '2027-01-01T11:30:00Z'), { before: names[1], after: names[2] });
  assert.deepEqual(manifestsFor(names), { before: null, after: names[2] });
  const T = '2027-01-01T11:30:00Z';
  const f = (key, blob, modifiedAt) => ({ key, blob, modifiedAt });
  const files = filesAt({ files: [f('a', 'a1', '2027-01-01T10:30:00Z'), f('gone', 'g', '2027-01-01T10:00:00Z')] }, { files: [f('a', 'a2', '2027-01-01T11:45:00Z'), f('new', 'n', '2027-01-01T11:20:00Z'), f('unsure', 'u', '2027-01-01T11:50:00Z')] }, T);
  assert.deepEqual(files.map((x) => x.blob).sort(), ['a1', 'g', 'n', 'u'], 'a file that may have existed is never left out');
  assert.deepEqual(expiredManifests(names, T), [names[0]], 'the last snapshot before the oldest recovery point stays');
});
