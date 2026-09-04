-- Twin of plugins/students 0014_merge_duplicate_enrollments + 0015_enrollment_person_year_unique.
-- Idempotent; replays safely on an already-merged tenant.

-- One person, one academic year, one enrolment. 59 people in iteam_university
-- hold two enrolments for the same year, because the school has two student
-- records for them that year (identical names — duplicate data entry). Keep the
-- most recently created; soft-delete the rest.
--
-- The tiebreak is deterministic (created_at, then id): every row in a pair was
-- written by the same backfill and shares an updated_at, so ordering on that
-- alone would pick arbitrarily and a re-run could pick differently.
--
-- Reversible without a backup table: the losing rows remain with deleted_at set,
-- which is the audit trail. A backup table would be created in all 7 tenants,
-- match no Prisma model, and show as permanent drift.
--
-- NOTE: this does NOT merge the duplicate STUDENT rows. Both stay live, each
-- with its own grades, payments and documents. See docs/db-audit/IDENTITY_RESOLUTION.md.
UPDATE "students__enrollment" SET "deleted_at" = now(), "updated_at" = now()
 WHERE "id" IN (
   SELECT "id" FROM (
     SELECT "id", row_number() OVER (
              PARTITION BY "person_id", "academic_year_id"
              ORDER BY "created_at" DESC, "id" DESC) AS rn
       FROM "students__enrollment"
      WHERE "deleted_at" IS NULL AND "person_id" IS NOT NULL
   ) ranked WHERE rn > 1);

-- Partial, so a soft-deleted enrolment never blocks re-enrolling that person
-- into that year. Prisma cannot express partial indexes, so this is deliberately
-- absent from schema.prisma like the others.
--
-- The older UNIQUE(student_id, academic_year_id) from the enrollment migration is
-- KEPT, not dropped: it remains a correct statement, and a DROP here would stall
-- the align diff for ledger-less tenants (prisma/README.md).
CREATE UNIQUE INDEX IF NOT EXISTS "students__enrollment_person_year_active_key"
  ON "students__enrollment" ("person_id", "academic_year_id") WHERE "deleted_at" IS NULL;
