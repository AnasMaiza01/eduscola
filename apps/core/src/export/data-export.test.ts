import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import JSZip from 'jszip';
import { encryptField } from '@eduscola/contracts';
import { csvCell, csvLine, csvPath, filenameColumn, filePath, isCredentialColumn, readable, UNREADABLE } from './export-format';
import { ZipWriter } from './zip-writer';

test('credentials never leave: passwords, secrets, link tokens and their hashes', () => {
  for (const c of ['password_hash', 'password', 'mfa_secret', 'token', 'reset_token', 'company_token_hash', 'token_hash', 'args_hash', 'api_key', 'apikey']) {
    assert.equal(isCredentialColumn(c), true, c);
  }
  for (const c of ['name', 'email', 'company_token_expires_at', 'input_tokens', 'output_tokens', 'secretary_name', 'hashtag', 'id']) {
    assert.equal(isCredentialColumn(c), false, c);
  }
});

test('encrypted fields are exported readable, also inside JSON; a damaged one does not stop the export', () => {
  process.env.ENCRYPTION_AT_REST = 'true';
  process.env.DATA_ENCRYPTION_KEY = 'ab'.repeat(32);
  const sealed = encryptField('97 668 246') as string;
  assert.match(sealed, /^enc:v1:/);
  assert.equal(readable(sealed), '97 668 246');
  assert.equal(readable('plain'), 'plain');
  assert.equal(readable(JSON.stringify({ a: [{ phone: sealed }], n: 1 })), '{"a":[{"phone":"97 668 246"}],"n":1}');
  assert.equal(readable(`${sealed.slice(0, -6)}AAAAAA`), UNREADABLE);
});

test('cells: separators quoted, formulas neutralised, numbers and phones untouched', () => {
  assert.equal(csvCell(null), '');
  assert.equal(csvCell('a;b'), '"a;b"');
  assert.equal(csvCell('say "hi"\nok'), '"say ""hi""\nok"');
  assert.equal(csvCell('=HYPERLINK("http://x")'), '"\'=HYPERLINK(""http://x"")"');
  assert.equal(csvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(csvCell('-2+cmd'), "'-2+cmd");
  assert.equal(csvCell('-12.5'), '-12.5');
  assert.equal(csvCell('+216 97 668 246'), '+216 97 668 246');
  assert.equal(csvLine(['a', null, 'é']), 'a;;é\r\n');
});

test('paths: one folder per module; a stored file name can never leave its folder', () => {
  assert.equal(csvPath('students__student'), 'donnees/students/student.csv');
  assert.equal(csvPath('tenant_migrations'), 'donnees/tenant_migrations.csv');
  const path = filePath('materials__material', '12', 'data', '../../etc/pass:wd.pdf');
  assert.equal(path, 'fichiers/materials__material/12-data-_.._etc_pass_wd.pdf');
  assert.equal(path.split('/').length, 3);
  assert.equal(filePath('t', '1', 'data', null), 'fichiers/t/1-data-fichier');
});

test('a file takes its own name column', () => {
  assert.equal(filenameColumn('convention_doc_data', ['id', 'name_fr', 'convention_doc_filename', 'convention_doc_data']), 'convention_doc_filename');
  assert.equal(filenameColumn('data', ['id', 'filename', 'data']), 'filename');
  assert.equal(filenameColumn('data', ['id', 'data']), null);
});

test('the archive is a valid ZIP read back byte for byte', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zip-writer-test-'));
  try {
    const path = join(dir, 'a.zip');
    const big = randomBytes(5 * 1024 * 1024);
    const zip = await ZipWriter.create(path);
    await zip.add('données/élève.csv', ['a;b\r\n', 'é;ç\r\n']);
    await zip.add('empty.csv', []);
    await zip.add('big.bin', (async function* () { for (let i = 0; i < big.length; i += 65_537) yield big.subarray(i, i + 65_537); })());
    await zip.addFile('photo.jpg', big);
    await zip.addFile('text.txt', Buffer.alloc(100_000, 'x'));
    const size = await zip.finish();
    assert.equal(statSync(path).size, size);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    const read = await JSZip.loadAsync(readFileSync(path), { checkCRC32: true });
    assert.deepEqual(Object.keys(read.files).filter((n) => !read.files[n].dir), ['données/élève.csv', 'empty.csv', 'big.bin', 'photo.jpg', 'text.txt']);
    assert.equal(await read.file('données/élève.csv')!.async('string'), 'a;b\r\né;ç\r\n');
    assert.ok(big.equals(await read.file('big.bin')!.async('nodebuffer')));
    assert.ok(big.equals(await read.file('photo.jpg')!.async('nodebuffer')));
    assert.equal((await read.file('text.txt')!.async('string')).length, 100_000);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('more than 65,535 files (ZIP64) is read by another implementation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zip-writer-test-'));
  try {
    const path = join(dir, 'many.zip');
    const zip = await ZipWriter.create(path);
    for (let i = 0; i < 65_600; i++) await zip.addFile(`f/${i}.txt`, Buffer.from(`n${i}`));
    await zip.finish();
    const out = execFileSync('python3', ['-I', '-c', 'import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nprint(len(z.namelist()), z.testzip(), z.read("f/65599.txt").decode())', path], { encoding: 'utf8' });
    assert.equal(out.trim(), '65600 None n65599');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a source that fails while writing rejects instead of leaving a half entry unnoticed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zip-writer-test-'));
  try {
    const zip = await ZipWriter.create(join(dir, 'x.zip'));
    await assert.rejects(zip.add('x', (async function* () { yield 'a'; throw new Error('lost the database'); })()), /lost the database/);
    await zip.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
