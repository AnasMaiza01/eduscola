import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
import {
  assertLocalCoreConfig,
  deploymentMode,
  jobWorkerStatus,
  loadDotenv,
  pluginPackagePayload,
  publicAppBaseUrl,
  signStoredFileToken,
  verifyPluginPackage,
  verifyStoredFileToken,
} from '@eduscola/bus';
import { FileJobQueue } from '../jobs/file-job-queue';
import { deleteFile, downloadFile, storageDriverName, uploadFile } from '../lib/storage';
import { assertStorageKey } from '../lib/storage-key';

const KEYS = [
  'EDUSCOLA_DEPLOYMENT',
  'DATABASE_URL',
  'AUTH_SECRET',
  'DATA_ENCRYPTION_KEY',
  'ENCRYPTION_AT_REST',
  'LOCAL_DATA_DIR',
  'LOCAL_FILES_DIR',
  'EDUSCOLA_INSTALL_DIR',
  'LOCAL_SUBSCRIPTION_TIER',
  'PUBLIC_APP_URL',
  'STORAGE_DRIVER',
  'MINIO_ENDPOINT',
  'MINIO_ACCESS_KEY',
  'MINIO_SECRET_KEY',
  'MINIO_BUCKET',
] as const;

function snapshot(): Record<string, string | undefined> {
  return Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
}

function restore(saved: Record<string, string | undefined>): void {
  for (const key of KEYS) {
    const value = saved[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

test('deployment mode defaults to cloud and rejects an unknown value', () => {
  const saved = snapshot();
  try {
    delete process.env.EDUSCOLA_DEPLOYMENT;
    assert.equal(deploymentMode(), 'cloud');
    process.env.EDUSCOLA_DEPLOYMENT = 'LOCAL';
    assert.equal(deploymentMode(), 'local');
    process.env.EDUSCOLA_DEPLOYMENT = 'hosted';
    assert.throws(() => deploymentMode(), /EDUSCOLA_DEPLOYMENT/);
  } finally {
    restore(saved);
  }
});

test('local config refuses a missing secret, a short key, the production database, and data inside the install directory', () => {
  const saved = snapshot();
  try {
    process.env.EDUSCOLA_DEPLOYMENT = 'local';
    delete process.env.DATABASE_URL;
    process.env.AUTH_SECRET = 'x'.repeat(32);
    process.env.DATA_ENCRYPTION_KEY = 'k'.repeat(32);
    process.env.LOCAL_DATA_DIR = '/tmp/eduscola-local-data';
    delete process.env.EDUSCOLA_INSTALL_DIR;
    assert.throws(() => assertLocalCoreConfig(), /DATABASE_URL/);

    process.env.DATABASE_URL = 'postgres://eduscola_local:secret@127.0.0.1:5432/eduscola_local';
    process.env.AUTH_SECRET = 'short';
    assert.throws(() => assertLocalCoreConfig(), /AUTH_SECRET/);

    process.env.AUTH_SECRET = 'x'.repeat(32);
    process.env.DATA_ENCRYPTION_KEY = 'short';
    assert.throws(() => assertLocalCoreConfig(), /DATA_ENCRYPTION_KEY/);

    process.env.DATA_ENCRYPTION_KEY = 'k'.repeat(32);
    process.env.DATABASE_URL = 'postgres://eduscola_local:secret@127.0.0.1:5432/eduscola2_prod';
    assert.throws(() => assertLocalCoreConfig(), /eduscola2_prod/);

    process.env.DATABASE_URL = 'postgres://eduscola_local:secret@127.0.0.1:5432/eduscola_local';
    process.env.EDUSCOLA_INSTALL_DIR = '/opt/eduscola';
    process.env.LOCAL_DATA_DIR = '/opt/eduscola/data';
    assert.throws(() => assertLocalCoreConfig(), /outside EDUSCOLA_INSTALL_DIR/);

    process.env.LOCAL_DATA_DIR = '/var/lib/eduscola';
    delete process.env.ENCRYPTION_AT_REST;
    assertLocalCoreConfig();
    assert.equal(process.env.ENCRYPTION_AT_REST, 'true');
  } finally {
    restore(saved);
  }
});

test('local public URL does not fall back to the hosted address', () => {
  const saved = snapshot();
  try {
    delete process.env.PUBLIC_APP_URL;
    delete process.env.EDUSCOLA_DEPLOYMENT;
    assert.equal(publicAppBaseUrl('http://144.91.111.53:5180'), 'http://144.91.111.53:5180');
    process.env.EDUSCOLA_DEPLOYMENT = 'local';
    assert.equal(publicAppBaseUrl('http://144.91.111.53:5180'), 'http://127.0.0.1:5180');
    process.env.PUBLIC_APP_URL = 'http://school.example:8080/';
    assert.equal(publicAppBaseUrl('http://144.91.111.53:5180'), 'http://school.example:8080');
  } finally {
    restore(saved);
  }
});

test('file tokens bind one key and expire', () => {
  const secret = 'token-secret-token-secret-token-32';
  const token = signStoredFileToken('school_a/notes.txt', 2_000_000_000, secret);
  assert.equal(verifyStoredFileToken(token, secret, 1_900_000_000), 'school_a/notes.txt');
  assert.equal(verifyStoredFileToken(token, secret, 2_000_000_001), null);
  assert.equal(verifyStoredFileToken(token, 'other-secret-other-secret-other', 1_900_000_000), null);
  assert.equal(verifyStoredFileToken(`${token.slice(0, -2)}aa`, secret, 1_900_000_000), null);
});

test('storage keys are tenant scoped and cannot escape the root', () => {
  assert.equal(assertStorageKey('school_a/pdf/a.pdf'), 'school_a/pdf/a.pdf');
  for (const bad of ['../etc/passwd', 'school_a/../../etc/passwd', '/etc/passwd', 'school_a', 'Bad/file', 'school_a/../x']) {
    assert.throws(() => assertStorageKey(bad), /storage key|invalid/, bad);
  }
});

test('local filesystem storage isolates tenants and is not world-readable', async () => {
  const saved = snapshot();
  const dir = mkdtempSync(join(tmpdir(), 'eduscola-files-'));
  try {
    process.env.EDUSCOLA_DEPLOYMENT = 'local';
    process.env.STORAGE_DRIVER = 'local';
    process.env.LOCAL_DATA_DIR = dir;
    process.env.AUTH_SECRET = 'x'.repeat(32);
    delete process.env.LOCAL_FILES_DIR;
    await uploadFile('school_a/notes.txt', Buffer.from('alpha'), 'text/plain');
    await uploadFile('school_b/notes.txt', Buffer.from('beta'), 'text/plain');
    assert.equal((await downloadFile('school_a/notes.txt')).toString(), 'alpha');
    assert.equal((await downloadFile('school_b/notes.txt')).toString(), 'beta');
    const mode = statSync(join(dir, 'files', 'school_a', 'notes.txt')).mode;
    assert.equal(mode & 0o007, 0);
    await deleteFile('school_a/notes.txt');
    await assert.rejects(() => downloadFile('school_a/notes.txt'));
    assert.equal((await downloadFile('school_b/notes.txt')).toString(), 'beta');
    await assert.rejects(() => uploadFile('school_a/../../school_b/notes.txt', Buffer.from('nope'), 'text/plain'));
  } finally {
    restore(saved);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('storage driver follows the deployment unless STORAGE_DRIVER forces it', () => {
  const saved = snapshot();
  try {
    delete process.env.STORAGE_DRIVER;
    delete process.env.EDUSCOLA_DEPLOYMENT;
    delete process.env.MINIO_ENDPOINT;
    delete process.env.MINIO_ACCESS_KEY;
    delete process.env.MINIO_SECRET_KEY;
    assert.equal(storageDriverName(), 'none');
    process.env.MINIO_ENDPOINT = 'http://127.0.0.1:9000';
    process.env.MINIO_ACCESS_KEY = 'key';
    process.env.MINIO_SECRET_KEY = 'secret';
    assert.equal(storageDriverName(), 's3');
    process.env.EDUSCOLA_DEPLOYMENT = 'local';
    assert.equal(storageDriverName(), 'local');
    process.env.STORAGE_DRIVER = 's3';
    assert.equal(storageDriverName(), 's3');
    process.env.STORAGE_DRIVER = 'none';
    assert.equal(storageDriverName(), 'none');
  } finally {
    restore(saved);
  }
});

test('a local job file survives a new queue and runs once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'eduscola-jobs-'));
  try {
    const first = new FileJobQueue(dir);
    const id = await first.enqueue('email', { to: 'a@school.test', subject: 'hi', text: 'hello' });
    const second = new FileJobQueue(dir);
    const pending = await second.get(id);
    assert.equal(pending?.status, 'pending');
    let calls = 0;
    const ran = await second.process({
      email: async (data) => {
        calls += 1;
        const mail = data as { to: string };
        assert.equal(mail.to, 'a@school.test');
        return { transported: false };
      },
    });
    assert.equal(ran, 1);
    assert.equal(calls, 1);
    const done = JSON.parse(readFileSync(join(dir, `${id}.json`), 'utf8')) as { status: string; result: { transported: boolean } };
    assert.equal(done.status, 'done');
    assert.equal(done.result.transported, false);
    const again = await second.process({ email: async () => ({ transported: true }) });
    assert.equal(again, 0);
    assert.equal(calls, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('local job health follows the file worker, not a leftover Redis URL', () => {
  assert.equal(jobWorkerStatus('local', 'redis://localhost:6379', true), 'local');
  assert.equal(jobWorkerStatus('local', '', false), 'down');
  assert.equal(jobWorkerStatus('cloud', 'redis://localhost:6379', false), 'redis');
  assert.equal(jobWorkerStatus('cloud', '   ', false), 'not_configured');
  assert.equal(jobWorkerStatus('cloud', undefined, false), 'not_configured');
});

test('local dotenv refuses the repository env file and does not load it', () => {
  const root = mkdtempSync(join(tmpdir(), 'eduscola-dotenv-'));
  const hosted = join(root, '.env');
  const local = join(root, 'install.env');
  writeFileSync(hosted, 'DATABASE_URL=postgres://hosted/eduscola2_prod\nREDIS_URL=redis://hosted\n');
  writeFileSync(local, 'DATABASE_URL=postgres://local/eduscola_local\n');
  const saved = {
    EDUSCOLA_DEPLOYMENT: process.env.EDUSCOLA_DEPLOYMENT,
    EDUSCOLA_ENV_FILE: process.env.EDUSCOLA_ENV_FILE,
    DATABASE_URL: process.env.DATABASE_URL,
    REDIS_URL: process.env.REDIS_URL,
  };
  try {
    process.env.EDUSCOLA_DEPLOYMENT = 'local';
    process.env.EDUSCOLA_ENV_FILE = hosted;
    delete process.env.DATABASE_URL;
    delete process.env.REDIS_URL;
    assert.throws(() => loadDotenv(root), /refuses the repository \.env/);
    assert.equal(process.env.DATABASE_URL, undefined);
    process.env.EDUSCOLA_ENV_FILE = local;
    loadDotenv(root);
    assert.equal(process.env.DATABASE_URL, 'postgres://local/eduscola_local');
    assert.equal(process.env.REDIS_URL, undefined);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(root, { recursive: true, force: true });
  }
});

test('a plugin package signature is required and extra code fields are rejected', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const body = {
    contractVersion: 1 as const,
    id: 'students',
    version: '1.2.3',
    offlineCompatible: true,
    dependencies: ['courses'],
    minPlatformVersion: '0.1.0',
  };
  const signature = sign('sha256', Buffer.from(pluginPackagePayload(body)), privateKey).toString('base64');
  const good = verifyPluginPackage({ publicKeyPem: pem, package: { ...body, signature } });
  assert.equal(good.ok, true);
  const forged = verifyPluginPackage({
    publicKeyPem: pem,
    package: { ...body, signature, id: 'teachers' },
  });
  assert.equal(forged.ok, false);
  const code = verifyPluginPackage({
    publicKeyPem: pem,
    package: { ...body, signature, assembly: 'plugin.dll' },
  });
  assert.equal(code.ok, false);
  const pinned = verifyPluginPackage(
    { publicKeyPem: pem, package: { ...body, signature } },
    'not-the-registry-key',
  );
  assert.equal(pinned.ok, false);
});
