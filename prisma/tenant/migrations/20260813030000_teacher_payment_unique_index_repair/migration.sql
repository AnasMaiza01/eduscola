-- Repair: on tenants provisioned via Prisma, `uniq_teacher_payments__payment_invoice_number`
-- was created as a PLAIN (non-unique, non-partial) index — same bug, same fix
-- as the payments plugin's 20260813020000_payment_unique_index_repair. Mirrors
-- the teacher-payments plugin's own runtime migration 0004.
WITH dupes AS (
  SELECT "id", ROW_NUMBER() OVER (PARTITION BY "invoice_number" ORDER BY "id") AS rn
  FROM "teacher_payments__payment" WHERE "invoice_number" IS NOT NULL
)
UPDATE "teacher_payments__payment" p SET "invoice_number" = NULL
  FROM dupes d WHERE p."id" = d."id" AND d.rn > 1;

DROP INDEX IF EXISTS "uniq_teacher_payments__payment_invoice_number";
CREATE UNIQUE INDEX IF NOT EXISTS "uniq_teacher_payments__payment_invoice_number"
  ON "teacher_payments__payment" ("invoice_number") WHERE "invoice_number" IS NOT NULL;
