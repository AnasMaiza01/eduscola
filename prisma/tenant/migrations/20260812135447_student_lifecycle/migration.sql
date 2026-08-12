-- Scolarité (Phase 29): a lifecycle status so pre-enrollment/registration are
-- real states instead of inferring completeness from is_complete. Every
-- EXISTING row backfills to 'registered' via the column default — they already
-- carry a program/class/login, so 'pre_enrolled' would be wrong for them; only
-- NEW rows created via preEnroll start at 'pre_enrolled'. is_international
-- makes "show visa/language/equivalence fields" an explicit flag instead of
-- inferring it from visa_type being non-null. specialization is a plain column
-- on the existing per-year row (same model enrollStudent already uses — NOT a
-- parallel enrollments table), so a mid-year change only affects future reads;
-- grades/attendance reference class_id/course_id at the time they were
-- recorded and never re-derive from it, so past academic history is untouched.
-- approved_by records who actioned a student request (previously untracked).
ALTER TABLE "students__student"
  ADD COLUMN IF NOT EXISTS "status" text NOT NULL DEFAULT 'registered',
  ADD COLUMN IF NOT EXISTS "is_international" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "specialization" text;

CREATE INDEX IF NOT EXISTS "idx_students__student_status" ON "students__student" ("status");

ALTER TABLE "students__student_request"
  ADD COLUMN IF NOT EXISTS "approved_by" text;
