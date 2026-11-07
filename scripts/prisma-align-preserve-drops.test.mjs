import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preserveMigrationManagedDrops } from './prisma-align-preserve-drops.mjs';

test('defers known destructive changes to their explicit tenant migrations', () => {
  const diff = `-- AlterTable
ALTER TABLE "exams__exam" ADD COLUMN "duration" INTEGER,
ALTER COLUMN "session" DROP NOT NULL,
ALTER COLUMN "status" DROP DEFAULT;

-- AlterTable
ALTER TABLE "health_internships__hospital" DROP COLUMN "convention_expires_at";

-- DropTable
DROP TABLE "lms__user_mapping";

-- AlterTable
ALTER TABLE "documents__document_request" ADD COLUMN "reference" TEXT;
`;

  const result = preserveMigrationManagedDrops(diff);
  assert.equal(result.preserved, 3);
  assert.doesNotMatch(result.sql, /DROP NOT NULL|DROP DEFAULT|convention_expires_at|lms__user_mapping/);
  assert.match(result.sql, /ALTER TABLE "documents__document_request" ADD COLUMN "reference" TEXT;/);
});

test('does not suppress unrecognized table or column drops', () => {
  const diff = `DROP TABLE "legacy_data";
ALTER TABLE "health_internships__hospital" DROP COLUMN "unrecognized_column";
`;

  const result = preserveMigrationManagedDrops(diff);
  assert.equal(result.preserved, 0);
  assert.equal(result.sql, diff);
});
