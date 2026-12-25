import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { filesUnder, registry, strayFiles, uncoveredLocations, unregisteredWriters } from '../deploy/backup/storage.mjs';

const root = path.resolve(import.meta.dirname, '..');
const production = (f) => /\.(ts|js|mjs|cjs)$/.test(f) && !/(\.(test|spec|e2e)\.|e2e-|\/tests?\/|\/setup\/|\/prisma\/)/.test(f);

test('every place the code writes files is registered in deploy/backup/storage.json', () => {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'apps/core/src', 'apps/gateway/src', 'apps/server/src', 'packages', 'plugins'], { cwd: root, encoding: 'utf8' }).split('\n').filter(production);
  assert.ok(files.length > 300, 'the sources were found');
  const { missing, stale } = unregisteredWriters(files.map((file) => ({ file, text: readFileSync(path.join(root, file), 'utf8') })));
  assert.deepEqual(missing, [], 'these files write somewhere no backup is known to cover. Store documents through apps/core/src/lib/storage.ts or in the database; otherwise register the place in storage.json, and a persistent one in OFFSITE_BACKUP_FILES_*');
  assert.deepEqual(stale, [], 'registered, but no longer writing');
});

test('a new writer, a new bucket client and a forgotten registration are all noticed', () => {
  const src = (file, text) => ({ file, text });
  const writers = { 'a.ts': 'x', 'gone.ts': 'x' };
  assert.deepEqual(unregisteredWriters([src('a.ts', 'await writeFile(p, b)'), src('plugins/new/src/index.ts', "fs.mkdirSync('/srv/assets')"), src('b.ts', 'new S3Client({})'), src('c.ts', 'readFile(p)')], writers),
    { missing: ['plugins/new/src/index.ts', 'b.ts'], stale: ['gone.ts'] });
});

test('a registered persistent place must be in the backup configuration', () => {
  const places = [...registry.persistent, { kind: 'directory', path: '/srv/plugin-assets' }];
  assert.deepEqual(uncoveredLocations({ dirs: [], buckets: ['eduscola-documents'] }), []);
  assert.deepEqual(uncoveredLocations({ dirs: ['/srv/other'], buckets: [] }, places), ['eduscola-documents', '/srv/plugin-assets']);
  assert.deepEqual(uncoveredLocations({ dirs: ['/srv'], buckets: ['eduscola-documents'] }, places), []);
});

test('files the application leaves in its release folder are found, scratch folders are not', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'release-'));
  try {
    const put = (f) => { mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); writeFileSync(path.join(dir, f), 'x'); };
    ['deploy.sh', 'apps/a.ts', 'node_modules/m/i.js'].forEach(put);
    assert.deepEqual(strayFiles(dir), [], 'not activated yet');
    writeFileSync(path.join(dir, '.release-files'), filesUnder(dir).join('\n'));
    ['.tmp-doc-render/x.html', 'node_modules/m/cache', 'uploads/logo.png'].forEach(put);
    assert.deepEqual(strayFiles(dir), ['uploads/logo.png']);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
