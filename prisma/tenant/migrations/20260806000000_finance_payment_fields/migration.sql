-- Finance module gap-fill (student + teacher payment fields, scholarship).
-- Idempotent per CLAUDE.md / prisma/README.md — mirrors the runtime plugins'
-- migrations 0004_payment_fields / 0005_payment_scholarship (payments) and
-- 0003_teacher_payment_fields (teacher-payments), same columns, guarded.

-- Payments: payment method, unique invoice number, free-text reference and a
-- soft-delete timestamp. The unique index is PARTIAL (WHERE invoice_number IS
-- NOT NULL) so legacy rows without one — and the NULL during the brief
-- insert-then-backfill window — never collide.
ALTER TABLE "payments__payment" ADD COLUMN IF NOT EXISTS "payment_method" TEXT NOT NULL DEFAULT 'cash';
ALTER TABLE "payments__payment" ADD COLUMN IF NOT EXISTS "invoice_number" TEXT;
ALTER TABLE "payments__payment" ADD COLUMN IF NOT EXISTS "reference" TEXT;
ALTER TABLE "payments__payment" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS "uniq_payments__payment_invoice_number"
  ON "payments__payment" ("invoice_number") WHERE "invoice_number" IS NOT NULL;

-- A scholarship = a discount on what a student owes for an academic year.
-- Owned by the payments plugin (never a column on the students plugin's row).
CREATE TABLE IF NOT EXISTS "payments__scholarship" (
    "id"               BIGSERIAL PRIMARY KEY,
    "student_id"       TEXT NOT NULL,
    "amount"           NUMERIC NOT NULL,
    "academic_year_id" TEXT,
    "description"      TEXT,
    "created_at"       TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at"       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "payments__scholarship_student_year_key"
  ON "payments__scholarship" ("student_id", "academic_year_id");
-- Partial unique for NULL-year catch-all rows: Postgres treats NULLs as distinct
-- in unique constraints, so without this a NULL academic_year_id upsert would
-- silently duplicate. Mirrors the payments plugin migration 0005.
CREATE UNIQUE INDEX IF NOT EXISTS "payments__scholarship_student_null_year_key"
  ON "payments__scholarship" ("student_id") WHERE "academic_year_id" IS NULL;

-- Teacher payments: payment method, unique payslip number, hourly-rate snapshot
-- and a soft-delete timestamp. Same partial-unique-index rationale as above.
ALTER TABLE "teacher_payments__payment" ADD COLUMN IF NOT EXISTS "payment_method" TEXT NOT NULL DEFAULT 'cash';
ALTER TABLE "teacher_payments__payment" ADD COLUMN IF NOT EXISTS "invoice_number" TEXT;
ALTER TABLE "teacher_payments__payment" ADD COLUMN IF NOT EXISTS "rate_per_hour" NUMERIC;
ALTER TABLE "teacher_payments__payment" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS "uniq_teacher_payments__payment_invoice_number"
  ON "teacher_payments__payment" ("invoice_number") WHERE "invoice_number" IS NOT NULL;
