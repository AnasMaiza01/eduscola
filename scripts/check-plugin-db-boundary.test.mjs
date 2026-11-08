import test from 'node:test';
import assert from 'node:assert/strict';
import { violationsFor } from './check-plugin-db-boundary.mjs';

test('allows plugin SQL through its injected query contract', () => {
  assert.deepEqual(violationsFor("ctx.db.query('SELECT 1')"), []);
});

test('rejects direct PostgreSQL driver imports and connections', () => {
  assert.equal(violationsFor("import { Pool } from 'pg';\nconst pool = new Pool({ connectionString: '...' });").length, 2);
});

test('rejects Prisma clients and direct database credentials', () => {
  assert.equal(violationsFor("import { PrismaClient } from '@prisma/client';\nprocess.env.DATABASE_URL").length, 2);
});

test('rejects tenant-qualified SQL and manual search_path access', () => {
  assert.equal(violationsFor('SELECT * FROM "t_another_school".students__student').length, 1);
  assert.equal(violationsFor("SET LOCAL search_path TO t_another_school").length, 1);
});
