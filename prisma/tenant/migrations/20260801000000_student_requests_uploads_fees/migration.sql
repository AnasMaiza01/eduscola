-- Prisma twin of the students plugin's `0006_student_extras`/`0007_student_request`
-- and the documents plugin's `0002_student_documents` and the payments plugin's
-- `0003_payment_fee_type` manifest migrations.
--
-- Written with IF NOT EXISTS on purpose: the runtime provisioner applies the
-- plugin manifest migrations to tenants it creates, so these columns/tables
-- often already exist by the time this runs.

ALTER TABLE "students__student" ADD COLUMN IF NOT EXISTS "visa_type" TEXT;
ALTER TABLE "students__student" ADD COLUMN IF NOT EXISTS "visa_expiry" DATE;
ALTER TABLE "students__student" ADD COLUMN IF NOT EXISTS "equivalence_assessment" TEXT;
ALTER TABLE "students__student" ADD COLUMN IF NOT EXISTS "language_proficiency" TEXT;
ALTER TABLE "students__student" ADD COLUMN IF NOT EXISTS "previous_student_id" BIGINT;

CREATE TABLE IF NOT EXISTS "students__student_request" (
  "id"            BIGSERIAL PRIMARY KEY,
  "student_id"    TEXT NOT NULL,
  "type"          TEXT NOT NULL,
  "message"       TEXT,
  "status"        TEXT NOT NULL DEFAULT 'pending',
  "admin_response" TEXT,
  "created_at"    TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_students__student_request_student" ON "students__student_request" ("student_id");

CREATE TABLE IF NOT EXISTS "documents__student_document" (
  "id"            BIGSERIAL PRIMARY KEY,
  "student_id"    TEXT NOT NULL,
  "category"      TEXT NOT NULL DEFAULT 'other',
  "original_name" TEXT NOT NULL,
  "mime_type"     TEXT,
  "size_bytes"    INTEGER NOT NULL DEFAULT 0,
  "data"          BYTEA NOT NULL,
  "created_at"    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "idx_documents__student_document_student" ON "documents__student_document" ("student_id");

ALTER TABLE "payments__payment" ADD COLUMN IF NOT EXISTS "fee_type" TEXT NOT NULL DEFAULT 'tuition';
