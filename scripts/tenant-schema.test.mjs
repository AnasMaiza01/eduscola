import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const helper = path.join(root, 'scripts/lib/tenant-schema.sh');

function validate(schema) {
  return execFileSync('bash', ['-c', 'source "$1"; validate_tenant_schema "$2"', 'test', helper, schema], {
    cwd: root,
    stdio: 'pipe',
  });
}

test('accepts valid tenant schemas up to the supported identifier length', () => {
  assert.doesNotThrow(() => validate('t_acme'));
  assert.doesNotThrow(() => validate(`t_a${'b'.repeat(40)}`));
});

test('rejects malformed or overlong tenant schemas', () => {
  for (const schema of ["t_acme'; DROP SCHEMA public;--", 't_Acme', 't_a-b', `t_a${'b'.repeat(41)}`]) {
    assert.throws(() => validate(schema));
  }
});
