-- Twin of plugins/students 0011_backfill_student_enrollments. Data-only: this
-- migration creates no objects, so the Prisma template is unchanged by it.
-- Idempotent (ON CONFLICT … DO NOTHING against the partial-index arbiter), so it
-- replays safely on an already-backfilled tenant.

-- One enrolment per live student, stamped so the whole backfill stays reversible:
--   DELETE FROM students__enrollment WHERE source = 'backfill_2026_09';
--
-- NOTE: this is one row per student ROW, not per PERSON. Where a returning
-- student was entered as a new row each year, it mirrors students__student
-- one-for-one. See docs/db-audit/ENROLLMENT_AUTHORITY.md.
INSERT INTO "students__enrollment" (
  "student_id", "academic_year_id", "program_id", "cohort_id", "status", "level_year",
  "is_definitive", "is_scholarship", "is_redoublant", "is_cancelled", "is_complete",
  "has_professional_activity", "pre_registration_date", "source", "created_at"
)
SELECT s."id", s."academic_year_id", s."program_id", s."class_id", s."status", s."year",
       s."is_definitive", s."is_scholarship", s."is_redoublant", s."is_cancelled", s."is_complete",
       s."has_professional_activity", s."pre_registration_date",
       'backfill_2026_09', COALESCE(s."created_at", now())
  FROM "students__student" s
 WHERE s."deleted_at" IS NULL AND s."academic_year_id" IS NOT NULL
ON CONFLICT ("student_id", "academic_year_id") WHERE "deleted_at" IS NULL DO NOTHING;
