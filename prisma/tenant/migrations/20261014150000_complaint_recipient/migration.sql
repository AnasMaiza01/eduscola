-- Feedback #474: who a complaint is addressed to. Idempotent — mirrors the
-- complaints plugin's runtime migration 0002_complaint_recipient.
ALTER TABLE "complaints__complaint" ADD COLUMN IF NOT EXISTS "recipient" TEXT NOT NULL DEFAULT 'pedagogique';
CREATE INDEX IF NOT EXISTS "idx_complaints__complaint_recipient" ON "complaints__complaint" ("recipient");
