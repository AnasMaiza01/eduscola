-- Repair: on tenants provisioned via Prisma, `uniq_payments__payment_invoice_number`
-- and `payments__scholarship_student_null_year_key` were created as PLAIN
-- (non-unique, non-partial) indexes, because Prisma's schema DSL cannot
-- express a partial UNIQUE index and prisma/tenant/schema.prisma necessarily
-- declares them as `@@index`. Mirrors the payments plugin's own runtime
-- migration 0009_payment_unique_index_repair — drop-then-recreate forces the
-- correct definition regardless of which one currently exists.

-- The broken index let duplicate invoice numbers through for real (the
-- plugin's create op is a plain INSERT, no ON CONFLICT) — clear the number on
-- every row but the earliest of each duplicate group so the unique index
-- below can be created without losing any payment row.
WITH dupes AS (
  SELECT "id", ROW_NUMBER() OVER (PARTITION BY "invoice_number" ORDER BY "id") AS rn
  FROM "payments__payment" WHERE "invoice_number" IS NOT NULL
)
UPDATE "payments__payment" p SET "invoice_number" = NULL
  FROM dupes d WHERE p."id" = d."id" AND d.rn > 1;

DROP INDEX IF EXISTS "uniq_payments__payment_invoice_number";
CREATE UNIQUE INDEX IF NOT EXISTS "uniq_payments__payment_invoice_number"
  ON "payments__payment" ("invoice_number") WHERE "invoice_number" IS NOT NULL;

-- Scholarships never accumulated real duplicates: Postgres validates an ON
-- CONFLICT target against a real constraint before executing, so every
-- null-year upsert against the broken index simply errored (never silently
-- inserted) — this index just needs recreating.
DROP INDEX IF EXISTS "payments__scholarship_student_null_year_key";
CREATE UNIQUE INDEX IF NOT EXISTS "payments__scholarship_student_null_year_key"
  ON "payments__scholarship" ("student_id") WHERE "academic_year_id" IS NULL;
