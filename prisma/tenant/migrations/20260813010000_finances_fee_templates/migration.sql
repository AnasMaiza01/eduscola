-- Finances module: fee-template catalogue + scholarship type/provider/dates.
-- Idempotent per CLAUDE.md / prisma/README.md — mirrors the payments plugin's
-- own runtime migrations 0007_fee_template/0008_scholarship_fields.
CREATE TABLE IF NOT EXISTS "payments__fee_template" (
    "id"               BIGSERIAL PRIMARY KEY,
    "name"             TEXT NOT NULL,
    "fee_type"         TEXT NOT NULL DEFAULT 'tuition',
    "amount"           NUMERIC NOT NULL,
    "program_id"       TEXT,
    "academic_year_id" TEXT,
    "is_required"      BOOLEAN NOT NULL DEFAULT true,
    "deleted_at"       TIMESTAMPTZ,
    "created_at"       TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at"       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_payments__fee_template_program" ON "payments__fee_template" ("program_id");

ALTER TABLE "payments__scholarship" ADD COLUMN IF NOT EXISTS "type" TEXT NOT NULL DEFAULT 'other';
ALTER TABLE "payments__scholarship" ADD COLUMN IF NOT EXISTS "provider" TEXT;
ALTER TABLE "payments__scholarship" ADD COLUMN IF NOT EXISTS "start_date" DATE;
ALTER TABLE "payments__scholarship" ADD COLUMN IF NOT EXISTS "end_date" DATE;
